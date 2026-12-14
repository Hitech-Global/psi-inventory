#!/usr/bin/env python3
"""Round 301 — 部署前只读预检（DC 通道）。

本轮 tip = 02e8b84（300 轮 tip 77e5c98 之后又前进 1 个提交）：
  02e8b84 feat(shopee): a reviewer with no credentials gets a page, not a password prompt
改动集 4 文件 330+/1-：
  src/reviewer-auth.js(+39/-)、src/standalone-server.js(+8)、
  test/reviewer-sees-a-page.test.cjs(+114)、web/about.html(+170, 新文件)
★ web/app.js、web/index.html、web/styles.css、web/tiktok-ui-v1.js **零改动**
  ⇒ 只比任务书点名的 4 个 web 文件必误判（本轮真正变的是 src/ + 新增 about.html）。
★ git diff 77e5c98..02e8b84 -- '*.sql' 为空 ⇒ 本轮零 DDL。
★ 新增 web/about.html ⇒ 线上当前必然没有这个文件，可作为「未部署」的判据。

查：生产机 git HEAD/分支/已跟踪改动/reflog、容器与镜像创建时刻、容器内
src/reviewer-auth.js + src/standalone-server.js + web/about.html 是否存在及 sha、
schema.sql 的 sha、备份目录现状、PS1 sha256、health。纯只读，不做任何修改。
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
Write-Output '### R301-PREFLIGHT ###'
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
Write-Output '--- LIVE_CHANGED_SHAS ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/reviewer-auth.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/standalone-server.js 2>&1
Write-Output '--- LIVE_ABOUT_HTML ---'
docker exec shopee-analytics-app-1 ls -la /app/shopee-analytics/web/about.html 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/about.html 2>&1
Write-Output '--- LIVE_BASELINE_SHAS ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/app.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/index.html 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/styles.css 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/tiktok-ui-v1.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/schema.sql 2>&1
Write-Output '--- WORKTREE_SHAS ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\src\reviewer-auth.js').Hash.ToLower()
(Get-FileHash -Algorithm SHA256 'shopee-analytics\src\standalone-server.js').Hash.ToLower()
Write-Output '--- WORKTREE_ABOUT_EXISTS ---'
Test-Path 'shopee-analytics\web\about.html'
Write-Output '--- PS1_SHA ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\deploy\deploy-analytics-windows.ps1').Hash.ToLower()
Write-Output '--- BACKUPS_LATEST5 ---'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- CONCURRENT_DEPLOY_PROCS ---'
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'deploy-analytics-windows|docker compose.*build|docker build' } | Select-Object ProcessId,CreationDate | Format-Table -AutoSize | Out-String
Write-Output '--- LOCAL_HEALTH ---'
try { (Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content } catch { $_.Exception.Message }
Write-Output '### R301-PREFLIGHT-END ###'
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[preflight301] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R301-PREFLIGHT-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
