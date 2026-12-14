#!/usr/bin/env python3
"""Round 296 — 数据库 schema 独立验证（用 runtime/.env 里的真实角色）。

★ 上一轮 psql 失败两个原因，都已修：
  ① cwd 必须在 shopee-analytics\\deploy\\desktop（compose + runtime/.env 在那）
  ② 角色不是 postgres，是 shopee_analytics（从 runtime/.env 读）
★ PS 5.1：native command 的 stderr 会被当 terminating error ⇒ 局部降
  $ErrorActionPreference 到 Continue，用 $LASTEXITCODE 判成败。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

DESK = r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R296-DB ###'
$cfg = @{}
Get-Content 'runtime\.env' | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith('#')) {
        $p = $line.Split('=', 2)
        if ($p.Count -eq 2) { $cfg[$p[0].Trim()] = $p[1].Trim() }
    }
}
$u = $cfg['POSTGRES_USER']
$d = $cfg['POSTGRES_DB']

function Q([string]$label, [string]$sql) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    Write-Output ("--- " + $label + " ---")
    $o = & docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc $sql 2>&1 | Out-String
    $c = $LASTEXITCODE
    $ErrorActionPreference = $prev
    Write-Output $o.Trim()
    Write-Output ("exitcode=" + $c)
}

Q 'TIKTOK_TABLE_EXISTS' "select count(*) from information_schema.tables where table_schema='public' and table_name='tiktok_creator_daily'"
Q 'TIKTOK_COLUMNS' "select count(*) from information_schema.columns where table_name='tiktok_creator_daily'"
Q 'TIKTOK_ROWS' "select count(*) from tiktok_creator_daily"
Q 'TIKTOK_COLNAMES' "select string_agg(column_name,',' order by ordinal_position) from information_schema.columns where table_name='tiktok_creator_daily'"
Q 'PUBLIC_TABLE_COUNT' "select count(*) from information_schema.tables where table_schema='public'"
Q 'TABLE_LIST' "select table_name from information_schema.tables where table_schema='public' order by table_name"
Q 'IMPORT_JOBS_TABLE' "select count(*) from information_schema.tables where table_schema='public' and table_name='shop_traffic_import_jobs'"
Q 'SCHEMA_IDX' "select count(*) from pg_indexes where schemaname='public'"
Write-Output '### R296-DB-END ###'
""".replace("__DESK__", DESK)


def main():
    device, _ = dc._device_id()
    print(f"[db296] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R296-DB-END ###" not in out:
        print("!! marker missing", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
