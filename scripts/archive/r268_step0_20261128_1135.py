#!/usr/bin/env python3
"""Step 0: compare production static assets against the fix-branch tip.

Baseline branch: fix/shopee-brand-portal-modern-oauth-20261027
Cloudflare error 1010 blocks non-browser User-Agents -> always send a real browser UA.
Static assets on the production box occasionally time out under load -> retry, then compare bytes.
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

FILES = [
    "shopee-analytics/web/app.js",
    "shopee-analytics/web/index.html",
    "shopee-analytics/web/styles.css",
    "shopee-analytics/web/tiktok-ui-v1.js",
]


def git_blob_sha256(path):
    p = subprocess.run(
        ["git", "-C", REPO, "show", f"origin/{BASELINE}:{path}"],
        capture_output=True)
    if p.returncode != 0:
        return None
    return hashlib.sha256(p.stdout).hexdigest()


def fetch(url, timeout=60, attempts=4):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept": "*/*",
                "Cache-Control": "no-cache",
            })
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read(), r.status, r.geturl()
        except urllib.error.HTTPError as e:
            body = b""
            try:
                body = e.read()[:300]
            except Exception:
                pass
            last = f"HTTPError {e.code} {body!r}"
            if e.code in (403, 404):
                break
        except Exception as e:  # timeout / reset
            last = f"{type(e).__name__}: {e}"
        time.sleep(2 + 2 * i)
    return None, None, last


def main():
    results = []
    for path in FILES:
        name = path.rsplit("/", 1)[-1]
        tip = git_blob_sha256(path)
        live, status, err = fetch(f"{BASE_URL}/{name}")
        if live is None:
            results.append({"file": path, "tip_sha256": tip, "live_sha256": None,
                            "status": err, "match": False, "bytes": None})
            print(f"FAIL  {name:18s} live fetch failed: {err}")
            continue
        live_sha = hashlib.sha256(live).hexdigest()
        ok = (tip == live_sha)
        results.append({"file": path, "tip_sha256": tip, "live_sha256": live_sha,
                        "status": status, "match": ok, "bytes": len(live)})
        print(f"{'MATCH' if ok else 'DIFF '}  {name:18s} live={live_sha[:16]}… "
              f"tip={tip[:16]}… {len(live)}B http={status}")

    all_match = all(r["match"] for r in results)
    out = {
        "baseline_branch": BASELINE,
        "baseline_ref": f"origin/{BASELINE}",
        "all_match": all_match,
        "results": results,
    }
    with open("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r268_step0_out.json", "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
    print(f"\nSTEP0_RESULT={'PASS' if all_match else 'FAIL'} "
          f"{sum(1 for r in results if r['match'])}/{len(results)}")
    return 0 if all_match else 1


if __name__ == "__main__":
    sys.exit(main())
