#!/usr/bin/env python3
"""Round 300 — schema 核验 + 4 个异常文件逐字节取证（只读）。

修正 r300_final.py 的两个错误：
  1) psql 角色/库名从 runtime\\.env 读（不是硬编码 postgres），且必须在
     shopee-analytics\\deploy\\desktop 目录下用 docker compose 跑。
  2) PS 5.1 不支持 -Encoding utf8NoBOM；git show 到临时文件改用 cmd /c 重定向
     （二进制安全），比较时再算 sha256。
"""

import base64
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
Write-Output '### R300-SCHEMA2 ###'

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
Write-Output ("PSQL_USER={0} PSQL_DB={1}" -f $U, $D)

function Q([string]$label, [string]$sql) {
    Write-Output ("--- {0} ---" -f $label)
    docker compose --env-file runtime/.env exec -T postgres psql -U $U -d $D -tAc $sql 2>&1
}

Q 'TIKTOK_CREATOR_DAILY_EXISTS' "select count(*) from information_schema.tables where table_schema='public' and table_name='tiktok_creator_daily'"
Q 'TIKTOK_CREATOR_DAILY_COLS' "select count(*) from information_schema.columns where table_name='tiktok_creator_daily'"
Q 'TIKTOK_CREATOR_DAILY_ROWS' "select count(*) from tiktok_creator_daily"
Q 'TIKTOK_CREATOR_DAILY_COLNAMES' "select string_agg(column_name, ', ' order by ordinal_position) from information_schema.columns where table_name='tiktok_creator_daily'"
Q 'DATASOURCE_COLUMN' "select column_name||' | '||data_type||' | notnull='||is_nullable||' | default='||coalesce(column_default,'NULL') from information_schema.columns where table_name='shopee_shop_bi_daily' and column_name='data_source'"
Q 'DATASOURCE_DISTRIBUTION' "select coalesce(data_source,'<null>')||' = '||count(*) from shopee_shop_bi_daily group by 1 order by 1"
Q 'PUBLIC_TABLE_COUNT' "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'"
Q 'TABLE_NAMES' "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by table_name"

Write-Output '--- OAUTH_CLOSURE_MATCH (cmd redirect, binary safe) ---'
Set-Location '__PROD__'
$c = @('oauth-server.js','oauth-router.js','oauth-service.js','oauth-state-repository.js','oauth-security.js','token-repository.js','token-crypto.js','pg.js','config.js','auth-client.js','deployment-mode.js')
foreach ($f in $c) {
  $live = ((docker exec shopee-analytics-oauth-1 sha256sum ("/app/shopee-analytics/src/" + $f) 2>&1 | Out-String).Trim() -split ' ')[0]
  $tmp = [IO.Path]::GetTempFileName()
  cmd /c ("git show HEAD:shopee-analytics/src/" + $f + " > " + $tmp) 2>$null | Out-Null
  $tip = (Get-FileHash -Algorithm SHA256 $tmp).Hash.ToLower()
  Remove-Item $tmp -ErrorAction SilentlyContinue
  Write-Output ($f + ' live=' + $live.Substring(0,12) + ' tip=' + $tip.Substring(0,12) + ' MATCH=' + ($live -eq $tip))
}

Write-Output '--- ANOMALY_FILE_BYTES (base64 of first 200 bytes from app container) ---'
$b = docker exec shopee-analytics-app-1 sh -c "head -c 200 /app/shopee-analytics/test/ad-link-search.test.cjs | base64 -w0" 2>&1
Write-Output ('ad-link-search.test.cjs HEAD200=' + ($b | Out-String).Trim())
$b2 = docker exec shopee-analytics-app-1 sh -c "tail -c 200 /app/shopee-analytics/test/ad-link-search.test.cjs | base64 -w0" 2>&1
Write-Output ('ad-link-search.test.cjs TAIL200=' + ($b2 | Out-String).Trim())
$b3 = docker exec shopee-analytics-app-1 sh -c "head -c 200 /app/shopee-analytics/scripts/bootstrap-brand-portal-principal.cjs | base64 -w0" 2>&1
Write-Output ('bootstrap-brand-portal-principal.cjs HEAD200=' + ($b3 | Out-String).Trim())

Write-Output '--- WORKER_HTTP_LISTEN ---'
docker exec shopee-analytics-worker-1 sh -c "grep -cn 'express\|createServer\|\.listen(' /app/shopee-analytics/scripts/sync-scheduler.cjs" 2>&1
Write-Output '--- WORKER_STYLES_USED ---'
docker exec shopee-analytics-worker-1 sh -c "grep -c 'styles.css' /app/shopee-analytics/scripts/sync-scheduler.cjs" 2>&1

Write-Output '### R300-SCHEMA2-END ###'
""".replace("__PROD__", PROD).replace("__DESK__", DESK)


def main():
    device, _ = dc._device_id()
    print(f"[r300-schema2] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device, timeout_ms=300000)
    out = buf.getvalue()
    print(out)
    if "### R300-SCHEMA2-END ###" not in out:
        print("!! marker missing", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
