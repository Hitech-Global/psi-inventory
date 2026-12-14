#!/usr/bin/env python3
"""Round 301 — 复核 app/worker 的 4 个 diff 是否为 CRLF 伪差异。

判据：Get-FileHash 的文件大小比 git blob 大 1 字节，且内容里恰好有 1 个 CRLF。
生产机 core.autocrlf=input ⇒ git clean 过滤把 \r 归一化 ⇒ git status/diff HEAD 全空。
"""
import contextlib, io, os, sys
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0,os.path.join(REPO,"scripts")); import dc  # noqa
PROD=r"D:\电商数据分析系统\psi-inventory-feishu-auth"
FILES=["scripts/bootstrap-brand-portal-principal.cjs","test/ad-link-search.test.cjs",
       "test/brand-portal-principal.test.cjs","test/skill-report-repository.test.cjs"]
PS=r"""
$ErrorActionPreference='Continue'
Set-Location '__PROD__'
Write-Output '### R301-CRLF ###'
Write-Output '--- AUTOCRLF ---'
git config --get core.autocrlf
Write-Output '--- HEAD ---'
git rev-parse HEAD
Write-Output '--- FILE_SIZES ---'
foreach ($f in @('__FILES__')) {
  $p = Join-Path 'shopee-analytics' $f
  $len = (Get-Item $p).Length
  $hash = (Get-FileHash -Algorithm SHA256 $p).Hash.ToLower()
  $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $p).Path)
  $cr = 0; $lf = 0
  for ($i=0; $i -lt $bytes.Length; $i++) {
    if ($bytes[$i] -eq 13) { $cr++ }
    if ($bytes[$i] -eq 10) { $lf++ }
  }
  $blobLen = (git cat-file -s ("HEAD:shopee-analytics/" + $f)).Trim()
  Write-Output ("{0} | live_size={1} blob_size={2} delta={3} CR={4} LF={5} sha={6}" -f $f, $len, $blobLen, ([int]$len - [int]$blobLen), $cr, $lf, $hash)
}
Write-Output '### R301-CRLF-END ###'
""".replace("__PROD__",PROD).replace("__FILES__","','".join(FILES))
dev,_=dc._device_id()
buf=io.StringIO()
with contextlib.redirect_stdout(buf): dc.run_command(PS,device=dev)
print(buf.getvalue())
