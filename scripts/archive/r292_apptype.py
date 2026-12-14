#!/usr/bin/env python3
"""Round 292i — shopee_app_tokens 的 app_role CHECK 约束一致性（只读）。

历史坑：schema.sql 与 schema-brand-portal-principal.sql 对同一个约束给了不同清单，
schema 应用会整体失败。核对生产库实际约束是否已是放宽后的完整清单。
"""

import os
import re
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

BRANCH = "origin/fix/shopee-brand-portal-modern-oauth-20261027"

PS = r"""
$ErrorActionPreference='Continue'
Write-Output '=== CHECK constraints on shopee_app_tokens ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT conname||' :: '||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='shopee_app_tokens'::regclass AND contype='c' ORDER BY conname;" 2>&1
Write-Output '=== distinct app_role values ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT DISTINCT app_role FROM shopee_app_tokens ORDER BY 1;" 2>&1
Write-Output '=== app_role row counts ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT app_role||'|'||count(*) FROM shopee_app_tokens GROUP BY app_role ORDER BY 1;" 2>&1
Write-Output '=== RUNTIME: metric-sources 探针（app 容器内直接跑） ==='
docker exec shopee-analytics-app-1 node -e "const m=require('/app/shopee-analytics/src/metric-sources.js'); console.log('exports='+Object.keys(m).join(','));" 2>&1
"""


def tip_app_role_constraint():
    out = {}
    for f in ("shopee-analytics/schema.sql",
              "shopee-analytics/schema-brand-portal-principal.sql"):
        sql = subprocess.run(
            ["git", "-C", REPO, "show", f"{BRANCH}:{f}"],
            capture_output=True, text=True, check=True,
        ).stdout
        hits = []
        for m in re.finditer(r"app_role[^;]*?(?:CHECK|IN\s*\()[^;]{0,400}", sql, re.S | re.I):
            hits.append(" ".join(m.group(0).split()))
        out[f] = hits
    return out


def main():
    for f, hits in tip_app_role_constraint().items():
        print(f"\n===== {f} =====")
        for h in hits[:6]:
            print("   ", h[:400])
    print("\n===== 生产库实测 =====")
    device, _ = dc._device_id()
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
