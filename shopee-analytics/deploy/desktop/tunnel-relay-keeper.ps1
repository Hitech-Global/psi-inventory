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

# -- 2. the Hong Kong side runs cloudflared in --token mode --------------
#   It was switched to token mode once (2026-12-15) and then stays that way:
#   token mode means it never uploads a local config, so it can never
#   overwrite the cloud tunnel config.
#   The unit lives on the VPS as /etc/systemd/system/cloudflared-asia.service
#   with ExecStart = cloudflared ... tunnel run --token <base64 of the
#   tunnel credentials JSON>.
#   Re-applying it is a manual step (see docs/asia-edge-relay.md); this
#   keeper only keeps the relay alive and removes the poison source when the
#   relay is down.
#
#   NOTE: do not ship the unit through a nested base64 blob here.  The SSH
#   command line truncates long payloads and the remote bash then dies with
#   "set: - invalid option".  Ship it with scp when it has to be updated.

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
  # ★ 先清掉香港上占着 3090/3091 的**残留 sshd 会话**。
  #   家宽 NAT 会把 TCP 连接静默掐断，而 sshd 侧的 session 还活着并一直占着
  #   远端端口 ⇒ 新的 ssh -R 因 ExitOnForwardFailure 立刻退出
  #   （日志里的 "FAILED: ssh exited immediately"）。
  & ssh.exe @S "pkill -f 'sshd: root@notty' 2>/dev/null; sleep 2" 2>&1 | Out-Null
  Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*3090*' } | ForEach-Object {
      try { Stop-Process -Id $_.ProcessId -Force -EA Stop } catch {}
    }
  Start-Sleep -Seconds 2
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Relay -VpsHost $VpsHost_ -VpsUser $VpsUser_ | Out-Null
  Start-Sleep -Seconds 8
}
