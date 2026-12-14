#!/usr/bin/env python3
"""Round 299 — 部署前只读预检（DC 通道）。

本轮 tip = 191ceee（比 298 轮的 46da2953 前进 8 个提交），
改动集 = src/http-router.js(+86)、src/backend-applications.js(+86)、
web/platform-connections-ui-v1.js(+318/-)、web/styles.css(+34/-) + 5 个测试。
**web/app.js、web/index.html、web/tiktok-ui-v1.js 零改动** ⇒ 只看 4 个 web 文件会误判，
必须同时比对容器内 src 文件 sha256 + schema.sql。

查：生产机 git HEAD/分支/已跟踪改动/reflog、容器与镜像创建时刻、容器内 web+src 文件
sha256、schema.sql 的 sha、备份目录现状、PS1 sha256、health。纯只读，不做任何修改。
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
Write-Output '### R299-PREFLIGHT ###'
Write-Output '--- HEAD ---'
git log --oneline -3
Write-Output '--- HEAD_FULL ---'
git rev-parse HEAD
Write-Output '--- BRANCH ---'
git rev-parse --abbrev-ref HEAD
Write-Output '--- TRACKED_LIST ---'
git status --porcelain | Where-Object { $_ -notmatch '^\?\?' }
Write-Output '--- TRACKED_COUNT ---'
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '--- REFLOG ---'
git reflog --date=iso -8 2>&1
Write-Output '--- CONTAINERS ---'
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.CreatedAt}}' 2>$null
Write-Output '--- IMAGES ---'
docker images --format '{{.Repository}}:{{.Tag}} | {{.CreatedAt}}' 2>$null | Select-String -Pattern 'shopee'
Write-Output '--- LIVE_WEB_SHAS ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/app.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/index.html 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/styles.css 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/tiktok-ui-v1.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/platform-connections-ui-v1.js 2>&1
Write-Output '--- LIVE_SRC_SHAS ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/http-router.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/backend-applications.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/metric-sources.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/query-repository.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/shop-bi-repository.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/shop-funnel.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/shop-traffic-import.js 2>&1
Write-Output '--- LIVE_SCHEMA_SQL_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/schema.sql 2>&1
Write-Output '--- WORKTREE_SRC_SHAS ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\src\http-router.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\src\backend-applications.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\web\platform-connections-ui-v1.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\web\styles.css').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\schema.sql').Hash.ToLower()
Write-Output '--- PS1_SHA ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\deploy\deploy-analytics-windows.ps1').Hash.ToLower()
Write-Output '--- BACKUPS_LATEST5 ---'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- SCHEMA_CONTAINER_HISTORY ---'
docker ps -a --filter ancestor=shopee-analytics-schema --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>$null
Write-Output '--- LOCAL_HEALTH ---'
(Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content
Write-Output '### R299-PREFLIGHT-END ###'
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[preflight299] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R299-PREFLIGHT-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
