#!/usr/bin/env python3
"""Round 298 — 生产运行时核验（DC 通道，只读）。

生产 HEAD 与 tip 46da2953 已一致，本轮不再触发部署；这里做独立验证：
  1 data_source 回填（UPDATE）有没有真的生效 —— 看值分布
  2 oauth 容器虽旧（镜像 12-02），但其 require 闭包是否与 tip 一致
  3 运行时证据：容器内 http-router.js 是否含 46da2953 新增的 APPLICATION_CATALOGUE 代码
  4 新路由是否真的注册（401 而非 404）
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
Write-Output '### R298-VERIFY ###'

$cfg = @{}
Get-Content 'runtime\.env' -ErrorAction SilentlyContinue | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith('#')) {
        $p = $line.Split('=', 2)
        if ($p.Count -eq 2) { $cfg[$p[0]] = $p[1] }
    }
}
$U = $cfg['POSTGRES_USER']
$D = $cfg['POSTGRES_DB']

function Q([string]$label, [string]$sql) {
    Write-Output ("--- {0} ---" -f $label)
    docker compose --env-file runtime/.env exec -T postgres psql -U $U -d $D -tAc $sql 2>&1
}

Q 'DATASOURCE_DISTRIBUTION' "select data_source, count(*) from shopee_shop_bi_daily group by data_source order by 1"
Q 'BI_ROWS_WITH_VISITORS_KEY' "select count(*) from shopee_shop_bi_daily where raw_json ? 'visitors'"
Q 'BI_ROWS_UNKNOWN' "select count(*) from shopee_shop_bi_daily where data_source='UNKNOWN'"

Write-Output '--- APP_ROUTER_NEW_CODE ---'
docker exec shopee-analytics-app-1 grep -c "APPLICATION_CATALOGUE_NAMES" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- APP_ROUTER_PARTNER_IDS_FIELD ---'
docker exec shopee-analytics-app-1 grep -c "applicationPartnerIds" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- APP_QUERYREPO_BI_DATASOURCE ---'
docker exec shopee-analytics-app-1 grep -c "bi_data_source" /app/shopee-analytics/src/query-repository.js 2>&1
Write-Output '--- APP_BIREPO_EXPORTED_ROWS ---'
docker exec shopee-analytics-app-1 grep -c "exported_rows" /app/shopee-analytics/src/shop-bi-repository.js 2>&1
Write-Output '--- APP_FUNNEL_NEW_CODE ---'
docker exec shopee-analytics-app-1 grep -c "data_source" /app/shopee-analytics/src/shop-funnel.js 2>&1
Write-Output '--- APP_FUNNEL_SOURCE_LABEL ---'
docker exec shopee-analytics-app-1 grep -c "SELLER_CENTRE_EXPORT" /app/shopee-analytics/src/shop-funnel.js 2>&1
Write-Output '--- OAUTH_CLOSURE_SHAS ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-server.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-router.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-service.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/pg.js 2>&1
Write-Output '--- OAUTH_HAS_HTTP_ROUTER ---'
docker exec shopee-analytics-oauth-1 sh -c "ls /app/shopee-analytics/src/http-router.js" 2>&1
Write-Output '--- WORKER_SRC_SHAS ---'
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/http-router.js 2>&1
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/shop-bi-repository.js 2>&1
Write-Output '--- ROUTE_PROBE_LOCAL_401 ---'
try {
  $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3090/shop-traffic/imports' -UseBasicParsing -TimeoutSec 10
  Write-Output ("status=" + $r.StatusCode)
} catch {
  $c = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
  Write-Output ("status=" + $c)
}
Write-Output '### R298-VERIFY-END ###'
""".replace("__DESK__", DESK)


def main():
    device, _ = dc._device_id()
    print(f"[verify298] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R298-VERIFY-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
