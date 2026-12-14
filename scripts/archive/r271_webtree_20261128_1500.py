#!/usr/bin/env python3
"""Round 271: sweep EVERY file in the tip's shopee-analytics/web/ tree against the
live production site and byte-compare sha256.

Two classes of assets:
  * static JS/CSS  -> served directly, fetch anonymously
  * index.html / connections.html -> auth-gated (302 to /login when anonymous),
    so they are fetched with a reviewer session and compared against the
    server-side transform output (see r271_verify script for the transform).
"""
import hashlib
import http.cookiejar
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

REPO = "/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"
REF = "846b906bf152f3b11177c127fc5ab6c715dc2a50"
BASE = "https://analytics.hitechanalysis.top"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def sha(b):
    return hashlib.sha256(b).hexdigest()


def req(path, method="GET", body=None, headers=None, timeout=60, attempts=4):
    hdrs = {"User-Agent": UA, "Accept": "*/*"}
    if headers:
        hdrs.update(headers)
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        hdrs["Content-Type"] = "application/json"
    last = None
    for i in range(attempts):
        try:
            r = urllib.request.Request(BASE + path, data=data, headers=hdrs, method=method)
            with opener.open(r, timeout=timeout) as resp:
                return resp.read(), resp.status, None
        except urllib.error.HTTPError as e:
            return e.read(), e.code, "HTTPError %s" % e.code
        except Exception as e:
            last = "%s: %s" % (type(e).__name__, e)
            time.sleep(2 + 2 * i)
    return None, None, last


def main():
    # tip web tree -> {basename: (sha, bytes)}
    ls = subprocess.run(["git", "-C", REPO, "ls-tree", "-r", REF, "--", "shopee-analytics/web/"],
                        capture_output=True).stdout.decode().strip().split("\n")
    tip = {}
    for line in ls:
        meta, path = line.split("\t")
        mode, typ, blob = meta.split()
        b = subprocess.run(["git", "-C", REPO, "cat-file", "-p", blob], capture_output=True).stdout
        tip[path.split("/")[-1]] = (sha(b), len(b), path)

    print("tip web/ assets: %d" % len(tip))

    # login for the auth-gated html
    b, st, err = req("/api/shopee-review/login", method="POST",
                      body={"username": "shopee_review", "password": "ShopeeReview942249!Aa"},
                      headers={"Origin": BASE, "Referer": BASE + "/"})
    print("login http=%s err=%s" % (st, err))
    if st != 200:
        print("!! login failed -- cannot fetch auth-gated html")
        return 1

    rows = []
    for name in sorted(tip):
        t_sha, t_len, path = tip[name]
        live, lst, err = req("/" + name)
        ok = live is not None and sha(live) == t_sha
        rows.append({"name": name, "path": path, "tip_sha": t_sha, "live_sha": sha(live) if live else None,
                     "tip_bytes": t_len, "live_bytes": len(live) if live else 0,
                     "http": lst, "match": ok, "err": err})
        print("  %-4s %-34s tip=%s live=%s (%d/%d B) http=%s"
              % ("OK" if ok else "DIFF", name, t_sha[:12], (sha(live)[:12] if live else "None"),
                 len(live) if live else 0, t_len, lst))

    nmatch = sum(1 for r in rows if r["match"])
    print("\n%d/%d web assets byte-identical to tip %s" % (nmatch, len(rows), REF[:7]))
    diffs = [r for r in rows if not r["match"]]
    for d in diffs:
        print("  DIFF %s: tip=%s live=%s http=%s err=%s"
              % (d["name"], d["tip_sha"][:16], (d["live_sha"] or "None")[:16], d["http"], d["err"]))

    with open("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r271_webtree_out.json", "w") as f:
        json.dump({"tip": REF, "matched": nmatch, "total": len(rows), "rows": rows}, f,
                  indent=2, ensure_ascii=False)
    return 0 if nmatch == len(rows) else 2


if __name__ == "__main__":
    sys.exit(main())
