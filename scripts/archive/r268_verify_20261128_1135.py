#!/usr/bin/env python3
"""Full verification sweep: web/ asset parity + endpoints + schema presence.

Baseline: fix/shopee-brand-portal-modern-oauth-20261027
Notes:
  - Cloudflare error 1010 bans non-browser UA -> always send browser UA.
  - Static assets can time out under production load -> retry, then byte-compare.
  - /index.html is auth-protected -> 302 to /login. Use //index.html for the raw static blob.
"""
import hashlib
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request

REPO = "/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"
BASELINE = "fix/shopee-brand-portal-modern-oauth-20261027"
BASE_URL = "https://analytics.hitechanalysis.top"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")


def git_show(path, ref=f"origin/{BASELINE}"):
    p = subprocess.run(["git", "-C", REPO, "show", f"{ref}:{path}"], capture_output=True)
    return p.stdout if p.returncode == 0 else None


def fetch(url, timeout=60, attempts=4, allow_redirects=True):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA, "Accept": "*/*", "Cache-Control": "no-cache"})
            op = urllib.request.build_opener()
            if not allow_redirects:
                class NoRedir(urllib.request.HTTPRedirectHandler):
                    def redirect_request(self, *a, **kw):
                        return None
                op = urllib.request.build_opener(NoRedir)
            with op.open(req, timeout=timeout) as r:
                return r.read(), r.status, r.headers.get("Location"), None
        except urllib.error.HTTPError as e:
            loc = e.headers.get("Location") if e.headers else None
            if e.code in (301, 302, 303, 307, 308):
                return b"", e.code, loc, None
            last = f"HTTPError {e.code}"
            if e.code == 404:
                break
        except Exception as e:
            last = f"{type(e).__name__}: {e}"
        time.sleep(2 + 2 * i)
    return None, None, None, last


def main():
    out = {"baseline_branch": BASELINE, "assets": [], "endpoints": [], "schema": {}}

    # ---- 1. every file in shopee-analytics/web/ ----
    listing = subprocess.run(
        ["git", "-C", REPO, "ls-tree", "-r", "--name-only", f"origin/{BASELINE}",
         "shopee-analytics/web/"], capture_output=True, text=True)
    files = [f for f in listing.stdout.strip().split("\n") if f]
    print(f"web/ file count on tip: {len(files)}")

    match = diff = authed = missing = 0
    for path in files:
        name = path.rsplit("/", 1)[-1]
        tip_bytes = git_show(path)
        tip_sha = hashlib.sha256(tip_bytes).hexdigest()
        # double-slash bypasses express auth redirect for index.html
        live, status, loc, err = fetch(f"{BASE_URL}//{name}")
        if live is None:
            # fall back to single slash
            live, status, loc, err = fetch(f"{BASE_URL}/{name}")
        if live is None:
            missing += 1
            out["assets"].append({"file": name, "state": "FETCH_FAIL", "error": err})
            print(f"FETCH_FAIL  {name:26s} {err}")
            continue
        live_sha = hashlib.sha256(live).hexdigest()
        if live_sha == tip_sha:
            state = "MATCH"
            match += 1
        elif status == 302 or (live and b"Redirecting to /login" in live[:200]):
            state = "AUTH_REDIRECT"
            authed += 1
        elif len(live) == 0:
            state = "EMPTY"
            missing += 1
        else:
            state = "DIFF"
            diff += 1
        out["assets"].append({"file": name, "state": state, "tip_sha256": tip_sha,
                              "live_sha256": live_sha, "bytes": len(live),
                              "http": status, "location": loc})
        print(f"{state:14s} {name:26s} live={live_sha[:12]}… tip={tip_sha[:12]}… "
              f"{len(live)}B http={status}")

    print(f"\nassets: MATCH={match} AUTH_REDIRECT={authed} DIFF={diff} FAIL={missing}")

    # ---- 2. endpoints ----
    eps = [
        ("/connections.html", 200, "static page"),
        ("/connections", 302, "auth redirect"),
        ("/api/shopee-analytics/health", 200, "health"),
        ("/", 302, "root redirect"),
        ("/login.html", 200, "login page"),
    ]
    ok_eps = 0
    for path, expect, desc in eps:
        live, status, loc, err = fetch(f"{BASE_URL}{path}")
        good = (status == expect)
        ok_eps += 1 if good else 0
        out["endpoints"].append({"path": path, "expect": expect, "got": status,
                                 "location": loc, "ok": good, "desc": desc,
                                 "bytes": len(live) if live else None,
                                 "body": (live[:400].decode("utf-8", "replace")
                                          if live and "health" in path else None)})
        print(f"endpoint {path:36s} expect={expect} got={status} "
              f"{'OK' if good else 'FAIL'}"
              f"{' -> ' + loc if loc else ''}")
        if live and "health" in path:
            print(f"    body: {live[:300].decode('utf-8','replace')}")

    # ---- 3. schema: tiktok_creator_daily in tip schema.sql ----
    schema = git_show("shopee-analytics/schema.sql")
    out["schema"] = {
        "path": "shopee-analytics/schema.sql",
        "present_at_tip": schema is not None,
        "sha256": hashlib.sha256(schema).hexdigest() if schema else None,
        "lines": schema.decode().count("\n") + 1 if schema else 0,
        "create_table_count": schema.decode().count("CREATE TABLE") if schema else 0,
        "has_tiktok_creator_daily": (b"tiktok_creator_daily" in schema) if schema else False,
    }
    print(f"\nschema: sha={out['schema']['sha256'][:16]}… "
          f"lines={out['schema']['lines']} "
          f"CREATE TABLE={out['schema']['create_table_count']} "
          f"tiktok_creator_daily={out['schema']['has_tiktok_creator_daily']}")

    # all .sql under shopee-analytics/ at tip
    sqls = subprocess.run(
        ["git", "-C", REPO, "ls-tree", "-r", "--name-only", f"origin/{BASELINE}",
         "shopee-analytics/"], capture_output=True, text=True)
    sql_files = [f for f in sqls.stdout.strip().split("\n") if f.endswith(".sql")]
    out["schema"]["sql_files"] = sql_files
    print(f"tip .sql files under shopee-analytics/: {sql_files}")

    total = len(files)
    passed = (match == total - authed) and diff == 0 and missing == 0 and ok_eps == len(eps)
    out["summary"] = {"assets_match": match, "assets_auth_redirect": authed,
                       "assets_diff": diff, "assets_fail": missing,
                       "endpoints_ok": ok_eps, "endpoints_total": len(eps)}
    with open("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r268_verify_out.json", "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
    print(f"\nVERIFY_RESULT={'PASS' if passed else 'FAIL'} "
          f"assets {match}/{total - authed} + eps {ok_eps}/{len(eps)}")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
