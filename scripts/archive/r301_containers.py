#!/usr/bin/env python3
"""Round 300 — 容器全量对账 + oauth 闭包 + schema 平价性 + 运行时生效（只读）。

★ 为什么必须全量比对而不是抽 15 个文件：
  app/worker 容器由 tip 源码构建，理论上应全等；但 oauth 镜像是 12-02 的旧镜像，
  需要证明「本轮改动的文件不在 oauth 的 require 闭包里」⇒ oauth 不落后。
★ 全量比对用 base64 传内层 shell 脚本，绕开 PowerShell 转义（PS 5.1 会吃 $f / 管道）。
"""

import base64
import contextlib
import io
import json
import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
INNER = "/app/shopee-analytics"
CONTAINERS = ["shopee-analytics-app-1", "shopee-analytics-worker-1", "shopee-analytics-oauth-1"]

INNER_SH = (
    "cd " + INNER + " || exit 1\n"
    "find . -type f | LC_ALL=C sort | while IFS= read -r f; do\n"
    "  s=$(sha256sum \"$f\" | cut -d' ' -f1)\n"
    "  printf '%s %s\\n' \"$s\" \"${f#./}\"\n"
    "done\n"
)


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout


def run_dc(command, timeout_ms=240000):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(command, device=DEV, timeout_ms=timeout_ms)
    return buf.getvalue()


def container_shas(container):
    blob = base64.b64encode(INNER_SH.encode("utf-8")).decode("ascii")
    cmd = 'docker exec {c} sh -c "echo {b} | base64 -d | sh"'.format(c=container, b=blob)
    out = run_dc(cmd, timeout_ms=300000)
    result = {}
    for line in out.splitlines():
        line = line.strip()
        if not line or " " not in line:
            continue
        sha, _, path = line.partition(" ")
        if len(sha) == 64 and path:
            result[path] = sha
    return result, out


def ref_manifest(ref):
    names = sh("git -C %s ls-tree -r --name-only %s -- shopee-analytics" % (REPO, ref)).split()
    mf = {}
    for name in names:
        if "/deploy/desktop/runtime/" in name or name.endswith(".dump"):
            continue
        sha = sh('git -C %s show "%s:%s" | shasum -a 256 | cut -d" " -f1' % (REPO, ref, name)).strip()
        if sha:
            mf[name.split("shopee-analytics/", 1)[1]] = sha
    return mf


def compare(manifest, live):
    matched, diffs, missing, extra = [], [], [], []
    for name, tip_sha in manifest.items():
        if name not in live:
            missing.append(name)
        elif live[name] == tip_sha:
            matched.append(name)
        else:
            diffs.append({"file": name, "tip_sha": tip_sha, "live_sha": live[name]})
    for name in live:
        if name not in manifest:
            extra.append(name)
    return {
        "total_ref": len(manifest), "live_count": len(live),
        "match": len(matched), "diff": len(diffs), "missing": len(missing), "extra": len(extra),
        "diffs": diffs[:50], "missing_list": missing[:50], "extra_list": extra[:50],
    }


def main():
    global DEV
    DEV, _ = dc._device_id()
    print(f"[r301] device={DEV}", flush=True)

    tip = sh("git -C %s rev-parse origin/%s" % (REPO, BRANCH)).strip()
    print(f"[r301] tip={tip}", flush=True)
    manifest = ref_manifest("origin/%s" % BRANCH)

    result = {"tip": tip, "ref_files": len(manifest)}
    containers = {}
    for c in CONTAINERS:
        live, raw = container_shas(c)
        entry = compare(manifest, live)
        entry["raw_len"] = len(raw)
        containers[c] = entry
        print(f"  {c}: match={entry['match']} diff={entry['diff']} "
              f"missing={entry['missing']} extra={entry['extra']}", flush=True)
    result["containers"] = containers

    # oauth require 闭包内的文件 sha（证明 oauth 镜像虽旧但闭包内容与 tip 一致）
    CLOSURE = ["oauth-server.js", "oauth-router.js", "oauth-service.js", "oauth-state-repository.js",
               "oauth-security.js", "token-repository.js", "token-crypto.js", "pg.js", "config.js",
               "auth-client.js", "deployment-mode.js"]
    PS = r"""
$ErrorActionPreference='Continue'
Write-Output '### R300-OAUTH-CLOSURE ###'
$c = @('oauth-server.js','oauth-router.js','oauth-service.js','oauth-state-repository.js','oauth-security.js','token-repository.js','token-crypto.js','pg.js','config.js','auth-client.js','deployment-mode.js')
foreach ($f in $c) {
  $h = (docker exec shopee-analytics-oauth-1 sha256sum ("/app/shopee-analytics/src/" + $f) 2>&1 | Out-String).Trim()
  Write-Output ($f + " => " + $h)
}
Write-Output '--- OAUTH_PID1_START ---'
docker exec shopee-analytics-oauth-1 stat -c '%y' /proc/1 2>&1
Write-Output '--- OAUTH_CLOSURE_MAX_MTIME ---'
docker exec shopee-analytics-oauth-1 sh -c "ls -la --time-style=full-iso /app/shopee-analytics/src/oauth-server.js /app/shopee-analytics/src/oauth-service.js /app/shopee-analytics/src/oauth-router.js" 2>&1
Write-Output '--- APP_PID1_START ---'
docker exec shopee-analytics-app-1 stat -c '%y' /proc/1 2>&1
Write-Output '--- APP_FILE_MTIMES ---'
docker exec shopee-analytics-app-1 sh -c "ls -la --time-style=full-iso /app/shopee-analytics/src/http-router.js /app/shopee-analytics/src/shop-bi-repository.js /app/shopee-analytics/src/shop-oauth-service.js /app/shopee-analytics/src/feishu-auth.js /app/shopee-analytics/web/styles.css" 2>&1
Write-Output '--- WORKER_PID1_START ---'
docker exec shopee-analytics-worker-1 stat -c '%y' /proc/1 2>&1
Write-Output '--- WORKER_FILE_MTIMES ---'
docker exec shopee-analytics-worker-1 sh -c "ls -la --time-style=full-iso /app/shopee-analytics/src/http-router.js /app/shopee-analytics/src/shop-bi-repository.js /app/shopee-analytics/src/shop-oauth-service.js /app/shopee-analytics/src/livestream-repository.js /app/shopee-analytics/web/styles.css" 2>&1
Write-Output '--- ROUTE_GREP_COUNTS ---'
docker exec shopee-analytics-app-1 sh -c "grep -c \"router.get\" /app/shopee-analytics/src/http-router.js" 2>&1
docker exec shopee-analytics-app-1 sh -c "grep -n \"tiktok-creator-daily\\|tiktokCreatorDaily\\|creator-daily\" /app/shopee-analytics/src/http-router.js | head -20" 2>&1
Write-Output '### R300-OAUTH-CLOSURE-END ###'
""".replace("__C__", ",".join("'%s'" % x for x in CLOSURE))
    closure_out = run_dc(PS, timeout_ms=240000)
    print(closure_out)
    result["closure_out"] = closure_out

    out = os.path.abspath(os.path.join(REPO, "..", "r301_containers_out.json"))
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=2, ensure_ascii=False)
    print(f"[r301] written {out}", flush=True)


if __name__ == "__main__":
    main()
