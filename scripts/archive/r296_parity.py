#!/usr/bin/env python3
"""Round 296 — schema 平价性终极校验：逐表列数比对 + 表集合比对 + 备份目录复核。

只读。不改任何东西。
"""

import contextlib
import io
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

DESK = r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R296-PARITY ###'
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

Q 'TABLE_COLUMN_COUNTS' "select table_name||'='||count(*) from information_schema.columns where table_schema='public' group by table_name order by table_name"
Q 'DB_MIGRATION_MARKERS' "select count(*) from information_schema.tables where table_schema='public' and table_name like '%migration%'"
Q 'LAST_BACKUP_LIST' "select 1"

Write-Output '--- BACKUP_FILES_ALL_NEWEST10 ---'
$prev2 = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
Get-ChildItem 'runtime\backups' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 10 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 220
Write-Output '--- ANY_20261204_FILES ---'
Get-ChildItem 'runtime\backups' -Filter '*20261204*' -ErrorAction SilentlyContinue | Select-Object Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 220
Write-Output '--- BACKUP_DIR_MTIME ---'
(Get-Item 'runtime\backups').LastWriteTime
$ErrorActionPreference = $prev2

Write-Output '--- DEPLOY_LOG_FILES ---'
Get-ChildItem 'runtime' -Filter '*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 8 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 220

Write-Output '--- CONTAINER_INSPECT_APP ---'
docker inspect shopee-analytics-app-1 --format '{{.Created}} | {{.Image}} | {{.Config.Image}}' 2>$null
Write-Output '--- IMAGE_IDS ---'
docker images --no-trunc --format '{{.Repository}}:{{.Tag}}|{{.ID}}|{{.CreatedAt}}' 2>$null | Select-String -Pattern 'shopee-analytics-(app|worker|oauth|schema)'
Write-Output '### R296-PARITY-END ###'
""".replace("__DESK__", DESK)


def main():
    device, _ = dc._device_id()
    print(f"[parity296] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R296-PARITY-END ###" not in out:
        print("!! marker missing", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
