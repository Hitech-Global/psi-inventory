#!/usr/bin/env python3
"""Round 300 — 异常定位（只读）：
1) app 容器里 4 个与 tip 不一致的文件 —— 是换行符/构建上下文差异，还是真内容差异？
2) oauth 镜像虽旧（12-02），但其 require 闭包 11 文件是否与 tip 一致？
3) worker 容器只差 web/styles.css（dea4232 版）—— 是否影响对外服务？
4) DB 里 tiktok_creator_daily 是否存在、表集合平价性。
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

# 内层 bash：比较 worktree 文件与 git blob 的 sha，并打印前 200 字节的 hex
INNER = (
    "cd '/app/shopee-analytics' || exit 1\n"
    "for f in scripts/bootstrap-brand-portal-principal.cjs test/ad-link-search.test.cjs "
    "test/brand-portal-principal.test.cjs test/skill-report-repository.test.cjs; do\n"
    "  echo \"FILE=$f\"\n"
    "  sha256sum \"$f\"\n"
    "  echo -n 'HEAD16='; head -c 16 \"$f\" | od -An -tx1 | tr -d ' \\n'; echo\n"
    "  echo -n 'SIZE='; wc -c < \"$f\"\n"
    "done\n"
)

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__PROD__'
Write-Output '### R300-ANOMALY ###'
Write-Output '--- GIT_CONFIG_AUTOCRLF ---'
git config --get core.autocrlf
git config --get core.eol
git config --get core.safecrlf
Write-Output '--- WORKTREE_SHA_VS_HEAD_BLOB ---'
$files = @(
 'shopee-analytics\scripts\bootstrap-brand-portal-principal.cjs',
 'shopee-analytics\test\ad-link-search.test.cjs',
 'shopee-analytics\test\brand-portal-principal.test.cjs',
 'shopee-analytics\test\skill-report-repository.test.cjs',
 'shopee-analytics\web\styles.css',
 'shopee-analytics\src\http-router.js'
)
foreach ($f in $files) {
  $wt = (Get-FileHash -Algorithm SHA256 $f).Hash.ToLower()
  $tmp = [IO.Path]::GetTempFileName()
  git show ("HEAD:shopee-analytics/" + ($f -replace '\\','/' -replace '^shopee-analytics/','')) 2>$null | Out-Null
  Write-Output ($f + " WORKTREE_SHA=" + $wt + " SIZE=" + (Get-Item $f).Length)
}
Write-Output '--- WORKTREE_HEAD16_HEX ---'
foreach ($f in $files) {
  $b = [IO.File]::ReadAllBytes($f)[0..15]
  Write-Output ($f + ' => ' + (($b | ForEach-Object { $_.ToString('x2') }) -join ''))
}
Write-Output '--- WORKTREE_CRLF_COUNT ---'
foreach ($f in $files) {
  $txt = [IO.File]::ReadAllText($f)
  $crlf = ([regex]::Matches($txt, "`r`n")).Count
  $lf = ([regex]::Matches($txt, "(?<!`r)`n")).Count
  Write-Output ($f + ' CRLF=' + $crlf + ' bareLF=' + $lf)
}
Write-Output '--- OAUTH_CLOSURE_VS_TIP_SHA ---'
$c = @('oauth-server.js','oauth-router.js','oauth-service.js','oauth-state-repository.js','oauth-security.js','token-repository.js','token-crypto.js','pg.js','config.js','auth-client.js','deployment-mode.js')
foreach ($f in $c) {
  $live = (docker exec shopee-analytics-oauth-1 sha256sum ("/app/shopee-analytics/src/" + $f) 2>&1 | Out-String).Trim().Split(' ')[0]
  $tmp = [IO.Path]::GetTempFileName()
  cmd /c ("git show HEAD:shopee-analytics/src/" + $f + " > " + $tmp) 2>$null | Out-Null
  $tip = (Get-FileHash -Algorithm SHA256 $tmp).Hash.ToLower()
  Remove-Item $tmp -ErrorAction SilentlyContinue
  Write-Output ($f + ' live=' + $live + ' tip=' + $tip + ' MATCH=' + ($live -eq $tip))
}
Write-Output '--- WORKER_WEB_SERVES_HTML ---'
docker exec shopee-analytics-worker-1 sh -c "grep -rn 'express()\|createServer\|listen(' /app/shopee-analytics/scripts/sync-scheduler.cjs | head -10" 2>&1
Write-Output '--- PS1_STEP_SUMMARY ---'
Select-String -Path 'shopee-analytics\deploy\deploy-analytics-windows.ps1' -Pattern 'Write-Host|Write-Output' | Select-Object -First 60 | ForEach-Object { $_.Line.Trim() }
Write-Output '### R300-ANOMALY-END ###'
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[r300-anomaly] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device, timeout_ms=300000)
    out = buf.getvalue()
    print(out)
    if "### R300-ANOMALY-END ###" not in out:
        print("!! marker missing", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
