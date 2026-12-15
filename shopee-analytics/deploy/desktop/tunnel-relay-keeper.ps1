$ErrorActionPreference = 'Continue'
# ★ 每分钟检查一次到中转机的 ssh -R 反向隧道，断了就重连。
#   为什么必须有：亚洲中转机上的 cloudflared connector 是**唯一的亚洲出口**，
#   它的源站靠生产机这条隧道。隧道一断，中转机就代理不到源站 ⇒ 全站 502。
#   隧道断了对生产机自己是无感知的（它有自己的 connector），所以只能靠这个探活。
$log = 'C:\cloudflared\tunnel-relay.log'
$alive = @(Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*13090*' })
if ($alive.Count -eq 0) {
  Add-Content -LiteralPath $log -Value ('{0}  keeper: relay not running; restarting' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) -Encoding UTF8
  # ★ 默认值就是现役的中转机；可用环境变量覆盖（换机器时不用改脚本）。
  $relayHost = if ($env:TIKTOK_RELAY_HOST) { $env:TIKTOK_RELAY_HOST } else { '47.82.102.145' }
  $relayUser = if ($env:TIKTOK_RELAY_USER) { $env:TIKTOK_RELAY_USER } else { 'root' }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\cloudflared\tunnel-relay.ps1' -VpsHost $relayHost -VpsUser $relayUser | Out-Null
}
