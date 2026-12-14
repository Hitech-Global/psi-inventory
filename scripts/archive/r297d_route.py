#!/usr/bin/env python3
"""Round 297d — 补两个验证缺口（DC 通道，只读）。

1) 新路由 /shop-traffic/imports 是否真在**运行中的进程**里注册
   （上一轮 r297c 用 node -e 匹配正则，被 PS 引号转义打断，未得出结论）。
   这里改用 grep -c 直接数容器内文件里的路由字面量，再用 node 读取文件。
2) shopee:view-changed 事件在 web/app.js 里（不在 http-router.js），
   上一轮查错了文件导致 hasViewChangedDispatch=false（那是检查对象错，不是缺陷）。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
DESK = PROD + r"\shopee-analytics\deploy\desktop"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R297D-ROUTE ###'
Write-Output '--- ROUTE_LITERAL_COUNT_IN_CONTAINER ---'
docker exec shopee-analytics-app-1 grep -c "shop-traffic/imports" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- ROUTE_LINE_IN_CONTAINER ---'
docker exec shopee-analytics-app-1 grep -n "shop-traffic/imports" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- ROUTE_REGISTERED_IN_PROCESS ---'
docker exec shopee-analytics-app-1 node -e "const fs=require('fs');const s=fs.readFileSync('/app/shopee-analytics/src/http-router.js','utf8');const i=s.indexOf('shop-traffic/imports');console.log('idx='+i);console.log('ctx='+s.slice(i-60,i+90).replace(/\n/g,' '));" 2>&1
Write-Output '--- VIEW_CHANGED_IN_APPJS ---'
docker exec shopee-analytics-app-1 grep -c "shopee:view-changed" /app/shopee-analytics/web/app.js 2>&1
Write-Output '--- VIEW_CHANGED_LISTENER_IN_UI ---'
docker exec shopee-analytics-app-1 grep -c "shopee:view-changed" /app/shopee-analytics/web/shop-traffic-import-ui.js 2>&1
Write-Output '--- HEALTH ---'
(Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content
Write-Output '### R297D-ROUTE-END ###'
""".replace("__DESK__", DESK).replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[route297d] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R297D-ROUTE-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
