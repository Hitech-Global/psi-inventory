#!/usr/bin/env python3
"""Round 291 — schema 校验（DC 通道，只读）。

查 tiktok_creator_daily 是否存在、列数、列序、行数，以及 public 表总数。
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
Write-Output '=== tiktok_creator_daily columns ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -c "\d tiktok_creator_daily" 2>&1
Write-Output '=== column list (ordinal) ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT ordinal_position||'|'||column_name||'|'||data_type FROM information_schema.columns WHERE table_name='tiktok_creator_daily' ORDER BY ordinal_position;" 2>&1
Write-Output '=== row count ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM tiktok_creator_daily;" 2>&1
Write-Output '=== public table count ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';" 2>&1
Write-Output '=== DB name check ==='
docker exec shopee-analytics-postgres-1 psql -U postgres -l -t -A 2>&1 | Select-Object -First 12
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[schema] device={device}", flush=True)
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
