#!/usr/bin/env python3
"""Round 302 — 部署后独立验证（DC 通道 + 公网）。

分片执行，避免 dc.run_command 单次 120s 上限。
纯只读。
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

SHARDS = {
"state": r"""
$ErrorActionPreference='Continue'
try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch { }
Set-Location '__PROD__'
Write-Output '--- HEAD ---'; git log --oneline -1
Write-Output '--- BRANCH ---'; git rev-parse --abbrev-ref HEAD
Write-Output '--- TRACKED_COUNT ---'
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '--- CONTAINERS ---'
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.CreatedAt}}' 2>&1 | Out-String
Write-Output '--- IMAGES ---'
docker images --format '{{.Repository}}:{{.Tag}} | {{.CreatedAt}}' 2>&1 | Select-String -Pattern 'shopee-analytics' | Out-String
""",

"shas": r"""
Write-Output '--- APP_KEY_SHAS ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/app.js /app/shopee-analytics/web/styles.css /app/shopee-analytics/web/i18n-v1.js /app/shopee-analytics/web/platform-connections-ui-v1.js /app/shopee-analytics/web/tiktok-ui-v1.js /app/shopee-analytics/src/http-router.js /app/shopee-analytics/web/about.html /app/shopee-analytics/src/reviewer-auth.js 2>&1 | Out-String
Write-Output '--- APP_PID1 ---'
docker exec shopee-analytics-app-1 stat -c '%y' /proc/1 2>&1 | Out-String
Write-Output '--- APP_NEWEST_FILE ---'
docker exec shopee-analytics-app-1 ls -la --time-style=full-iso /app/shopee-analytics/web/app.js /app/shopee-analytics/src/http-router.js 2>&1 | Out-String
""",

"schema": r"""
$U='shopee_analytics'; $D='shopee_analytics'
Write-Output '--- TABLE_COUNT ---'
docker exec shopee-analytics-postgres-1 psql -U $U -d $D -tAc "select count(*) from information_schema.tables where table_schema='public'" 2>&1 | Out-String
Write-Output '--- REVIEW_GRANTS ---'
docker exec shopee-analytics-postgres-1 psql -U $U -d $D -tAc "select count(*)||' cols='||(select count(*) from information_schema.columns where table_schema='public' and table_name='shopee_review_grants')||' rows='||(select count(*) from shopee_review_grants)" 2>&1 | Out-String
Write-Output '--- TIKTOK_CREATOR_DAILY ---'
docker exec shopee-analytics-postgres-1 psql -U $U -d $D -tAc "select count(*)||' cols='||(select count(*) from information_schema.columns where table_schema='public' and table_name='tiktok_creator_daily')" 2>&1 | Out-String
Write-Output '--- PURGE_FN ---'
docker exec shopee-analytics-postgres-1 psql -U $U -d $D -tAc "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='purge_shopee_review_grants'" 2>&1 | Out-String
Write-Output '--- DATA_SOURCE_COL ---'
docker exec shopee-analytics-postgres-1 psql -U $U -d $D -tAc "select data_type||' null='||is_nullable||' def='||coalesce(column_default,'-') from information_schema.columns where table_schema='public' and table_name='shopee_shop_bi_daily' and column_name='data_source'" 2>&1 | Out-String
""",

"backup": r"""
Write-Output '--- BACKUPS_LATEST3 ---'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 3 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- SCHEMA_CONTAINERS ---'
docker ps -a --filter ancestor=shopee-analytics-schema --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>&1 | Out-String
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
    print(f"[verify302] device={device}", flush=True)
    for name in ["state", "shas", "schema", "backup"]:
        ps = (SHARDS[name]).replace("__PROD__", PROD).replace("__RT__", RT)
        run(device, ps, name)


if __name__ == "__main__":
    main()
