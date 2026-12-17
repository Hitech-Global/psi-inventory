#!/usr/bin/env python3
"""Round 292 — 只读探测生产机状态（DC 通道）。

查：git HEAD/分支、工作区已跟踪改动、容器镜像与容器创建时间、
容器内运行时文件 sha256（web/ 与 src/）、备份目录最新几份。
不做任何修改。
"""

import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
RT = PROD + r"\shopee-analytics\deploy\desktop\runtime"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__PROD__'
Write-Output '=== GIT HEAD ==='
git log --oneline -3
Write-Output '=== BRANCH ==='
git rev-parse --abbrev-ref HEAD
Write-Output '=== STATUS (tracked only) ==='
git status --porcelain | Where-Object { $_ -notmatch '^\?\?' }
Write-Output '=== STATUS COUNT (tracked) ==='
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '=== WORKTREE SHA256 (src) ==='
foreach ($f in @(
  'shopee-analytics\src\http-router.js',
  'shopee-analytics\src\metric-sources.js',
  'shopee-analytics\src\query-repository.js',
  'shopee-analytics\src\shop-bi-repository.js',
  'shopee-analytics\src\shop-profile-repository.js',
  'shopee-analytics\src\backend-applications.js',
  'shopee-analytics\src\shop-funnel.js',
  'shopee-analytics\web\app.js',
  'shopee-analytics\web\index.html',
  'shopee-analytics\web\styles.css',
  'shopee-analytics\web\tiktok-ui-v1.js',
  'shopee-analytics\deploy\deploy-analytics-windows.ps1'
)) {
  if (Test-Path $f) {
    $h = (Get-FileHash -Algorithm SHA256 $f).Hash.ToLower()
    Write-Output ("{0}  {1}  {2} bytes" -f $h, $f, (Get-Item $f).Length)
  } else {
    Write-Output ("MISSING  {0}" -f $f)
  }
}
Write-Output '=== DOCKER IMAGES ==='
docker images --format '{{.Repository}}:{{.Tag}}  {{.CreatedAt}}  {{.ID}}' 2>$null | Select-String -Pattern 'app|oauth|worker|shopee'
Write-Output '=== CONTAINERS ==='
docker ps --format '{{.Names}}  {{.Image}}  {{.Status}}  {{.CreatedAt}}' 2>$null
Write-Output '=== CONTAINER FILE SHA (app-1) ==='
docker exec app-1 sh -lc "sha256sum /app/src/http-router.js /app/src/metric-sources.js /app/src/query-repository.js /app/src/shop-bi-repository.js /app/src/shop-profile-repository.js /app/src/backend-applications.js /app/src/shop-funnel.js /app/web/app.js /app/web/styles.css /app/web/tiktok-ui-v1.js 2>/dev/null" 2>$null
Write-Output '=== CONTAINER FILE SHA (worker-1) ==='
docker exec worker-1 sh -lc "sha256sum /app/src/http-router.js /app/src/metric-sources.js /app/src/query-repository.js /app/src/shop-bi-repository.js /app/src/shop-profile-repository.js /app/src/backend-applications.js /app/src/shop-funnel.js /app/web/app.js /app/web/styles.css 2>/dev/null" 2>$null
Write-Output '=== BACKUPS (latest 5) ==='
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '=== BACKUP COUNT/TOTAL ==='
$b = Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue
Write-Output ("count={0} totalBytes={1}" -f $b.Count, ($b | Measure-Object Length -Sum).Sum)
Write-Output '=== D DRIVE FREE ==='
(Get-PSDrive D).Free
Write-Output '=== RECENT RUNTIME LOGS ==='
Get-ChildItem '__RT__' -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 12 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[probe292] device={device}", flush=True)
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
