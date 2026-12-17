#!/usr/bin/env python3
"""Round 276 step-0 (pre-deploy gate) + verification.

Answers ONE question: is production already running the tip of
fix/shopee-brand-portal-modern-oauth-20261027?

Lessons carried over from rounds 25-28, 267-271:
  * compare MULTIPLE files (app.js, index.html, styles.css, tiktok-ui-v1.js)
    -- app.js alone has produced 4 false "needs deploy" verdicts.
  * anonymous endpoint expectations (302 for /connections) MUST be checked with a
    bare cookie-less session; an authenticated session returns 200.
  * the live /index.html is NOT the raw tip file: standalone-server.js applies an
    assetVersion transform (reproduced exactly below).
  * static assets can time out under production load -> retry, then byte-compare.
  * git show <ref>:<path> can print a commit header; use ls-tree + cat-file.
  * `apps` in app/status-all is a LIST of dicts keyed by "role".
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
BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
BASE = "https://analytics.hitechanalysis.top"
OUT = "/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r276_step0_out.json"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
USER = "shopee_review"
PASSWORD = "ShopeeReview942249!Aa"
SHOP_ID = "1326456001"

COMPARED = [
    ("app.js", "shopee-analytics/web/app.js"),
    ("index.html", "shopee-analytics/web/index.html"),
    ("styles.css", "shopee-analytics/web/styles.css"),
    ("tiktok-ui-v1.js", "shopee-analytics/web/tiktok-ui-v1.js"),
]

LOCAL_ASSETS = [
    '/styles.css', '/i18n-v1.js', '/currency-format-v1.js',
    '/shopee-metric-labels.js', '/app.js', '/ad-group-import-async.js',
    '/funnel-ui-v1.js', '/shop-health-ui-v1.js', '/shop-connections-ui-v1.js',
    '/platform-connections-ui-v1.js', '/tiktok-ui-v1.js',
]
INJECTED = ['/date-range-picker-v2.js', '/product-card-ui-v2.js', '/product-card-copy-v2.js',
            '/ad-channel-ui-v3.js', '/product-card-data-contract-v3.js',
            '/product-card-coverage-v4.js', '/table-sort-v1.js', '/auth-ui-v1.js']

out = {"branch": BRANCH}


def sha(b):
    return hashlib.sha256(b).hexdigest()


def sh(cmd):
    return subprocess.run(cmd, capture_output=True).stdout.decode("utf-8", "replace")


def git(*args):
    return sh(["git", "-C", REPO] + list(args))


def tip_blob(ref, path):
    ls = git("ls-tree", ref, "--", path).strip()
    if not ls:
        return None
    blob = ls.split()[2]
    return git("cat-file", "-p", blob).encode("utf-8", "surrogateescape")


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


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Anonymous probes must NOT follow redirects: bare `curl` without -L reports
    302 for /connections, a redirect-following opener reports the final 200 of
    /login and would make production look wrong (round-271 lesson #653)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
anon_opener = urllib.request.build_opener(NoRedirect)


def req(path, method="GET", body=None, headers=None, timeout=60, attempts=4, anon=False):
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
            op = anon_opener if anon else opener
            r = urllib.request.Request(url, data=data, headers=hdrs, method=method)
            with op.open(r, timeout=timeout) as resp:
                return resp.read(), resp.status, dict(resp.headers), None
        except urllib.error.HTTPError as e:
            return e.read(), e.code, dict(e.headers), "HTTPError %s" % e.code
        except Exception as e:
            last = "%s: %s" % (type(e).__name__, e)
            time.sleep(2 + 2 * i)
    return None, None, None, last


def fetch_exact(path, expect_len, anon=False, timeout=60, attempts=6):
    """Fetch until the body length matches both Content-Length and the expected
    byte count (round-274 lesson #665: a truncated body with HTTP 200 used to
    look like a version difference)."""
    body = st = None
    for i in range(attempts):
        body, st, hh, err = req(path, timeout=timeout, attempts=1, anon=anon)
        if body is None:
            time.sleep(2 + 2 * i)
            continue
        clen = hh.get("Content-Length") if hh else None
        if clen is not None and int(clen) != len(body):
            time.sleep(2 + 2 * i)
            continue
        if expect_len is not None and len(body) != expect_len:
            time.sleep(2 + 2 * i)
            continue
        return body, st, hh, err
    return body, st, (hh if hh else {}), err


def check(name, cond, detail=""):
    print("  %-6s %-52s %s" % ("PASS" if cond else "FAIL", name, detail))
    out.setdefault("checks", []).append({"name": name, "pass": bool(cond), "detail": detail})
    return bool(cond)


def main():
    # ---------- 0. remote tip ----------
    git("fetch", "origin", BRANCH)
    tip = git("rev-parse", "origin/" + BRANCH).strip()
    out["tip"] = tip
    print("=== remote tip ===\n  %s" % tip)
    print("  %s" % git("log", "-1", "--format=%h %ad %s", "--date=iso", tip).strip())

    # ---------- 1. login (for authed index.html) ----------
    print("\n=== reviewer login ===")
    b, st, h, err = req("/api/shopee-review/login", method="POST",
                        body={"username": USER, "password": PASSWORD},
                        headers={"Origin": BASE, "Referer": BASE + "/"})
    out["login"] = {"status": st, "error": err}
    print("  login http=%s err=%s" % (st, err))
    check("reviewer login", st == 200)

    # ---------- 2. multi-file comparison ----------
    print("\n=== multi-file comparison (4 required files) ===")
    files = []
    for name, path in COMPARED:
        tb = tip_blob(tip, path)
        live, lst, lhh, lerr = fetch_exact("/" + name, (len(tb) if tb else None) if name != "index.html" else None, anon=(name != "index.html"))
        rec = {"file": name, "tip_sha256": sha(tb) if tb else None,
               "tip_bytes": len(tb) if tb else 0,
               "live_status": lst, "live_error": lerr}
        if name == "index.html":
            if lst == 200 and live:
                m = re.search(rb"\?v=([a-z0-9]+)", live)
                av = m.group(1).decode() if m else None
                rec["assetVersion"] = av
                repro = transform((tb or b"").decode("utf-8", "surrogateescape"), av).encode(
                    "utf-8", "surrogateescape") if av else None
                rec["live_sha256"] = sha(live)
                rec["live_bytes"] = len(live)
                rec["repro_sha256"] = sha(repro) if repro else None
                rec["identical_after_transform"] = (repro == live)
                print("  %-16s tip=%s live=%s repro=%s identical=%s av=%s"
                      % (name, rec["tip_sha256"][:16], rec["live_sha256"][:16],
                         (rec["repro_sha256"] or "")[:16], rec["identical_after_transform"], av))
            else:
                print("  %-16s authed fetch failed http=%s err=%s" % (name, lst, lerr))
                rec["identical_after_transform"] = False
        else:
            if live is not None:
                rec["live_sha256"] = sha(live)
                rec["live_bytes"] = len(live)
                rec["identical"] = (live == tb)
                print("  %-16s tip=%s live=%s identical=%s"
                      % (name, rec["tip_sha256"][:16], rec["live_sha256"][:16], rec["identical"]))
            else:
                rec["identical"] = False
                print("  %-16s live fetch failed err=%s" % (name, lerr))
        files.append(rec)

    out["files"] = files
    all_same = all(
        f.get("identical") if f["file"] != "index.html" else f.get("identical_after_transform")
        for f in files)
    out["all_same"] = all_same
    check("all 4 files byte-identical to tip", all_same)

    # ---------- 3. discrimination self-proof ----------
    print("\n=== discrimination self-proof (does the transform test have resolving power?) ===")
    proof = {}
    live_idx = next((f for f in files if f["file"] == "index.html"), {})
    av = live_idx.get("assetVersion")
    for cand in ["520c65b", "04b3692"]:
        cb = tip_blob(cand, "shopee-analytics/web/index.html")
        if not cb:
            proof[cand] = {"note": "commit not found locally"}
            print("  %-10s not found locally" % cand)
            continue
        c = sha(transform(cb.decode("utf-8", "surrogateescape"), av).encode("utf-8", "surrogateescape"))
        proof[cand] = {"transformed_sha256": c}
        print("  %-10s transformed=%s" % (cand, c[:16]))
    out["discrimination"] = proof
    if "520c65b" in proof and "transformed_sha256" in proof["520c65b"]:
        differs = proof["520c65b"]["transformed_sha256"] != live_idx.get("live_sha256")
        check("transform discriminates (520c65b != live)", differs,
              "520c65b=%s live=%s" % (proof["520c65b"]["transformed_sha256"][:16],
                                     (live_idx.get("live_sha256") or "")[:16]))
    else:
        out.setdefault("checks", []).append({"name": "transform discriminates", "pass": None,
                                            "detail": "520c65b not available locally"})

    # ---------- 4. schema proof ----------
    print("\n=== schema: tiktok_creator_daily ===")
    sblob = tip_blob(tip, "shopee-analytics/schema.sql")
    sql = (sblob or b"").decode("utf-8", "replace")
    out["schema_sql"] = {"sha256": sha(sblob) if sblob else None, "bytes": len(sblob or b""),
                          "lines": len(sql.splitlines()),
                          "create_table_count": len(re.findall(r"CREATE TABLE", sql)),
                          "has_tiktok_creator_daily": "tiktok_creator_daily" in sql}
    print("  tip schema.sql: %d lines, %d CREATE TABLE, tiktok_creator_daily present=%s"
          % (out["schema_sql"]["lines"], out["schema_sql"]["create_table_count"],
             out["schema_sql"]["has_tiktok_creator_daily"]))
    b1, st1, _, _ = req("/api/shopee-analytics/tiktok/shops/%s/creators" % SHOP_ID)
    try:
        tj = json.loads(b1)
    except Exception:
        tj = {}
    out["tiktok_real"] = {"status": st1, "body": tj}
    print("  real shop  http=%s body=%s" % (st1, json.dumps(tj, ensure_ascii=False)[:150]))
    b2, st2, _, _ = req("/api/shopee-analytics/tiktok/shops/999/creators")
    out["tiktok_fake"] = {"status": st2, "raw": (b2 or b"").decode("utf-8", "replace")[:250]}
    print("  fake shop  http=%s body=%s" % (st2, out["tiktok_fake"]["raw"][:110]))
    check("tiktok_creator_daily exists (real shop 200)", st1 == 200 and "rows" in tj,
          "creatorCount=%s" % (tj.get("summary") or {}).get("creatorCount"))
    check("fake shop 403 not 500 (permission before query)", st2 == 403)

    # ---------- 5. anonymous endpoint checks (task's expected values) ----------
    print("\n=== anonymous endpoint checks (bare curl semantics) ===")
    for path, expect in [("/connections.html", 200), ("/connections", 302)]:
        _, s, hh, _ = req(path, anon=True)
        out.setdefault("anon_endpoints", {})[path] = {"status": s, "expect": expect,
                                                      "location": hh.get("Location")}
        check("anon %s -> %d" % (path, expect), s == expect, "got %s" % s)
    hb, hs, _, _ = req("/api/shopee-analytics/health", anon=True)
    try:
        hj = json.loads(hb)
    except Exception:
        hj = {}
    out["health"] = {"status": hs, "body": hj}
    print("  health http=%s body=%s" % (hs, json.dumps(hj, ensure_ascii=False)))
    check("health 200 {ok:true}", hs == 200 and hj.get("ok") is True)

    # ---------- 6. backup panel + app roles ----------
    b, st, _, _ = req("/api/shopee-analytics/status?shop_id=%s" % SHOP_ID)
    try:
        stt = json.loads(b)
    except Exception:
        stt = {}
    bk = stt.get("backup") or {}
    out["backup"] = {"status": st, "backup": bk}
    print("  backup.ok=%s fileName=%s sizeBytes=%s error=%s"
          % (bk.get("ok"), bk.get("fileName"), bk.get("sizeBytes"), bk.get("error")))

    b, st, _, _ = req("/api/shopee-analytics/app/status-all")
    try:
        sa = json.loads(b)
    except Exception:
        sa = {}
    apps = sa.get("apps")
    keys = list(apps.keys()) if isinstance(apps, dict) else [
        x.get("role") for x in apps] if isinstance(apps, list) else []
    out["apps"] = {"status": st, "roles": keys}
    print("  app/status-all http=%s roles=%s" % (st, keys))

    with open(OUT, "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
    npass = sum(1 for c in out["checks"] if c["pass"])
    print("\n%d/%d checks passed" % (npass, len(out["checks"])))
    print("NEEDS_DEPLOY=%s" % (not all_same))
    return 0


if __name__ == "__main__":
    sys.exit(main())
