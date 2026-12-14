#!/usr/bin/env python3
"""Round 292f — schema 全量核对（DC 通道，只读）。

对比生产库 public schema 与 tip 的 schema.sql：
 1) tip schema.sql 里 CREATE TABLE 的表 → 库里是否存在
 2) tip schema.sql 里 ALTER TABLE ADD COLUMN 的列 → 库里是否存在
 3) tiktok_creator_daily 详细列/类型/默认值
 4) public 表总数
"""

import os
import re
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
BRANCH = "origin/fix/shopee-brand-portal-modern-oauth-20261027"

PS = r"""
$ErrorActionPreference='Continue'
Write-Output '=== ALL PUBLIC TABLES + COLUMN COUNT ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT table_name||'|'||(SELECT count(*) FROM information_schema.columns c WHERE c.table_name=t.table_name AND c.table_schema='public') FROM information_schema.tables t WHERE table_schema='public' ORDER BY table_name;" 2>&1
Write-Output '=== tiktok_creator_daily FULL (nullable/default) ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT ordinal_position||'|'||column_name||'|'||data_type||'|'||is_nullable||'|'||coalesce(column_default,'-') FROM information_schema.columns WHERE table_name='tiktok_creator_daily' ORDER BY ordinal_position;" 2>&1
Write-Output '=== tiktok_creator_daily PK ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT a.attname||'|'||pg_get_expr(d.adbin,d.adrelid) FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) JOIN pg_class cl ON cl.oid=c.conrelid JOIN pg_namespace n ON n.oid=cl.relnamespace JOIN pg_attrdef d ON d.adrelid=c.conrelid AND d.adnum=c.conkey WHERE c.contype='p' AND cl.relname='tiktok_creator_daily';" 2>&1
Write-Output '=== VIDEO/LIVESTREAM TABLES ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT table_name||'|'||(SELECT count(*) FROM information_schema.columns c WHERE c.table_name=t.table_name AND c.table_schema='public') FROM information_schema.tables t WHERE table_schema='public' AND table_name IN ('shopee_video_daily','shopee_video_item','shopee_livestream_session') ORDER BY table_name;" 2>&1
Write-Output '=== PUBLIC TABLE COUNT ==='
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';" 2>&1
"""


def tip_schema_objects():
    """从 tip 的 schema.sql 解析 CREATE TABLE 名 与 ADD COLUMN 名。"""
    sql = subprocess.run(
        ["git", "-C", REPO, "show", f"{BRANCH}:shopee-analytics/schema.sql"],
        capture_output=True, text=True, check=True,
    ).stdout
    tables = set(re.findall(r"CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)", sql))
    adds = set()
    for m in re.finditer(
        r"ALTER TABLE\s+([A-Za-z0-9_]+)\s+ADD COLUMN IF NOT EXISTS\s+([A-Za-z0-9_]+)", sql
    ):
        adds.add((m.group(1), m.group(2)))
    return tables, adds, sql


def main():
    tables, adds, sql = tip_schema_objects()
    print(f"[schema292] tip schema.sql: {len(tables)} CREATE TABLE, {len(adds)} ADD COLUMN")
    tdd = re.search(r"CREATE TABLE IF NOT EXISTS tiktok_creator_daily\s*\((.*?)\n\);",
                    sql, re.S)
    if tdd:
        cols = [c.strip().split()[0] for c in tdd.group(1).split("\n")
                if c.strip() and not c.strip().startswith("--")]
        print(f"[schema292] tip tiktok_creator_daily columns ({len(cols)}): {cols}")

    device, _ = dc._device_id()
    txt = dc.call("run_command", {"command": "", "deviceId": device}, timeout=10) \
        if False else None
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
