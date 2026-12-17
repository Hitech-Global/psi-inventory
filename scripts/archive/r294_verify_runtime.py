#!/usr/bin/env python3
"""Round 294 — 生产机运行时核对（DC 通道，只读）。

查：
  1. app 容器内 src/backend-applications.js 与 src/catalog.js 的 sha256
  2. 运行时 require 的原型/数据（判别器：新 tip 给 marketingHotListing 加了
     unavailable + testedWith，老版本没有）
  3. worker 容器同样两个文件的 sha256
  4. schema：tiktok_creator_daily 是否存在、列数、行数、public 表总数
每段带唯一 marker，避免读到上一次的残留输出。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

CMDS = {
    "SRCSHA": r"""
$ErrorActionPreference='Continue'
Write-Output '### R294-SRCSHA ###'
Write-Output '--- APP ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/src/catalog.js /app/shopee-analytics/src/backend-applications.js 2>&1
Write-Output '--- WORKER ---'
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/catalog.js /app/shopee-analytics/src/backend-applications.js 2>&1
Write-Output '--- APP WEB 4FILES ---'
docker exec shopee-analytics-app-1 sha256sum /app/shopee-analytics/web/app.js /app/shopee-analytics/web/index.html /app/shopee-analytics/web/styles.css /app/shopee-analytics/web/tiktok-ui-v1.js 2>&1
Write-Output '### R294-SRCSHA-END ###'
""",
    "RUNTIME": r"""
$ErrorActionPreference='Continue'
Write-Output '### R294-RUNTIME ###'
Write-Output '--- CATALOG_MARKETING_HOT_LISTING ---'
docker exec shopee-analytics-app-1 node -e "const c=require('/app/shopee-analytics/src/catalog.js'); console.log(JSON.stringify(c.ENDPOINTS.marketingHotListing))" 2>&1
Write-Output '--- CAPABILITY_PRODUCT_TRAFFIC ---'
docker exec shopee-analytics-app-1 node -e "const b=require('/app/shopee-analytics/src/backend-applications.js'); console.log(JSON.stringify(b.CAPABILITY_ENDPOINTS['product-traffic']))" 2>&1
Write-Output '--- CATALOG_MARKETING_OVERVIEW_KEYS ---'
docker exec shopee-analytics-app-1 node -e "const c=require('/app/shopee-analytics/src/catalog.js'); console.log(Object.keys(c.ENDPOINTS.marketingHotListing).join(','))" 2>&1
Write-Output '### R294-RUNTIME-END ###'
""",
    "SCHEMA": r"""
$ErrorActionPreference='Continue'
Write-Output '### R294-SCHEMA ###'
Write-Output '--- TCD_EXISTS ---'
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='tiktok_creator_daily';" 2>&1
Write-Output '--- TCD_COLUMN_COUNT ---'
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.columns WHERE table_name='tiktok_creator_daily';" 2>&1
Write-Output '--- TCD_ROWS ---'
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM tiktok_creator_daily;" 2>&1
Write-Output '--- PUBLIC_TABLE_COUNT ---'
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';" 2>&1
Write-Output '### R294-SCHEMA-END ###'
""",
}


def main():
    device, _ = dc._device_id()
    for key, ps in CMDS.items():
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            dc.run_command(ps, device=device)
        out = buf.getvalue()
        print(f"########## {key} ##########")
        print(out)
        if f"### R294-{key}-END ###" not in out:
            print(f"!! 警告：{key} 未读到本次 marker，输出可能是陈旧的", file=sys.stderr)


if __name__ == "__main__":
    main()
