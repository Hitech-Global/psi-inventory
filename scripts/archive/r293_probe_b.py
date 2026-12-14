#!/usr/bin/env python3
"""Round 293 — 生产机 git 状态 + schema 核对（DC 通道，只读）。"""

import contextlib
import io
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
Write-Output '=== GIT HEAD ==='
git log --oneline -3
Write-Output '=== BRANCH ==='
git rev-parse --abbrev-ref HEAD
Write-Output '=== TRACKED CHANGES ==='
git status --porcelain | Where-Object { $_ -notmatch '^\?\?' }
Write-Output '=== TRACKED CHANGE COUNT ==='
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '=== UNTRACKED COUNT ==='
(git status --porcelain | Where-Object { $_ -match '^\?\?' } | Measure-Object).Count
Write-Output '=== APP IMAGE CREATED ==='
docker images shopee-analytics-app --format '{{.Repository}}:{{.Tag}}  {{.CreatedAt}}  {{.ID}}' 2>$null
Write-Output '=== tiktok_creator_daily EXISTS? ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='tiktok_creator_daily';" 2>&1
Write-Output '=== tiktok_creator_daily COLUMNS ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT ordinal_position||'|'||column_name||'|'||data_type||'|'||is_nullable||'|'||coalesce(column_default,'-') FROM information_schema.columns WHERE table_name='tiktok_creator_daily' ORDER BY ordinal_position;" 2>&1
Write-Output '=== tiktok_creator_daily ROWCOUNT ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM tiktok_creator_daily;" 2>&1
Write-Output '=== PUBLIC TABLE COUNT ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';" 2>&1
Write-Output '=== RECENT DC LOGS (last 6) ==='
Get-ChildItem '__RT__' -Filter 'dc-*.txt' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 6 | ForEach-Object { Write-Output ('--- ' + $_.Name + ' @ ' + $_.LastWriteTime); Get-Content $_.FullName -Raw }
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[probe293b] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    print(buf.getvalue())


if __name__ == "__main__":
    main()
