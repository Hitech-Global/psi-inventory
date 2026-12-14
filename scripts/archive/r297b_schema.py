#!/usr/bin/env python3
"""Round 297b — 聚焦核验：schema 表是否存在 + 生产机已跟踪改动 + git 状态。

★ 必须 Set-Location 到 shopee-analytics\deploy\desktop —— compose 与 runtime\.env 都在那，
  不在仓库根目录（上一轮 r297_preflight 因此踩了 env file not found）。
★ psql 角色从 runtime\.env 读，不是 postgres。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
DESK = PROD + r"\shopee-analytics\deploy\desktop"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R297B-SCHEMA ###'
Write-Output '--- ENV_FILE_EXISTS ---'
if (Test-Path 'runtime\.env') { 'YES' } else { 'NO' }
Write-Output '--- PG_ROLE ---'
$cfg = @{}
Get-Content 'runtime\.env' -ErrorAction SilentlyContinue | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith('#')) {
        $p = $line.Split('=', 2)
        if ($p.Count -eq 2) { $cfg[$p[0]] = $p[1] }
    }
}
Write-Output ("USER={0} DB={1}" -f $cfg['POSTGRES_USER'], $cfg['POSTGRES_DB'])
$u = $cfg['POSTGRES_USER']; $d = $cfg['POSTGRES_DB']
Write-Output '--- NEW_TABLE_EXISTS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from information_schema.tables where table_schema='public' and table_name='shopee_traffic_import_history'" 2>&1
Write-Output '--- NEW_TABLE_COLUMNS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from information_schema.columns where table_name='shopee_traffic_import_history'" 2>&1
Write-Output '--- NEW_TABLE_INDEXES ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select indexname from pg_indexes where tablename='shopee_traffic_import_history'" 2>&1
Write-Output '--- PUBLIC_TABLE_COUNT ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from information_schema.tables where table_schema='public'" 2>&1
Write-Output '--- TIKTOK_TABLE_EXISTS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from information_schema.tables where table_schema='public' and table_name='tiktok_creator_daily'" 2>&1
Write-Output '--- SCHEMA_CONTAINERS ---'
docker ps -a --filter 'ancestor=shopee-analytics-schema' --format '{{.ID}} {{.Names}} {{.Status}} {{.CreatedAt}}' 2>$null
Write-Output '--- SCHEMA_IMAGE_ID ---'
docker images --no-trunc --format '{{.Repository}}:{{.Tag}}|{{.ID}}|{{.CreatedAt}}' 2>$null | Select-String -Pattern 'shopee-analytics-schema' | ForEach-Object { $_.Line }
Write-Output '--- APP_IMAGE_ID ---'
docker images --no-trunc --format '{{.Repository}}:{{.Tag}}|{{.ID}}|{{.CreatedAt}}' 2>$null | Select-String -Pattern 'shopee-analytics-app:latest|shopee-analytics-worker:latest' | ForEach-Object { $_.Line }
Write-Output '--- WORKTREE_SCHEMA_FILE ---'
if (Test-Path '__PROD__\shopee-analytics\schema-traffic-import-history.sql') { 'EXISTS' } else { 'MISSING' }
Write-Output '--- WORKTREE_APPLY_SCHEMA_HAS_NEW ---'
$ap = Get-Content '__PROD__\shopee-analytics\scripts\apply-schema.cjs' -Raw -ErrorAction SilentlyContinue
if ($ap -match 'schema-traffic-import-history') { 'YES' } else { 'NO' }
Write-Output '--- GIT_HEAD ---'
Set-Location '__PROD__'
git rev-parse HEAD
git rev-parse --abbrev-ref HEAD
Write-Output '--- GIT_TRACKED_CHANGES ---'
$tc = git status --porcelain | Where-Object { $_ -notmatch '^\?\?' }
if ($tc) { $tc } else { '(none)' }
Write-Output '--- GIT_TRACKED_COUNT ---'
($tc | Measure-Object).Count
Write-Output '--- GIT_FETCH_HEAD_MTIME ---'
if (Test-Path '.git\FETCH_HEAD') { (Get-Item '.git\FETCH_HEAD').LastWriteTime }
Write-Output '--- GIT_DIFF_HEAD_VS_ORIGIN ---'
git rev-parse origin/fix/shopee-brand-portal-modern-oauth-20261027 2>&1
Write-Output '--- RUNTIME_REQUIRE_TRAFFIC_HISTORY ---'
docker exec shopee-analytics-app-1 node -e "const s=require('fs').readFileSync('/app/shopee-analytics/src/shop-traffic-import.js','utf8'); console.log('mentionsHistoryTable='+/shopee_traffic_import_history/.test(s));" 2>&1
docker exec shopee-analytics-app-1 node -e "const s=require('fs').readFileSync('/app/shopee-analytics/src/http-router.js','utf8'); console.log('routerMentionsHistory='+/traffic-import-history/.test(s)); console.log('hasViewChangedDispatch='+/shopee:view-changed/.test(s));" 2>&1
Write-Output '### R297B-SCHEMA-END ###'
""".replace("__DESK__", DESK).replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[schema297b] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R297B-SCHEMA-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
