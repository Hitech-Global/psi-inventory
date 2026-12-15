# ============================================================================
#  tunnel-relay-keeper.ps1 -- asia relay self-healer (SYSTEM, every minute)
#
#  2026-12-15: the real cause of the 502s.
#    (1) CN DNS returns IPv6 only for the Cloudflare hostnames and the IPv6
#        7844/443 path is blocked here => a freshly started cloudflared cannot
#        connect at all (est=0).  Fix: --proxy-dns with Aliyun DoH.
#    (2) Every connector reports its LOCAL config.yml to the cloud
#        (API shows source=local).  Two connectors with DIFFERENT ingress
#        overwrite each other => the edge then talks to a source it cannot
#        reach => EOF => 502.  Fix: identical ingress (3090/3091) on both ends.
#    (3) Edges cached routes pointing at dead connectors.  Fix: a fresh tunnel id.
#
#  THIS SCRIPT
#    1. makes sure the ssh -R relay (3090/3091) is running on this box
#    2. makes sure the Hong Kong side runs cloudflared in --token mode
#       (token mode = it never uploads a local config, so it can never
#        overwrite the cloud tunnel config)
#    3. probes the relay through the relay; if the relay is broken it STOPS
#       the Hong Kong connector (it is then a poison source) and rebuilds the relay
#
#  IRON RULE: never stop/start a connector just to "check" it.
#    Every stop leaves dead routes cached on the edges.  Only act when needed.
# ============================================================================
$ErrorActionPreference = 'Continue'
$log = 'C:\cloudflared\tunnel-relay.log'
function W([string]$m) {
  Add-Content -LiteralPath $log -Value ('{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m) -Encoding UTF8 -ErrorAction SilentlyContinue
}

$KeyFile  = 'C:\Users\Administrator\.ssh\tunnel-relay-ed25519'
$Relay    = 'C:\cloudflared\tunnel-relay.ps1'
$VpsHost_ = '47.82.102.145'
$VpsUser_ = 'root'
$S = @('-i', $KeyFile, '-p', '22', '-o', 'StrictHostKeyChecking=accept-new',
       '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', ($VpsUser_ + '@' + $VpsHost_))

# -- 1. relay process on this box -------------------------------------------
$alive = @(Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*3090*' })
if ($alive.Count -eq 0) {
  W 'keeper: relay process missing; restarting'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Relay -VpsHost $VpsHost_ -VpsUser $VpsUser_ | Out-Null
  Start-Sleep -Seconds 6
}

# -- 2. Hong Kong: make sure cloudflared runs in token mode ------------------
$credB64 = $null
try {
  $cj = [IO.File]::ReadAllText('C:\cloudflared\.cloudflared\ec9f0c49-b503-4425-8ef8-bd7f0111847b.json')
  $credB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($cj))
} catch { W ('keeper: cannot read credentials: ' + $_.Exception.Message) }

if ($credB64) {
  $unit = @"
[Unit]
Description=cloudflared asia relay (token mode: never overwrites cloud tunnel config)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/cloudflared --no-autoupdate --protocol http2 --edge-ip-version 4 tunnel run --token $credB64
Restart=always
RestartSec=15
StartLimitIntervalSec=0

[Install]
WantedBy=multi-user.target
"@
  $u64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($unit))
  # the bash side is shipped as base64 too, so no quoting survives the trip
  $bash = @"
set -e
UNIT=/etc/systemd/system/cloudflared-asia.service
CUR=`$(grep -o 'tunnel run --token [A-Za-z0-9+/=]*' `$UNIT 2>/dev/null | head -1 || true)
WANT='tunnel run --token $credB64'
if [ "`$CUR" != "`$WANT" ]; then
  echo '$u64' | base64 -d > `$UNIT
  systemctl daemon-reload
  systemctl restart cloudflared-asia
  echo UNIT_UPDATED
else
  systemctl start cloudflared-asia || true
  echo UNIT_OK
fi
sleep 15
systemctl is-active cloudflared-asia || true
journalctl -u cloudflared-asia --no-pager -n 40 | grep -c 'Registered tunnel connection' || true
journalctl -u cloudflared-asia --no-pager -n 40 | grep -o 'location=[a-z0-9]*' | sort -u | tr '\n' ' ' || true
echo
"@
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($bash))
  $out = (& ssh.exe @S ("echo '$b64' | base64 -d > /tmp/hkg-unit.sh; bash /tmp/hkg-unit.sh") 2>&1 | Out-String).Trim()
  W ('keeper: hkg ' + ($out -replace "`r`n", ' | '))
}

# -- 3. probe the relay for real ---------------------------------------------
$probe = (& ssh.exe @S 'curl -s -o /dev/null -w "%{http_code}" -m 10 http://127.0.0.1:3090/api/shopee-analytics/health' 2>&1 | Out-String).Trim()
$code = ($probe -split "`r?`n") | Select-Object -Last 1
W ('keeper: relay probe=' + $code)

if ($code -eq '200') {
  $st = (& ssh.exe @S 'systemctl is-active cloudflared-asia' 2>&1 | Out-String).Trim()
  if ($st -notmatch 'active') {
    W 'keeper: relay ok but hkg connector down; starting it'
    & ssh.exe @S 'systemctl start cloudflared-asia' 2>&1 | Out-Null
  }
} else {
  W 'keeper: relay broken; stopping hkg connector (poison source) and rebuilding relay'
  & ssh.exe @S 'systemctl stop cloudflared-asia' 2>&1 | Out-Null
  Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*3090*' } | ForEach-Object {
      try { Stop-Process -Id $_.ProcessId -Force -EA Stop } catch {}
    }
  Start-Sleep -Seconds 2
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Relay -VpsHost $VpsHost_ -VpsUser $VpsUser_ | Out-Null
  Start-Sleep -Seconds 8
}
