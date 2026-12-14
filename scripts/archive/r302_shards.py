#!/usr/bin/env python3
"""Round 302 — 分片式只读核验（DC 通道）。

dc.run_command 单次上限约 120s，所以把长的核验拆成多个短片，
每片独立执行，输出写到本地再汇总。纯只读。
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

PRE = r"""
$ErrorActionPreference='Continue'
try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch { }
Set-Location '__PROD__'
$envFile = '__RT__\.env'
$U=''; $D=''
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) {
    if ($line -match '^\s*POSTGRES_USER\s*=\s*(.+)\s*$') { $U = $Matches[1].Trim('"') }
    if ($line -match '^\s*POSTGRES_DB\s*=\s*(.+)\s*$')   { $D = $Matches[1].Trim('"') }
  }
}
Write-Output ('PGUSER=' + $U + ' PGDATABASE=' + $D)
"""

SHARDS = {
"env": r"""
Write-Output '--- DEPLOY_DESKTOP_DIR ---'
Get-ChildItem 'shopee-analytics\deploy\desktop' -ErrorAction SilentlyContinue | Select-Object Name,Length | Format-Table -AutoSize | Out-String -Width 160
Write-Output '--- COMPOSE_FILES ---'
Get-ChildItem 'shopee-analytics\deploy\desktop' -Filter 'docker-compose*' -ErrorAction SilentlyContinue | Select-Object FullName | Format-Table -AutoSize | Out-String -Width 250
Write-Output '--- PG_CONTAINER ---'
docker ps --filter 'name=postgres' --format '{{.Names}}' 2>&1 | Out-String
Write-Output '--- DIRECT_PSQL_TEST ---'
docker exec shopee-analytics-postgres-1 psql -U postgres -d postgres -tAc 'select 1' 2>&1 | Out-String
""",

"tables": r"""
Write-Output '--- TABLE_COUNT ---'
docker exec shopee-analytics-postgres-1 psql -U '__U__' -d '__DB__' -tAc "select count(*) from information_schema.tables where table_schema='public'" 2>&1 | Out-String
Write-Output '--- REVIEW_GRANTS_EXISTS ---'
docker exec shopee-analytics-postgres-1 psql -U '__U__' -d '__DB__' -tAc "select count(*) from information_schema.tables where table_schema='public' and table_name='shopee_review_grants'" 2>&1 | Out-String
Write-Output '--- TIKTOK_CREATOR_DAILY_EXISTS ---'
docker exec shopee-analytics-postgres-1 psql -U '__U__' -d '__DB__' -tAc "select count(*) from information_schema.tables where table_schema='public' and table_name='tiktok_creator_daily'" 2>&1 | Out-String
""",

"cols": r"""
Write-Output '--- REVIEW_GRANTS_COLS ---'
docker exec shopee-analytics-postgres-1 psql -U '__U__' -d '__DB__' -tAc "select string_agg(column_name||':'||data_type, ', ' order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='shopee_review_grants'" 2>&1 | Out-String
Write-Output '--- TIKTOK_COL_COUNT ---'
docker exec shopee-analytics-postgres-1 psql -U '__U__' -d '__DB__' -tAc "select count(*) from information_schema.columns where table_schema='public' and table_name='tiktok_creator_daily'" 2>&1 | Out-String
Write-Output '--- DATA_SOURCE_COL ---'
docker exec shopee-analytics-postgres-1 psql -U '__U__' -d '__DB__' -tAc "select data_type||' null='||is_nullable||' def='||coalesce(column_default,'-') from information_schema.columns where table_schema='public' and table_name='shopee_shop_bi_daily' and column_name='data_source'" 2>&1 | Out-String
""",

"runtime": r"""
Write-Output '--- APP_PID1_START ---'
docker exec shopee-analytics-app-1 stat -c '%y' /proc/1 2>&1 | Out-String
Write-Output '--- APP_NEWEST_FILES ---'
docker exec shopee-analytics-app-1 bash -lc "ls -la --time-style=full-iso /app/shopee-analytics/web/app.js /app/shopee-analytics/web/styles.css /app/shopee-analytics/src/reviewer-auth.js /app/shopee-analytics/src/standalone-server.js /app/shopee-analytics/schema-review-grants.sql /app/shopee-analytics/scripts/apply-schema.cjs" 2>&1 | Out-String
Write-Output '--- REVIEWER_AUTH_EXPORTS ---'
docker exec shopee-analytics-app-1 node -p "Object.keys(require('/app/shopee-analytics/src/reviewer-auth.js')).join('|')" 2>&1 | Out-String
Write-Output '--- ROUTER_REVIEW_ROUTES ---'
docker exec shopee-analytics-app-1 bash -lc "grep -o \"router\.\(get\|post\)('/reviewer[^']*'\" /app/shopee-analytics/src/http-router.js | head -20" 2>&1 | Out-String
""",

"others": r"""
Write-Output '--- WORKER_SHAS ---'
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/http-router.js /app/shopee-analytics/src/reviewer-auth.js 2>&1 | Out-String
Write-Output '--- OAUTH_SHAS ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/http-router.js /app/shopee-analytics/src/reviewer-auth.js 2>&1 | Out-String
Write-Output '--- SCHEMA_CONTAINERS ---'
docker ps -a --filter ancestor=shopee-analytics-schema --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>&1 | Out-String
Write-Output '--- BACKUPS_LATEST3 ---'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 3 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- HEALTH_LOCAL ---'
try { (Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content } catch { $_.Exception.Message }
""",
}


def run(device, ps, label):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(ps, device=device)
    out = buf.getvalue()
    print(f"\n########## SHARD {label} ##########", flush=True)
    print(out, flush=True)
    return out


def main():
    device, _ = dc._device_id()
    print(f"[shard302] device={device}", flush=True)

    env_out = run(device, (PRE + SHARDS["env"]).replace("__PROD__", PROD).replace("__RT__", RT), "env")
    u = d = None
    for line in env_out.splitlines():
        if line.startswith("PGUSER="):
            parts = line.strip().split()
            if len(parts) >= 2:
                u = parts[1]
        if line.startswith("PGDATABASE="):
            parts = line.strip().split()
            if len(parts) >= 2:
                d = parts[1]
    print(f"\n[shard302] resolved PGUSER={u} PGDATABASE={d}", flush=True)

    if not u or not d:
        print("!! 未能解析 PG 用户/库名，后续分片改用 postgres/postgres 兜底")
        u = u or "postgres"
        d = d or "postgres"

    for name in ["tables", "cols", "runtime", "others"]:
        ps = (PRE + SHARDS[name]).replace("__PROD__", PROD).replace("__RT__", RT)
        ps = ps.replace("__U__", u).replace("__DB__", d)
        run(device, ps, name)


if __name__ == "__main__":
    main()
