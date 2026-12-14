#!/usr/bin/env python3
"""Round 271 verification (authed): prove the running container serves tip code
byte-for-byte and that tiktok_creator_daily exists in production.

Lessons carried over from rounds 25-28 / 267-270:
  * anonymous endpoint expectations (302 for /connections) MUST be checked with a
    bare cookie-less session -- an authenticated session returns 200 and would
    make a healthy production look broken.
  * the live /index.html is NOT the raw tip file: standalone-server.js applies an
    assetVersion transform (see transform()).  Reproduce it exactly:
      - JS String.replace(string,...) replaces only the FIRST occurrence
      - assets are visited in order: LOCAL_ASSETS (declared order) first, then
        assets discovered by regex in the tip html, de-duplicated
      - the 8 injected scripts are joined with "\n" and replace "</body>"
      - note the newline before and after the injected block
  * static assets can time out under production load -> retry, then byte-compare.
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
REFNAME = "fix/shopee-brand-portal-modern-oauth-20261027"
BASE = "https://analytics.hitechanalysis.top"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
USER = "shopee_review"
PASSWORD = "ShopeeReview942249!Aa"
SHOP_ID = "1326456001"

out = {"tip": REF, "branch": REFNAME}

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

LOCAL_ASSETS = [
    '/styles.css', '/i18n-v1.js', '/currency-format-v1.js',
    '/shopee-metric-labels.js', '/app.js', '/ad-group-import-async.js',
    '/funnel-ui-v1.js', '/shop-health-ui-v1.js', '/shop-connections-ui-v1.js',
    '/platform-connections-ui-v1.js', '/tiktok-ui-v1.js',
]
INJECTED = ['/date-range-picker-v2.js', '/product-card-ui-v2.js', '/product-card-copy-v2.js',
            '/ad-channel-ui-v3.js', '/product-card-data-contract-v3.js',
            '/product-card-coverage-v4.js', '/table-sort-v1.js', '/auth-ui-v1.js']


def sha(b):
    return hashlib.sha256(b).hexdigest()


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
    for i in range(attempts):
        try:
            r = urllib.request.Request(url, data=data, headers=hdrs, method=method)
            with opener.open(r, timeout=timeout) as resp:
                return resp.read(), resp.status, dict(resp.headers), None
        except urllib.error.HTTPError as e:
            return e.read(), e.code, dict(e.headers), "HTTPError %s" % e.code
        except Exception as e:
            last = "%s: %s" % (type(e).__name__, e)
            time.sleep(2 + 2 * i)
    return None, None, None, last


def tip_blob(path):
    ls = subprocess.run(["git", "-C", REPO, "ls-tree", REF, "--", path],
                        capture_output=True).stdout.decode().strip()
    if not ls:
        return None
    blob = ls.split()[2]
    p = subprocess.run(["git", "-C", REPO, "cat-file", "-p", blob], capture_output=True)
    return p.stdout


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


def check(name, cond, detail=""):
    print("  %-6s %-48s %s" % ("PASS" if cond else "FAIL", name, detail))
    out.setdefault("checks", []).append({"name": name, "pass": bool(cond), "detail": detail})
    return bool(cond)


def main():
    # ---------- 1. login ----------
    print("=== reviewer login ===")
    b, st, h, err = req("/api/shopee-review/login", method="POST",
                        body={"username": USER, "password": PASSWORD},
                        headers={"Origin": BASE, "Referer": BASE + "/"})
    out["login"] = {"status": st, "error": err, "cookies": [c.name for c in jar]}
    print("  login http=%s cookies=%s" % (st, [c.name for c in jar]))
    check("reviewer login", st == 200 and b"ok" in (b or b""))
    if st != 200:
        with open("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r271_verify_out.json", "w") as f:
            json.dump(out, f, indent=2, ensure_ascii=False)
        return 1

    # ---------- 2. authed /index.html byte-for-byte vs tip+transform ----------
    print("\n=== authed /index.html vs tip (assetVersion transform) ===")
    live, st, _, err = req("/index.html")
    out["index_html"] = {"status": st, "bytes": len(live or b""), "error": err}
    m = re.search(rb"\?v=([a-z0-9]+)", live or b"")
    av = m.group(1).decode() if m else None
    out["index_html"]["assetVersion"] = av
    print("  authed /index.html http=%s bytes=%d assetVersion=%s" % (st, len(live or b""), av))
    tipb = tip_blob("shopee-analytics/web/index.html")
    out["index_html"]["tip_bytes"] = len(tipb or b"")
    out["index_html"]["tip_sha256"] = sha(tipb or b"")
    repro = transform((tipb or b"").decode("utf-8"), av).encode("utf-8")
    out["index_html"]["live_sha256"] = sha(live or b"")
    out["index_html"]["repro_sha256"] = sha(repro)
    out["index_html"]["identical"] = (live == repro)
    print("  live  sha=%s" % sha(live or b""))
    print("  repro sha=%s" % sha(repro))
    check("authed /index.html == tip+transform (byte-for-byte)", live == repro,
          "live=%s repro=%s" % (sha(live or b"")[:16], sha(repro)[:16]))
    if av:
        try:
            import datetime
            ts = datetime.datetime.fromtimestamp(int(av, 36) / 1000)
            out["index_html"]["assetVersion_time"] = ts.strftime("%Y-%m-%d %H:%M:%S")
            print("  assetVersion decode -> %s (container start time)" % ts.strftime("%Y-%m-%d %H:%M:%S"))
        except Exception:
            pass

    # ---------- 3. authed /connections vs tip connections.html ----------
    print("\n=== authed /connections vs tip connections.html ===")
    lc, stc, _, _ = req("/connections")
    tipc = tip_blob("shopee-analytics/web/connections.html")
    out["connections"] = {"status": stc, "bytes": len(lc or b""),
                          "tip_bytes": len(tipc or b""), "identical": lc == tipc}
    print("  authed /connections http=%s bytes=%d | tip %d B | identical=%s"
          % (stc, len(lc or b""), len(tipc or b""), lc == tipc))
    check("authed /connections == tip connections.html", lc == tipc)

    # ---------- 4. schema proof: tiktok_creator_daily ----------
    print("\n=== schema proof: tiktok_creator_daily ===")
    b1, st1, _, _ = req("/api/shopee-analytics/tiktok/shops/%s/creators" % SHOP_ID)
    try:
        tj = json.loads(b1)
    except Exception:
        tj = {}
    out["tiktok_creators_real"] = {"status": st1, "body": tj}
    print("  real shop http=%s body=%s" % (st1, json.dumps(tj, ensure_ascii=False)[:160]))
    check("tiktok creators 200 (table exists)", st1 == 200 and "rows" in tj,
          "creatorCount=%s" % (tj.get("summary") or {}).get("creatorCount"))
    b2, st2, _, _ = req("/api/shopee-analytics/tiktok/shops/999/creators")
    out["tiktok_creators_fake"] = {"status": st2, "raw": (b2 or b"").decode("utf-8", "replace")[:300]}
    print("  fake shop http=%s body=%s" % (st2, (b2 or b"").decode("utf-8", "replace")[:120]))
    check("fake shop 403 (not 500 => table exists)", st2 == 403)

    # ---------- 5. backup panel ----------
    print("\n=== backup panel ===")
    b, st, _, _ = req("/api/shopee-analytics/status?shop_id=%s" % SHOP_ID)
    try:
        stt = json.loads(b)
    except Exception:
        stt = {}
    bk = stt.get("backup") or {}
    out["backup"] = {"status": st, "backup": bk}
    print("  status http=%s backup.ok=%s fileName=%s sizeBytes=%s error=%s"
          % (st, bk.get("ok"), bk.get("fileName"), bk.get("sizeBytes"), bk.get("error")))

    # ---------- 6. app role list ----------
    b, st, _, _ = req("/api/shopee-analytics/app/status-all")
    try:
        sa = json.loads(b)
    except Exception:
        sa = {}
    apps = sa.get("apps")
    apps_keys = list(apps.keys()) if isinstance(apps, dict) else [
        (x.get("app") or x.get("id")) for x in apps] if isinstance(apps, list) else []
    out["apps"] = {"status": st, "keys": apps_keys}
    print("  app/status-all http=%s apps=%s" % (st, apps_keys))

    with open("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r271_verify_out.json", "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
    npass = sum(1 for c in out["checks"] if c["pass"])
    print("\n%d/%d checks passed" % (npass, len(out["checks"])))
    return 0 if npass == len(out["checks"]) else 2


if __name__ == "__main__":
    sys.exit(main())
