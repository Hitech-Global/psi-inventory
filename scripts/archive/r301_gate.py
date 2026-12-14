#!/usr/bin/env python3
"""Round 301 — 部署前闸门核查（DC 通道，只读）。

查：① 是否有并发部署/git 进程在跑；② schema 新增对象（表/索引/函数）是否齐；
③ oauth 容器加载的文件版本（闭包 11 文件逐个 live sha）；④ 最近一次容器重建的来源。
"""
import contextlib, io, os, sys
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0,os.path.join(REPO,"scripts")); import dc  # noqa
DESK=r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop"
PS=r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R301-GATE ###'
$u='shopee_analytics'; $d='shopee_analytics'
Get-Content 'runtime\.env' | ForEach-Object {
  if ($_ -match '^POSTGRES_USER=(.*)$') { $u=$Matches[1].Trim() }
  if ($_ -match '^POSTGRES_DB=(.*)$') { $d=$Matches[1].Trim() }
}
Write-Output '--- CONCURRENT_PROCS ---'
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'deploy-analytics-windows|docker|git ' -and $_.ProcessId -ne $PID } | Select-Object ProcessId,CreationDate,@{n='CL';e={$_.CommandLine.Substring(0,[Math]::Min(120,$_.CommandLine.Length))}} | Format-Table -AutoSize | Out-String -Width 250
Write-Output '--- REVIEW_GRANT_OBJECTS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select 'table='||count(*) from information_schema.tables where table_schema='public' and table_name='shopee_review_grants';" 2>&1
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select 'index='||count(*) from pg_indexes where schemaname='public' and indexname='shopee_review_grants_expires_idx';" 2>&1
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select 'func='||count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='purge_shopee_review_grants';" 2>&1
Write-Output '--- GRANT_ROWS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from shopee_review_grants;" 2>&1
Write-Output '--- OAUTH_CLOSURE_LIVE_SHA ---'
foreach ($f in @('oauth-server.js','oauth-router.js','oauth-service.js','oauth-state-repository.js','oauth-security.js','token-repository.js','token-crypto.js','pg.js','config.js','auth-client.js','deployment-mode.js')) {
  $h = (docker exec shopee-analytics-oauth-1 sha256sum ("/app/shopee-analytics/src/" + $f) 2>&1 | Out-String).Trim()
  Write-Output ($f + " => " + $h)
}
Write-Output '--- OAUTH_PID1 ---'
docker exec shopee-analytics-oauth-1 stat -c '%y' /proc/1 2>&1
Write-Output '--- APP_PID1_AND_MTIME ---'
docker exec shopee-analytics-app-1 stat -c '%y' /proc/1 2>&1
docker exec shopee-analytics-app-1 stat -c '%y %n' /app/shopee-analytics/src/reviewer-auth.js /app/shopee-analytics/src/standalone-server.js /app/shopee-analytics/scripts/issue-review-grant.cjs 2>&1
Write-Output '--- WORKER_PID1_AND_MTIME ---'
docker exec shopee-analytics-worker-1 stat -c '%y' /proc/1 2>&1
docker exec shopee-analytics-worker-1 stat -c '%y %n' /app/shopee-analytics/src/reviewer-auth.js 2>&1
Write-Output '--- SCHEMA_IMAGE_AND_CONTAINERS ---'
docker images shopee-analytics-schema --format '{{.Repository}}:{{.Tag}} | {{.CreatedAt}}' 2>$null
docker ps -a --filter ancestor=shopee-analytics-schema --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>$null
Write-Output '--- BACKUP_DIR_ALL ---'
Get-ChildItem 'runtime\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 3 Name,Length,LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '### R301-GATE-END ###'
""".replace("__DESK__",DESK)
dev,_=dc._device_id()
buf=io.StringIO()
with contextlib.redirect_stdout(buf): dc.run_command(PS,device=dev)
print(buf.getvalue())
