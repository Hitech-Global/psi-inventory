#!/usr/bin/env python3
"""Round 300 — 收尾判定（只读）：
1) oauth 镜像虽旧(12-02)，其 require 闭包 11 文件 sha 是否 == tip？
2) 那 4 个「与 tip 不一致」的容器文件：git 是否标记 skip-worktree/assume-unchanged？
   内容差异到底差在哪（逐字节 diff）？
3) worker 是否对外提供 web（决定 worker/styles.css 落后是否要紧）。
4) DB：tiktok_creator_daily 是否存在 + 表集合平价性。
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
P = PROD.replace("/", "\\")

PS = r"""
$ErrorActionPreference='Continue'
Write-Output '### R300-FINAL ###'
Write-Output '--- LS_FILES_V (skip-worktree/assume-unchanged 标记) ---'
Set-Location '__PROD__'
git ls-files -v -- shopee-analytics/scripts/bootstrap-brand-portal-principal.cjs shopee-analytics/test/ad-link-search.test.cjs shopee-analytics/test/brand-portal-principal.test.cjs shopee-analytics/test/skill-report-repository.test.cjs shopee-analytics/web/styles.css shopee-analytics/src/http-router.js 2>&1
Write-Output '--- DIFF_BLOB_VS_WORKTREE (stat only) ---'
git diff --stat HEAD -- shopee-analytics/scripts/bootstrap-brand-portal-principal.cjs shopee-analytics/test/ad-link-search.test.cjs shopee-analytics/test/brand-portal-principal.test.cjs shopee-analytics/test/skill-report-repository.test.cjs 2>&1
Write-Output '--- DIFF_RAW_HEAD16 (git diff 输出前 40 行) ---'
git diff HEAD -- shopee-analytics/scripts/bootstrap-brand-portal-principal.cjs 2>&1 | Select-Object -First 40
Write-Output '--- OAUTH_CLOSURE_MATCH ---'
$c = @('oauth-server.js','oauth-router.js','oauth-service.js','oauth-state-repository.js','oauth-security.js','token-repository.js','token-crypto.js','pg.js','config.js','auth-client.js','deployment-mode.js')
foreach ($f in $c) {
  $live = ((docker exec shopee-analytics-oauth-1 sha256sum ("/app/shopee-analytics/src/" + $f) 2>&1 | Out-String).Trim() -split ' ')[0]
  $tmp = [IO.Path]::GetTempFileName()
  git show ("HEAD:shopee-analytics/src/" + $f) | Out-File -FilePath $tmp -Encoding utf8NoBOM -ErrorAction SilentlyContinue
  $tip = (Get-FileHash -Algorithm SHA256 $tmp).Hash.ToLower()
  Remove-Item $tmp -ErrorAction SilentlyContinue
  Write-Output ($f + ' live=' + $live.Substring(0,12) + ' tip=' + $tip.Substring(0,12) + ' MATCH=' + ($live -eq $tip))
}
Write-Output '--- OAUTH_PROCESS_CMD ---'
docker exec shopee-analytics-oauth-1 sh -c "cat /proc/1/cmdline | tr '\\0' ' '" 2>&1
Write-Output ''
Write-Output '--- WORKER_PROCESS_CMD ---'
docker exec shopee-analytics-worker-1 sh -c "cat /proc/1/cmdline | tr '\\0' ' '" 2>&1
Write-Output ''
Write-Output '--- WORKER_HTTP_LISTEN ---'
docker exec shopee-analytics-worker-1 sh -c "grep -n 'express\|createServer\|\.listen(' /app/shopee-analytics/scripts/sync-scheduler.cjs | head" 2>&1
Write-Output '--- APP_PROCESS_CMD ---'
docker exec shopee-analytics-app-1 sh -c "cat /proc/1/cmdline | tr '\\0' ' '" 2>&1
Write-Output ''
Write-Output '--- DB_TIKTOK_CREATOR_DAILY ---'
docker exec shopee-analytics-postgres-1 psql -U postgres -d shopee -tAc "select count(*) from information_schema.tables where table_name='tiktok_creator_daily'" 2>&1
Write-Output '--- DB_TIKTOK_COLS ---'
docker exec shopee-analytics-postgres-1 psql -U postgres -d shopee -tAc "select count(*) from information_schema.columns where table_name='tiktok_creator_daily'" 2>&1
Write-Output '--- DB_TIKTOK_ROWS ---'
docker exec shopee-analytics-postgres-1 psql -U postgres -d shopee -tAc "select count(*) from tiktok_creator_daily" 2>&1
Write-Output '--- DB_TABLE_COUNT ---'
docker exec shopee-analytics-postgres-1 psql -U postgres -d shopee -tAc "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'" 2>&1
Write-Output '--- DB_TABLE_LIST ---'
docker exec shopee-analytics-postgres-1 psql -U postgres -d shopee -tAc "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by table_name" 2>&1
Write-Output '### R300-FINAL-END ###'
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[r300-final] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device, timeout_ms=300000)
    out = buf.getvalue()
    print(out)
    if "### R300-FINAL-END ###" not in out:
        print("!! marker missing", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
