#!/usr/bin/env python3
"""Round 292l — 收尾确认：生产机 git HEAD / 已退出容器 / 备份 / health。"""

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
git log --oneline -2
Write-Output '=== BRANCH ==='
git rev-parse --abbrev-ref HEAD
Write-Output '=== TRACKED CHANGES COUNT ==='
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '=== EXITED CONTAINERS ==='
docker ps -a --filter "status=exited" --format '{{.Names}}|{{.Status}}|{{.CreatedAt}}' 2>&1
Write-Output '=== CONTAINERS ==='
docker ps --format '{{.Names}}|{{.Status}}|{{.CreatedAt}}' 2>&1
Write-Output '=== BACKUP COUNT / LATEST ==='
$b = Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending
Write-Output ("count={0} totalBytes={1}" -f $b.Count, ($b | Measure-Object Length -Sum).Sum)
$b | Select-Object -First 1 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '=== D FREE ==='
(Get-PSDrive D).Free
Write-Output '=== tiktok_creator_daily still intact ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT 'cols='||count(*) FROM information_schema.columns WHERE table_name='tiktok_creator_daily';" 2>&1
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT 'tables='||count(*) FROM information_schema.tables WHERE table_schema='public';" 2>&1
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[probe292l] device={device}", flush=True)
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
