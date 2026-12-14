$ErrorActionPreference = 'Continue'
$rt = 'D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027\shopee-analytics\deploy\desktop\runtime'
$envText = Get-Content -LiteralPath "$rt\.env" -Raw
$u = ([regex]::Match($envText, '(?m)^POSTGRES_USER=(.+)$')).Groups[1].Value.Trim()
$d = ([regex]::Match($envText, '(?m)^POSTGRES_DB=(.+)$')).Groups[1].Value.Trim()
$out = @()
$out += "DB_USER=$u DB_NAME=$d"
function Q([string]$sql) {
  (((docker exec shopee-analytics-postgres-1 psql -U $u -d $d -tAc $sql) -join ' ')).Trim()
}
$out += '--- PUBLIC TABLE COUNT ---'
$out += '  ' + (Q "select count(*) from information_schema.tables where table_schema='public'")
$out += '--- KEY TABLES (exists + rowcount) ---'
foreach ($t in @('shopee_shop_health_events','shopee_raw_api_snapshots','shopee_ad_group_import_jobs','shopee_connection')) {
  $ex = Q "select count(*) from information_schema.tables where table_schema='public' and table_name='$t'"
  if ($ex -eq '1') { $rc = Q "select count(*) from public.$t" } else { $rc = 'N/A' }
  $out += ("  {0,-32} exists={1} rows={2}" -f $t, $ex, $rc)
}
$out += '--- TABLES CREATED/CHANGED RECENTLY (backup-like) ---'
$out += '  ' + (Q "select string_agg(table_name, ', ' order by table_name) from information_schema.tables where table_schema='public' and table_name like '%bak%'")
$out += '--- APPLIED SCHEMA MIGRATIONS (if any) ---'
$out += '  ' + (Q "select count(*) from information_schema.tables where table_schema='public' and table_name='schema_migrations'")
$out | Out-File -Encoding utf8 D:\ShopeeCode\schema.txt
