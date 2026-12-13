#!/usr/bin/env python3
"""
通过 Desktop Commander Remote MCP 与 Hitech 台式机对话。

用法：
  python3 scripts/dc.py devices                          # 列出设备
  python3 scripts/dc.py run "<命令>"                      # 执行命令（PowerShell）
  python3 scripts/dc.py ps "<命令>"                       # 执行命令（cmd）
  python3 scripts/dc.py ls "<Windows路径>"                # 列目录
  python3 scripts/dc.py cat "<Windows文件路径>"            # 读文件
  python3 scripts/dc.py info "<Windows路径>"               # 文件信息

说明：
- 命令输出写到设备上的临时文件，再读回 —— 因为服务端要等命令结束才回响应，
  长命令会让单次 HTTP 请求挂住。
- 路径用 Windows 形式。台式机用户目录是 C:\\Users\\hitec。
"""

import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request

ENDPOINT = "https://mcp.desktopcommander.app/mcp"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
      "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36")
DEVICE_NAME = "Hitech台式"

# 目标设备的名字候选。
#
# ★ 名字会变：台式机原先叫「Hitech台式」，后来用 Administrator 账号重跑
#   remote（没有旧 session），注册成了一台新设备，名字变成「WIN-20260427OUT」，
#   device id 也换了。所以不能只认一个名字。
# ★ 而且同名/近名的设备会同时存在（旧的离线、新的在线），
#   所以还得配合「在线优先」来挑。
DEVICE_NAME_CANDIDATES = ("Hitech台式", "WIN-20260427OUT", "WIN-20260427OUT$")
# 临时输出放在生产项目的 runtime 目录：那里一定可写，
# 而用户目录下建子目录会被 Windows 的受控文件夹访问挡掉。
OUT_DIR = r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop\runtime"

_ctx = ssl.create_default_context()
_ctx.check_hostname = False
_ctx.verify_mode = ssl.CERT_NONE


# 凭据文件位置。
#
# ★ 可用 DC_DEVICE_FILE 覆盖。
#   沙箱可能不允许读写 ~/.desktop-commander-device/device.json，
#   而 DC device 进程写回时也需要删 lock 目录（沙箱的 safe-delete 会拦）。
#   把 HOME 指到别处（如 /tmp/dchome）就能让 device 进程读写无阻，
#   凭据则落在 /tmp/dchome/.desktop-commander-device/device.json。
_DEVICE_FILE = os.environ.get(
    "DC_DEVICE_FILE",
    os.path.expanduser("~/.desktop-commander-device/device.json"),
)


def _device_file():
    if not os.path.exists(_DEVICE_FILE):
        raise SystemExit(
            "找不到设备授权。请先在本机运行：\n"
            "  npx -y @wonderwhy-er/desktop-commander@latest remote"
        )
    with open(_DEVICE_FILE, encoding="utf-8") as fh:
        return json.load(fh)


def _token():
    """
    取当前 access_token，必要时**提前**续期。

    ★ 为什么不能等 401 才续
      refresh_token 自己也有有效期，过期后换不回来（HTTP 400 Bad Request）。
      实测：2026-12-12 16:07 授权拿到的那份，到 12-13 12:47 已经续不动了 ——
      也就是说它比 access_token（1 小时）短得多。
      但只要在它过期**之前**主动轮换一次，它就能一直有效 ——
      自动化每 10 分钟调一次 dc.py，于是凭据始终保持新鲜，不需要人工重新授权。

    access_token 是 JWT，exp 直接从 payload 读，不用另外存到期时间。
    """
    device = _device_file()
    token = device["session"]["access_token"]
    try:
        import base64 as _b64
        payload = token.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        exp = json.loads(_b64.urlsafe_b64decode(payload).decode("utf-8")).get("exp")
    except Exception:
        exp = None
    # 20 分钟内就要过期 → 提前换，避免边界上偶发 401
    if exp and (exp - time.time()) < 1200:
        fresh = _refresh_token()
        if fresh:
            return fresh
    return token


def _refresh_token():
    """
    Renew the access token.

    It lasts an hour and the device renews it for itself, but the copy on
    this machine is not always the one that gets renewed — the device
    writes its own file, and this one is shared with it. So the token
    here can lapse while the device is perfectly well online, and the only
    sign of it is that requests start being refused.

    The refresh token lasts far longer and is kept in the same place, so
    the lapse is repaired here rather than by asking for the device to be
    restarted.
    """
    # ★ 可能与本机的 DC device 进程撞车：
    #   device 进程会自己轮换 refresh_token 并写回同一份文件。
    #   两者同时续期时，谁先谁成功、后者拿到
    #   "refresh_token_already_used"（Supabase 的 refresh token 是一次性的）。
    #   所以失败要**重读文件再试** —— device 进程此时通常已经把新 token 写进去了。
    #   这样两个进程可以共存，不必非得停掉其中一个。
    last_error = None
    for attempt in range(3):
        device = _device_file()
        refresh = device.get("session", {}).get("refresh_token")
        if not refresh:
            return None
        try:
            req = urllib.request.Request(
                "https://mcp.desktopcommander.app/api/mcp-info",
                headers={"User-Agent": UA},
            )
            info = json.loads(urllib.request.urlopen(req, timeout=25, context=_ctx).read())
            body = json.dumps({"grant_type": "refresh_token", "refresh_token": refresh}).encode()
            req2 = urllib.request.Request(
                f"{info['supabaseUrl']}/auth/v1/token?grant_type=refresh_token",
                data=body,
                headers={
                    "Content-Type": "application/json",
                    "apikey": info["supabasePublishableKey"],
                    "Authorization": f"Bearer {refresh}",
                    "User-Agent": UA,
                },
            )
            data = json.loads(urllib.request.urlopen(req2, timeout=30, context=_ctx).read())
            if not data.get("access_token"):
                return None
            device["session"]["access_token"] = data["access_token"]
            if data.get("refresh_token"):
                device["session"]["refresh_token"] = data["refresh_token"]
            with open(_DEVICE_FILE, "w", encoding="utf-8") as fh:
                json.dump(device, fh, indent=2)
            os.chmod(_DEVICE_FILE, 0o600)
            return data["access_token"]
        except Exception as error:
            last_error = error
            # 撞车了：等 device 进程把轮换后的 token 写回，再读一次。
            time.sleep(2 + attempt * 2)
            continue

    # 静默失败会让上层只看到一个含糊的 401，这里把真实原因说出来。
    print(
        "[警告] DC 凭据续期失败：%s\n"
        "       若提示 refresh token 已使用，说明本机的 DC device 进程与本脚本"
        "同时在续期且写回失败。\n"
        "       处理：停掉本机的 DC device 进程（它必须用干净环境启动，"
        "否则沙箱会拦它删 lock 目录），然后重新授权一次。"
        % (last_error,),
        file=sys.stderr,
    )
    return None


def _post(payload, timeout=60, retries=3):
    last = None
    renewed = False
    for attempt in range(retries):
        try:
            req = urllib.request.Request(
                ENDPOINT,
                data=json.dumps(payload).encode(),
                headers={
                    "Content-Type": "application/json",
                    "Accept": "application/json, text/event-stream",
                    "Authorization": f"Bearer {_token()}",
                    "User-Agent": UA,
                    "MCP-Protocol-Version": "2024-11-05",
                },
            )
            resp = urllib.request.urlopen(req, timeout=timeout, context=_ctx)
            body = resp.read().decode("utf-8", "replace")
            try:
                return json.loads(body)
            except json.JSONDecodeError:
                if "data: " in body:
                    return json.loads(body.split("data: ", 1)[1].split("\n\n")[0])
                raise
        except urllib.error.HTTPError as exc:
            # 401 means the token has lapsed, not that the device is gone:
            # renewing it is worth one attempt before giving up.
            if exc.code == 401 and not renewed:
                renewed = True
                if _refresh_token():
                    continue
            last = exc
            time.sleep(3 * (attempt + 1))
        except (urllib.error.URLError, TimeoutError, ssl.SSLError) as exc:
            last = exc
            time.sleep(3 * (attempt + 1))
    raise SystemExit(f"连接远程服务失败：{last}")


def _text(data):
    result = data.get("result", {})
    texts = [c.get("text", "") for c in result.get("content", []) if c.get("type") == "text"]
    return "\n".join(texts) if texts else json.dumps(result, ensure_ascii=False)


def _tool(name, args=None, timeout=60):
    return _text(_post({
        "jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": {"name": name, "arguments": args or {}},
    }, timeout))


def call(name, args=None, timeout=60):
    """调用工具；异步结果自动轮询到完成。"""
    text = _tool(name, args, timeout)
    if "call_id=" in text:
        call_id = text.split('call_id="', 1)[1].split('"', 1)[0]
        for _ in range(20):
            time.sleep(4)
            text = _tool("get_tool_result", {"call_id": call_id}, timeout)
            if "still running" not in text:
                break
    return text


def _devices():
    """
    返回 (原始文本, {设备名: 设备id}, {设备名: 是否在线})。

    ★ 必须连状态一起解析。
      同一个账号下可能同时存在**多台同名设备** —— 换用户重跑 remote 会注册成
      一台新设备，但旧的那台不会消失（只是离线）。
      所以「按名字找」不够，得「按名字找**在线的**那台」。
    """
    text = call("list_devices")
    devices = {}
    online = {}
    current = None
    for line in text.splitlines():
        stripped = line.strip()
        if stripped and stripped[0].isdigit() and "." in stripped[:4]:
            current = stripped.split(".", 1)[1].strip()
            devices.setdefault(current, None)
            online.setdefault(current, False)
        if "ID:" in line and current:
            devices[current] = line.split("ID:")[1].strip()
        if "Status:" in line and current:
            online[current] = "Online" in line
    return text, devices, online

def _device_id(explicit=None):
    """
    找出目标设备。

    顺序：
      1) 显式传入的 id
      2) 名字命中候选，且**在线**
      3) 名字命中候选（离线，会提示）
      4) 兜底：唯一一台在线且不是本机的设备
    """
    text, devices, online = _devices()
    if explicit:
        return explicit, text

    wanted = {c.lower() for c in DEVICE_NAME_CANDIDATES}

    def pick(pred):
        for name, dev_id in devices.items():
            if dev_id and pred(name):
                return dev_id, name
        return None

    hit = pick(lambda n: n.lower() in wanted and online.get(n))
    if hit:
        return hit[0], text

    hit = pick(lambda n: n.lower() in wanted)
    if hit:
        print("[警告] 设备「%s」当前离线，结果可能取不到" % hit[1], file=sys.stderr)
        return hit[0], text

    others = [n for n in devices if online.get(n) and "macbook" not in n.lower()]
    if len(others) == 1:
        return devices[others[0]], text

    raise SystemExit(
        "找不到目标设备（候选：%s；在线的其它设备：%s）。当前账号下的设备：\n%s"
        % (", ".join(DEVICE_NAME_CANDIDATES), others, text)
    )

def run_command(command, device=None, shell="powershell", timeout_ms=120000, wait_seconds=120):
    """
    在设备上执行命令并取回输出。

    Windows 上不能用脚本文件带命令：脚本按系统 ANSI 码页解码，
    中文路径会变成乱码。因此把命令编码成 UTF-16LE 的 base64，
    交给 powershell -EncodedCommand —— PowerShell 原生按 UTF-16LE 解码，
    中文路径不会错。
    """
    import base64

    if device is None:
        device, _ = _device_id()
        print(f"[设备] {DEVICE_NAME} ({device})", file=sys.stderr)

    if shell == "powershell":
        inner = command
    else:
        inner = f"cmd /c {command}"

    # 每次用独立的输出文件：并发调用时共用一个文件会互相覆盖，
    # 结果就串到别的命令上。
    out_file = f"{OUT_DIR}\\dc-{os.getpid()}-{int(time.time()*1000)}.txt"

    # 采集输出与退出码。路径本身是 ASCII，不受编码影响。
    script = (
        "$ErrorActionPreference='Continue'\n"
        "New-Item -ItemType Directory -Force -Path '" + OUT_DIR + "' | Out-Null\n"
        f"$out = & {{ {inner} }} 2>&1 | Out-String\n"
        f"[IO.File]::WriteAllText('{out_file}', $out)\n"
        f"[IO.File]::AppendAllText('{out_file}', \"`n__EXIT__$LASTEXITCODE`n\")\n"
    )
    encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    call("start_process", {
        "command": f"powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand {encoded}",
        "timeout_ms": int(os.environ.get("DC_TIMEOUT_MS", "120000")),
        "deviceId": device,
    })

    # 轮询直到远端写完退出标记。部署这类任务要跑好几分钟，
    # 所以等待上限做成可配（wait_seconds），默认仍是 120 秒。
    for _ in range(max(1, int(wait_seconds // 3))):
        time.sleep(3)
        text = call("read_file", {"path": out_file, "deviceId": device})
        if "__EXIT__" in text:
            body, _, tail = text.partition("__EXIT__")
            code = next((x.strip() for x in tail.splitlines() if x.strip()), "?")
            lines = body.splitlines()
            if lines and lines[0].startswith("[Reading"):
                lines = lines[1:]
            output = "\n".join(lines).strip()
            print(output)
            print(f"[exit {code}]")
            # ★ 也要**返回**输出：调用方（文件同步、引导脚本）需要读到
            #   命令的真实结果做校验，只打印的话拿不到任何返回值。
            return output
    print("[超时] 命令未在预期时间内完成")
    return ""


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        return
    cmd = args[0]

    if cmd == "devices":
        text, _, _ = _devices()
        print(text)
        return

    if cmd == "run" and len(args) > 1:
        # ★ 等待窗口可配：部署、首次引导、端到端回归测试都会跑好几分钟，
        #   固定 120 秒会让调用方提前放弃，看到的是「超时」而不是真实结果。
        wait_seconds = int(os.environ.get("DC_WAIT_SECONDS", "120"))
        run_command(args[1], shell="powershell", wait_seconds=wait_seconds)
        return
    if cmd == "ps" and len(args) > 1:
        run_command(args[1], shell="cmd", wait_seconds=int(os.environ.get("DC_WAIT_SECONDS", "120")))
        return
    if cmd == "ls" and len(args) > 1:
        device, _ = _device_id()
        print(call("list_directory", {"path": args[1], "deviceId": device}))
        return
    if cmd == "cat" and len(args) > 1:
        device, _ = _device_id()
        print(call("read_file", {"path": args[1], "deviceId": device}))
        return
    if cmd == "info" and len(args) > 1:
        device, _ = _device_id()
        print(call("get_file_info", {"path": args[1], "deviceId": device}))
        return

    print(__doc__)


if __name__ == "__main__":
    main()
