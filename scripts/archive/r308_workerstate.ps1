$ErrorActionPreference='Continue'
$out=@()
$out += ('NOW_UTC=' + (Get-Date).ToUniversalTime().ToString('HH:mm:ss'))
$out += '--- recent sync lifecycle (last 20m) ---'
$logs = @(docker logs --since 20m shopee-analytics-worker-1 2>&1 | Select-String -Pattern 'sync-start','sync-end','sync-failure')
$logs | Select-Object -Last 6 | ForEach-Object { $out += ('  ' + $_.Line) }
$out += '--- ad-import-worker recent ---'
$ad = @(docker logs --since 20m shopee-analytics-ad-group-import-worker-1 2>&1 | Select-Object -Last 4)
$ad | ForEach-Object { $out += ('  ' + $_) }
$out | Out-File -Encoding utf8 D:\ShopeeCode\ws.txt
