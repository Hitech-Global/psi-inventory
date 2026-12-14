#!/usr/bin/env python3
"""Step 0 (round 269): decide whether a production deploy is needed.

Baseline branch : fix/shopee-brand-portal-modern-oauth-20261027  (NOT main)
Rules learned in rounds 25-28 / 267 / 268:
  * compare MANY files, not just app.js
  * compare tree SHA / patch-id, not commit counts (force-push rebase fakes new commits)
  * Cloudflare error 1010 bans non-browser UA  -> always send a real browser UA
  * static assets time out under load -> retry, then byte-compare
  * /index.html is auth-protected -> use //index.html for the raw static blob
  * urllib follows redirects by default; curl does not
"""
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

REPO = "/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"
BASELINE = "fix/shopee-brand-portal-modern-oauth-20261027"
REF = f"origin/{BASELINE}"
BASE_URL = "https://analytics.hitechanalysis.top"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

NAMED = [
    "shopee-analytics/web/app.js",
    "shopee-analytics/web/index.html",
    "shopee-analytics/web/styles.css",
    "shopee-analytics/web/tiktok-ui-v1.js",
]

out = {"baseline_branch": BASELINE, "baseline_ref": REF}


def sh(args, binary=False):
    p = subprocess.run(args, capture_output=True)
    return (p.stdout if binary else p.stdout.decode("utf-8", "replace")), p.returncode


def git_blob(path, ref=REF):
    b, rc = sh(["git", "-C", REPO, "show", f"{ref}:{path}"], binary=True)
    return b if rc == 0 else None


def fetch(url, timeout=60, attempts=5):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA, "Accept": "*/*", "Cache-Control": "no-cache"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read(), r.status, None, None
        except urllib.error.HTTPError as e:
            last = f"HTTPError {e.code}"
            if e.code in (403, 404):
                break
        except Exception as e:
            last = f"{type(e).__name__}: {e}"
        time.sleep(2 + 2 * i)
    return None, None, None, last


def main():
    # ---------- A. repo / branch state ----------
    st, _ = sh(["git", "-C", REPO, "status", "--porcelain"])
    tracked_mods = [l for l in st.strip().split("\n")
                    if l and not l.startswith("??")]
    head, _ = sh(["git", "-C", REPO, "rev-parse", "HEAD"])
    branch, _ = sh(["git", "-C", REPO, "rev-parse", "--abbrev-ref", "HEAD"])
    tip, _ = sh(["git", "-C", REPO, "rev-parse", REF])
    head_tree, _ = sh(["git", "-C", REPO, "rev-parse", "HEAD^{tree}"])
    tip_tree, _ = sh(["git", "-C", REPO, "rev-parse", REF + "^{tree}"])
    diff_nm, _ = sh(["git", "-C", REPO, "diff", "--name-status", "HEAD", REF])
    log_range, _ = sh(["git", "-C", REPO, "log", "--oneline", f"HEAD..{REF}"])
    out["repo"] = {
        "branch": branch.strip(), "head": head.strip(), "tip": tip.strip(),
        "head_tree": head_tree.strip(), "tip_tree": tip_tree.strip(),
        "trees_equal": head_tree.strip() == tip_tree.strip(),
        "diff_files": [l for l in diff_nm.strip().split("\n") if l],
        "commit_count_head_to_tip": len([l for l in log_range.strip().split("\n") if l]),
        "untracked": [l for l in st.strip().split("\n") if l.startswith("??")],
        "tracked_modifications": tracked_mods,
    }
    print(f"branch            : {branch.strip()}")
    print(f"HEAD              : {head.strip()}")
    print(f"tip               : {tip.strip()}")
    print(f"HEAD tree         : {head_tree.strip()}")
    print(f"tip  tree         : {tip_tree.strip()}")
    print(f"trees equal       : {out['repo']['trees_equal']}")
    print(f"diff HEAD..tip    : {len(out['repo']['diff_files'])} files")
    print(f"commits HEAD..tip : {out['repo']['commit_count_head_to_tip']} (may be rebase artifacts)")
    print(f"tracked mods      : {tracked_mods if tracked_mods else 'NONE (clean)'}")

    # ---------- B. remote branches descended from tip ----------
    ls, _ = sh(["git", "-C", REPO, "ls-remote", "--heads", "origin"])
    remote_heads = {}
    for line in ls.strip().split("\n"):
        if "\t" in line:
            sha, ref = line.split("\t")
            remote_heads[ref.replace("refs/heads/", "")] = sha
    out["remote_head_count"] = len(remote_heads)
    tip_sha = tip.strip()
    descendants = []
    for name, sha in remote_heads.items():
        rc = subprocess.run(
            ["git", "-C", REPO, "merge-base", "--is-ancestor", tip_sha, sha],
            capture_output=True).returncode
        if rc == 0 and sha != tip_sha:
            diff_files, _ = sh(["git", "-C", REPO, "diff", "--name-only", tip_sha, sha])
            web_changed = [f for f in diff_files.strip().split("\n")
                           if f.startswith("shopee-analytics/web/")]
            sql_changed = [f for f in diff_files.strip().split("\n")
                           if f.endswith(".sql")]
            descendants.append({"branch": name, "sha": sha,
                                "files_changed": len([f for f in diff_files.strip().split("\n") if f]),
                                "web_files_changed": web_changed,
                                "sql_files_changed": sql_changed})
    out["tip_descendants"] = descendants
    print(f"\nremote heads      : {len(remote_heads)}")
    print(f"tip descendants   : {len(descendants)}")
    for d in descendants:
        print(f"  - {d['branch']} ({d['sha'][:10]}) files={d['files_changed']} "
              f"web={len(d['web_files_changed'])} sql={d['sql_files_changed']}")

    # ---------- C. byte-compare production web/ against tip ----------
    listing, _ = sh(["git", "-C", REPO, "ls-tree", "-r", "--name-only", REF,
                      "shopee-analytics/web/"])
    files = [f for f in listing.strip().split("\n") if f]
    print(f"\nweb/ files on tip : {len(files)}")

    results = []
    for path in files:
        name = path.rsplit("/", 1)[-1]
        tip_bytes = git_blob(path)
        tip_sha256 = hashlib.sha256(tip_bytes).hexdigest()
        live, status, loc, err = fetch(f"{BASE_URL}//{name}")
        if live is None:
            live, status, loc, err = fetch(f"{BASE_URL}/{name}")
        if live is None:
            state, live_sha, nbytes = "FETCH_FAIL", None, None
        else:
            live_sha = hashlib.sha256(live).hexdigest()
            nbytes = len(live)
            if live_sha == tip_sha256:
                state = "MATCH"
            elif status == 302 or b"Redirecting to /login" in live[:300]:
                state = "AUTH_REDIRECT"
            elif nbytes == 0:
                state = "EMPTY"
            else:
                state = "DIFF"
        results.append({"file": path, "state": state, "tip_sha256": tip_sha256,
                        "live_sha256": live_sha, "bytes": nbytes, "http": status,
                        "error": err})
        flag = "MATCH " if state == "MATCH" else state
        print(f"  {flag:13s} {name:28s} live={str(live_sha)[:12]}… tip={tip_sha256[:12]}… "
              f"{nbytes}B http={status}")

    named_rows = []
    print("\n--- 4 named files ---")
    for path in NAMED:
        row = next((r for r in results if r["file"] == path), None)
        if row is None:
            tip_bytes = git_blob(path)
            row = {"file": path, "state": "NOT_IN_WEB_LIST",
                   "tip_sha256": hashlib.sha256(tip_bytes).hexdigest() if tip_bytes else None}
        named_rows.append(row)
        print(f"  {row['state']:13s} {path:44s} tip={str(row.get('tip_sha256'))[:16]}… "
              f"live={str(row.get('live_sha256'))[:16]}…")
    out["named_files"] = named_rows
    out["assets"] = results

    n_match = sum(1 for r in results if r["state"] == "MATCH")
    n_auth = sum(1 for r in results if r["state"] == "AUTH_REDIRECT")
    n_diff = sum(1 for r in results if r["state"] == "DIFF")
    n_fail = sum(1 for r in results if r["state"] in ("FETCH_FAIL", "EMPTY"))
    named_match = all(r["state"] == "MATCH" for r in named_rows)
    out["summary"] = {"web_total": len(results), "match": n_match, "auth_redirect": n_auth,
                      "diff": n_diff, "fail": n_fail, "named_all_match": named_match,
                      "tip_descendants_with_web_change": [
                          d["branch"] for d in descendants if d["web_files_changed"]]}
    out["needs_deploy"] = bool(n_diff or n_fail or
                               (not named_match) or
                               out["summary"]["tip_descendants_with_web_change"] or
                               (not out["repo"]["trees_equal"]))

    with open("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r269_step0_out.json", "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)

    print(f"\nassets: MATCH={n_match} AUTH_REDIRECT={n_auth} DIFF={n_diff} FAIL={n_fail} "
          f"(of {len(results)})")
    print(f"named 4/4 match   : {named_match}")
    print(f"NEEDS_DEPLOY      : {out['needs_deploy']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
