#!/usr/bin/env python3
"""Round 301 — 运行时与 schema 只读核查（DC 通道）。

查：容器是否已稳定（app 启动后是否又重启）、PID1 启动时刻 vs 容器内文件 mtime
（硬判据：进程真的加载了新文件）、tiktok_creator_daily 是否存在、schema 容器历史、
worker/oauth 是否需要重建（require 闭包是否含本轮变更文件）。纯只读。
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
Write-Output '### R301-RUNTIME ###'
Write-Output '--- CONTAINERS_NOW ---'
docker ps --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>$null
Write-Output '--- APP_PID1_START ---'
docker exec shopee-analytics-app-1 stat -c '%y' /proc/1 2>&1
Write-Output '--- APP_FILE_MTIMES ---'
docker exec shopee-analytics-app-1 stat -c '%y %n' /app/shopee-analytics/src/reviewer-auth.js /app/shopee-analytics/src/standalone-server.js /app/shopee-analytics/web/about.html 2>&1
Write-Output '--- APP_PROC_CMDLINE ---'
docker exec shopee-analytics-app-1 sh -c "tr '\0' ' ' < /proc/1/cmdline" 2>&1
Write-Output ''
Write-Output '--- WORKER_PID1_START ---'
docker exec shopee-analytics-worker-1 stat -c '%y' /proc/1 2>&1
Write-Output '--- WORKER_CMDLINE ---'
docker exec shopee-analytics-worker-1 sh -c "tr '\0' ' ' < /proc/1/cmdline" 2>&1
Write-Output ''
Write-Output '--- WORKER_REQUIRES_REVIEWERAUTH ---'
docker exec shopee-analytics-worker-1 sh -c "grep -rl reviewer-auth /app/shopee-analytics/src 2>/dev/null | head -5" 2>&1
Write-Output '--- WORKER_HAS_REVIEWERAUTH_FILE ---'
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/reviewer-auth.js 2>&1
Write-Output '--- OAUTH_REQUIRES_REVIEWERAUTH ---'
docker exec shopee-analytics-oauth-1 sh -c "grep -rl reviewer-auth /app/shopee-analytics/src 2>/dev/null | head -5" 2>&1
Write-Output '--- OAUTH_HAS_REVIEWERAUTH_FILE ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/reviewer-auth.js 2>&1
Write-Output '--- OAUTH_HAS_ABOUT_HTML ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/web/about.html 2>&1
Write-Output '--- SCHEMA_CONTAINER_HISTORY ---'
docker ps -a --filter ancestor=shopee-analytics-schema --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>$null
Write-Output '--- SCHEMA_TABLE_CHECK ---'
$envFile = 'runtime\.env'
$u = 'shopee_analytics'; $d = 'shopee_analytics'
if (Test-Path $envFile) {
  Get-Content $envFile | ForEach-Object {
    if ($_ -match '^POSTGRES_USER=(.*)$') { $u = $Matches[1].Trim() }
    if ($_ -match '^POSTGRES_DB=(.*)$') { $d = $Matches[1].Trim() }
  }
}
Write-Output "PSQL_USER=$u PSQL_DB=$d"
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from information_schema.tables where table_schema='public';" 2>&1
Write-Output '--- TIKTOK_CREATOR_DAILY ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from information_schema.columns where table_name='tiktok_creator_daily';" 2>&1
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from tiktok_creator_daily;" 2>&1
Write-Output '--- LOCAL_PROBES ---'
foreach ($p in @('/api/shopee-analytics/health','/connections','/connections.html','/app.js','/about.html')) {
  try { $c = (Invoke-WebRequest -Uri "http://127.0.0.1:3090$p" -UseBasicParsing -TimeoutSec 10).StatusCode }
  catch { $c = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 } }
  Write-Output ("  {0} {1}" -f $c, $p)
}
Write-Output '### R301-RUNTIME-END ###'
""".replace("__DESK__", DESK)


def main():
    device, _ = dc._device_id()
    print(f"[runtime301] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R301-RUNTIME-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
