#!/usr/bin/env python3
"""Round 295 — 第 4 步独立验证：公网侧（curl）+ 容器侧（DC）。

用法：
  python3 scripts/r295_verify_public.py     # 公网静态资源 sha + 端点状态码
  python3 scripts/r295_verify_dc.py          # 容器内 sha + schema（需 DC 通道）
"""

import hashlib
import json
import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = "https://analytics.hitechanalysis.top"
BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"

FILES = [
    "app.js",
    "index.html",
    "styles.css",
    "tiktok-ui-v1.js",
    "platform-connections-ui-v1.js",
    "shop-traffic-import-ui.js",
]


def curl(url, out=None, timeout=60):
    cmd = ["curl", "-s", "--noproxy", "*", "-m", str(timeout)]
    if out:
        cmd += ["-o", out, "-w", "%{http_code}"]
    else:
        cmd += ["-w", "\\n__CODE__%{http_code}"]
    r = subprocess.run(cmd + [url], capture_output=True, text=True)
    return r.stdout


def sha_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def git_sha(path):
    r = subprocess.run(
        ["git", "-C", REPO, "show", f"origin/{BRANCH}:{path}"],
        capture_output=True)
    if r.returncode != 0:
        return None
    return hashlib.sha256(r.stdout).hexdigest()


def public_verify():
    print("=== 公网静态资源 vs tip ===")
    rows = []
    for f in FILES:
        out = f"/tmp/r295_live_{f.replace('/', '_')}"
        code = ""
        for _ in range(4):
            code = curl(f"{BASE}/{f}", out=out).strip()
            if code == "200":
                break
            import time
            time.sleep(3)
        live = sha_file(out) if code == "200" else None
        tip = git_sha(f"shopee-analytics/web/{f}")
        same = (live == tip) if live and tip else None
        rows.append((f, code, live, tip, same))
        print(f"  {f:34s} http={code} live={live} tip={tip} "
              f"{'SAME' if same else ('DIFF' if same is False else 'N/A')}")
    print("\n=== 端点状态码 ===")
    for p, expect in [("/connections.html", "200"), ("/connections", "302"),
                       ("/api/shopee-analytics/health", "200"), ("/", "302"),
                       ("/login.html", "200"), ("/app.js", "200"), ("/index.html", "302")]:
        got = curl(f"{BASE}{p}").rsplit("__CODE__", 1)[-1].strip()
        mark = "OK" if got == expect else "!!"
        print(f"  {mark} {p:34s} {got} (expect {expect})")
    body = curl(f"{BASE}/api/shopee-analytics/health")
    print("\nhealth body:", body.split("__CODE__")[0])
    return rows


if __name__ == "__main__":
    public_verify()
