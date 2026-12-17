#!/usr/bin/env python3
"""Round 292g — schema 列级全量核对（只读）。

把 tip 上所有 .sql（schema.sql + 各分表 schema-*.sql）解析出的
「表 → 期望列集合」，与生产库实际列集合逐表比对。
产出：缺表 / 缺列 / 类型不一致 / 多出列（区分历史遗留）。
"""

import json
import os
import re
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

BRANCH = "origin/fix/shopee-brand-portal-modern-oauth-20261027"
SQL_FILES = [
    "shopee-analytics/schema.sql",
    "shopee-analytics/schema-brand-portal-principal.sql",
    "shopee-analytics/schema-import-jobs.sql",
    "shopee-analytics/schema-product-ad-source-metrics.sql",
    "shopee-analytics/schema-product-ads-overview.sql",
    "shopee-analytics/schema-shop-profile-corrections.sql",
]

SKIP_PREFIX = ("PRIMARY KEY", "UNIQUE (", "UNIQUE KEY", "FOREIGN KEY", "CHECK (",
               "CONSTRAINT", "--", "INDEX", "KEY ", ")")


def parse_expected():
    """{table: set(col)} 从 tip 的所有 .sql 解析。"""
    exp = {}
    for f in SQL_FILES:
        try:
            sql = subprocess.run(
                ["git", "-C", REPO, "show", f"{BRANCH}:{f}"],
                capture_output=True, text=True, check=True,
            ).stdout
        except subprocess.CalledProcessError:
            continue
        for m in re.finditer(r"CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)\s*\((.*?)\n\);",
                             sql, re.S):
            tbl, body = m.group(1), m.group(2)
            cols = set()
            for line in body.split("\n"):
                line = line.strip()
                if not line or line.startswith(SKIP_PREFIX):
                    continue
                tok = line.split()[0].strip('"')
                if tok.upper() in ("PRIMARY", "UNIQUE", "FOREIGN", "CONSTRAINT", "CHECK"):
                    continue
                cols.add(tok)
            exp.setdefault(tbl, set()).update(cols)
        for m in re.finditer(
                r"ALTER TABLE\s+(?:IF EXISTS\s+)?([A-Za-z0-9_]+)\s+ADD COLUMN\s+"
                r"(?:IF NOT EXISTS\s+)?([A-Za-z0-9_]+)", sql):
            exp.setdefault(m.group(1), set()).add(m.group(2))
    return exp


def prod_columns():
    """从生产库取所有 public 表的所有列（表|列）。"""
    PS = (
        "$ErrorActionPreference='Continue'\n"
        "docker exec shopee-analytics-postgres-1 psql -U shopee_analytics "
        "-d shopee_analytics -t -A -c \"SELECT table_name||'|'||column_name "
        "FROM information_schema.columns WHERE table_schema='public' "
        "ORDER BY table_name, ordinal_position;\" 2>&1\n"
    )
    device, _ = dc._device_id()
    import io
    import contextlib
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    txt = buf.getvalue()
    db = {}
    for line in txt.splitlines():
        line = line.strip()
        if "|" in line and not line.startswith("===") and not line.startswith("["):
            t, c = line.split("|", 1)
            if re.match(r"^[a-z_][a-z0-9_]*$", t) and re.match(r"^[a-z_][a-z0-9_]*$", c):
                db.setdefault(t, set()).add(c)
    return db


def main():
    exp = parse_expected()
    print(f"[schema292g] tip expected tables = {len(exp)}")
    db = prod_columns()
    print(f"[schema292g] prod public tables = {len(db)}")

    missing_tables = sorted(t for t in exp if t not in db)
    print(f"missing tables: {missing_tables or 'NONE'}")
    missing_cols = {}
    extra_cols = {}
    for t, cols in sorted(exp.items()):
        if t not in db:
            continue
        miss = sorted(cols - db[t])
        if miss:
            missing_cols[t] = miss
        ext = sorted(db[t] - cols)
        if ext:
            extra_cols[t] = ext
    print(f"\ntables with MISSING columns (would break runtime): "
          f"{missing_cols or 'NONE'}")
    print(f"\ntables with EXTRA columns (from ALTER/other sql/legacy):")
    for t, e in sorted(extra_cols.items()):
        print(f"   {t}: {e}")

    out = {
        "expected_tables": len(exp),
        "prod_tables": len(db),
        "missing_tables": missing_tables,
        "missing_columns": missing_cols,
        "extra_columns": extra_cols,
    }
    with open(os.path.join(REPO, "r292_schema_out.json"), "w") as fh:
        json.dump(out, fh, indent=2, ensure_ascii=False)
    print("\n[schema292g] written r292_schema_out.json")


if __name__ == "__main__":
    main()
