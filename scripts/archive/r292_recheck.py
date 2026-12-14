#!/usr/bin/env python3
"""Round 292k — 并发变动后的最终复核（只读）。

容器在 13:50:49 被重建过（另一个执行方）。重新核对：
镜像 ID / 容器 ID、容器内 src+web 全量 sha、备份目录、git HEAD。
"""

import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
RT = PROD + r"\shopee-analytics\deploy\desktop\runtime"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__PROD__'
Write-Output '=== GIT ==='
git log --oneline -2
git rev-parse --abbrev-ref HEAD
(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' } | Measure-Object).Count
Write-Output '=== IMAGES ==='
foreach ($t in @('shopee-analytics-app:latest','shopee-analytics-worker:latest','shopee-analytics-oauth:latest','shopee-analytics-schema:latest')) {
  docker image inspect $t --format '{{.RepoTags}} {{.Id}} {{.Created}}' 2>&1
}
Write-Output '=== CONTAINERS ==='
docker ps --format '{{.Names}}|{{.Image}}|{{.ID}}|{{.Status}}|{{.CreatedAt}}' 2>&1
Write-Output '=== BACKUPS latest 3 + count ==='
$b = Get-ChildItem '__RT__\backups' -Filter '*.dump' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending
$b | Select-Object -First 3 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
Write-Output ("count={0} totalBytes={1}" -f $b.Count, ($b | Measure-Object Length -Sum).Sum)
Write-Output '=== D FREE ==='
(Get-PSDrive D).Free
Write-Output '=== runtime files since 13:30 ==='
Get-ChildItem '__RT__' -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt (Get-Date '2026-12-03 13:30') } | Sort-Object LastWriteTime -Descending | Select-Object -First 15 Name, Length, LastWriteTime | Format-Table -AutoSize | Out-String -Width 200
""".replace("__PROD__", PROD).replace("__RT__", RT)


def main():
    device, _ = dc._device_id()
    print(f"[probe292k] device={device}", flush=True)
    dc.run_command(PS, device=device)


if __name__ == "__main__":
    main()
