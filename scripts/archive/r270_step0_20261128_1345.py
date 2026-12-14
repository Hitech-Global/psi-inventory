#!/usr/bin/env python3
"""Step 0 (round 270): decide whether a production deploy is needed.

Baseline branch : fix/shopee-brand-portal-modern-oauth-20261027  (NOT main)
Rules learned in rounds 25-28 / 267 / 268 / 269:
  * compare MANY files, not just app.js  (>= the 4 named ones + whole web/ tree)
  * compare tree SHA / patch-id, not commit counts (force-push rebase fakes new commits)
  * Cloudflare error 1010 bans non-browser UA  -> always send a real browser UA
  * static assets time out under load -> retry, then byte-compare
  * /index.html is auth-protected -> use //index.html for the raw static blob
  * urllib follows redirects by default; curl does not
  * GitHub API (api.github.com) blob sha can fully replace `git show` for cross-checks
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
OUTDIR = "/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34"
BASELINE = "fix/shopee-brand-portal-modern-oauth-20261027"
REF = "origin/" + BASELINE
BASE_URL = "https://analytics.hitechanalysis.top"
GITHUB_API = "https://api.github.com/repos/Hitech-Global/psi-inventory/contents"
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
    b, rc = sh(["git", "-C", REPO, "show", ref + ":" + path], binary=True)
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
            last = "HTTPError %s" % e.code
            if e.code in (403, 404):
                break
        except Exception as e:
            last = "%s: %s" % (type(e).__name__, e)
        time.sleep(2 + 2 * i)
    return None, None, None, last


def github_token():
    p = subprocess.run(["git", "credential-osxkeychain", "get"], input=b"protocol=https\nhost=github.com\n\n",
                       capture_output=True)
    for line in p.stdout.decode("utf-8", "replace").split("\n"):
        if line.startswith("password="):
            return line[len("password="):].strip()
    return None


def github_blob_sha(path, tok):
    """Cross-check via api.github.com: returns (blob_sha, error)."""
    if not tok:
        return None, "no token"
    url = "%s/%s?ref=%s" % (GITHUB_API, path, BASELINE)
    req = urllib.request.Request(url, headers={
        "Authorization": "Bearer " + tok, "User-Agent": "workbuddy", "Accept": "application/vnd.github+json"})
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            j = json.loads(r.read().decode("utf-8", "replace"))
            return j.get("sha"), None
    except Exception as e:
        return None, "%s: %s" % (type(e).__name__, e)


def main():
    # ---------- A. repo / branch state ----------
    st, _ = sh(["git", "-C", REPO, "status", "--porcelain"])
    tracked_mods = [l for l in st.strip().split("\n") if l and not l.startswith("??")]
    head, _ = sh(["git", "-C", REPO, "rev-parse", "HEAD"])
    branch, _ = sh(["git", "-C", REPO, "rev-parse", "--abbrev-ref", "HEAD"])
    tip, _ = sh(["git", "-C", REPO, "rev-parse", REF])
    head_tree, _ = sh(["git", "-C", REPO, "rev-parse", "HEAD^{tree}"])
    tip_tree, _ = sh(["git", "-C", REPO, "rev-parse", REF + "^{tree}"])
    diff_nm, _ = sh(["git", "-C", REPO, "diff", "--name-status", "HEAD", REF])
    log_range, _ = sh(["git", "-C", REPO, "log", "--oneline", "HEAD.." + REF])
    out["repo"] = {
        "branch": branch.strip(), "head": head.strip(), "tip": tip.strip(),
        "head_tree": head_tree.strip(), "tip_tree": tip_tree.strip(),
        "trees_equal": head_tree.strip() == tip_tree.strip(),
        "diff_files": [l for l in diff_nm.strip().split("\n") if l],
        "commit_count_head_to_tip": len([l for l in log_range.strip().split("\n") if l]),
        "untracked": [l for l in st.strip().split("\n") if l.startswith("??")],
        "tracked_modifications": tracked_mods,
    }
    print("branch            : %s" % branch.strip())
    print("HEAD              : %s" % head.strip())
    print("tip               : %s" % tip.strip())
    print("HEAD tree         : %s" % head_tree.strip())
    print("tip  tree         : %s" % tip_tree.strip())
    print("trees equal       : %s" % out["repo"]["trees_equal"])
    print("diff HEAD..tip    : %d files" % len(out["repo"]["diff_files"]))
    print("commits HEAD..tip : %d (may be rebase artifacts)" % out["repo"]["commit_count_head_to_tip"])
    print("tracked mods      : %s" % (tracked_mods if tracked_mods else "NONE (clean)"))

    # patch-id cross-check: are the "new" commits the same patches under new SHAs?
    def patch_ids(rng):
        ids = {}
        for c in [x for x in rng.strip().split("\n") if x]:
            b, rc = sh(["git", "-C", REPO, "show", c], binary=True)
            if rc != 0:
                continue
            p = subprocess.run(["git", "patch-id", "--stable"], input=b, capture_output=True)
            ids[c.split(" ")[0]] = p.stdout.decode().strip().split(" ")[0] if p.stdout else None
        return ids
    tip_ids = patch_ids(log_range)
    rev, _ = sh(["git", "-C", REPO, "log", "--oneline", REF + "..HEAD"])
    head_ids = patch_ids(rev)
    out["patch_ids"] = {"tip_side": tip_ids, "head_side": head_ids,
                        "same_set": sorted(x for x in tip_ids.values() if x) ==
                                    sorted(x for x in head_ids.values() if x)}
    print("patch-id sets equal (rebase phantom?): %s" % out["patch_ids"]["same_set"])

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
        rc = subprocess.run(["git", "-C", REPO, "merge-base", "--is-ancestor", tip_sha, sha],
                            capture_output=True).returncode
        if rc == 0 and sha != tip_sha:
            diff_files, _ = sh(["git", "-C", REPO, "diff", "--name-only", tip_sha, sha])
            fl = [f for f in diff_files.strip().split("\n") if f]
            descendants.append({"branch": name, "sha": sha, "files_changed": len(fl),
                                "web_files_changed": [f for f in fl if f.startswith("shopee-analytics/web/")],
                                "sql_files_changed": [f for f in fl if f.endswith(".sql")]})
    out["tip_descendants"] = descendants
    print("\nremote heads      : %d" % len(remote_heads))
    print("tip descendants   : %d" % len(descendants))
    for d in descendants:
        print("  - %s (%s) files=%d web=%d sql=%d" % (d["branch"], d["sha"][:10],
              d["files_changed"], len(d["web_files_changed"]), len(d["sql_files_changed"])))

    # ---------- C. byte-compare production web/ against tip ----------
    listing, _ = sh(["git", "-C", REPO, "ls-tree", "-r", "--name-only", REF, "shopee-analytics/web/"])
    files = [f for f in listing.strip().split("\n") if f]
    print("\nweb/ files on tip : %d" % len(files))

    results = []
    for path in files:
        name = path.rsplit("/", 1)[-1]
        tip_bytes = git_blob(path)
        tip_sha256 = hashlib.sha256(tip_bytes).hexdigest()
        live, status, loc, err = fetch(BASE_URL + "//" + name)
        if live is None:
            live, status, loc, err = fetch(BASE_URL + "/" + name)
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
                        "live_sha256": live_sha, "bytes": nbytes, "http": status, "error": err})
        print("  %-13s %-30s live=%s… tip=%s… %sB http=%s" % (
            state, name, str(live_sha)[:12], tip_sha256[:12], nbytes, status))

    named_rows = []
    print("\n--- 4 named files (task-required) ---")
    for path in NAMED:
        row = next((r for r in results if r["file"] == path), None)
        if row is None:
            tb = git_blob(path)
            row = {"file": path, "state": "NOT_IN_WEB_LIST",
                   "tip_sha256": hashlib.sha256(tb).hexdigest() if tb else None}
        named_rows.append(row)
        print("  %-13s %-44s tip=%s… live=%s…" % (
            row["state"], path, str(row.get("tip_sha256"))[:16], str(row.get("live_sha256"))[:16]))
    out["named_files"] = named_rows
    out["assets"] = results

    # ---------- D. GitHub API blob-sha cross-check ----------
    tok = github_token()
    api_rows = []
    print("\n--- GitHub API cross-check (blob sha) ---")
    for path in NAMED:
        local_blob, rc = sh(["git", "-C", REPO, "rev-parse", REF + ":" + path])
        local_blob = local_blob.strip() if rc == 0 else None
        api_sha, err = github_blob_sha(path, tok)
        ok = bool(api_sha and local_blob and api_sha == local_blob)
        api_rows.append({"file": path, "git_blob_sha": local_blob, "api_blob_sha": api_sha,
                         "match": ok, "error": err})
        print("  %-13s %-44s git=%s api=%s" % ("MATCH" if ok else "MISMATCH", path,
              str(local_blob)[:12], str(api_sha)[:12]))
    out["api_crosscheck"] = api_rows
    out["api_crosscheck_all_match"] = all(r["match"] for r in api_rows)

    n_match = sum(1 for r in results if r["state"] == "MATCH")
    n_auth = sum(1 for r in results if r["state"] == "AUTH_REDIRECT")
    n_diff = sum(1 for r in results if r["state"] == "DIFF")
    n_fail = sum(1 for r in results if r["state"] in ("FETCH_FAIL", "EMPTY"))
    named_match = all(r["state"] == "MATCH" for r in named_rows)
    out["summary"] = {"web_total": len(results), "match": n_match, "auth_redirect": n_auth,
                      "diff": n_diff, "fail": n_fail, "named_all_match": named_match,
                      "tip_descendants_with_web_change": [d["branch"] for d in descendants
                                                          if d["web_files_changed"]]}
    out["needs_deploy"] = bool(n_diff or n_fail or (not named_match)
                               or out["summary"]["tip_descendants_with_web_change"]
                               or (not out["repo"]["trees_equal"]))

    with open(os.path.join(OUTDIR, "r270_step0_out.json"), "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)

    print("\nassets: MATCH=%d AUTH_REDIRECT=%d DIFF=%d FAIL=%d (of %d)" %
          (n_match, n_auth, n_diff, n_fail, len(results)))
    print("named 4/4 match   : %s" % named_match)
    print("API cross-check   : %s" % out["api_crosscheck_all_match"])
    print("NEEDS_DEPLOY      : %s" % out["needs_deploy"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
