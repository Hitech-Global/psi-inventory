$ErrorActionPreference = 'Continue'
$out = @()
# Cleanup: remove only the temporary files created by this diagnostic round.
# Deployment artifacts (runtime dir, backups) are NOT touched.
$tmpFiles = @(
  'D:\ShopeeCode\dockerps.txt',
  'D:\ShopeeCode\rt.txt',
  'D:\ShopeeCode\wl.txt',
  'D:\ShopeeCode\wl2.txt',
  'D:\ShopeeCode\wl3.txt',
  'D:\ShopeeCode\wl4.txt',
  'D:\ShopeeCode\wl5.txt',
  'D:\ShopeeCode\ack.txt',
  'D:\ShopeeCode\proc.txt',
  'D:\ShopeeCode\verify.txt',
  'D:\ShopeeCode\schema.txt',
  'D:\ShopeeCode\final.txt'
)
foreach ($f in $tmpFiles) {
  if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
}
if (Test-Path -LiteralPath 'D:\ShopeeCode\_probe') {
  Remove-Item -LiteralPath 'D:\ShopeeCode\_probe' -Recurse -Force -ErrorAction SilentlyContinue
}
$out += 'cleanup done'
$out += ('probe_dir_exists=' + (Test-Path -LiteralPath 'D:\ShopeeCode\_probe'))
$rt = 'D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027\shopee-analytics\deploy\desktop\runtime'
$out += ('commit=' + (Get-Content -LiteralPath "$rt\.last-deployed-commit" -Raw).Trim())
$out += ('backup_count=' + @(Get-ChildItem -LiteralPath "$rt\backups" -File -Filter '*.dump' -ErrorAction SilentlyContinue).Count)
$out | Out-File -Encoding utf8 D:\ShopeeCode\cleanup.txt
