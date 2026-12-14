#!/usr/bin/env python3
"""Round 300 — 最后取证（只读）：
1) 那 4 个「与 tip 不一致」的容器文件 —— 用绝对路径数 CRLF，证明是换行符伪差异。
2) 复核 app 容器 PID1 启动时刻 vs 最新文件 mtime（进程确实加载了新文件）。
3) 确认生产机无并发部署进程、工作区仍干净。
"""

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
Write-Output '### R300-LAST ###'
Write-Output '--- CRLF_COUNTS_ABS_PATH ---'
$files = @(
 '__P__\shopee-analytics\scripts\bootstrap-brand-portal-principal.cjs',
 '__P__\shopee-analytics\test\ad-link-search.test.cjs',
 '__P__\shopee-analytics\test\brand-portal-principal.test.cjs',
 '__P__\shopee-analytics\test\skill-report-repository.test.cjs',
 '__P__\shopee-analytics\web\styles.css',
 '__P__\shopee-analytics\src\http-router.js'
)
foreach ($f in $files) {
  $bytes = [IO.File]::ReadAllBytes($f)
  $crlf = 0; $bareLf = 0
  for ($i=0; $i -lt $bytes.Length; $i++) {
    if ($bytes[$i] -eq 10) { if ($i -gt 0 -and $bytes[$i-1] -eq 13) { $crlf++ } else { $bareLf++ } }
  }
  $sha = (Get-FileHash -Algorithm SHA256 $f).Hash.ToLower()
  Write-Output ((Split-Path $f -Leaf) + ' size=' + $bytes.Length + ' CRLF=' + $crlf + ' bareLF=' + $bareLf + ' sha=' + $sha.Substring(0,12))
}
Write-Output '--- APP_PID1_VS_MAX_MTIME ---'
$pid1 = (docker exec shopee-analytics-app-1 stat -c '%y' /proc/1 2>&1 | Out-String).Trim()
Write-Output ('APP_PID1=' + $pid1)
docker exec shopee-analytics-app-1 sh -c "ls -la --time-style=full-iso /app/shopee-analytics/web/*.css /app/shopee-analytics/web/*.js /app/shopee-analytics/src/*.js | sort -k6,7 | tail -6" 2>&1
Write-Output '--- CONCURRENT_DEPLOY ---'
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'deploy-analytics-windows|docker build|docker compose' } | Select-Object ProcessId,CreationDate | Format-Table -AutoSize | Out-String
Write-Output '--- PROD_GIT_STATE ---'
Set-Location '__PROD__'
git rev-parse HEAD
git rev-parse --abbrev-ref HEAD
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '--- BACKUPS_LATEST3 ---'
Get-ChildItem '__P__\shopee-analytics\deploy\desktop\runtime\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 3 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '### R300-LAST-END ###'
""".replace("__PROD__", PROD).replace("__P__", P)


def main():
    device, _ = dc._device_id()
    print(f"[r300-last] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device, timeout_ms=300000)
    out = buf.getvalue()
    print(out)
    if "### R300-LAST-END ###" not in out:
        print("!! marker missing", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
