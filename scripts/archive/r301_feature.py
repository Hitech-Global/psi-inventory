#!/usr/bin/env python3
"""Round 301 — 新功能（7ff9ec7 审阅通行证）是否在线生效（DC 通道，只读）。"""
import contextlib, io, os, sys
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0,os.path.join(REPO,"scripts")); import dc  # noqa
PS=r"""
$ErrorActionPreference='Continue'
Write-Output '### R301-FEATURE ###'
Write-Output '--- ROUTE_GREP_COUNTS ---'
docker exec shopee-analytics-app-1 sh -c "grep -c 'router.get' /app/shopee-analytics/src/http-router.js" 2>&1
Write-Output '--- REVIEW_ROUTES_IN_SOURCE ---'
docker exec shopee-analytics-app-1 sh -c "grep -n \"review\|grant\" /app/shopee-analytics/src/http-router.js | head -20" 2>&1
Write-Output '--- REVIEWERAUTH_EXPORTS ---'
docker exec shopee-analytics-app-1 node -p "Object.keys(require('/app/shopee-analytics/src/reviewer-auth.js')).join('|')" 2>&1
Write-Output '--- ISSUE_GRANT_SCRIPT_EXISTS ---'
docker exec shopee-analytics-app-1 ls -la /app/shopee-analytics/scripts/issue-review-grant.cjs 2>&1
Write-Output '--- PROBE_REVIEW_PATH ---'
try { $c=(Invoke-WebRequest -Uri 'http://127.0.0.1:3090/review' -UseBasicParsing -TimeoutSec 10).StatusCode } catch { $c = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 } }
Write-Output ("  /review -> " + $c)
try { $c=(Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 10).Content } catch { $c = $_.Exception.Message }
Write-Output ("  health -> " + $c)
Write-Output '### R301-FEATURE-END ###'
"""
dev,_=dc._device_id()
buf=io.StringIO()
with contextlib.redirect_stdout(buf): dc.run_command(PS,device=dev)
print(buf.getvalue())
