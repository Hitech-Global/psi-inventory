<#
.SYNOPSIS
    应急修复：Cloudflare 边缘缓存了指向**已死 connector** 的路由，导致某些边缘 502。

.DESCRIPTION
    ★ 症状
      同一个域名，不同请求落到不同边缘：有的 200、有的 502；
      502 的响应体只有 16 字节 "error code: 502"（Cloudflare 边缘的连接失败页），
      不是源站的错误页。

    ★ 根因
      Cloudflare 隧道轮换时，旧 connector 的进程被杀，但**边缘侧还缓存着指向它的路由**。
      那个路由不会立刻失效 ⇒ 落到该边缘的请求被转给一个死连接 ⇒ 502。
      ★ 这不是跨边缘转发的问题：AMS（阿姆斯特丹）能转到美西的 connector，
        说明跨边缘转发本身是好的；坏的是**边缘自己缓存了死路由**。

    ★ 修法（本脚本）
      1. 停掉**所有** connector（生产机 + 香港 VPS），让边缘把死映射丢弃；
      2. 等 90 秒（让边缘收敛到「这个 tunnel 没有可用连接」）；
      3. 只启动香港那个 connector（HKG 边缘）；
      4. 恢复生产机的 connector（美西边缘）。
      实测：做完第 3 步，**东京（NRT）边缘立刻从 10/10 502 变成 6/6 全 200**。

    ★ 什么时候用
      keep-tunnel.ps1 的轮换（30 分钟一次、或探测失败时）之后，
      如果某些边缘开始持续 502，就跑一次这个脚本。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File C:\cloudflared\reset-edge.ps1
#>
$ErrorActionPreference = 'Continue'
$K = 'C:\Users\Administrator\.ssh\tunnel-relay-ed25519'
$VPS = 'root@47.82.102.145'
$log = 'C:\cloudflared\reset-edge.log'

function Say([string]$s) {
    $line = ('{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $s)
    Add-Content -LiteralPath $log -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
    Write-Output $line
}

Say '=== 1. 停 keeper（否则它会立刻把 connector 拉回来）==='
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*keep-tunnel*' } | ForEach-Object {
        try { Stop-Process -Id $_.ProcessId -Force -EA Stop; Say ('  stopped keeper pid=' + $_.ProcessId) } catch { }
    }

Say '=== 2. 停生产机的 cloudflared ==='
Get-Process cloudflared -ErrorAction SilentlyContinue | ForEach-Object {
    try { Stop-Process -Id $_.Id -Force -EA Stop; Say ('  stopped cloudflared pid=' + $_.Id) } catch { }
}

Say '=== 3. 停 VPS 的 connector ==='
& ssh.exe -i $K -p 22 -o StrictHostKeyChecking=accept-new -o BatchMode=yes $VPS 'systemctl stop cloudflared-asia' 2>&1 | Out-Null
Say '  stopped'

Say '=== 4. 等 90 秒让边缘丢弃死映射 ==='
Start-Sleep -Seconds 90

Say '=== 5. 只启动香港那一个（HKG 边缘）==='
& ssh.exe -i $K -p 22 -o StrictHostKeyChecking=accept-new -o BatchMode=yes $VPS 'systemctl start cloudflared-asia; sleep 30' 2>&1 | Out-Null
Say ('  locations: ' + ((& ssh.exe -i $K -p 22 -o StrictHostKeyChecking=accept-new -o BatchMode=yes $VPS `
        "journalctl -u cloudflared-asia --no-pager -n 200 | grep -o 'location=[a-z0-9]*' | sed 's/location=//' | sort -u | tr '\n' ' '" 2>&1 | Out-String).Trim()))

Say '=== 6. 恢复生产机的 connector（美西边缘）==='
$dd = 'D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027\shopee-analytics\deploy\desktop'
try {
    Start-Process -FilePath 'powershell.exe' -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File ' + $dd + '\install-tunnel.ps1') -Verb RunAs -Wait -EA Stop
    Say '  install-tunnel.ps1 已跑（重新注册 keeper 并拉起 connector）'
} catch { Say ('  ' + $_.Exception.Message) }
Start-Sleep -Seconds 20

Say '=== 7. 自检 ==='
Say ('  生产机 cloudflared=' + @(Get-Process cloudflared -ErrorAction SilentlyContinue).Count)
Say ('  隧道进程=' + @(Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -EA SilentlyContinue | Where-Object { $_.CommandLine -like '*13090*' }).Count)
Say ('  源站 health=' + (& 'C:\Windows\System32\curl.exe' -s -o NUL -w '%{http_code}' --max-time 10 'http://127.0.0.1:3090/api/shopee-analytics/health' 2>$null))
Say ('  公网首页=' + (& 'C:\Windows\System32\curl.exe' -s -o NUL -w '%{http_code}' --max-time 15 'https://analytics.hitechanalysis.top/' 2>$null))
Say 'done'
