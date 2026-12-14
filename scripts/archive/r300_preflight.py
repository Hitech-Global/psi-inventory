#!/usr/bin/env python3
"""Round 300 — 部署前只读预检（DC 通道）。

本轮 tip = 77e5c98（299 轮 tip 191ceee 之后又前进 5 个提交）：
  384d2bf fix(shopee): six faults, three of them mine from earlier today
  b8d5858 style(shopee): one set of tokens instead of eight roundings and ten sizes
  0efffcb fix(shopee): the funnel page was answering 500, and nothing noticed
  dea4232 style(shopee): the cards stop being taller than what is in them
  77e5c98 style(shopee): the notice above the page stops shouting
改动集 13 文件 690+/25-：
  src/http-router.js(+32)、src/shop-bi-repository.js、src/shop-oauth-service.js、
  src/feishu-auth.js、src/livestream-repository.js、web/styles.css(+173/-)、
  web/platform-connections-ui-v1.js、scripts/import-seller-centre.cjs + 6 个测试。
★ web/app.js、web/index.html、web/tiktok-ui-v1.js **零改动** ⇒ 只看那 4 个 web 文件必误判。
★ git diff 191ceee..77e5c98 -- '*.sql' 为空 ⇒ 本轮无 DDL（tiktok_creator_daily 早已应用）。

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
Write-Output '### R300-PREFLIGHT ###'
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
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/shop-bi-repository.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/shop-oauth-service.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/feishu-auth.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/livestream-repository.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/metric-sources.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/query-repository.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/shop-funnel.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/shop-traffic-import.js 2>&1
Write-Output '--- LIVE_SCHEMA_SQL_SHA ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/schema.sql 2>&1
Write-Output '--- WORKTREE_SHAS ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\src\http-router.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\src\shop-bi-repository.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\src\shop-oauth-service.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\src\feishu-auth.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\src\livestream-repository.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\web\styles.css').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\web\platform-connections-ui-v1.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\schema.sql').Hash.ToLower()
Write-Output '--- PS1_SHA ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\deploy\deploy-analytics-windows.ps1').Hash.ToLower()
Write-Output '--- BACKUPS_LATEST5 ---'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- SCHEMA_CONTAINER_HISTORY ---'
docker ps -a --filter ancestor=shopee-analytics-schema --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>$null
Write-Output '--- CONCURRENT_DEPLOY_PROCS ---'
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'deploy-analytics-windows|docker compose.*build|docker build' } | Select-Object ProcessId,CreationDate | Format-Table -AutoSize | Out-String
Write-Output '--- LOCAL_HEALTH ---'
try { (Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content } catch { $_.Exception.Message }
Write-Output '### R300-PREFLIGHT-END ###'
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[preflight300] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R300-PREFLIGHT-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
