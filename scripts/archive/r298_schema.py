#!/usr/bin/env python3
"""Round 298 — 生产库 schema 只读核验（DC 通道）。

本轮 tip = 46da2953（1fa575f 之上）。1fa575f 带 DDL：
  shopee_shop_bi_daily ADD COLUMN data_source TEXT NOT NULL DEFAULT 'UNKNOWN'
  + 一次 UPDATE 回填（raw_json ? 'visitors' → SELLER_CENTRE_EXPORT）

要查的：
  1 data_source 列是否存在 + 类型 + 默认值
  2 data_source 各值分布（回填有没有生效）
  3 tiktok_creator_daily 是否存在（任务书点名要确认）
  4 public 表集合（用于与 tip 的 CREATE TABLE 集合做双向差集平价性判定）

psql 角色/库名从 runtime\.env 读，且必须在 shopee-analytics\deploy\desktop 目录下跑。
纯只读 SELECT，不做任何写入。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
DESK = PROD + r"\shopee-analytics\deploy\desktop"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R298-SCHEMA ###'

# psql 角色/库名从 runtime\.env 读 —— 不是猜的 postgres/postgres
$cfg = @{}
Get-Content 'runtime\.env' -ErrorAction SilentlyContinue | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith('#')) {
        $p = $line.Split('=', 2)
        if ($p.Count -eq 2) { $cfg[$p[0]] = $p[1] }
    }
}
$U = $cfg['POSTGRES_USER']
$D = $cfg['POSTGRES_DB']
Write-Output ("PSQL_USER={0} PSQL_DB={1}" -f $U, $D)

function Q([string]$label, [string]$sql) {
    Write-Output ("--- {0} ---" -f $label)
    docker compose --env-file runtime/.env exec -T postgres psql -U $U -d $D -tAc $sql 2>&1
}

Q 'DATASOURCE_COLUMN' "select column_name||' | '||data_type||' | notnull='||is_nullable||' | default='||coalesce(column_default,'NULL') from information_schema.columns where table_name='shopee_shop_bi_daily' and column_name='data_source'"
Q 'DATASOURCE_DISTRIBUTION' "select coalesce(data_source,'<null>')||' = '||count(*) from shopee_shop_bi_daily group by 1 order by 1"
Q 'BI_ROW_TOTAL' "select count(*) from shopee_shop_bi_daily"
Q 'TIKTOK_CREATOR_DAILY_EXISTS' "select count(*) from information_schema.tables where table_schema='public' and table_name='tiktok_creator_daily'"
Q 'TIKTOK_CREATOR_DAILY_COLS' "select count(*) from information_schema.columns where table_name='tiktok_creator_daily'"
Q 'PUBLIC_TABLE_COUNT' "select count(*) from information_schema.tables where table_schema='public'"
Q 'TABLE_NAMES' "select table_name from information_schema.tables where table_schema='public' order by table_name"
Write-Output '### R298-SCHEMA-END ###'
""".replace("__DESK__", DESK)


def main():
    device, _ = dc._device_id()
    print(f"[schema298] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R298-SCHEMA-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
