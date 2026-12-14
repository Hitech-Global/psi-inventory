$ErrorActionPreference = 'Continue'
$rt = 'D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027\shopee-analytics\deploy\desktop\runtime'
$out = @()
$out += 'COMMIT_FILE=' + (Get-Content -LiteralPath "$rt\.last-deployed-commit" -Raw).Trim()
$out += 'VERSION_FILE=' + (Get-Content -LiteralPath "$rt\.deployed-source-version" -Raw).Trim()
$out += 'NOW=' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
$out += '--- BACKUPS ---'
Get-ChildItem -LiteralPath "$rt\backups" -File -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | Select-Object -First 4 |
  ForEach-Object { $out += ('  ' + $_.Name + ' | ' + $_.Length + ' bytes | ' + $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')) }
$out += '--- APP CONTAINER COMMIT ---'
$out += '  ' + (((docker exec shopee-analytics-app-1 sh -c 'printenv | grep SHOPEE_SOURCE_COMMIT') -join ' '))
$out += '--- SCHEMA TABLE COUNT ---'
$out += '  ' + (((docker exec shopee-analytics-postgres-1 psql -U postgres -d shopee_analytics -tAc "select count(*) from information_schema.tables where table_schema='public'") -join ' '))
$out += '--- KEY TABLES ---'
foreach ($t in @('shopee_shop_health_events', 'shopee_raw_api_snapshots', 'shopee_ad_group_import_jobs')) {
  $c = ((docker exec shopee-analytics-postgres-1 psql -U postgres -d shopee_analytics -tAc "select count(*) from information_schema.tables where table_schema='public' and table_name='$t'") -join ' ').Trim()
  $out += ('  ' + $t + ' exists=' + $c)
}
$out += '--- CONTAINER STATUS ---'
$out += '  ' + (((docker ps --format '{{.Names}}|{{.Status}}') -join ' ; '))
$out | Out-File -Encoding utf8 D:\ShopeeCode\verify.txt
