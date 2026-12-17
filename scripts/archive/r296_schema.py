#!/usr/bin/env python3
"""Round 296 — 独立验证：数据库 schema 状态 + 容器运行时。

★ 上一轮 psql 失败的原因：cwd 在仓库根目录，而 compose 文件与 runtime/.env
  在 shopee-analytics\\deploy\\desktop 下（ps1 自己也是先 Set-Location 到那里）。
  本脚本显式切到 desktop 目录再执行。

★ PS 5.1 的坑：native command 写 stderr 会被当成 terminating error。
  psql 正常输出走 stdout，但 docker compose 的告警走 stderr ⇒ 局部把
  $ErrorActionPreference 降到 Continue 再取 $LASTEXITCODE。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

DESK = r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R296-SCHEMA ###'
Write-Output '--- CWD ---'
(Get-Location).Path
Write-Output '--- ENV_EXISTS ---'
Test-Path 'runtime\.env'

function Run-Psql([string]$label, [string]$sql) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    Write-Output ("--- " + $label + " ---")
    $o = & docker compose --env-file runtime/.env exec -T postgres psql -U postgres -d postgres -tAc $sql 2>&1 | Out-String
    $c = $LASTEXITCODE
    $ErrorActionPreference = $prev
    Write-Output $o.Trim()
    Write-Output ("exitcode=" + $c)
}

Run-Psql 'TIKTOK_TABLE_EXISTS' "select count(*) from information_schema.tables where table_schema='public' and table_name='tiktok_creator_daily'"
Run-Psql 'TIKTOK_COLUMNS' "select count(*) from information_schema.columns where table_name='tiktok_creator_daily'"
Run-Psql 'TIKTOK_ROWS' "select count(*) from tiktok_creator_daily"
Run-Psql 'PUBLIC_TABLE_COUNT' "select count(*) from information_schema.tables where table_schema='public'"
Run-Psql 'TIKTOK_COLNAMES' "select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_name='tiktok_creator_daily'"
Run-Psql 'SHOP_TRAFFIC_IMPORT_JOB_TABLE' "select count(*) from information_schema.tables where table_schema='public' and table_name='shop_traffic_import_jobs'"

Write-Output '--- EXITED_ONESHOT_CONTAINERS ---'
$prev2 = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
docker ps -a --filter "status=exited" --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>$null
$ErrorActionPreference = $prev2

Write-Output '--- WORKER_HTTP_ROUTER_SHA ---'
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- WORKER_SHOPNAME_SHA ---'
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/shop-name-identification.js 2>&1
Write-Output '--- APP_CATALOG_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/catalog.js 2>&1
Write-Output '--- APP_BACKEND_APPS_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/backend-applications.js 2>&1
Write-Output '--- SCHEMA_IMG_SCHEMA_SQL_SHA ---'
docker run --rm --entrypoint sha256sum shopee-analytics-schema:latest /app/shopee-analytics/schema.sql 2>&1
Write-Output '--- APP_IMG_SCHEMA_SQL_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/schema.sql 2>&1
Write-Output '### R296-SCHEMA-END ###'
""".replace("__DESK__", DESK)


def main():
    device, _ = dc._device_id()
    print(f"[schema296] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R296-SCHEMA-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
