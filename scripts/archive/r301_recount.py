#!/usr/bin/env python3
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
Write-Output '### R301-RECOUNT ###'
Write-Output '--- COUNT_ALL_SCHEMAS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select table_schema||'='||count(*) from information_schema.tables group by table_schema order by 1;" 2>&1
Write-Output '--- COUNT_PUBLIC ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from information_schema.tables where table_schema='public';" 2>&1
Write-Output '--- COUNT_BASE_RELATION ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r';" 2>&1
Write-Output '--- REVIEW_GRANTS_COLS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select ordinal_position||'|'||column_name||'|'||data_type from information_schema.columns where table_name='shopee_review_grants' order by ordinal_position;" 2>&1
Write-Output '### R301-RECOUNT-END ###'
""".replace("__DESK__",DESK)
dev,_=dc._device_id()
buf=io.StringIO()
with contextlib.redirect_stdout(buf): dc.run_command(PS,device=dev)
print(buf.getvalue())
