#!/usr/bin/env python3
"""Round 301 — 审阅相关路由在 app 容器内的注册情况（base64 内层脚本，绕开 PS 引号）。"""
import base64, contextlib, io, os, sys
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0,os.path.join(REPO,"scripts")); import dc  # noqa
INNER=r"""
cd /app/shopee-analytics || exit 1
echo '--- REVIEW_ROUTE_REGISTRATIONS ---'
grep -nE "review|grant" src/http-router.js | head -25
echo '--- PASSWORD_ROUTE_SHOULD_BE_GONE ---'
grep -cE "review-password|reviewPassword|/review/password" src/http-router.js src/standalone-server.js src/reviewer-auth.js
echo '--- GRANT_ROUTE_LINES ---'
grep -nE "shop-connection-review|review-grant|reviewGrant" src/http-router.js | head -15
echo '--- REVIEWERAUTH_EXPORTS ---'
node -p "Object.keys(require('/app/shopee-analytics/src/reviewer-auth.js')).join('|')"
echo '--- REVIEWERAUTH_OLD_PASSWORD_FN ---'
grep -cE "hashReviewPassword|verifyReviewPassword" src/reviewer-auth.js
"""
blob=base64.b64encode(INNER.encode()).decode()
cmd=f'docker exec shopee-analytics-app-1 sh -c "echo {blob} | base64 -d | sh"'
dev,_=dc._device_id()
buf=io.StringIO()
with contextlib.redirect_stdout(buf): dc.run_command(cmd,device=dev,timeout_ms=120000)
print(buf.getvalue())
