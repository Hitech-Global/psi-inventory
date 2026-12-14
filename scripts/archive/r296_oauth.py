#!/usr/bin/env python3
"""Round 296 — oauth 容器代码新旧判定 + 备份缺口确认（只读）。"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

DESK = r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R296-OAUTH ###'
Write-Output '--- OAUTH_CONTAINER_CREATED ---'
docker inspect shopee-analytics-oauth-1 --format '{{.Created}} | {{.Image}}' 2>$null
Write-Output '--- OAUTH_HTTP_ROUTER_SHA ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- OAUTH_SHOPNAME_EXISTS ---'
docker exec shopee-analytics-oauth-1 ls /app/shopee-analytics/src/shop-name-identification.js 2>&1
Write-Output '--- OAUTH_TOKEN_REPO_SHA ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/token-repository.js 2>&1
Write-Output '--- OAUTH_SERVER_SHA ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-server.js 2>&1
Write-Output '--- OAUTH_HEALTH ---'
$prev = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
docker exec shopee-analytics-oauth-1 node -e "try{require('http').get('http://127.0.0.1:3091/health',r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>console.log('status='+r.statusCode+' body='+b.slice(0,300)))})}catch(e){console.log('ERR '+e.message)}" 2>&1
$ErrorActionPreference = $prev
Write-Output '--- SCHEMA_SERVICE_LOGS (last run) ---'
$prev2 = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
docker compose --env-file runtime/.env --profile tools logs --tail 25 schema 2>&1
$ErrorActionPreference = $prev2
Write-Output '--- EXECUTED_SCHEMA_CONTAINERS ---'
docker ps -a --filter "ancestor=shopee-analytics-schema:latest" --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>$null
Write-Output '### R296-OAUTH-END ###'
""".replace("__DESK__", DESK)


def main():
    device, _ = dc._device_id()
    print(f"[oauth296] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R296-OAUTH-END ###" not in out:
        print("!! marker missing", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
