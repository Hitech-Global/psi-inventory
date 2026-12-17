#!/usr/bin/env python3
"""Round 275 full web/ tree scan (robust: Content-Length verified, retry on truncation).

Round 272/271 found the raw urllib fetch can return a TRUNCATED body (7412 B instead
of 22840 B) with HTTP 200 -> false DIFF. This version re-fetches with a size guard.
"""
import hashlib, http.cookiejar, json, subprocess, sys, time, urllib.request, urllib.error

REPO = "/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"
TIP = __import__("os").environ.get("TIP_REF", "846b906bf152f3b11177c127fc5ab6c715dc2a50")
BASE = "https://analytics.hitechanalysis.top"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
OUT = "/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r275_webtree_out.json"


def sh(c):
    return subprocess.run(c, capture_output=True).stdout.decode("utf-8", "replace")


def blob(ref, path):
    ls = sh(["git", "-C", REPO, "ls-tree", ref, "--", path]).strip()
    if not ls:
        return None
    return sh(["git", "-C", REPO, "cat-file", "-p", ls.split()[2]]).encode("utf-8", "surrogateescape")


def sha(b):
    return hashlib.sha256(b).hexdigest()


jar = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def req(p, timeout=60, attempts=5):
    for i in range(attempts):
        try:
            r = urllib.request.Request(BASE + p, headers={"User-Agent": UA, "Accept": "*/*"})
            with op.open(r, timeout=timeout) as resp:
                return resp.read(), resp.status, dict(resp.headers)
        except urllib.error.HTTPError as e:
            return e.read(), e.code, dict(e.headers)
        except Exception:
            time.sleep(2 + 2 * i)
    return None, None, {}


def fetch_exact(path, expect_len):
    """Fetch until body length matches Content-Length (guards against truncation)."""
    for i in range(5):
        body, st, hh = req(path, attempts=1)
        if body is None:
            continue
        clen = hh.get("Content-Length")
        if clen is not None and int(clen) != len(body):
            time.sleep(2 + 2 * i)
            continue
        if expect_len is not None and len(body) != expect_len:
            time.sleep(2 + 2 * i)
            continue
        return body, st
    return body, st


data = json.dumps({"username": "shopee_review", "password": "ShopeeReview942249!Aa"}).encode()
r = urllib.request.Request(BASE + "/api/shopee-review/login", data=data,
                           headers={"User-Agent": UA, "Content-Type": "application/json",
                                    "Origin": BASE, "Referer": BASE + "/"}, method="POST")
with op.open(r, timeout=60) as resp:
    print("login", resp.status)

tree = sh(["git", "-C", REPO, "ls-tree", "-r", "--name-only", TIP, "--", "shopee-analytics/web"]).split()
same, diff, missing, records = [], [], [], []
for p in tree:
    name = p.split("shopee-analytics/web/")[1]
    tb = blob(TIP, p)
    lb, st = fetch_exact("/" + name, len(tb))
    rec = {"file": name, "tip_sha256": sha(tb), "tip_bytes": len(tb)}
    if lb is None:
        missing.append(name); rec["live_status"] = None; records.append(rec); continue
    rec["live_sha256"] = sha(lb); rec["live_bytes"] = len(lb); rec["live_status"] = st
    rec["identical"] = (lb == tb)
    if rec["identical"]:
        same.append(name)
    else:
        diff.append((name, len(tb), len(lb), sha(tb)[:12], sha(lb)[:12]))
    records.append(rec)

print("tip web/ files: %d | identical: %d | diff: %d | missing: %d"
      % (len(tree), len(same), len(diff), len(missing)))
for d in diff:
    print("  DIFF", d)
print("  missing:", missing)

out = {"tip": TIP, "total": len(tree), "identical": len(same), "diff": len(diff),
       "missing": missing, "diff_detail": [list(map(str, d)) for d in diff],
       "records": records}
with open(OUT, "w") as f:
    json.dump(out, f, indent=2, ensure_ascii=False)
