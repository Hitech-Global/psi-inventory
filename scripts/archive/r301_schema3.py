#!/usr/bin/env python3
"""Round 301 — schema 平价性核查（DC 通道，只读）。

拉线上 public schema 的全部表名 + 全部列名，与 tip 的 8 个 .sql 做双向差集，
并单独核对本轮关注的 tiktok_creator_daily。
"""
import contextlib, io, os, sys
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

DESK = r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop"
PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R301-SCHEMA ###'
$u='shopee_analytics'; $d='shopee_analytics'
Get-Content 'runtime\.env' | ForEach-Object {
  if ($_ -match '^POSTGRES_USER=(.*)$') { $u = $Matches[1].Trim() }
  if ($_ -match '^POSTGRES_DB=(.*)$') { $d = $Matches[1].Trim() }
}
Write-Output '--- TABLES ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select table_name from information_schema.tables where table_schema='public' order by table_name;" 2>&1
Write-Output '--- TIKTOK_CREATOR_DAILY_COLS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select ordinal_position||'|'||column_name||'|'||data_type from information_schema.columns where table_name='tiktok_creator_daily' order by ordinal_position;" 2>&1
Write-Output '--- REVIEW_GRANTS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select count(*) from information_schema.tables where table_schema='public' and table_name='shopee_review_grants';" 2>&1
Write-Output '--- DATA_SOURCE_COL ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select column_name||'|'||data_type||'|'||is_nullable||'|'||coalesce(column_default,'-') from information_schema.columns where table_name='shopee_shop_bi_daily' and column_name='data_source';" 2>&1
Write-Output '--- ALL_COLUMNS ---'
docker compose --env-file runtime/.env exec -T postgres psql -U $u -d $d -tAc "select table_name||'|'||column_name from information_schema.columns where table_schema='public' order by table_name, ordinal_position;" 2>&1
Write-Output '### R301-SCHEMA-END ###'
""".replace("__DESK__", DESK)

def main():
    dev, _ = dc._device_id()
    print(f"[schema301] device={dev}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=dev)
    out = buf.getvalue()
    print(out)
    if "### R301-SCHEMA-END ###" not in out:
        print("!! marker missing", file=sys.stderr); sys.exit(9)

if __name__ == "__main__":
    main()
