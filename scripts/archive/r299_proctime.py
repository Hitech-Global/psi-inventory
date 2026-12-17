#!/usr/bin/env python3
"""Round 299 — 进程启动时刻 vs 容器内文件写入时刻（DC 通道，只读）。

要证明的是「**运行的进程**加载了新代码」，而不只是「文件拷进了容器」。
容器内 node 进程是 PID 1，用 /proc/1 的 stat 取启动时刻；
容器内文件用 stat 取 mtime。
若 process_start > file_mtime ⇒ 进程是在新文件就位之后启动的 ⇒ 加载的是新代码。

同时再取一次 health 的 scriptRevision，与上一轮（mx8kbkbi）对比，确认进程确实重启过。

纯只读。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__PROD__'
Write-Output '### R299-PROCTIME ###'
Write-Output '--- APP_PID1_START ---'
docker exec shopee-analytics-app-1 sh -c "stat -c '%y' /proc/1" 2>&1
Write-Output '--- APP_FILE_MTIMES ---'
docker exec shopee-analytics-app-1 stat -c '%y %n' /app/shopee-analytics/src/http-router.js /app/shopee-analytics/src/backend-applications.js /app/shopee-analytics/web/platform-connections-ui-v1.js /app/shopee-analytics/web/styles.css 2>&1
Write-Output '--- WORKER_PID1_START ---'
docker exec shopee-analytics-worker-1 sh -c "stat -c '%y' /proc/1" 2>&1
Write-Output '--- OAUTH_PID1_START ---'
docker exec shopee-analytics-oauth-1 sh -c "stat -c '%y' /proc/1" 2>&1
Write-Output '--- HEALTH_SCRIPT_REVISION ---'
(Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content
Write-Output '### R299-PROCTIME-END ###'
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[proctime299] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R299-PROCTIME-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
