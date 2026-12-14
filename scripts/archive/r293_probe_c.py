#!/usr/bin/env python3
"""Round 293c — 生产机 git 状态 + schema 核对（DC 通道，只读）。

每个命令单独跑，带唯一 marker，避免读到上一次的残留输出。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"

CMDS = {
    "GIT": r"""
$ErrorActionPreference='Continue'
Set-Location '__PROD__'
Write-Output '### R293C-GIT ###'
Write-Output '--- HEAD ---'
git log --oneline -3
Write-Output '--- BRANCH ---'
git rev-parse --abbrev-ref HEAD
Write-Output '--- TRACKED ---'
git status --porcelain | Where-Object { $_ -notmatch '^\?\?' }
Write-Output '--- TRACKED_COUNT ---'
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '--- UNTRACKED_COUNT ---'
(git status --porcelain | Where-Object { $_ -match '^\?\?' } | Measure-Object).Count
""",
    "SCHEMA": r"""
$ErrorActionPreference='Continue'
Write-Output '### R293C-SCHEMA ###'
Write-Output '--- TCD_EXISTS ---'
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='tiktok_creator_daily';" 2>&1
Write-Output '--- TCD_COLUMNS ---'
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT ordinal_position||'|'||column_name||'|'||data_type||'|'||is_nullable||'|'||coalesce(column_default,'-') FROM information_schema.columns WHERE table_name='tiktok_creator_daily' ORDER BY ordinal_position;" 2>&1
Write-Output '--- TCD_ROWS ---'
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM tiktok_creator_daily;" 2>&1
Write-Output '--- PUBLIC_TABLE_COUNT ---'
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';" 2>&1
""",
}


def main():
    device, _ = dc._device_id()
    for key, ps in CMDS.items():
        body = ps.replace("__PROD__", PROD)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            dc.run_command(body, device=device)
        print(f"########## {key} ##########")
        print(buf.getvalue())


if __name__ == "__main__":
    main()
