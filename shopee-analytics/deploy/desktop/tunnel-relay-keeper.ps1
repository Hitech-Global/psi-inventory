$ErrorActionPreference = 'Continue'
# ★ 每分钟检查一次到中转机的 ssh -R 反向隧道，断了就重连。
#   为什么必须有：亚洲中转机上的 cloudflared connector 是**唯一的亚洲出口**，
#   它的源站靠生产机这条隧道。隧道一断，中转机就代理不到源站 ⇒ 全站 502。
#   隧道断了对生产机自己是无感知的（它有自己的 connector），所以只能靠这个探活。
$log = 'C:\cloudflared\tunnel-relay.log'
$alive = @(Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*13090*' })

# ★★ 探活必须**真的走一遍转发**，不能只看 ssh 进程在不在。
#   2026-12-15 实测：ssh 进程活着，转发却已经 EOF（家宽网络抖动后 ssh 没退出、
#   转发却死了）—— 中转机上的 cloudflared 于是报
#     "Unable to reach the origin service ... EOF"（ingressRule=0 originService=http://127.0.0.1:13090）
#   用户看到的就是 502。而此时 Get-Process 明明能看到 ssh 进程 ⇒ 只看进程会漏掉。
#   ⇒ 真的从中转机发一个请求回生产机的源站，把整条隧道走一遍才算数。
$relayOk = $false
if ($alive.Count -gt 0) {
  $probe = & ssh.exe -i 'C:\Users\Administrator\.ssh\tunnel-relay-ed25519' -p 22 `
    -o StrictHostKeyChecking=accept-new -o BatchMode=yes -o ConnectTimeout=12 `
    'root@47.82.102.145' `
    'curl -s -o /dev/null -w "%{http_code}" -m 10 http://127.0.0.1:13090/api/shopee-analytics/health' 2>$null
  $code = ([string]$probe).Trim()
  if ($code -eq '200') {
    $relayOk = $true
  } else {
    Add-Content -LiteralPath $log -Value ('{0}  keeper: relay forward is broken (code={1}) although the ssh process is alive; restarting' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $code) -Encoding UTF8
  }
}

if ($alive.Count -eq 0 -or -not $relayOk) {
  Add-Content -LiteralPath $log -Value ('{0}  keeper: relay not usable; restarting' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) -Encoding UTF8
  # ★ 默认值就是现役的中转机；可用环境变量覆盖（换机器时不用改脚本）。
  $relayHost = if ($env:TIKTOK_RELAY_HOST) { $env:TIKTOK_RELAY_HOST } else { '47.82.102.145' }
  $relayUser = if ($env:TIKTOK_RELAY_USER) { $env:TIKTOK_RELAY_USER } else { 'root' }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\cloudflared\tunnel-relay.ps1' -VpsHost $relayHost -VpsUser $relayUser | Out-Null
}
