#!/usr/bin/env python3
"""Round 301 — 最终 schema 对象定义核对 + 备份状态（DC 通道，只读）。"""
import contextlib, io, os, sys
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0,os.path.join(REPO,"scripts")); import dc  # noqa
DESK=r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop"
PS=r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
$u='shopee_analytics'; $d='shopee_analytics'
Get-Content 'runtime\.env' | ForEach-Object {
  if ($_ -match '^POSTGRES_USER=(.*)$') { $u=$Matches[1].Trim() }
  if ($_ -match '^POSTGRES_DB=(.*)$') { $d=$Matches[1].Trim() }
}
Write-Output '### R301-FINAL ###'
Write-Output '--- GRANT_INDEX_DEF ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select indexdef from pg_indexes where schemaname='public' and indexname='shopee_review_grants_expires_idx';" 2>&1
Write-Output '--- GRANT_FUNC_DEF ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='purge_shopee_review_grants';" 2>&1
Write-Output '--- GRANT_CONSTRAINTS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select conname||'|'||pg_get_constraintdef(oid) from pg_constraint where conrelid='shopee_review_grants'::regclass order by conname;" 2>&1
Write-Output '--- TCD_CONSTRAINTS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from pg_constraint where conrelid='tiktok_creator_daily'::regclass;" 2>&1
Write-Output '--- BACKUP_LATEST ---'
Get-ChildItem 'runtime\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 2 Name,Length,LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- HEAD_AND_BRANCH ---'
Set-Location '..\..'
git rev-parse HEAD
git rev-parse --abbrev-ref HEAD
git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object | ForEach-Object { "tracked_changes=" + $_.Count }
Write-Output '### R301-FINAL-END ###'
""".replace("__DESK__",DESK)
dev,_=dc._device_id()
buf=io.StringIO()
with contextlib.redirect_stdout(buf): dc.run_command(PS,device=dev,timeout_ms=180000)
print(buf.getvalue())
