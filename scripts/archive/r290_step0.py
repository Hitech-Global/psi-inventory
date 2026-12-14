#!/usr/bin/env python3
"""Round 290 — 第 0 步判定：生产机状态 + 容器级全量对账（双基准）。

★ 为什么要双基准：
  origin tip = f2455ec（真实远端 tip，2026-12-02 23:18）。
  本地 HEAD = f305217，比 tip 多 29 个提交，**未推送到任何 origin 分支**。
  而线上静态资源已与本地 HEAD 一致（app.js e5cf311c）—— 与 289 轮同型：
  生产跑的是「本地已提交、尚未推送」的内容。只拿 origin tip 当基准会误判成需要部署。

★ 为什么必须到容器层看：
  web 静态资源只是入口，src/ 才是真相。285–287 轮都出过
  「线上 app.js 已更新但 oauth 容器仍是旧代码」。

★ 注意 520c65b：
  任务描述里的「远端 tip 520c65b」是过时引用 —— 该提交不在任何分支上
  （git log --all 里查不到，是本地悬空 ref），真实远端 tip 是 f2455ec。

用法：
  python3 scripts/r290_step0.py step0
"""

import base64
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
PROD_ROOT = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
CONTAINERS = ["shopee-analytics-app-1", "shopee-analytics-oauth-1", "shopee-analytics-worker-1"]
INNER = "/app/shopee-analytics"

INNER_SH = (
    "cd " + INNER + " || exit 1\n"
    "find . -type f | LC_ALL=C sort | while IFS= read -r f; do\n"
    "  s=$(sha256sum \"$f\" | cut -d' ' -f1)\n"
    "  printf '%s %s\\n' \"$s\" \"${f#./}\"\n"
    "done\n"
)

WEB_FILES = [
    "app.js",
    "styles.css",
    "tiktok-ui-v1.js",
    "shop-health-ui-v1.js",
    "platform-connections-ui-v1.js",
    "shop-connections-ui-v1.js",
]


def load_dc():
    spec = importlib.util.spec_from_file_location("dc", os.path.join(REPO, "scripts", "dc.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout


def ref_manifest(ref):
    names = sh(
        "git -C %s ls-tree -r --name-only %s -- shopee-analytics" % (REPO, ref)
    ).split()
    manifest = {}
    for name in names:
        if "/deploy/desktop/runtime/" in name or name.endswith(".dump"):
            continue
        sha = sh(
            'git -C %s show "%s:%s" | shasum -a 256 | cut -d" " -f1' % (REPO, ref, name)
        ).strip()
        if sha:
            manifest[name.split("shopee-analytics/", 1)[1]] = sha
    return manifest


def run_dc(dc, command, timeout_ms=180000):
    """dc.run_command 只 print 输出、自己返回 None —— 必须截获 stdout。"""
    buffer = io.StringIO()
    with contextlib.redirect_stdout(buffer):
        dc.run_command(command, shell="powershell", timeout_ms=timeout_ms)
    return buffer.getvalue()


def container_shas(dc, container):
    blob = base64.b64encode(INNER_SH.encode("utf-8")).decode("ascii")
    cmd = 'docker exec {c} sh -c "echo {b} | base64 -d | sh"'.format(c=container, b=blob)
    out = run_dc(dc, cmd, timeout_ms=240000)
    result = {}
    for line in out.splitlines():
        line = line.strip()
        if not line or line.startswith("[") or " " not in line:
            continue
        sha, _, path = line.partition(" ")
        if len(sha) != 64 or not path:
            continue
        result[path] = sha
    return result


def compare(manifest, live):
    matched, diffs, missing, extra = [], [], [], []
    for name, tip_sha in manifest.items():
        if name not in live:
            missing.append(name)
        elif live[name] == tip_sha:
            matched.append(name)
        else:
            diffs.append({"file": name, "ref_sha": tip_sha, "live_sha": live[name]})
    for name in live:
        if name not in manifest:
            extra.append(name)
    return {
        "total_ref": len(manifest),
        "live_count": len(live),
        "match": len(matched),
        "diff": len(diffs),
        "missing": len(missing),
        "extra": len(extra),
        "diffs": diffs[:60],
        "missing_list": missing[:60],
        "extra_list": extra[:60],
    }


def web_online():
    out = {}
    for name in WEB_FILES:
        url = "https://analytics.hitechanalysis.top/%s" % name
        digest = None
        size = 0
        code = None
        for _ in range(5):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "workbuddy"})
                resp = urllib.request.urlopen(req, timeout=45)
                data = resp.read()
                digest = hashlib.sha256(data).hexdigest()
                size = len(data)
                code = resp.getcode()
                break
            except urllib.error.HTTPError as exc:
                code = exc.code
                break
            except Exception:
                continue
        out[name] = {"sha": digest, "bytes": size, "http": code}
    return out


def web_ref(ref):
    out = {}
    for name in WEB_FILES:
        out[name] = sh(
            'git -C %s show "%s:shopee-analytics/web/%s" | shasum -a 256 | cut -d" " -f1'
            % (REPO, ref, name)
        ).strip()
    return out


def endpoints():
    checks = [
        "/connections.html",
        "/connections",
        "/api/shopee-analytics/health",
        "/app.js",
        "/",
        "/login.html",
    ]
    out = {}
    for path in checks:
        code = None
        loc = None
        body = ""
        for _ in range(4):
            try:
                req = urllib.request.Request(
                    "https://analytics.hitechanalysis.top" + path,
                    headers={"User-Agent": "workbuddy"},
                )
                resp = urllib.request.urlopen(req, timeout=45)
                code = resp.getcode()
                loc = resp.headers.get("Location")
                body = resp.read()[:300].decode("utf-8", "replace")
                break
            except urllib.error.HTTPError as exc:
                code = exc.code
                loc = exc.headers.get("Location")
                try:
                    body = exc.read()[:300].decode("utf-8", "replace")
                except Exception:
                    body = ""
                break
            except Exception:
                continue
        out[path] = {"code": code, "location": loc, "body": body[:200]}
    return out


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "step0"
    dc = load_dc()
    result = {"mode": mode, "round": 290}

    result["git_local"] = sh(
        "cd %s && echo HEAD=$(git rev-parse HEAD) && "
        "echo BRANCH=$(git rev-parse --abbrev-ref HEAD) && "
        "echo ORIGIN=$(git rev-parse origin/%s) && "
        "echo AHEAD=$(git rev-list --count origin/%s..HEAD) && "
        "echo '--- tracked changes ---' && git status --porcelain | grep -v '^??' | head -10 && "
        "echo '--- end ---'" % (REPO, BRANCH, BRANCH)
    )

    # 生产机 git / docker / 进程状态
    result["git_prod"] = run_dc(
        dc,
        "cd '{root}'; echo HEAD=$(git rev-parse HEAD); echo TREE=$(git rev-parse HEAD^{{tree}}); "
        "echo BRANCH=$(git rev-parse --abbrev-ref HEAD); echo ORIGIN=$(git rev-parse origin/{br}); "
        "echo '--- status (tracked) ---'; git status --porcelain | Select-String -NotMatch '^\\?\\?'; "
        "echo '--- log ---'; git log -3 --format='%h %ci %s'; "
        "echo '--- images ---'; "
        "docker images --format '{{{{.Repository}}}}:{{{{.Tag}}}} {{{{.CreatedAt}}}}' | Select-Object -First 14; "
        "echo '--- containers ---'; "
        "docker ps --format '{{{{.Names}}}} {{{{.Status}}}} {{{{.Image}}}}'; "
        "echo '--- concurrent deploy procs ---'; "
        "Get-CimInstance Win32_Process | Where-Object {{ $_.CommandLine -match 'deploy-once|deploy-analytics-windows|docker compose' }} | "
        "Select-Object ProcessId,CreationDate | Format-Table -AutoSize | Out-String"
        .format(root=PROD_ROOT, br=BRANCH),
        timeout_ms=200000,
    )

    manifests = {
        "origin_tip": ref_manifest("origin/%s" % BRANCH),
        "local_head": ref_manifest("HEAD"),
    }
    result["manifest_counts"] = {k: len(v) for k, v in manifests.items()}

    containers = {}
    for name in CONTAINERS:
        try:
            live = container_shas(dc, name)
            entry = {"live_count": len(live)}
            for label, mf in manifests.items():
                entry[label] = compare(mf, live)
            containers[name] = entry
        except Exception as exc:
            containers[name] = {"error": str(exc)}
    result["containers"] = containers

    result["web_online"] = web_online()
    result["web_origin_tip"] = web_ref("origin/%s" % BRANCH)
    result["web_local_head"] = web_ref("HEAD")
    result["endpoints"] = endpoints()

    out = os.path.abspath(os.path.join(REPO, "..", "r290_%s_out.json" % mode))
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=2, ensure_ascii=False)
    print(json.dumps(result, indent=2, ensure_ascii=False)[:14000])


if __name__ == "__main__":
    main()
