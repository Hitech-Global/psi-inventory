#!/usr/bin/env python3
"""Round 297 — 部署前只读预检（DC 通道）。

查：生产机 git HEAD/分支/已跟踪改动、容器与镜像创建时刻、
容器内 web 与 src 文件的 sha256、备份目录现状、PS1 sha256、
以及新表 shopee_traffic_import_history 是否存在。纯只读，不做任何修改。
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
Write-Output '### R297-PREFLIGHT ###'
Write-Output '--- HEAD ---'
git log --oneline -3
Write-Output '--- HEAD_FULL ---'
git rev-parse HEAD
Write-Output '--- BRANCH ---'
git rev-parse --abbrev-ref HEAD
Write-Output '--- TRACKED_LIST ---'
git status --porcelain | Where-Object { $_ -notmatch '^\?\?' }
Write-Output '--- TRACKED_COUNT ---'
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '--- REFLOG ---'
git reflog --date=iso -6 2>&1
Write-Output '--- CONTAINERS ---'
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.CreatedAt}}' 2>$null
Write-Output '--- IMAGES ---'
docker images --format '{{.Repository}}:{{.Tag}} | {{.CreatedAt}}' 2>$null | Select-String -Pattern 'shopee'
Write-Output '--- LIVE_APPJS_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/app.js 2>&1
Write-Output '--- LIVE_INDEX_HTML_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/index.html 2>&1
Write-Output '--- LIVE_STYLES_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/styles.css 2>&1
Write-Output '--- LIVE_TIKTOK_UI_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/tiktok-ui-v1.js 2>&1
Write-Output '--- LIVE_TRAFFIC_IMPORT_UI_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/shop-traffic-import-ui.js 2>&1
Write-Output '--- LIVE_HTTP_ROUTER_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- LIVE_SHOP_TRAFFIC_IMPORT_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/shop-traffic-import.js 2>&1
Write-Output '--- WORKTREE_SCHEMA_FILE_EXISTS ---'
if (Test-Path 'shopee-analytics\schema-traffic-import-history.sql') { (Get-Item 'shopee-analytics\schema-traffic-import-history.sql').Length } else { 'MISSING' }
Write-Output '--- PS1_SHA ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\deploy\deploy-analytics-windows.ps1').Hash.ToLower()
Write-Output '--- BACKUPS_LATEST5 ---'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- BACKUP_COUNT_TOTAL ---'
$b = Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue
Write-Output ("count={0} totalBytes={1}" -f $b.Count, ($b | Measure-Object Length -Sum).Sum)
Write-Output '--- D_FREE ---'
(Get-PSDrive D).Free
Write-Output '--- NEW_TABLE_EXISTS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U postgres -d postgres -tAc "select count(*) from information_schema.tables where table_name='shopee_traffic_import_history'" 2>&1
Write-Output '--- NEW_TABLE_COLUMNS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U postgres -d postgres -tAc "select count(*) from information_schema.columns where table_name='shopee_traffic_import_history'" 2>&1
Write-Output '--- PUBLIC_TABLE_COUNT ---'
docker compose --env-file runtime/.env exec -T postgres psql -U postgres -d postgres -tAc "select count(*) from information_schema.tables where table_schema='public'" 2>&1
Write-Output '--- LOCAL_HEALTH ---'
(Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content
Write-Output '### R297-PREFLIGHT-END ###'
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[preflight297] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R297-PREFLIGHT-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
