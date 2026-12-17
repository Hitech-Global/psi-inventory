#!/usr/bin/env python3
"""Round 270 independent verification of the live production site.

Does NOT trust the deploy script; probes production directly:
  1. reviewer login -> shopee_review_session cookie
  2. /api/shopee-auth/me            -> role (proves auth channel works)
  3. /api/shopee-analytics/app/status-all -> tip-only response shape (proves tip server code)
  4. tiktok creators endpoint 200 vs shops/999 -> 403 (proves tiktok_creator_daily table exists)
  5. /api/shopee-analytics/status?shop_id=... -> backup panel state
  6. authed /index.html -> assetVersion -> container start time
  7. plain endpoints: /connections.html, /connections, health, /, /login.html
"""
import hashlib
import http.cookiejar
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

REPO = "/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"
REF = "origin/fix/shopee-brand-portal-modern-oauth-20261027"
BASE = "https://analytics.hitechanalysis.top"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
USER = "shopee_review"
PASSWORD = "ShopeeReview942249!Aa"
SHOP_ID = "1326456001"

out = {}

jar = http.cookiejar.CookieJar()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar), NoRedirect())


def req(path, method="GET", body=None, headers=None, timeout=60, attempts=4):
    url = path if path.startswith("http") else BASE + path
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


def sh(args, binary=False):
    p = subprocess.run(args, capture_output=True)
    return (p.stdout if binary else p.stdout.decode("utf-8", "replace")), p.returncode


def check(name, cond, detail=""):
    print("  %-6s %-46s %s" % ("PASS" if cond else "FAIL", name, detail))
    out.setdefault("checks", []).append({"name": name, "pass": bool(cond), "detail": detail})
    return bool(cond)


def main():
    # ---------- 1. reviewer login ----------
    print("=== reviewer login ===")
    b, st, h, err = req("/api/shopee-review/login", method="POST",
                        body={"username": USER, "password": PASSWORD},
                        headers={"Origin": BASE, "Referer": BASE + "/"})
    print("  login http=%s body=%s" % (st, (b or b"")[:120]))
    out["login"] = {"status": st, "error": err,
                    "body": (b or b"").decode("utf-8", "replace")[:300]}
    cookies = [c.name for c in jar]
    out["login"]["cookies"] = cookies
    check("reviewer login", st == 200 and b"ok" in (b or b""), "http=%s cookies=%s" % (st, cookies))
    if st != 200:
        print("!! login failed, aborting authed checks")
        with open("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r270_verify_out.json", "w") as f:
            json.dump(out, f, indent=2, ensure_ascii=False)
        return 1

    # ---------- 2. /api/shopee-auth/me ----------
    print("\n=== authed API ===")
    b, st, h, err = req("/api/shopee-auth/me")
    me = json.loads(b.decode("utf-8", "replace")) if b else {}
    role = (me.get("user") or {}).get("role") or me.get("role")
    out["me"] = {"status": st, "role": role, "body": me}
    print("  /api/shopee-auth/me http=%s role=%s" % (st, role))
    check("/api/shopee-auth/me 200 + role", st == 200 and bool(role), "role=%s" % role)

    # ---------- 3. app/status-all : tip-only response shape ----------
    b, st, h, err = req("/api/shopee-analytics/app/status-all")
    sa = json.loads(b.decode("utf-8", "replace")) if b else {}
    apps = sa.get("apps")
    if isinstance(apps, dict):
        apps_keys = list(apps.keys())
    elif isinstance(apps, list):
        apps_keys = [a.get("app") or a.get("id") or a.get("role") or str(a)[:24] if isinstance(a, dict) else str(a)[:24]
                     for a in apps]
    else:
        apps_keys = []
    out["status_all"] = {"status": st, "body": sa}
    print("  app/status-all http=%s shopIds=%s apps=%s" % (st, sa.get("shopIds"), apps_keys))
    check("app/status-all 200 + shopIds (tip shape)", st == 200 and sa.get("shopIds"),
          "shopIds=%s apps=%d" % (sa.get("shopIds"), len(apps_keys)))

    # ---------- 4. tiktok_creator_daily existence proof ----------
    print("\n=== schema proof: tiktok_creator_daily ===")
    b, st, h, err = req("/api/shopee-analytics/tiktok/shops/%s/creators" % SHOP_ID)
    body_txt = (b or b"").decode("utf-8", "replace")
    try:
        tj = json.loads(body_txt)
    except Exception:
        tj = {}
    out["tiktok_creators_real"] = {"status": st, "body": tj, "raw": body_txt[:300]}
    print("  real shop  http=%s body=%s" % (st, body_txt[:180]))
    check("tiktok creators 200 (table exists)", st == 200 and "rows" in tj,
          "http=%s rows=%s summary=%s" % (st, tj.get("rows") if "rows" in tj else None,
                                          (tj.get("summary") or {}).get("creatorCount")))

    b2, st2, h2, err2 = req("/api/shopee-analytics/tiktok/shops/999/creators")
    body2 = (b2 or b"").decode("utf-8", "replace")
    out["tiktok_creators_fake"] = {"status": st2, "raw": body2[:300]}
    print("  fake shop  http=%s body=%s" % (st2, body2[:120]))
    check("negative control 403 (not 500)", st2 == 403, "http=%s" % st2)

    # ---------- 5. backup panel ----------
    print("\n=== backup panel ===")
    b, st, h, err = req("/api/shopee-analytics/status?shop_id=%s" % SHOP_ID)
    stt = json.loads(b.decode("utf-8", "replace")) if b else {}
    bk = stt.get("backup") or {}
    out["backup"] = {"status": st, "backup": bk}
    print("  status http=%s backup.ok=%s fileName=%s sizeBytes=%s error=%s" % (
        st, bk.get("ok"), bk.get("fileName"), bk.get("sizeBytes"),
        (bk.get("error") or "")[:90]))

    # ---------- 6. authed /index.html -> assetVersion -> container start ----------
    print("\n=== server code version (assetVersion) ===")
    b, st, h, err = req("/index.html")
    live_idx = b or b""
    out["authed_index_html"] = {"status": st, "bytes": len(live_idx),
                                "sha256": hashlib.sha256(live_idx).hexdigest()}
    print("  authed /index.html http=%s bytes=%d sha=%s" % (
        st, len(live_idx), out["authed_index_html"]["sha256"][:16]))
    m = re.search(rb"\?v=([a-z0-9]+)", live_idx)
    av = m.group(1).decode() if m else None
    out["assetVersion"] = av
    if av:
        try:
            ts = int(av, 36) / 1000.0
            import datetime
            out["container_start"] = datetime.datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S %z")
            print("  assetVersion=%s -> container start %s" % (av, out["container_start"]))
        except Exception as e:
            print("  assetVersion=%s (ts parse failed %s)" % (av, e))
        # reproduce tip index.html transformation and compare
        tipb, rc = sh(["git", "-C", REPO, "show", REF + ":shopee-analytics/web/index.html"], binary=True)
        repro = tipb.replace(b"?v=", b"?v=" + av.encode()) if tipb else None
        # server replaces the version query param on asset URLs; do a targeted compare
        if repro:
            live_norm = re.sub(rb"\?v=[a-z0-9]+", b"?v=X", live_idx)
            repro_norm = re.sub(rb"\?v=[a-z0-9]+", b"?v=X", repro)
            same = hashlib.sha256(live_norm).hexdigest() == hashlib.sha256(repro_norm).hexdigest()
            out["index_html_matches_tip_transformed"] = same
            print("  normalized index.html == tip(index.html, v=%s): %s" % (av, same))
            check("authed /index.html == tip transformed", same, "av=%s" % av)
    else:
        out["index_html_matches_tip_transformed"] = None
        check("authed /index.html == tip transformed", False, "no assetVersion found")

    # ---------- 7. plain endpoints (task-required) ----------
    print("\n=== task-required endpoints ===")
    for path, expect, label in [("/connections.html", 200, "/connections.html"),
                                ("/connections", 302, "/connections (unauth)"),
                                ("/api/shopee-analytics/health", 200, "health"),
                                ("/", 302, "/"),
                                ("/login.html", 200, "/login.html")]:
        b, st, h, err = req(path)
        loc = (h or {}).get("Location") or (h or {}).get("location")
        out.setdefault("endpoints", {})[label] = {"status": st, "bytes": len(b or b""), "location": loc}
        print("  %-26s http=%s bytes=%s loc=%s" % (label, st, len(b or b""), loc))
        check("%s -> %s" % (label, expect), st == expect, "http=%s" % st)

    hb, hst, _, _ = req("/api/shopee-analytics/health")
    out["health"] = {"status": hst, "body": (hb or b"").decode("utf-8", "replace")}
    print("  health body: %s" % out["health"]["body"])

    # ---------- 8. DC channel device registry ----------
    print("\n=== Desktop Commander channel ===")
    b, rc = sh(["python3", REPO + "/scripts/dc.py", "devices"], binary=True)
    out["dc_devices"] = {"rc": rc, "out": (b or b"").decode("utf-8", "replace")[:1500]}
    print((b or b"").decode("utf-8", "replace")[:1200])

    passed = sum(1 for c in out["checks"] if c["pass"])
    total = len(out["checks"])
    out["summary"] = {"passed": passed, "total": total}
    with open("/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r270_verify_out.json", "w") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
    print("\nVERIFY_RESULT=%s %d/%d" % ("PASS" if passed == total else "FAIL", passed, total))
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
