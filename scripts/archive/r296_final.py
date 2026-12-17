#!/usr/bin/env python3
"""Round 296 — 收尾核验：oauth 闭包逐文件 sha + 生产机 git reflog（谁在 11:22 部署的）。"""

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
Write-Output '### R296-FINAL ###'
Write-Output '--- GIT_REFLOG ---'
git reflog --date=iso -8 2>&1
Write-Output '--- GIT_FETCH_HEAD_MTIME ---'
if (Test-Path '.git\FETCH_HEAD') { (Get-Item '.git\FETCH_HEAD').LastWriteTime }
Write-Output '--- ORIG_HEAD ---'
if (Test-Path '.git\ORIG_HEAD') { (Get-Item '.git\ORIG_HEAD').LastWriteTime; Get-Content '.git\ORIG_HEAD' }
Write-Output '--- OAUTH_CLOSURE_SHAS ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-router.js /app/shopee-analytics/src/oauth-service.js /app/shopee-analytics/src/oauth-state-repository.js /app/shopee-analytics/src/config.js /app/shopee-analytics/src/pg.js /app/shopee-analytics/src/token-crypto.js /app/shopee-analytics/src/auth-client.js /app/shopee-analytics/src/deployment-mode.js /app/shopee-analytics/src/oauth-security.js 2>&1
Write-Output '--- APP_RUNTIME_REQUIRE_CHECK ---'
docker exec shopee-analytics-app-1 node -e "const m=require('/app/shopee-analytics/src/shop-name-identification.js'); console.log('shopNameModuleExports='+Object.keys(m).join(','))" 2>&1
Write-Output '--- APP_HTTP_ROUTER_HAS_IDENTIFY ---'
docker exec shopee-analytics-app-1 node -e "const s=require('fs').readFileSync('/app/shopee-analytics/src/http-router.js','utf8'); console.log('hasIdentifyRequire='+/shop-name-identification/.test(s)); console.log('hasListShopsForIdentification='+/listShopsForIdentification/.test(s)); console.log('hasTargetShopRequired='+/TARGET_SHOP_REQUIRED/.test(s));" 2>&1
Write-Output '--- SCHEMA_SVC_IMAGES_MTIME ---'
docker images --no-trunc --format '{{.Repository}}:{{.Tag}}|{{.CreatedAt}}' 2>$null | Select-String -Pattern 'shopee-analytics-(app|worker|oauth|schema|preflight)' | ForEach-Object { $_.Line }
Write-Output '### R296-FINAL-END ###'
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[final296] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R296-FINAL-END ###" not in out:
        print("!! marker missing", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
