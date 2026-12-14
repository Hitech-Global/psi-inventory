#!/usr/bin/env python3
"""Round 299 — 进程真加载新代码的硬证据（DC 通道，只读）。

两条独立证据：
  1 容器内 node 直接 require backend-applications.js，打印导出的键名
    ⇒ 应含 applicationDataAvailability（tip 新增的导出）。
  2 用 curl.exe（不是 Invoke-WebRequest，后者遇 401 会抛异常导致拿不到状态码）
    在生产机本地直连 127.0.0.1:3090 探 /api/shopee-analytics/shop-connections
    ⇒ 返回 401（不是 404）说明路由已注册且鉴权中间件生效。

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
Write-Output '### R299-EFFECT ###'
Write-Output '--- REQUIRE_EXPORTS_APP ---'
docker exec shopee-analytics-app-1 node -p "Object.keys(require('/app/shopee-analytics/src/backend-applications.js')).join('|')" 2>&1
Write-Output '--- LOCAL_ROUTE_STATUS ---'
foreach ($p in @('/api/shopee-analytics/shop-connections','/api/shopee-analytics/shops','/api/shopee-analytics/definitely-not-a-route-zzz')) {
  $c = & curl.exe -s -o NUL -w "%{http_code}" --max-time 20 ("http://127.0.0.1:3090" + $p) 2>&1
  Write-Output ("{0} -> {1}" -f $p, ($c | Out-String).Trim())
}
Write-Output '--- WEB_UI_NEW_FIELDS ---'
docker exec shopee-analytics-app-1 grep -c "applicationAvailability" /app/shopee-analytics/web/platform-connections-ui-v1.js 2>&1
docker exec shopee-analytics-app-1 grep -c "callbackDomains" /app/shopee-analytics/web/platform-connections-ui-v1.js 2>&1
Write-Output '### R299-EFFECT-END ###'
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[effect299] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R299-EFFECT-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
