#!/usr/bin/env python3
"""Round 293d — 生产容器运行时行为硬证据（DC 通道，只读）。

在 app / worker / oauth 容器内 require 模块，打印导出的方法名，
用来证明「线上确实在跑新代码」而不仅仅是文件被拷贝过去。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PS = r"""
$ErrorActionPreference='Continue'
Write-Output '### R293D-RUNTIME ###'
Write-Output '--- APP: AppOAuthService prototype ---'
docker exec shopee-analytics-app-1 node -e "const m=require('/app/shopee-analytics/src/app-oauth-service.js'); console.log(Object.getOwnPropertyNames(m.AppOAuthService.prototype).join(','));" 2>&1
Write-Output '--- APP: ShopeeShopHealthRepository prototype ---'
docker exec shopee-analytics-app-1 node -e "const m=require('/app/shopee-analytics/src/shop-health-repository.js'); console.log(Object.getOwnPropertyNames(m.ShopeeShopHealthRepository.prototype).join(','));" 2>&1
Write-Output '--- OAUTH: AppOAuthService prototype (stale image check) ---'
docker exec shopee-analytics-oauth-1 node -e "try{const m=require('/app/shopee-analytics/src/app-oauth-service.js'); console.log(Object.getOwnPropertyNames(m.AppOAuthService.prototype).join(','));}catch(e){console.log('NOT_PRESENT: '+e.message)}" 2>&1
Write-Output '--- APP: http-router routes count ---'
docker exec shopee-analytics-app-1 node -e "const fs=require('fs'); const s=fs.readFileSync('/app/shopee-analytics/src/http-router.js','utf8'); console.log('redirect-domains route present: '+s.includes('/app/redirect-domains')); const m=s.match(/router\.(get|post)\('/app\/[^']*'/g)||[]; console.log('app routes: '+m.length); console.log(m.join('\n'));" 2>&1
Write-Output '--- WORKER: ShopeeShopHealthRepository prototype ---'
docker exec shopee-analytics-worker-1 node -e "try{const m=require('/app/shopee-analytics/src/shop-health-repository.js'); console.log(Object.getOwnPropertyNames(m.ShopeeShopHealthRepository.prototype).join(','));}catch(e){console.log('ERR: '+e.message)}" 2>&1
"""


def main():
    device, _ = dc._device_id()
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    print(buf.getvalue())


if __name__ == "__main__":
    main()
