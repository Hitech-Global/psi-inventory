#!/usr/bin/env python3
"""Round 289 — 第 0 步 / 第 4 步：容器级全量对账（双基准）。

★ 为什么不能只看线上 web 资源 sha：
  285/286/287 三轮都出现过「线上 app.js / styles.css 已与 tip 一致，
  但 oauth 容器仍停在旧版本」——compose 只重建了落后的那个容器。
  web 只是入口，src/ 才是真相。判别器固定取 src/ 里的 sha。

★ 本轮为什么是双基准：
  origin tip = f2455ec，但线上 web 资源 sha 已与**本地 HEAD**(0cfd26a) 一致、
  与 origin tip 不一致 ⇒ 生产可能已经跑在「本地已提交、尚未推送」的内容上。
  所以要同时对账 origin tip 与本地 HEAD，才能回答「生产是否已含最新内容」。

★ 为什么用 base64 传内层 shell 脚本：
  PowerShell 会吃掉 $f / $d 这类变量和管道，直接拼命令必然出错。
  把脚本 base64 编码后在容器里解码执行，绕开所有转义问题。

用法：
  python3 scripts/r289_step0.py step0    # 判定是否需要部署
  python3 scripts/r289_step0.py verify   # 部署后独立复核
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
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
PROD_ROOT = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
CONTAINERS = ["shopee-analytics-app-1", "shopee-analytics-oauth-1", "shopee-analytics-worker-1"]
INNER = "/app/shopee-analytics"

# 内层 shell：遍历容器内代码目录，算每个文件的 sha256
INNER_SH = (
    "cd " + INNER + " || exit 1\n"
    "find . -type f | LC_ALL=C sort | while IFS= read -r f; do\n"
    "  s=$(sha256sum \"$f\" | cut -d' ' -f1)\n"
    "  printf '%s %s\\n' \"$s\" \"${f#./}\"\n"
    "done\n"
)


def load_dc():
    spec = importlib.util.spec_from_file_location("dc", os.path.join(REPO, "scripts", "dc.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout


def ref_manifest(ref):
    """某个 ref 里 shopee-analytics 下每个文件的 sha256（按 blob 内容算）。"""
    names = sh(
        "git -C %s ls-tree -r --name-only %s -- shopee-analytics" % (REPO, ref)
    ).split()
    manifest = {}
    for name in names:
        # dockerignore 排除 runtime 目录与 *.dump
        if "/deploy/desktop/runtime/" in name or name.endswith(".dump"):
            continue
        sha = sh(
            'git -C %s show "%s:%s" | shasum -a 256 | cut -d" " -f1' % (REPO, ref, name)
        ).strip()
        if sha:
            manifest[name.split("shopee-analytics/", 1)[1]] = sha
    return manifest


def run_dc(dc, command, timeout_ms=180000):
    """dc.run_command 只把输出 print 出来、自己返回 None —— 这里截获 stdout。"""
    buffer = io.StringIO()
    with contextlib.redirect_stdout(buffer):
        dc.run_command(command, shell="powershell", timeout_ms=timeout_ms)
    return buffer.getvalue()


def container_shas(dc, container):
    """在容器里对每个文件算 sha256（base64 传脚本，避开 PowerShell 转义）。"""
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
            diffs.append({"file": name, "tip_sha": tip_sha, "live_sha": live[name]})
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
        "diffs": diffs[:40],
        "missing_list": missing[:40],
        "extra_list": extra[:40],
    }


WEB_FILES = ["app.js", "styles.css", "tiktok-ui-v1.js", "shop-health-ui-v1.js", "platform-connections-ui-v1.js"]


def web_online():
    """线上静态资源 sha（经 Cloudflare Tunnel 直连，偶发超时需重试）。"""
    out = {}
    for name in WEB_FILES:
        url = "https://analytics.hitechanalysis.top/%s" % name
        digest = None
        size = 0
        for _ in range(5):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "workbuddy"})
                data = urllib.request.urlopen(req, timeout=45).read()
                digest = hashlib.sha256(data).hexdigest()
                size = len(data)
                break
            except Exception:
                continue
        out[name] = {"sha": digest, "bytes": size}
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
    """关键端点状态码（匿名裸 curl）。"""
    checks = [
        ("/connections.html", 200),
        ("/connections", 302),
        ("/api/shopee-analytics/health", 200),
        ("/app.js", 200),
        ("/", 302),
        ("/login.html", 200),
    ]
    out = {}
    for path, _ in checks:
        code = None
        loc = None
        body = None
        for _ in range(4):
            try:
                req = urllib.request.Request(
                    "https://analytics.hitechanalysis.top" + path,
                    headers={"User-Agent": "workbuddy"},
                )
                resp = urllib.request.urlopen(req, timeout=45)
                code = resp.getcode()
                loc = resp.headers.get("Location")
                body = resp.read()[:400].decode("utf-8", "replace")
                break
            except urllib.error.HTTPError as exc:
                code = exc.code
                loc = exc.headers.get("Location")
                try:
                    body = exc.read()[:400].decode("utf-8", "replace")
                except Exception:
                    body = ""
                break
            except Exception:
                continue
        out[path] = {"code": code, "location": loc, "body": (body or "")[:200]}
    return out


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "step0"
    dc = load_dc()
    result = {"mode": mode}

    result["git_local"] = sh(
        "cd %s && echo HEAD=$(git rev-parse HEAD) && "
        "echo BRANCH=$(git rev-parse --abbrev-ref HEAD) && "
        "echo ORIGIN=$(git rev-parse origin/%s) && "
        "echo '--- tracked changes ---' && git status --porcelain | grep -v '^??' | head -10 && "
        "echo '--- end ---'" % (REPO, BRANCH)
    )

    # 生产机 git 状态：HEAD / 分支 / origin ref / 是否有并发部署
    result["git_prod"] = run_dc(
        dc,
        "cd '{root}'; echo HEAD=$(git rev-parse HEAD); echo TREE=$(git rev-parse HEAD^{{tree}}); "
        "echo BRANCH=$(git rev-parse --abbrev-ref HEAD); echo ORIGIN=$(git rev-parse origin/{br}); "
        "echo '--- status ---'; git status --porcelain; echo '--- log ---'; "
        "git log -3 --format='%h %ci %s'; echo '--- images ---'; "
        "docker images --format '{{{{.Repository}}}}:{{{{.Tag}}}} {{{{.CreatedAt}}}}' | Select-Object -First 12; "
        "echo '--- concurrent deploy procs ---'; "
        "Get-CimInstance Win32_Process | Where-Object {{ $_.CommandLine -match 'deploy-once|deploy-analytics-windows|docker compose.*build' }} | "
        "Select-Object ProcessId,CreationDate | Format-Table -AutoSize | Out-String"
        .format(root=PROD_ROOT, br=BRANCH),
        timeout_ms=180000,
    )

    # 本地 HEAD 相对 origin tip 的差异清单
    result["local_vs_origin"] = sh(
        "cd %s && git diff --name-only origin/%s..HEAD | head -60" % (REPO, BRANCH)
    )
    result["local_ahead_count"] = sh(
        "cd %s && git rev-list --count origin/%s..HEAD" % (REPO, BRANCH)
    ).strip()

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

    out = os.path.abspath(os.path.join("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34", "r291_%s_out.json" % mode))
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=2, ensure_ascii=False)
    print(json.dumps(result, indent=2, ensure_ascii=False)[:12000])


if __name__ == "__main__":
    main()
