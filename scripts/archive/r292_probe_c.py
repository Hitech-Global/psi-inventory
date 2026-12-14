#!/usr/bin/env python3
"""Round 292c — 容器内运行时文件 sha256（正确路径 /app/shopee-analytics/...）+ 镜像/容器 ID 对账。"""

import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__PROD__'
$files = @(
  'src/http-router.js','src/metric-sources.js','src/query-repository.js',
  'src/shop-bi-repository.js','src/shop-profile-repository.js',
  'src/backend-applications.js','src/shop-funnel.js',
  'web/app.js','web/index.html','web/styles.css','web/tiktok-ui-v1.js'
)
$arg = ($files | ForEach-Object { '/app/shopee-analytics/' + $_ }) -join ' '
Write-Output '=== APP-1 SHA ==='
docker exec shopee-analytics-app-1 sha256sum $arg 2>&1
Write-Output '=== WORKER-1 SHA ==='
docker exec shopee-analytics-worker-1 sha256sum $arg 2>&1
Write-Output '=== OAUTH-1 SHA ==='
$ofiles = @('src/oauth-server.js','src/oauth-router.js','src/oauth-service.js')
$oarg = ($ofiles | ForEach-Object { '/app/shopee-analytics/' + $_ }) -join ' '
docker exec shopee-analytics-oauth-1 sha256sum $oarg 2>&1
Write-Output '=== CONTAINER IMAGE IDS ==='
docker ps --format '{{.Names}}|{{.Image}}|{{.ID}}|{{.Status}}|{{.CreatedAt}}' 2>&1
Write-Output '=== IMAGE INSPECT ==='
foreach ($t in @('shopee-analytics-app:latest','shopee-analytics-worker:latest','shopee-analytics-oauth:latest')) {
  docker image inspect $t --format '{{.Id}} {{.Created}}' 2>&1
}
Write-Output '=== APP-1 MOUNTS ==='
docker inspect shopee-analytics-app-1 --format '{{json .Mounts}}' 2>&1
Write-Output '=== PS1 LOG TAIL (last ps1 run) ==='
Get-Content '__PROD__\shopee-analytics\deploy\desktop\runtime\r290-deploy.log' -Tail 25 -ErrorAction SilentlyContinue
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[probe292c] device={device}", flush=True)
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
