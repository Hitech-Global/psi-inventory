#!/usr/bin/env python3
"""Round 302 — 部署前只读预检（DC 通道）。

本轮 tip = 90bd888（300 轮 77e5c98 → 301 轮 02e8b84 → 90bd888）：
  02e8b84 feat: reviewer with no credentials gets a page, not a password prompt
  7ff9ec7 feat: review access by a link that works once, not by a password
  83bbdb6 fix: the review password route is shut, the link is the way in
  b67198a style: the pages that were left out now match the rest
  83e2d35 fix: the sidebar was half in Chinese while the page was in English
  94a6508 feat: the diagnosis table stops asking to be dragged sideways
  90bd888 fix: the header and the row can no longer drift apart
改动集（77e5c98..90bd888）：20 文件 1224+/63-，含 **新 DDL**：
  shopee-analytics/schema-review-grants.sql（新增，CREATE TABLE shopee_review_grants）
  shopee-analytics/scripts/apply-schema.cjs（+1，把新 sql 加进 SCHEMA_FILES）
⇒ 必须跑 ps1（会应用 schema），不能只重建镜像。

公网已拉：app.js / styles.css / tiktok-ui-v1.js / platform-connections-ui-v1.js / about.html
  5 个资源 sha256 与 tip 全部一致 ⇒ **公网静态资源已是 tip 版本**。
  ⇒ 重点转向：容器内 src/ 是否 tip、schema 是否已应用、生产机 HEAD 是否 tip。

查：生产机 git HEAD/分支/已跟踪改动/reflog、容器与镜像创建时刻、
容器内关键文件 sha（web + src + schema）、worktree sha、
备份目录现状、PS1 sha256、health、并发部署进程。纯只读。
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
try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch { }
Set-Location '__PROD__'
Write-Output '### R302-PREFLIGHT ###'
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
docker images --format '{{.Repository}}:{{.Tag}} | {{.CreatedAt}}' 2>&1 | Select-String -Pattern 'shopee'
Write-Output '--- LIVE_WEB_SHAS ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/app.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/index.html 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/styles.css 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/tiktok-ui-v1.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/platform-connections-ui-v1.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/about.html 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/i18n-v1.js 2>&1
Write-Output '--- LIVE_SRC_SHAS ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/http-router.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/backend-applications.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/reviewer-auth.js 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/standalone-server.js 2>&1
Write-Output '--- LIVE_SCHEMA_FILES ---'
docker exec shopee-analytics-app-1 ls -la /app/shopee-analytics/schema-review-grants.sql 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/schema-review-grants.sql 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/schema.sql 2>&1
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/scripts/apply-schema.cjs 2>&1
Write-Output '--- WORKTREE_EXIST ---'
Test-Path 'shopee-analytics\web\about.html'
Test-Path 'shopee-analytics\schema-review-grants.sql'
Write-Output '--- PS1_SHA ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\deploy\deploy-analytics-windows.ps1').Hash.ToLower()
Write-Output '--- BACKUPS_LATEST5 ---'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- CONCURRENT_DEPLOY_PROCS ---'
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'deploy-analytics-windows|docker compose.*build|docker build' } | Select-Object ProcessId,CreationDate | Format-Table -AutoSize | Out-String
Write-Output '--- LOCAL_HEALTH ---'
try { (Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content } catch { $_.Exception.Message }
Write-Output '### R302-PREFLIGHT-END ###'
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[preflight302] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R302-PREFLIGHT-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
