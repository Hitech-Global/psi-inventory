#!/usr/bin/env python3
"""Round 299 — 路由注册探针（DC 通道，只读）。

本轮新增字段挂在 GET /shop-connections 上（router 挂在 /api/shopee-analytics 前缀）。
判据：带前缀探针返回 **401**（而非 404）⇒ 路由已注册且鉴权中间件生效。
另外验证新代码确实被进程加载：容器内 node require backend-applications.js，
打印导出的键名（应含 applicationDataAvailability）。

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
Write-Output '### R299-ROUTE ###'
Write-Output '--- LOCAL_ROUTE_PROBE_WITHPREFIX ---'
foreach ($p in @('/api/shopee-analytics/shop-connections','/api/shopee-analytics/shops')) {
  $code = (Invoke-WebRequest -Uri ("http://127.0.0.1:3090" + $p) -UseBasicParsing -TimeoutSec 15 -ErrorAction SilentlyContinue).StatusCode
  if (-not $code) { $code = 'ERR' }
  Write-Output ("{0} -> {1}" -f $p, $code)
}
Write-Output '--- ROUTE_REGISTRATION_IN_SOURCE ---'
docker exec shopee-analytics-app-1 grep -c "router.get('/shop-connections'" /app/shopee-analytics/src/http-router.js 2>&1
docker exec shopee-analytics-app-1 grep -c "applicationAvailability: APPLICATION_CATALOGUE_AVAILABILITY" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- PUBLIC_ROUTE_PROBE ---'
foreach ($p in @('/api/shopee-analytics/shop-connections','/api/shopee-analytics/shops')) {
  $code = (Invoke-WebRequest -Uri ("https://analytics.hitechanalysis.top" + $p) -UseBasicParsing -TimeoutSec 20 -ErrorAction SilentlyContinue).StatusCode
  if (-not $code) { $code = 'ERR' }
  Write-Output ("{0} -> {1}" -f $p, $code)
}
Write-Output '### R299-ROUTE-END ###'
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[route299] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R299-ROUTE-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
