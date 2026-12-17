#!/usr/bin/env python3
"""Round 293e — 生产 app 容器全量文件对账（DC 通道，只读）。

把 app 容器 /app/shopee-analytics 下所有文件（排除 node_modules）的
sha256 拉回来，本地与 tip 的 git tree 逐个比对。
"""

import contextlib
import hashlib
import io
import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

BR = "origin/fix/shopee-brand-portal-modern-oauth-20261027"

PS = r"""
$ErrorActionPreference='Continue'
Write-Output '### R293E-HASHES ###'
docker exec shopee-analytics-app-1 sh -lc "cd /app/shopee-analytics && find . -type f -not -path './node_modules/*' | sort | xargs sha256sum" 2>&1
"""


def main():
    device, _ = dc._device_id()
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()

    live = {}
    for line in out.splitlines():
        line = line.strip()
        if len(line) < 67 or not line[:64].isalnum():
            continue
        h, _, p = line.partition("  ")
        if len(h) != 64:
            continue
        live[p.lstrip("./").replace("\\", "/")] = h
    print(f"[r293e] live files parsed: {len(live)}")

    # tip tree
    raw = subprocess.run(
        ["git", "-C", REPO, "ls-tree", "-r", BR, "--", "shopee-analytics/"],
        capture_output=True, text=True, check=True,
    ).stdout
    tip = {}
    for line in raw.splitlines():
        meta, _, path = line.partition("\t")
        mode, _typ, sha = meta.split()
        rel = path[len("shopee-analytics/"):]
        tip[rel] = sha

    def blob_sha_to_content_sha(gitsha):
        p = subprocess.run(
            ["git", "-C", REPO, "cat-file", "blob", gitsha],
            capture_output=True, check=True,
        ).stdout
        import hashlib
        return hashlib.sha256(p).hexdigest()

    tip_content = {rel: blob_sha_to_content_sha(sha) for rel, sha in tip.items()}

    match = [r for r in tip_content if live.get(r) == tip_content[r]]
    diff = [r for r in tip_content if r in live and live[r] != tip_content[r]]
    missing = [r for r in tip_content if r not in live]
    extra = [r for r in live if r not in tip_content]

    print(f"[r293e] tip files={len(tip_content)}  MATCH={len(match)}  DIFF={len(diff)}  "
          f"MISSING={len(missing)}  EXTRA={len(extra)}")
    if diff:
        print("--- DIFF (runtime-relevant?) ---")
        for r in sorted(diff):
            tag = "RUNTIME" if r.startswith(("src/", "web/")) else "non-runtime"
            lf = tip_content[r]
            blob = subprocess.run(
                ["git", "-C", REPO, "cat-file", "blob", tip[r]],
                capture_output=True, check=True,
            ).stdout
            crlf = hashlib.sha256(blob.replace(b"\n", b"\r\n")).hexdigest()
            hit = "CRLF-MATCH" if live[r] == crlf else ("LF-MATCH" if live[r] == lf else "UNKNOWN")
            print(f"   [{tag}] {r}")
            print(f"        live={live[r]}")
            print(f"        LF  ={lf}")
            print(f"        CRLF={crlf}   -> {hit}")
    if missing:
        print("--- MISSING ---")
        for r in sorted(missing)[:40]:
            print("   ", r)
    if extra:
        print(f"--- EXTRA ({len(extra)}) ---")
        for r in sorted(extra)[:40]:
            print("   ", r)


if __name__ == "__main__":
    main()
