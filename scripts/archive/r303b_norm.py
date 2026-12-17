#!/usr/bin/env python3
"""Round 303b — CF 注入归一化后重比（修正 r303_step0 的归一化逻辑）。

问题：r303_step0 用 urllib（UA 带 Mozilla）取，Cloudflare 注入
  1) beacon.min.js 脚本标签
  2) 邮箱混淆 <a href="/cdn-cgi/l/email-protection#HEX"><span class="__cf_email__" ...>[email&#160;protected]</span></a>
curl（UA 无 Mozilla）不注入 beacon 但仍混淆邮箱 → 两条路径取得的字节不同，
但内容是同一份。

本脚本：把 CF 的三类注入（beacon / email-decode.min.js / 邮箱混淆）
在**两侧同时**还原后逐字节比对。
"""

import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

REPO = "/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"
BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
BASE = "https://analytics.hitechanalysis.top"
TIP = "7f479c4b4523b90c09035768eca8882783203d56"

BEACON_TAG = re.compile(
    r'<script[^>]*static\.cloudflareinsights\.com/beacon(?:\.min)?\.js[^>]*>\s*</script>\s*',
    re.I | re.S,
)
BEACON_INLINE = re.compile(
    r'<script[^>]*data-cf-beacon[^>]*>\s*</script>\s*', re.I | re.S)
CF_COMMENT = re.compile(r'<!--\s*cf-[^>]*-->\s*', re.I)
EMAILDECODE = re.compile(
    r'<script[^>]*email-decode(?:\.min)?\.js[^>]*>\s*</script>\s*', re.I)
CF_MAIL_A = re.compile(
    r'<a[^>]*href=["\']/cdn-cgi/l/email-protection#([0-9a-fA-F]+)["\'][^>]*>'
    r'<span[^>]*class=["\']__cf_email__["\'][^>]*>.*?</span>\s*</a>',
    re.I | re.S)


def cf_decode_email(hexstr):
    """CF 邮箱保护解码：首字节为 XOR key，其余逐字节异或。"""
    try:
        raw = bytes.fromhex(hexstr)
    except ValueError:
        return None
    if not raw:
        return None
    key = raw[0]
    try:
        return bytes(b ^ key for b in raw[1:]).decode("utf-8", "replace")
    except Exception:
        return None


def normalize(text):
    out = text.replace("\r\n", "\n").replace("\r", "\n")
    out = BEACON_TAG.sub("", out)
    out = BEACON_INLINE.sub("", out)
    out = CF_COMMENT.sub("", out)
    out = EMAILDECODE.sub("", out)

    def restore(m):
        addr = cf_decode_email(m.group(1))
        if not addr:
            return m.group(0)
        return "<a href=\"mailto:%s\">%s</a>" % (addr, addr)

    out = CF_MAIL_A.sub(restore, out)
    # 去掉尾部多余空行（注入常带换行）
    out = re.sub(r"\n{3,}", "\n\n", out)
    return out


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout


def fetch(url, tries=6, timeout=60):
    for _ in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 workbuddy"})
            return urllib.request.urlopen(req, timeout=timeout).read()
        except Exception:
            continue
    return None


def main():
    names = sh("git -C %s ls-tree -r --name-only %s -- shopee-analytics/web" % (REPO, TIP)).split()
    report = {}
    same = diff = fail = 0
    for full in names:
        name = full.split("shopee-analytics/web/", 1)[1]
        ref_raw = sh('git -C %s show "%s:%s"' % (REPO, TIP, full)).replace("\r\n", "\n")
        url = BASE + ("/index%2ehtml" if name == "index.html" else "/" + name)
        data = fetch(url)
        if data is None:
            print("FETCH_FAIL %s" % name)
            fail += 1
            continue
        live_txt = data.decode("utf-8", "replace")
        live_norm = normalize(live_txt)
        ref_norm = normalize(ref_raw)
        live_sha = hashlib.sha256(live_norm.encode("utf-8")).hexdigest()
        ref_sha = hashlib.sha256(ref_norm.encode("utf-8")).hexdigest()
        raw_live = hashlib.sha256(data).hexdigest()
        raw_ref = hashlib.sha256(ref_raw.encode("utf-8")).hexdigest()
        entry = {
            "raw_live_sha": raw_live, "raw_ref_sha": raw_ref,
            "norm_live_sha": live_sha, "norm_ref_sha": ref_sha,
            "identical_raw": raw_live == raw_ref,
            "identical_normalized": live_sha == ref_sha,
        }
        report[name] = entry
        ok = entry["identical_normalized"]
        if ok:
            same += 1
        else:
            diff += 1
        print("%-32s raw=%-5s norm=%-5s  norm_sha=%s ref_norm_sha=%s" % (
            name, "SAME" if entry["identical_raw"] else "DIFF",
            "SAME" if ok else "DIFF", live_sha[:12], ref_sha[:12]))

    print("\nSUMMARY normalized: same=%d diff=%d fetch_fail=%d  (raw same=%d)" % (
        same, diff, fail, sum(1 for e in report.values() if e["identical_raw"])))
    out = "/Users/wwt46/WorkBuddy/automation-2026-11-01-11-49-34/r303b_norm_out.json"
    with open(out, "w", encoding="utf-8") as fh:
        json.dump({"tip": TIP, "branch": BRANCH, "files": report}, fh, indent=2, ensure_ascii=False)
    print("written:", out)


if __name__ == "__main__":
    main()
