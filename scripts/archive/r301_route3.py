#!/usr/bin/env python3
"""Round 301 — 确认线上 app 容器 standalone-server.js 的审阅路由与 tip 一致（base64 内层）。"""
import base64, contextlib, io, os, sys
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0,os.path.join(REPO,"scripts")); import dc  # noqa
INNER=r"""
cd /app/shopee-analytics || exit 1
echo '--- STANDALONE_REVIEW_LINES ---'
grep -nE "review|Reviewer|ROLE_REVIEWER" src/standalone-server.js | head -20
echo '--- OLD_PASSWORD_ROUTE_GREP ---'
grep -nE "shopee-review-password|review/password|REVIEW_PASSWORD" src/standalone-server.js src/reviewer-auth.js | head -10
echo '--- REVIEW_ROUTER_PATHS ---'
grep -nE "router\.(get|post|put|delete)\(" src/reviewer-auth.js | head -20
echo '--- LIVE_SHA_CHECK ---'
sha256sum src/standalone-server.js src/reviewer-auth.js web/about.html
"""
blob=base64.b64encode(INNER.encode()).decode()
cmd=f'docker exec shopee-analytics-app-1 sh -c "echo {blob} | base64 -d | sh"'
dev,_=dc._device_id()
buf=io.StringIO()
with contextlib.redirect_stdout(buf): dc.run_command(cmd,device=dev,timeout_ms=120000)
print(buf.getvalue())
