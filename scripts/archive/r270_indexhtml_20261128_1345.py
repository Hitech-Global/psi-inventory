#!/usr/bin/env python3
"""Round 270: reproduce standalone-server.js's assetVersion transform on the tip
index.html and compare byte-for-byte with the live authenticated /index.html.

This is the runtime proof that the container is running tip code (not just that
the static file matches).
"""
import hashlib
import http.cookiejar
import json
import re
import subprocess
import sys
import urllib.error
import urllib.request

REPO = "/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"
REF = "origin/fix/shopee-brand-portal-modern-oauth-20261027"
BASE = "https://analytics.hitechanalysis.top"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def req(path, method="GET", body=None, headers=None, timeout=60, attempts=4):
    url = BASE + path
    hdrs = {"User-Agent": UA, "Accept": "*/*"}
    if headers:
        hdrs.update(headers)
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        hdrs["Content-Type"] = "application/json"
    last = None
    for _ in range(attempts):
        try:
            r = urllib.request.Request(url, data=data, headers=hdrs, method=method)
            with opener.open(r, timeout=timeout) as resp:
                return resp.read(), resp.status, None
        except urllib.error.HTTPError as e:
            return e.read(), e.code, "HTTPError %s" % e.code
        except Exception as e:
            last = "%s: %s" % (type(e).__name__, e)
    return None, None, last


LOCAL_ASSETS = [
    '/styles.css', '/i18n-v1.js', '/currency-format-v1.js',
    '/shopee-metric-labels.js', '/app.js', '/ad-group-import-async.js',
    '/funnel-ui-v1.js', '/shop-health-ui-v1.js', '/shop-connections-ui-v1.js',
    '/platform-connections-ui-v1.js', '/tiktok-ui-v1.js',
]
INJECTED = ['/date-range-picker-v2.js', '/product-card-ui-v2.js', '/product-card-copy-v2.js',
            '/ad-channel-ui-v3.js', '/product-card-data-contract-v3.js',
            '/product-card-coverage-v4.js', '/table-sort-v1.js', '/auth-ui-v1.js']


def transform(index_html, av):
    assets = []
    for a in LOCAL_ASSETS:
        if a not in assets:
            assets.append(a)
    for m in re.finditer(r'(?:src|href)="(/[a-z0-9._\-/]+\.(?:js|css))"', index_html):
        if m.group(1) not in assets:
            assets.append(m.group(1))
    for asset in assets:
        index_html = index_html.replace(asset, "%s?v=%s" % (asset, av), 1)
    injected = "\n".join('  <script src="%s?v=%s" defer></script>' % (s, av) for s in INJECTED)
    return index_html.replace('</body>', injected + "\n</body>")


def main():
    b, st, err = req("/api/shopee-review/login", method="POST",
                      body={"username": "shopee_review", "password": "ShopeeReview942249!Aa"},
                      headers={"Origin": BASE, "Referer": BASE + "/"})
    print("login http=%s" % st)
    if st != 200:
        return 1

    live, st, err = req("/index.html")
    print("authed /index.html http=%s bytes=%d" % (st, len(live or b"")))
    m = re.search(rb"\?v=([a-z0-9]+)", live or b"")
    av = m.group(1).decode() if m else None
    print("assetVersion = %s" % av)

    tipb = subprocess.run(["git", "-C", REPO, "show", REF + ":shopee-analytics/web/index.html"],
                           capture_output=True).stdout
    print("tip index.html bytes=%d sha=%s" % (len(tipb), hashlib.sha256(tipb).hexdigest()[:16]))

    repro = transform(tipb.decode("utf-8"), av).encode("utf-8")
    live_sha = hashlib.sha256(live).hexdigest()
    repro_sha = hashlib.sha256(repro).hexdigest()
    print("live  sha = %s (%d B)" % (live_sha, len(live)))
    print("repro sha = %s (%d B)" % (repro_sha, len(repro)))
    same = live == repro
    print("BYTE-FOR-BYTE IDENTICAL: %s" % same)
    if not same:
        for i in range(min(len(live), len(repro))):
            if live[i] != repro[i]:
                print("first diff at byte %d" % i)
                print("  live : %r" % live[max(0, i - 60):i + 60])
                print("  repro: %r" % repro[max(0, i - 60):i + 60])
                break
        else:
            print("common prefix identical; length differs by %d" % (len(live) - len(repro)))

    # also verify /connections (authed) equals tip connections.html byte-for-byte
    lc, stc, _ = req("/connections")
    tipc = subprocess.run(["git", "-C", REPO, "show", REF + ":shopee-analytics/web/connections.html"],
                          capture_output=True).stdout
    print("\nauthed /connections http=%s bytes=%d  tip connections.html bytes=%d  identical=%s"
          % (stc, len(lc or b""), len(tipc), lc == tipc))

    res = {"assetVersion": av, "live_sha256": live_sha, "repro_sha256": repro_sha,
           "identical": same, "live_bytes": len(live or b""), "tip_bytes": len(tipb),
           "connections_identical": lc == tipc}
    with open("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r270_indexhtml_out.json", "w") as f:
        json.dump(res, f, indent=2)
    return 0 if same else 1


if __name__ == "__main__":
    sys.exit(main())
