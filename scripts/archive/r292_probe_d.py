#!/usr/bin/env python3
"""Round 292d — 容器内运行时文件 sha256（修正：数组直传，不 join）。

容器内路径 = /app/shopee-analytics/...
"""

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
  '/app/shopee-analytics/src/http-router.js',
  '/app/shopee-analytics/src/metric-sources.js',
  '/app/shopee-analytics/src/query-repository.js',
  '/app/shopee-analytics/src/shop-bi-repository.js',
  '/app/shopee-analytics/src/shop-profile-repository.js',
  '/app/shopee-analytics/src/backend-applications.js',
  '/app/shopee-analytics/src/shop-funnel.js',
  '/app/shopee-analytics/web/app.js',
  '/app/shopee-analytics/web/index.html',
  '/app/shopee-analytics/web/styles.css',
  '/app/shopee-analytics/web/tiktok-ui-v1.js'
)
Write-Output '=== APP-1 SHA ==='
docker exec shopee-analytics-app-1 sha256sum @files 2>&1
Write-Output '=== WORKER-1 SHA ==='
docker exec shopee-analytics-worker-1 sha256sum @files 2>&1
Write-Output '=== OAUTH-1 SHA ==='
$ofiles = @(
  '/app/shopee-analytics/src/oauth-server.js',
  '/app/shopee-analytics/src/oauth-router.js',
  '/app/shopee-analytics/src/oauth-service.js'
)
docker exec shopee-analytics-oauth-1 sha256sum @ofiles 2>&1
Write-Output '=== APP-1 web dir listing ==='
docker exec shopee-analytics-app-1 ls -la /app/shopee-analytics/web 2>&1
Write-Output '=== APP-1 src dir listing ==='
docker exec shopee-analytics-app-1 ls -la /app/shopee-analytics/src 2>&1
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[probe292d] device={device}", flush=True)
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
