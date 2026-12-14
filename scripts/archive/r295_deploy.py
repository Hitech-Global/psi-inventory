#!/usr/bin/env python3
"""Round 295 — 经 DC 通道在生产 Windows 台式机上执行 deploy-analytics-windows.ps1。

要点（来自历轮踩坑）：
- 长任务不能靠 dc.py 的 run_command（40×3s=120s 上限，ps1 要跑约 3 分钟+）；
  改成：start_process 起进程 → 日志落盘 → 轮询日志等 __EXIT__ 标记。
- PowerShell 命令用 UTF-16LE base64（-EncodedCommand）传，避免中文路径被 ANSI 码页搞坏。
- 日志首行写唯一 RUN_ID，读回时先校验 RUN_ID，避免拿到上一轮的陈旧日志。
- 退出码由 ps1 自己追加到日志尾部（__EXIT__<code>）。
"""

import base64
import json
import os
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
LOG = PROD + r"\shopee-analytics\deploy\desktop\runtime\r295-deploy.log"
RUN_ID = "R295RUN" + str(int(time.time()))


def text_of(data):
    res = data.get("result", {})
    parts = [c.get("text", "") for c in res.get("content", []) if c.get("type") == "text"]
    return "\n".join(parts) if parts else json.dumps(res, ensure_ascii=False)


def tool(name, args, timeout=60):
    d = dc._post({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                  "params": {"name": name, "arguments": args}}, timeout)
    return text_of(d)


def poll_tool_result(cid, tries=40, gap=6):
    for _ in range(tries):
        time.sleep(gap)
        r = tool("get_tool_result", {"call_id": cid})
        low = r.lower()
        if "still executing" not in low and "still running" not in low:
            return r
    return None


PS_TEMPLATE = r"""
$ErrorActionPreference='Continue'
$log = '__LOG__'
$runId = '__RUNID__'
Set-Location '__PROD__'
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $log) | Out-Null
Set-Content -Path $log -Value ("### BEGIN " + $runId + " ###") -Encoding UTF8
$out = & powershell -NoProfile -ExecutionPolicy Bypass -File 'shopee-analytics\deploy\deploy-analytics-windows.ps1' 2>&1 | Out-String
$code = $LASTEXITCODE
Add-Content -Path $log -Value $out -Encoding UTF8
Add-Content -Path $log -Value ("__EXIT__" + $code) -Encoding UTF8
Write-Output ("### DONE " + $runId + " exit=" + $code + " ###")
"""


def main():
    dev, _ = dc._device_id()
    print(f"[deploy295] device={dev} run_id={RUN_ID}", flush=True)

    ps = PS_TEMPLATE.replace("__PROD__", PROD).replace("__LOG__", LOG).replace("__RUNID__", RUN_ID)
    encoded = base64.b64encode(ps.encode("utf-16-le")).decode("ascii")

    d = dc._post({"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                  "params": {"name": "start_process", "arguments": {
                      "command": f"powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand {encoded}",
                      "timeout_ms": 10000,
                      "deviceId": dev}}}, 60)
    txt = text_of(d)
    print("[deploy295] start_process:", txt[:300], flush=True)

    if "call_id=" in txt:
        cid = txt.split('call_id="', 1)[1].split('"', 1)[0]
        r = poll_tool_result(cid, tries=6, gap=5)
        print("[deploy295] start_process result:", (r or "[pending]")[:600], flush=True)

    # 轮询日志文件，等 __EXIT__
    deadline = time.time() + 40 * 60
    last_len = -1
    stable = 0
    while time.time() < deadline:
        time.sleep(10)
        r = tool("read_file", {"path": LOG, "deviceId": dev})
        low = r.lower()
        if "still executing" in low or "still running" in low:
            print("[deploy295] read_file pending...", flush=True)
            continue
        if "### BEGIN " + RUN_ID in r:
            if "__EXIT__" in r:
                print("===== DEPLOY LOG =====", flush=True)
                print(r, flush=True)
                code = r.rsplit("__EXIT__", 1)[1].split()[0].strip()
                print(f"===== EXIT CODE: {code} =====", flush=True)
                return 0 if code == "0" else 1
            if len(r) != last_len:
                last_len = len(r)
                stable = 0
                print(f"[deploy295] log growing, len={len(r)}", flush=True)
            else:
                stable += 1
                if stable >= 18:
                    print("[deploy295] log stagnant for 3min without __EXIT__ — aborting wait", flush=True)
                    print(r[-4000:], flush=True)
                    return 2
        else:
            print("[deploy295] log not yet readable / marker missing:", r[:200], flush=True)
    print("[deploy295] TIMEOUT waiting for deploy log", flush=True)
    return 3


if __name__ == "__main__":
    sys.exit(main())
