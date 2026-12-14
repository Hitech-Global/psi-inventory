#!/usr/bin/env python3
"""Round 297c — 最终核验（DC 通道，只读）。

确认：worker 容器内 src sha、oauth 容器 require 闭包 sha、
新路由 /shop-traffic/imports 在运行中确实生效（进程真加载了新代码）、
以及 app 容器内 apply-schema 列表含新 schema 文件。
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
Write-Output '### R297C-RUNTIME ###'
Write-Output '--- WORKER_SRC_SHA ---'
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/http-router.js /app/shopee-analytics/src/shop-traffic-import.js 2>&1
Write-Output '--- OAUTH_CLOSURE_SHA ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-server.js /app/shopee-analytics/src/oauth-router.js /app/shopee-analytics/src/oauth-service.js /app/shopee-analytics/src/oauth-state-repository.js /app/shopee-analytics/src/config.js /app/shopee-analytics/src/pg.js /app/shopee-analytics/src/token-crypto.js /app/shopee-analytics/src/token-repository.js /app/shopee-analytics/src/auth-client.js /app/shopee-analytics/src/deployment-mode.js /app/shopee-analytics/src/oauth-security.js 2>&1
Write-Output '--- APP_ROUTER_ROUTE_REGISTERED ---'
docker exec shopee-analytics-app-1 node -e "const s=require('fs').readFileSync('/app/shopee-analytics/src/http-router.js','utf8'); console.log('hasRoute=/shop-traffic\\/imports/.test(s)); console.log('requiresRecordImport=/recordImport/.test(s)); console.log('requiresReadImportHistory=/readImportHistory/.test(s));" 2>&1
Write-Output '--- APP_MODULE_EXPORTS ---'
docker exec shopee-analytics-app-1 node -e "const m=require('/app/shopee-analytics/src/shop-traffic-import.js'); console.log('exports='+Object.keys(m).join(','))" 2>&1
Write-Output '--- APP_APPLYSCHEMA_LIST ---'
docker exec shopee-analytics-app-1 node -e "const s=require('fs').readFileSync('/app/shopee-analytics/scripts/apply-schema.cjs','utf8'); console.log('hasNewSchemaFile='+/schema-traffic-import-history/.test(s));" 2>&1
Write-Output '--- SCHEMA_FILE_IN_APP_IMAGE ---'
docker exec shopee-analytics-app-1 ls -la /app/shopee-analytics/schema-traffic-import-history.sql 2>&1
Write-Output '--- LOCAL_ROUTE_PROBE ---'
try {
  $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/shop-traffic/imports' -UseBasicParsing -TimeoutSec 15 -ErrorAction Stop
  Write-Output ("status={0} body={1}" -f $r.StatusCode, $r.Content)
} catch {
  $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
  Write-Output ("status={0} err={1}" -f $code, $_.Exception.Message)
}
Write-Output '--- LOCAL_CONNECTIONS_PROBES ---'
foreach ($p in @('/connections.html','/connections','/api/shopee-analytics/health')) {
  try {
    $r = Invoke-WebRequest -Uri ("http://127.0.0.1:3090" + $p) -UseBasicParsing -TimeoutSec 10 -MaximumRedirection 0 -ErrorAction Stop
    Write-Output ("{0} -> {1}" -f $p, $r.StatusCode)
  } catch {
    $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
    Write-Output ("{0} -> {1}" -f $p, $code)
  }
}
Write-Output '--- LOCAL_HEALTH ---'
(Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content
Write-Output '--- TABLE_COLS_DETAIL ---'
$cfg = @{}
Get-Content 'runtime\.env' -ErrorAction SilentlyContinue | ForEach-Object {
  $line = $_.Trim()
  if ($line -and -not $line.StartsWith('#')) { $p = $line.Split('=',2); if ($p.Count -eq 2) { $cfg[$p[0]] = $p[1] } }
}
$u = $cfg['POSTGRES_USER']; $d = $cfg['POSTGRES_DB']
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select ordinal_position||':'||column_name||':'||data_type from information_schema.columns where table_name='shopee_traffic_import_history' order by ordinal_position" 2>&1
Write-Output '--- TABLE_ROWS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from shopee_traffic_import_history" 2>&1
Write-Output '--- PUBLIC_TABLE_NAMES_DIFF_CHECK ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select table_name from information_schema.tables where table_schema='public' order by table_name" 2>&1
Write-Output '### R297C-RUNTIME-END ###'
""".replace("__DESK__", DESK).replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[runtime297c] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R297C-RUNTIME-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
