#!/usr/bin/env python3
"""Round 290 — 经 DC 通道在生产机执行 deploy-analytics-windows.ps1。

★ 为什么用「包装器 ps1 + 日志落盘 + 轮询 exit 文件」：
  dc.run_command 最多等 40×3s=120s，而 ps1 一次要跑 3 分钟以上
  （pg_dump + 三个镜像重建）。所以改成：DC 只负责启动，脚本自己把
  日志和退出码写到文件，本地轮询文件。

★ 必须带 BOM：包装器里有中文路径，PS 5.1 按 ANSI 解码会乱码。

用法：python3 scripts/r290_deploy.py
"""

import base64
import os
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
RT = PROD + r"\shopee-analytics\deploy\desktop\runtime"
PS1 = PROD + r"\shopee-analytics\deploy\deploy-analytics-windows.ps1"
WRAP = RT + r"\r290-deploy-run.ps1"
LOG = RT + r"\r290-deploy.log"
EXIT = RT + r"\r290-deploy.exit"

WRAPPER = f"""$ErrorActionPreference = 'Continue'
Set-Location '{PROD}'
& powershell -NoProfile -ExecutionPolicy Bypass -File '{PS1}' *>&1 | Out-File -FilePath '{LOG}' -Encoding utf8
[IO.File]::WriteAllText('{EXIT}', 'EXITCODE=' + $LASTEXITCODE)
"""


def main():
    device, _ = dc._device_id()
    # ★ 必须带 BOM，否则 PS 5.1 按 ANSI 解码，中文路径会乱
    blob = base64.b64encode(WRAPPER.encode("utf-8-sig")).decode("ascii")
    outer = (
        "$ErrorActionPreference='Continue'\n"
        f"[IO.File]::WriteAllBytes('{WRAP}', [Convert]::FromBase64String('{blob}'))\n"
        f"& powershell -NoProfile -ExecutionPolicy Bypass -File '{WRAP}'\n"
    )
    enc = base64.b64encode(outer.encode("utf-16-le")).decode("ascii")
    print(f"[deploy] 启动 ps1: {PS1}", flush=True)
    r = dc.call(
        "start_process",
        {
            "command": f"powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand {enc}",
            "timeout_ms": 15000,
            "deviceId": device,
        },
        timeout=90,
    )
    print(f"[start] {str(r)[:160]}", flush=True)

    last = ""
    code = None
    for i in range(300):
        time.sleep(6)
        try:
            t = dc.call("read_file", {"path": EXIT, "deviceId": device}, timeout=90)
        except Exception:
            time.sleep(4)
            continue
        if "EXITCODE=" in t:
            code = t.strip()
            print(f"\n[EXIT] {code}", flush=True)
            break
        try:
            log = dc.call("read_file", {"path": LOG, "deviceId": device}, timeout=90)
            lines = [l for l in log.splitlines() if l.strip()]
            tail = "\n".join(lines[-8:])
            if tail != last:
                print(f"  [.. {i*6}s] 日志尾部:\n{tail}", flush=True)
                last = tail
        except Exception:
            pass
    else:
        print("[WARN] 未见到 exit 文件（超时）")

    print("\n===== 完整日志 =====", flush=True)
    try:
        log = dc.call("read_file", {"path": LOG, "deviceId": device}, timeout=120)
        print(log.replace("\ufeff", "")[-20000:])
    except Exception as exc:
        print("读取日志失败:", type(exc).__name__, exc)


if __name__ == "__main__":
    main()
