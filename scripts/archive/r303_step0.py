#!/usr/bin/env python3
"""Round 303 — 第 0 步：公网静态资源 vs fix 分支 tip 逐字节对账。

要点（沿用历史教训）：
  * 基准永远是 fix/shopee-brand-portal-modern-oauth-20261027，不是 main。
  * 比全部 30 个 web 文件，不只 app.js。
  * 线上静态资源偶发超时 → 每文件重试多次，超时 ≠ 缺失。
  * Cloudflare 会往 HTML 里注入 beacon / email-decode.min.js / 邮箱混淆，
    比对前必须归一化；index.html 走 /index%2ehtml 取。
  * 同一轮比对只用一种 fetch 方式。
"""

import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

REPO = "/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"
BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
BASE = "https://analytics.hitechanalysis.top"
WEB_PREFIX = "shopee-analytics/web/"


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout


def ref_manifest(ref):
    names = sh("git -C %s ls-tree -r --name-only %s -- shopee-analytics/web" % (REPO, ref)).split()
    mf = {}
    for name in names:
        sha = sh('git -C %s show "%s:%s" | shasum -a 256 | cut -d" " -f1' % (REPO, ref, name)).strip()
        if sha:
            mf[name.split("shopee-analytics/web/", 1)[1]] = sha
    return mf


def fetch(url, tries=6, timeout=60):
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 workbuddy"})
            resp = urllib.request.urlopen(req, timeout=timeout)
            return resp.read(), None
        except urllib.error.HTTPError as exc:
            return None, "HTTP %s" % exc.code
        except Exception as exc:
            last = exc
            time.sleep(3)
    return None, "TIMEOUT/ERR: %s" % (last,)


# ---------- CF 注入归一化 ----------
BEACON_PATTERNS = [
    r'\n?<!--\s*Cloudflare[^>]*-->\s*',
    r'\n?<!--\s*cf-beacon[^>]*-->\s*',
    r'<script[^>]*beacon[^>]*>\s*</script>\s*',
    r'\n?<!--\s*start cf[^>]*-->\s*',
]
EMAILDECODE_RE = re.compile(
    r'<script[^>]*src=["\'][^"\']*email-decode(?:\.min)?\.js[^"\']*["\'][^>]*>\s*</script>\s*',
    re.I,
)
# 邮箱混淆：a@b → <a href="/cdn-cgi/l/email-protection#HEX">HEX</a> 之类
OBFUSC_RE = re.compile(
    r'<a[^>]*href=["\']/cdn-cgi/l/email-protection[^"\']*["\'][^>]*>.*?</a>',
    re.I | re.S,
)
MAILTO_OBFUSC_RE = re.compile(
    r'<a[^>]*href=["\']mailto:([\w.+%-]+@[\w.-]+)["\'][^>]*>(.*?)</a>',
    re.I | re.S,
)


def normalize_html(text):
    """把 Cloudflare 注入还原，得到可与仓库版本比较的正文。"""
    for pat in BEACON_PATTERNS:
        text = re.sub(pat, "\n", text, flags=re.I)
    text = EMAILDECODE_RE.sub("", text)
    text = OBFUSC_RE.sub("", text)

    def restore(m):
        return "<a href='mailto:%s'>%s</a>" % (m.group(1), m.group(2))

    text = MAILTO_OBFUSC_RE.sub(restore, text)
    # 归一化行尾
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    return text


def prod_url(name):
    if name == "index.html":
        return BASE + "/index%2ehtml"
    return BASE + "/" + name


def main():
    tip = sh("git -C %s rev-parse origin/%s" % (REPO, BRANCH)).strip()
    print("tip(origin/%s) = %s" % (BRANCH, tip))
    mf = ref_manifest("origin/%s" % BRANCH)
    print("web files in tip = %d" % len(mf))

    results = {}
    same = diff = fail = 0
    for name in sorted(mf):
        data, err = fetch(prod_url(name))
        if data is None:
            results[name] = {"status": "FETCH_FAIL", "err": err, "ref_sha": mf[name]}
            fail += 1
            print("FETCH_FAIL  %-40s %s" % (name, err))
            continue
        live_sha = hashlib.sha256(data).hexdigest()
        entry = {"status": "SAME" if live_sha == mf[name] else "DIFF",
                 "live_sha": live_sha, "ref_sha": mf[name], "bytes": len(data)}
        if live_sha != mf[name] and name.endswith(".html"):
            try:
                norm = normalize_html(data.decode("utf-8", "replace"))
                nsha = hashlib.sha256(norm.encode("utf-8")).hexdigest()
                entry["norm_sha"] = nsha
                entry["norm_match"] = (nsha == mf[name])
                # 仓库版本也走一次同样归一化，避免单边归一化
                ref_raw = sh('git -C %s show "%s:%s%s"' % (REPO, tip, WEB_PREFIX, name))
                ref_norm = hashlib.sha256(
                    normalize_html(ref_raw).encode("utf-8")).hexdigest()
                entry["ref_norm_sha"] = ref_norm
                entry["norm_both_match"] = (nsha == ref_norm)
                if nsha == ref_norm:
                    entry["status"] = "SAME_AFTER_CF_NORMALIZE"
            except Exception as exc:
                entry["norm_error"] = str(exc)
        if entry["status"].startswith("SAME"):
            same += 1
        else:
            diff += 1
        results[name] = entry
        print("%-22s %-28s ref=%s live=%s%s" % (
            name, entry["status"], mf[name][:12], live_sha[:12],
            (" norm=%s" % entry.get("norm_sha", "")[:12]) if "norm_sha" in entry else ""))

    print("\nSUMMARY same=%d diff=%d fetch_fail=%d" % (same, diff, fail))
    out = "/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r303_step0_out.json"
    with open(out, "w", encoding="utf-8") as fh:
        json.dump({"tip": tip, "branch": BRANCH, "results": results}, fh, indent=2, ensure_ascii=False)
    print("written:", out)


if __name__ == "__main__":
    main()
