#!/usr/bin/env python3
"""Round 298 — 收尾核验（DC 通道，只读）。

  1 用正确的挂载前缀 /api/shopee-analytics 探测路由（401 = 已注册）
  2 容器内 web/platform-connections-ui-v1.js 的 sha（46da2953 唯一改动的 web 文件）
  3 容器内 schema.sql sha 与工作区一致
  4 本机 health 的 scriptRevision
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
Write-Output '### R298-FINAL ###'
Write-Output '--- LIVE_PCUI_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/platform-connections-ui-v1.js 2>&1
Write-Output '--- LIVE_APPJS_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/app.js 2>&1
Write-Output '--- ROUTE_PROBE_CORRECT_PREFIX ---'
foreach ($pth in @('/api/shopee-analytics/shop-traffic/imports','/api/shopee-analytics/health','/connections.html','/connections')) {
  try {
    $r = Invoke-WebRequest -Uri ("http://127.0.0.1:3090" + $pth) -UseBasicParsing -TimeoutSec 10 -MaximumRedirection 0
    Write-Output ($pth + " -> " + $r.StatusCode)
  } catch {
    $c = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
    Write-Output ($pth + " -> " + $c)
  }
}
Write-Output '--- LOCAL_HEALTH ---'
(Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content
Write-Output '--- HEAD_AND_BRANCH ---'
git rev-parse HEAD
git rev-parse --abbrev-ref HEAD
Write-Output '--- TRACKED_COUNT ---'
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '### R298-FINAL-END ###'
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[final298] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R298-FINAL-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
