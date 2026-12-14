#!/usr/bin/env python3
"""Round 292e — 容器全量对账：app-1 / worker-1 / oauth-1 的 src+web 与 fix 分支 tip 逐文件比对。

流程：
 1) 生产机上算容器内 src/web 全量 sha256，落到 runtime/recon-<c>.txt
 2) 读回三个文件
 3) 本地算 tip（origin/fix/...）的 src/web 全量 sha256
 4) 输出 DIFF / 缺失 / 多出清单
"""

import json
import os
import subprocess
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
RT = PROD + r"\shopee-analytics\deploy\desktop\runtime"
BRANCH = "origin/fix/shopee-brand-portal-modern-oauth-20261027"

CONTAINERS = {
    "app": "shopee-analytics-app-1",
    "worker": "shopee-analytics-worker-1",
    "oauth": "shopee-analytics-oauth-1",
}


def prod_shas():
    """在生产机算三个容器内 src+web 全量 sha256，读回本地。"""
    ps_lines = ["$ErrorActionPreference='Continue'"]
    for key, cname in CONTAINERS.items():
        out = f"{RT}\\recon-{key}.txt"
        ps_lines.append(
            "docker exec {c} sh -lc \"cd /app/shopee-analytics && "
            "find src web -type f | sort | xargs sha256sum\" > '{o}' 2>&1"
            .format(c=cname, o=out)
        )
    ps = "\n".join(ps_lines)
    device, _ = dc._device_id()
    dc.run_command(ps, device=device)

    res = {}
    for key in CONTAINERS:
        path = f"{RT}\\recon-{key}.txt"
        try:
            txt = dc.call("read_file", {"path": path, "deviceId": device}, timeout=90)
        except Exception as e:
            res[key] = {"error": str(e)}
            continue
        m = {}
        for line in txt.splitlines():
            parts = line.strip().split(None, 1)
            if len(parts) == 2 and len(parts[0]) == 64:
                rel = parts[1].lstrip("*").strip()
                m[rel.replace("\\", "/")] = parts[0]
        res[key] = m
    return res


def local_shas():
    """本地算 tip 的 shopee-analytics/src + web 全量 sha256。"""
    out = {}
    for sub in ("src", "web"):
        files = subprocess.run(
            ["git", "-C", REPO, "ls-tree", "-r", "--name-only", BRANCH,
             "--", "shopee-analytics/" + sub],
            capture_output=True, text=True, check=True,
        ).stdout.split()
        for f in files:
            rel = f[len("shopee-analytics/"):]
            blob = subprocess.run(
                ["git", "-C", REPO, "show", f"{BRANCH}:{f}"],
                capture_output=True, check=True,
            ).stdout
            import hashlib
            out[rel] = hashlib.sha256(blob).hexdigest()
    return out


def main():
    prod = prod_shas()
    local = local_shas()
    print(f"[recon] local tip files = {len(local)}")
    report = {}
    for key in CONTAINERS:
        got = prod.get(key)
        if not isinstance(got, dict):
            report[key] = {"status": "READ_FAILED", "detail": got}
            print(f"--- {key}: READ_FAILED {got}")
            continue
        diff, missing, extra = [], [], []
        for rel, sha in sorted(local.items()):
            if rel not in got:
                missing.append(rel)
            elif got[rel] != sha:
                diff.append((rel, got[rel], sha))
        for rel in got:
            if rel not in local:
                extra.append(rel)
        report[key] = {
            "status": "OK",
            "total_local": len(local),
            "container_files": len(got),
            "diff": diff,
            "missing": missing,
            "extra": extra,
        }
        print(f"--- {key}: same={len(local)-len(diff)-len(missing)} "
              f"DIFF={len(diff)} MISSING={len(missing)} EXTRA={len(extra)}")
        for rel, a, b in diff:
            print(f"    DIFF   {rel}\n       container={a}\n       tip     ={b}")
        for rel in missing:
            print(f"    MISSING {rel}")
        for rel in extra:
            print(f"    EXTRA   {rel}")
    with open(os.path.join(REPO, "r292_recon_out.json"), "w") as fh:
        json.dump(report, fh, indent=2, ensure_ascii=False)
    print("[recon] written r292_recon_out.json")


if __name__ == "__main__":
    main()
