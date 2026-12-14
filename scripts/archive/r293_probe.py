#!/usr/bin/env python3
"""Round 293 — 只读探测生产机状态（DC 通道）。

查：git HEAD/分支/工作区已跟踪改动、容器镜像与容器创建时间、
容器内运行时文件 sha256（web/ 与 src/）、备份目录最新几份。
不做任何修改。
"""

import contextlib
import io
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
Write-Output '=== TRACKED CHANGE COUNT ==='
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '=== DOCKER IMAGES ==='
docker images --format '{{.Repository}}:{{.Tag}}  {{.CreatedAt}}  {{.ID}}' 2>$null | Select-String -Pattern 'app|oauth|worker|shopee'
Write-Output '=== CONTAINERS ==='
docker ps --format '{{.Names}}  {{.Image}}  {{.Status}}  {{.CreatedAt}}' 2>$null
Write-Output '=== CONTAINER PATH PROBE (app) ==='
docker exec shopee-analytics-app-1 sh -lc "ls -d /app/shopee-analytics/web /app/web 2>/dev/null; echo ---; ls /app 2>/dev/null" 2>$null
Write-Output '=== APP CONTAINER SHA ==='
docker exec shopee-analytics-app-1 sh -lc "sha256sum /app/shopee-analytics/web/app.js /app/shopee-analytics/web/index.html /app/shopee-analytics/web/styles.css /app/shopee-analytics/web/tiktok-ui-v1.js /app/shopee-analytics/web/platform-connections-ui-v1.js /app/shopee-analytics/web/shop-health-ui-v1.js /app/shopee-analytics/web/funnel-ui-v1.js /app/shopee-analytics/src/http-router.js /app/shopee-analytics/src/app-oauth-service.js /app/shopee-analytics/src/shop-health-repository.js 2>&1" 2>$null
Write-Output '=== WORKER CONTAINER SHA ==='
docker exec shopee-analytics-worker-1 sh -lc "sha256sum /app/shopee-analytics/web/app.js /app/shopee-analytics/web/styles.css /app/shopee-analytics/src/http-router.js /app/shopee-analytics/src/shop-health-repository.js 2>&1" 2>$null
Write-Output '=== OAUTH CONTAINER SHA ==='
docker exec shopee-analytics-oauth-1 sh -lc "sha256sum /app/shopee-analytics/src/oauth-server.js /app/shopee-analytics/src/http-router.js /app/shopee-analytics/src/app-oauth-service.js 2>&1" 2>$null
Write-Output '=== BACKUPS (latest 5) ==='
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '=== BACKUP COUNT/TOTAL ==='
$b = Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue
Write-Output ("count={0} totalBytes={1}" -f $b.Count, ($b | Measure-Object Length -Sum).Sum)
Write-Output '=== D DRIVE FREE ==='
(Get-PSDrive D).Free
Write-Output '=== PS1 SHA ==='
(Get-FileHash -Algorithm SHA256 'shopee-analytics\deploy\deploy-analytics-windows.ps1').Hash.ToLower()
Write-Output '=== RECENT RUNTIME LOGS ==='
Get-ChildItem '__RT__' -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 12 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[probe293] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    print(buf.getvalue())


if __name__ == "__main__":
    main()
