#!/usr/bin/env python3
"""Round 301 — worker 容器的 web/ 差异是否有对外影响 + 生产机当前 HEAD。"""
import base64, contextlib, io, os, sys
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0,os.path.join(REPO,"scripts")); import dc  # noqa
INNER=r"""
echo '--- WORKER_LISTEN_OR_NOT ---'
grep -cE 'express|createServer|\.listen\(' /app/shopee-analytics/scripts/sync-scheduler.cjs
echo '--- WORKER_REFERENCES_WEB ---'
grep -cE 'i18n-v1\.js|styles\.css|connections\.html' /app/shopee-analytics/scripts/sync-scheduler.cjs
echo '--- WORKER_CWD_FILES ---'
ls /app/shopee-analytics/web 2>/dev/null | head -5
echo '--- APP_HAS_NEWEST ---'
sha256sum /app/shopee-analytics/web/i18n-v1.js
"""
blob=base64.b64encode(INNER.encode()).decode()
dev,_=dc._device_id()
buf=io.StringIO()
with contextlib.redirect_stdout(buf):
    dc.run_command(f'docker exec shopee-analytics-worker-1 sh -c "echo {blob} | base64 -d | sh"',device=dev,timeout_ms=120000)
    dc.run_command(f'docker exec shopee-analytics-app-1 sh -c "echo {blob} | base64 -d | sh"',device=dev,timeout_ms=120000)
print(buf.getvalue())
