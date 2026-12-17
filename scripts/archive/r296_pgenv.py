#!/usr/bin/env python3
"""Round 296 — 读取生产机 runtime/.env 的 PG 凭据（不打印口令），并用正确角色查 schema。"""

import contextlib
import io
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

DESK = r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop"

# 只取 POSTGRES_USER / POSTGRES_DB / POSTGRES_DB 值；口令绝不回显。
PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__DESK__'
Write-Output '### R296-PG ###'
$cfg = @{}
Get-Content 'runtime\.env' | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith('#')) {
        $p = $line.Split('=', 2)
        if ($p.Count -eq 2) { $cfg[$p[0].Trim()] = $p[1].Trim() }
    }
}
Write-Output ('--- PG_USER ---')
Write-Output $cfg['POSTGRES_USER']
Write-Output ('--- PG_DB ---')
Write-Output $cfg['POSTGRES_DB']
Write-Output ('--- ENV_KEYS ---')
Write-Output (($cfg.Keys | Sort-Object) -join ',')
Write-Output '### R296-PG-END ###'
""".replace("__DESK__", DESK)


def main():
    device, _ = dc._device_id()
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R296-PG-END ###" not in out:
        print("!! marker missing", file=sys.stderr)
        sys.exit(9)
    m = re.search(r"--- PG_USER ---\s*\n(\S+)", out)
    n = re.search(r"--- PG_DB ---\s*\n(\S+)", out)
    print(f"\n[PARSED] user={m.group(1) if m else '?'} db={n.group(1) if n else '?'}")


if __name__ == "__main__":
    main()
