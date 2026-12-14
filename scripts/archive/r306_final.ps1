$ErrorActionPreference = 'Continue'
$rt = 'D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027\shopee-analytics\deploy\desktop\runtime'
$out = @()
$out += '--- BACKUP FILE (latest, sha256) ---'
$b = Get-ChildItem -LiteralPath "$rt\backups" -File -Filter '*.dump' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$out += ('  name=' + $b.Name)
$out += ('  size=' + $b.Length + ' bytes')
$out += ('  mtime=' + $b.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss'))
$out += ('  sha256=' + (Get-FileHash -LiteralPath $b.FullName -Algorithm SHA256).Hash)
$out += '--- DEPLOY LOG: backup + steps of the successful run ---'
$log = Get-Content -LiteralPath "$rt\auto-deploy.log" -ErrorAction SilentlyContinue
$idx = @()
for ($i = 0; $i -lt $log.Count; $i++) { if ($log[$i] -like '*19:00:*' -or $log[$i] -like '*18:59:*') { $idx += $i } }
$from = [Math]::Max(0, $idx[0] - 40)
$log[$from..($log.Count - 1)] | Where-Object { $_ -match '备份|backup|===|pg_dump|Resolved|started|verified|commit' } | Select-Object -Last 30 | ForEach-Object { $out += ('  ' + $_) }
$out | Out-File -Encoding utf8 D:\ShopeeCode\final.txt
