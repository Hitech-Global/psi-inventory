#!/usr/bin/env python3
"""Round 295 — 第 4 步 DC 侧验证：容器内 sha、schema 表、备份目录、生产机 git 状态。

只读。不做任何修改。
"""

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
Write-Output '### R295-VERIFY ###'
Write-Output '--- HEAD/BRANCH ---'
git log --oneline -1
git rev-parse --abbrev-ref HEAD
Write-Output '--- TRACKED_MODIFIED ---'
git status --porcelain | Where-Object { $_ -notmatch '^\?\?' }
Write-Output '--- TRACKED_COUNT ---'
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '--- CONTAINERS ---'
docker ps --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>$null
Write-Output '--- LIVE_CONTAINER_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/app.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/index.html 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/platform-connections-ui-v1.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/shop-traffic-import-ui.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/styles.css 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/tiktok-ui-v1.js 2>&1
Write-Output '--- TIKTOK_TABLE ---'
docker compose --env-file runtime/.env exec -T postgres psql -U postgres -d postgres -tAc "select table_name from information_schema.tables where table_name='tiktok_creator_daily'" 2>&1
docker compose --env-file runtime/.env exec -T postgres psql -U postgres -d postgres -tAc "select count(*) from information_schema.columns where table_name='tiktok_creator_daily'" 2>&1
docker compose --env-file runtime/.env exec -T postgres psql -U postgres -d postgres -tAc "select count(*) from information_schema.tables where table_schema='public'" 2>&1
Write-Output '--- BACKUPS_LATEST3 ---'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 3 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- BACKUP_COUNT_TOTAL ---'
$b = Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue
Write-Output ("count={0} totalBytes={1}" -f $b.Count, ($b | Measure-Object Length -Sum).Sum)
Write-Output '--- D_FREE ---'
(Get-PSDrive D).Free
Write-Output '--- PS1_SHA ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\deploy\deploy-analytics-windows.ps1').Hash.ToLower()
Write-Output '### R295-VERIFY-END ###'
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[verify295] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R295-VERIFY-END ###" not in out:
        print("!! 未读到本次 marker，输出可能是陈旧的", file=sys.stderr)


if __name__ == "__main__":
    main()
