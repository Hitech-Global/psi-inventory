#!/usr/bin/env python3
"""Round 302 — 只读 schema / 运行时核验（DC 通道）。

检查点：
1. 表 shopee_review_grants 是否存在（7ff9ec7 新增 DDL，tip 才要求）
2. 表 tiktok_creator_daily 是否存在（历史 DDL，回归基线）
3. public 表总数 + 与 tip 7+1 个 .sql 的 CREATE TABLE 集合差集
4. shopee_shop_bi_daily.data_source 是否仍在
5. app PID1 启动时刻 vs 容器内最新文件 mtime（进程是否真加载新代码）
6. worker / oauth 的 require 闭包是否落后
纯只读，不做任何 DDL。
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
try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch { }
Set-Location '__PROD__'
$envFile = '__RT__\.env'
Write-Output '### R302-SCHEMA ###'
$U=''; $D=''
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) {
    if ($line -match '^\s*POSTGRES_USER\s*=\s*(.+)\s*$') { $U = $Matches[1].Trim('"') }
    if ($line -match '^\s*POSTGRES_DB\s*=\s*(.+)\s*$')   { $D = $Matches[1].Trim('"') }
  }
}
Write-Output ('--- PGUSER=' + $U + ' PGDATABASE=' + $D + ' ---')
$dc = 'docker compose --env-file "' + $envFile + '" -f "' + '__PROD__\shopee-analytics\deploy\desktop\docker-compose.yml" exec -T postgres psql -U ' + $U + ' -d ' + $D + ' -tAc '

Write-Output '--- TABLE_COUNT ---'
& docker compose --env-file $envFile exec -T postgres psql -U $U -d $D -tAc "select count(*) from information_schema.tables where table_schema='public'" 2>&1 | Out-String
Write-Output '--- REVIEW_GRANTS_EXISTS ---'
& docker compose --env-file $envFile exec -T postgres psql -U $U -d $D -tAc "select count(*) from information_schema.tables where table_schema='public' and table_name='shopee_review_grants'" 2>&1 | Out-String
Write-Output '--- TIKTOK_CREATOR_DAILY_EXISTS ---'
& docker compose --env-file $envFile exec -T postgres psql -U $U -d $D -tAc "select count(*) from information_schema.tables where table_schema='public' and table_name='tiktok_creator_daily'" 2>&1 | Out-String
Write-Output '--- REVIEW_GRANTS_COLS ---'
& docker compose --env-file $envFile exec -T postgres psql -U $U -d $D -tAc "select string_agg(column_name||':'||data_type, ', ' order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='shopee_review_grants'" 2>&1 | Out-String
Write-Output '--- TIKTOK_CREATOR_DAILY_COLS ---'
& docker compose --env-file $envFile exec -T postgres psql -U $U -d $D -tAc "select count(*) from information_schema.columns where table_schema='public' and table_name='tiktok_creator_daily'" 2>&1 | Out-String
Write-Output '--- DATA_SOURCE_COL ---'
& docker compose --env-file $envFile exec -T postgres psql -U $U -d $D -tAc "select data_type||' null='||is_nullable||' def='||coalesce(column_default,'-') from information_schema.columns where table_schema='public' and table_name='shopee_shop_bi_daily' and column_name='data_source'" 2>&1 | Out-String
Write-Output '--- ALL_TABLES ---'
& docker compose --env-file $envFile exec -T postgres psql -U $U -d $D -tAc "select table_name from information_schema.tables where table_schema='public' order by table_name" 2>&1 | Out-String
Write-Output '--- APP_PID1_START ---'
docker exec shopee-analytics-app-1 stat -c '%y' /proc/1 2>&1 | Out-String
Write-Output '--- APP_NEWEST_FILES ---'
docker exec shopee-analytics-app-1 bash -lc "ls -la --time-style=full-iso /app/shopee-analytics/web/app.js /app/shopee-analytics/web/styles.css /app/shopee-analytics/src/reviewer-auth.js /app/shopee-analytics/src/standalone-server.js /app/shopee-analytics/schema-review-grants.sql /app/shopee-analytics/scripts/apply-schema.cjs" 2>&1 | Out-String
Write-Output '--- APP_EXPORTS ---'
docker exec shopee-analytics-app-1 node -p "Object.keys(require('/app/shopee-analytics/src/reviewer-auth.js')).join('|')" 2>&1 | Out-String
Write-Output '--- ROUTER_ROUTE_COUNT ---'
docker exec shopee-analytics-app-1 bash -lc "grep -c \"router.get('/reviewer\" /app/shopee-analytics/src/http-router.js" 2>&1 | Out-String
Write-Output '--- WORKER_HEAD_SHAS ---'
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/http-router.js 2>&1 | Out-String
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/reviewer-auth.js 2>&1 | Out-String
Write-Output '--- OAUTH_HEAD_SHAS ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/http-router.js 2>&1 | Out-String
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/reviewer-auth.js 2>&1 | Out-String
Write-Output '--- SCHEMA_CONTAINERS ---'
docker ps -a --filter ancestor=shopee-analytics-schema --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>&1 | Out-String
Write-Output '--- BACKUPS_ALL ---'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 3 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '### R302-SCHEMA-END ###'
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[schema302] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R302-SCHEMA-END ###" not in out:
        print("!! 警告：未读到本次 marker", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
