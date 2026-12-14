#!/usr/bin/env python3
"""Round 292j — 最终核验（只读）。

1) tiktok_creator_daily 主键与索引
2) schema 对象（video/livestream 表 + 索引）
3) 13:39 那次部署是否留有日志/一次性容器
4) 容器健康与 API 行为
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
Write-Output '=== tiktok_creator_daily PK (pg_get_constraintdef) ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT conname||' :: '||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='tiktok_creator_daily'::regclass ORDER BY conname;" 2>&1
Write-Output '=== livestream_session index ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT indexname FROM pg_indexes WHERE tablename='shopee_livestream_session';" 2>&1
Write-Output '=== ALL containers (incl. exited/created) ==='
docker ps -a --format '{{.Names}}|{{.Image}}|{{.Status}}|{{.CreatedAt}}' 2>&1
Write-Output '=== docker compose ps ==='
Set-Location '__PROD__\shopee-analytics\deploy\desktop'
docker compose ps --format '{{.Name}}|{{.Image}}|{{.State}}|{{.Status}}' 2>&1
Write-Output '=== 13:xx 期间的 deploy 日志（runtime 下最近改动文件） ==='
Get-ChildItem '__RT__' -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt (Get-Date '2026-12-03 13:00') -and $_.Name -notlike 'dc-*' -and $_.Name -notlike 'recon-*' } | Sort-Object LastWriteTime -Descending | Select-Object -First 15 FullName, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 220
Write-Output '=== APP-1 health via docker ==='
docker exec shopee-analytics-app-1 node -e "const m=require('/app/shopee-analytics/src/metric-sources.js');console.log('metric-sources exports:',Object.keys(m).join(','));" 2>&1
Write-Output '=== APP-1 http-router.js first 3 metric-sources refs ==='
docker exec shopee-analytics-app-1 sh -lc "grep -n \"metric-sources\" /app/shopee-analytics/src/http-router.js | head -5" 2>&1
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[probe292j] device={device}", flush=True)
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
