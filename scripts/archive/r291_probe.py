#!/usr/bin/env python3
"""Round 291 — 只读探测生产机状态（DC 通道）。

查：git HEAD/分支、工作区改动、关键文件 sha256、镜像 CreatedAt、
容器内 web 文件 sha256。不做任何修改。
"""

import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"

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
Write-Output '=== WORKTREE SHA256 ==='
foreach ($f in @(
  'shopee-analytics\web\platform-connections-ui-v1.js',
  'shopee-analytics\web\app.js',
  'shopee-analytics\web\index.html',
  'shopee-analytics\web\styles.css',
  'shopee-analytics\web\tiktok-ui-v1.js',
  'shopee-analytics\web\shop-health-ui-v1.js',
  'shopee-analytics\src\backend-applications.js',
  'shopee-analytics\src\app-capabilities.js',
  'shopee-analytics\src\http-router.js'
)) {
  if (Test-Path $f) {
    $h = (Get-FileHash -Algorithm SHA256 $f).Hash.ToLower()
    Write-Output ("{0}  {1}  {2} bytes" -f $h, $f, (Get-Item $f).Length)
  } else {
    Write-Output ("MISSING  {0}" -f $f)
  }
}
Write-Output '=== DOCKER IMAGES ==='
docker images --format '{{.Repository}}:{{.Tag}}  {{.CreatedAt}}  {{.ID}}' | Select-String -Pattern 'app|oauth|worker|shopee'
Write-Output '=== CONTAINERS ==='
docker ps --format '{{.Names}}  {{.Image}}  {{.Status}}  {{.CreatedAt}}'
Write-Output '=== CONTAINER FILE SHA ==='
foreach ($c in @('app-1','worker-1','oauth-1')) {
  Write-Output ("-- {0} --" -f $c)
  docker exec $c sh -lc "sha256sum /app/web/platform-connections-ui-v1.js /app/web/app.js /app/web/index.html 2>/dev/null" 2>$null | ForEach-Object { Write-Output $_ }
}
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[probe] device={device}", flush=True)
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
