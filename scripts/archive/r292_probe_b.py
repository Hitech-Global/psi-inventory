#!/usr/bin/env python3
"""Round 292b — 只读复核：容器内运行时文件 sha256 + schema + 一次性容器 + 部署日志。

容器真名是 shopee-analytics-app-1 / -worker-1 / -oauth-1（上一轮写成 app-1 取不到）。
"""

import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
RT = PROD + r"\shopee-analytics\deploy\desktop\runtime"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__PROD__'
Write-Output '=== APP-1 SHA ==='
docker exec shopee-analytics-app-1 sh -lc "sha256sum /app/src/http-router.js /app/src/metric-sources.js /app/src/query-repository.js /app/src/shop-bi-repository.js /app/src/shop-profile-repository.js /app/src/backend-applications.js /app/src/shop-funnel.js /app/web/app.js /app/web/index.html /app/web/styles.css /app/web/tiktok-ui-v1.js" 2>&1
Write-Output '=== WORKER-1 SHA ==='
docker exec shopee-analytics-worker-1 sh -lc "sha256sum /app/src/http-router.js /app/src/metric-sources.js /app/src/query-repository.js /app/src/shop-bi-repository.js /app/src/shop-profile-repository.js /app/src/backend-applications.js /app/src/shop-funnel.js /app/web/app.js /app/web/styles.css" 2>&1
Write-Output '=== OAUTH-1 SHA ==='
docker exec shopee-analytics-oauth-1 sh -lc "sha256sum /app/src/oauth-server.js /app/src/oauth-router.js 2>/dev/null" 2>&1
Write-Output '=== APP-1 APP PATH LIST ==='
docker exec shopee-analytics-app-1 sh -lc "ls -la /app | head -30" 2>&1
Write-Output '=== EXITED CONTAINERS (all) ==='
docker ps -a --filter "status=exited" --format '{{.Names}}  {{.Image}}  {{.Status}}  {{.CreatedAt}}' 2>&1
Write-Output '=== SCHEMA: tiktok_creator_daily ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.columns WHERE table_name='tiktok_creator_daily';" 2>&1
Write-Output '=== SCHEMA: column list ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT ordinal_position||'|'||column_name||'|'||data_type FROM information_schema.columns WHERE table_name='tiktok_creator_daily' ORDER BY ordinal_position;" 2>&1
Write-Output '=== SCHEMA: rowcount + table count ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM tiktok_creator_daily;" 2>&1
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';" 2>&1
Write-Output '=== RUNTIME DIR ALL FILES (deploy logs) ==='
Get-ChildItem '__RT__' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike 'dc-*' } | Sort-Object LastWriteTime -Descending | Select-Object -First 20 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '=== LOGS SUBDIR ==='
Get-ChildItem '__RT__' -Directory -ErrorAction SilentlyContinue | Select-Object Name, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[probe292b] device={device}", flush=True)
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
