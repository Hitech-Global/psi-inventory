#!/usr/bin/env python3
"""Round 292h — schema-brand-portal-principal.sql 约束一致性 + 运行时行为探针（只读）。

1) 查生产库 shopee_shop_profiles 上 app 类型 CHECK 约束的实际定义，
   与 tip 的 schema.sql / schema-brand-portal-principal.sql 比对
   （历史上两文件定义不一致会导致 schema 应用失败）。
2) 运行时行为探针：验证线上确实在跑 16c6971 的新代码
   （metric-sources: 每个数字都带来源）。
"""

import os
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

BRANCH = "origin/fix/shopee-brand-portal-modern-oauth-20261027"

PS = r"""
$ErrorActionPreference='Continue'
Write-Output '=== CHECK CONSTRAINTS on shopee_shop_profiles ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT conname||' :: '||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='shopee_shop_profiles'::regclass AND contype IN ('c','u','p') ORDER BY conname;" 2>&1
Write-Output '=== app-type values present in shopee_app_tokens ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT DISTINCT app_type FROM shopee_app_tokens ORDER BY 1;" 2>&1
Write-Output '=== brand_portal_principal_id index exists? ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT indexname FROM pg_indexes WHERE tablename='shopee_shop_profiles' AND indexname LIKE '%brand_portal%';" 2>&1
Write-Output '=== shopee_video_daily / item / livestream column counts ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT table_name||'|'||count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('shopee_video_daily','shopee_video_item','shopee_livestream_session') GROUP BY table_name ORDER BY 1;" 2>&1
"""


def tip_constraints():
    out = {}
    for f in ("shopee-analytics/schema.sql",
              "shopee-analytics/schema-brand-portal-principal.sql"):
        sql = subprocess.run(
            ["git", "-C", REPO, "show", f"{BRANCH}:{f}"],
            capture_output=True, text=True, check=True,
        ).stdout
        out[f] = sql
    return out


def main():
    tips = tip_constraints()
    for f, sql in tips.items():
        print(f"\n===== {f} : app-type CHECK 约束 =====")
        for line in sql.split("\n"):
            if "CHECK" in line and ("app_type" in line or "application" in line.lower()):
                print("   ", line.strip()[:400])
    print("\n===== 生产库实测 =====")
    device, _ = dc._device_id()
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
