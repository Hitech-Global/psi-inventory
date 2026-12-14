#!/usr/bin/env python3
"""Round 303 — 独立验证（DC 通道，只读）。

目的：不只信 ps1 / deploy/status 的结论，直接看：
  1) 生产机 git HEAD / 分支 / 已跟踪改动（是否有并发 actor 的本地改动）
  2) 运行容器内关键文件 sha256 vs tip（app / worker / oauth）
  3) 容器内 schema*.sql + apply-schema.cjs sha256 vs tip（判定 ps1 门禁是否必然通过）
  4) DB 实时读数：tiktok_creator_daily 是否存在、列数、行数
  5) 容器启动时刻（判断运行容器是否确实对应 tip）
  6) 备份目录现状
纯只读，不执行任何 DDL、不 pull、不 build。
"""

import base64
import contextlib
import io
import os
import subprocess
import sys

REPO = "/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
RT = PROD + r"\shopee-analytics\deploy\desktop\runtime"
BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
INNER = "/app/shopee-analytics"

SHARD_STATE = r"""
$ErrorActionPreference='Continue'
try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch { }
Set-Location '__PROD__'
Write-Output '### S1-STATE ###'
Write-Output '--- HEAD ---'; git rev-parse HEAD
Write-Output '--- BRANCH ---'; git rev-parse --abbrev-ref HEAD
Write-Output '--- ORIGIN_REF ---'; git rev-parse origin/__BR__
Write-Output '--- TRACKED_DIRTY ---'
git status --porcelain | Where-Object { $_ -notmatch '^\?\?' }
Write-Output '--- TRACKED_COUNT ---'
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '--- CONTAINERS ---'
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.CreatedAt}}' 2>&1 | Out-String
Write-Output '--- IMAGES ---'
docker images --format '{{.Repository}}:{{.Tag}} | {{.CreatedAt}}' 2>&1 | Select-String -Pattern 'shopee' | Out-String
Write-Output '--- PS1_SHA ---'
(Get-FileHash -Algorithm SHA256 'shopee-analytics\deploy\deploy-analytics-windows.ps1').Hash.ToLower()
Write-Output '### S1-END ###'
"""

# 容器内全量 sha（base64 传脚本，避开 PowerShell 转义）
INNER_SH = (
    "cd " + INNER + " || exit 1\n"
    "find . -type f -not -path './deploy/desktop/runtime/*' | LC_ALL=C sort | while IFS= read -r f; do\n"
    "  s=$(sha256sum \"$f\" 2>/dev/null | cut -d' ' -f1)\n"
    "  [ -n \"$s\" ] && printf '%s %s\\n' \"$s\" \"${f#./}\"\n"
    "done\n"
)

SHARD_SHAS = r"""
Write-Output '### S2-SHAS ###'
Write-Output '--- APP_PID1_TIME ---'
docker exec shopee-analytics-app-1 stat -c '%y' /proc/1 2>&1 | Out-String
Write-Output '--- APP_NEWEST_WEB ---'
docker exec shopee-analytics-app-1 ls -la --time-style=full-iso /app/shopee-analytics/web/app.js /app/shopee-analytics/src/http-router.js 2>&1 | Out-String
Write-Output '--- SCHEMA_FILES_IN_APP ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/schema.sql /app/shopee-analytics/scripts/apply-schema.cjs 2>&1 | Out-String
Write-Output '### S2-END ###'
"""

SHARD_SCHEMA = r"""
$ErrorActionPreference='Continue'
try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch { }
Set-Location '__PROD__'
$envFile = '__RT__\.env'
Write-Output '### S3-SCHEMA ###'
$U=''; $D=''
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) {
    if ($line -match '^\s*POSTGRES_USER\s*=\s*(.+)\s*$') { $U = $Matches[1].Trim('"') }
    if ($line -match '^\s*POSTGRES_DB\s*=\s*(.+)\s*$')   { $D = $Matches[1].Trim('"') }
  }
}
Write-Output ('--- PGUSER=' + $U + ' PGDATABASE=' + $D + ' ---')
$q = { param($sql) & docker compose --env-file $envFile -f '__PROD__\shopee-analytics\deploy\desktop\docker-compose.yml' exec -T postgres psql -U $U -d $D -tAc $sql 2>&1 | Out-String }
Write-Output '--- TIKTOK_CREATOR_DAILY_EXISTS ---'
& $q "select count(*) from information_schema.tables where table_schema='public' and table_name='tiktok_creator_daily'"
Write-Output '--- TIKTOK_CREATOR_DAILY_COLS ---'
& $q "select count(*) from information_schema.columns where table_schema='public' and table_name='tiktok_creator_daily'"
Write-Output '--- TIKTOK_CREATOR_DAILY_ROWS ---'
& $q "select count(*) from tiktok_creator_daily"
Write-Output '--- PUBLIC_TABLE_COUNT ---'
& $q "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'"
Write-Output '--- LOCAL_HEALTH ---'
try { (Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 15).Content } catch { $_.Exception.Message }
Write-Output '### S3-END ###'
"""

SHARD_BACKUP = r"""
Write-Output '### S4-BACKUP ###'
Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 5 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output '--- SCHEMA_CONTAINERS ---'
docker ps -a --filter ancestor=shopee-analytics-schema --format '{{.Names}} | {{.Status}} | {{.CreatedAt}}' 2>&1 | Out-String
Write-Output '--- CONCURRENT_DEPLOY_PROCS ---'
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'deploy-analytics-windows|docker compose.*build|docker build' } | Select-Object ProcessId,CreationDate | Format-Table -AutoSize | Out-String
Write-Output '### S4-END ###'
"""


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout


def run_dc(device, ps, timeout_ms=200000):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(ps, device=device, timeout_ms=timeout_ms)
    return buf.getvalue()


def container_shas(device, container):
    blob = base64.b64encode(INNER_SH.encode()).decode()
    cmd = 'docker exec {c} sh -c "echo {b} | base64 -d | sh"'.format(c=container, b=blob)
    out = run_dc(device, cmd, timeout_ms=300000)
    res = {}
    for line in out.splitlines():
        line = line.strip()
        if not line or line.startswith("[") or " " not in line:
            continue
        sha, _, path = line.partition(" ")
        if len(sha) == 64 and path:
            res[path] = sha
    return res, out


def ref_manifest(ref):
    names = sh("git -C %s ls-tree -r --name-only %s -- shopee-analytics" % (REPO, ref)).split()
    mf = {}
    for n in names:
        if "/deploy/desktop/runtime/" in n or n.endswith(".dump"):
            continue
        s = sh('git -C %s show "%s:%s" | shasum -a 256 | cut -d" " -f1' % (REPO, ref, n)).strip()
        if s:
            mf[n.split("shopee-analytics/", 1)[1]] = s
    return mf


def main():
    device, _ = dc._device_id()
    print("[r303] device=%s" % device, flush=True)
    tip = sh("git -C %s rev-parse origin/%s" % (REPO, BRANCH)).strip()
    print("[r303] tip=%s" % tip, flush=True)
    mf = ref_manifest("origin/%s" % BRANCH)

    for label, ps in [("state", SHARD_STATE), ("shas", SHARD_SHAS),
                      ("schema", SHARD_SCHEMA), ("backup", SHARD_BACKUP)]:
        body = ps.replace("__PROD__", PROD).replace("__RT__", RT).replace("__BR__", BRANCH)
        out = run_dc(device, body)
        print("\n########## %s ##########" % label, flush=True)
        print(out, flush=True)

    # 容器内全量对账
    for c in ["shopee-analytics-app-1", "shopee-analytics-worker-1", "shopee-analytics-oauth-1"]:
        live, raw = container_shas(device, c)
        if not live:
            print("\n### %s: 无结果 ###" % c, flush=True)
            print(raw[:800], flush=True)
            continue
        diffs = []
        for name, tip_sha in mf.items():
            if name in live and live[name] != tip_sha:
                diffs.append((name, tip_sha[:12], live[name][:12]))
        missing = [n for n in mf if n not in live]
        print("\n### %s: live_files=%d tip_files=%d diff=%d missing=%d" % (
            c, len(live), len(mf), len(diffs), len(missing)), flush=True)
        for d in diffs[:25]:
            print("   DIFF %-55s tip=%s live=%s" % d, flush=True)
        if missing[:15]:
            print("   MISSING(sample): %s" % missing[:15], flush=True)


if __name__ == "__main__":
    main()
