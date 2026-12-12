<#
.SYNOPSIS
  诊断并（可选）修复生产机上的 GitHub 代理问题。

.DESCRIPTION
  背景：生产机的系统代理指向 Clash Verge（127.0.0.1:7890），但 Clash 没在运行。
  .NET 的 Invoke-RestMethod 默认走系统代理 → 请求直接失败 →
  auto-deploy.ps1 查不到 CI run → 每轮都 "Deployment deferred: CI for <sha> is missing"
  → 线上永远停在旧提交。

  ★ 本脚本只做两件事：先报告（只读），再按你确认的方式修。
  修复只改 WinINET 的代理开关，不动任何业务配置。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\check-proxy.ps1
#>
[CmdletBinding()]
param(
  # 传 -Fix 才真正关闭系统代理；不带就是纯只读报告
  [switch]$Fix
)

$ErrorActionPreference = 'Continue'

function Section($title) {
  Write-Output ''
  Write-Output "===== $title ====="
}

Section '1. WinINET 系统代理（.NET 默认走这个）'
$inet = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
if ($inet) {
  Write-Output ("  ProxyEnable = " + $inet.ProxyEnable)
  Write-Output ("  ProxyServer = " + $inet.ProxyServer)
  Write-Output ("  ProxyOverride = " + $inet.ProxyOverride)
} else {
  Write-Output '  读不到 Internet Settings'
}

Section '2. 环境变量里的代理'
foreach ($name in 'HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NO_PROXY','no_proxy') {
  $v = [Environment]::GetEnvironmentVariable($name, 'Process')
  if (-not $v) { $v = [Environment]::GetEnvironmentVariable($name, 'User') }
  if (-not $v) { $v = [Environment]::GetEnvironmentVariable($name, 'Machine') }
  if ($v) { Write-Output ("  $name = $v") }
}
Write-Output '  （以上为空表示没有环境变量代理）'

Section '3. Clash Verge 是否在跑（7890 端口）'
$listener = Get-NetTCPConnection -LocalPort 7890 -State Listen -ErrorAction SilentlyContinue
if ($listener) {
  Write-Output ("  ✅ 7890 有进程在监听: PID " + (($listener | Select-Object -ExpandProperty OwningProcess -Unique) -join ','))
  foreach ($pid in ($listener | Select-Object -ExpandProperty OwningProcess -Unique)) {
    $proc = Get-Process -Id $pid -ErrorAction SilentlyContinue
    if ($proc) { Write-Output ("     进程名: " + $proc.ProcessName) }
  }
} else {
  Write-Output '  ❌ 7890 没人监听 —— Clash Verge 没在运行，这就是根因'
}

Section '4. 直连测试（不走代理）'
foreach ($host in 'api.github.com','codeload.github.com') {
  $ok = Test-NetConnection -ComputerName $host -Port 443 -InformationLevel Quiet -WarningAction SilentlyContinue
  Write-Output ("  直连 $host`:443 = " + $(if ($ok) { '✅ 通' } else { '❌ 不通' }))
}

Section '5. 走系统代理的 .NET 请求（这是 auto-deploy 用的方式）'
try {
  $prev = [System.Net.WebRequest]::DefaultWebProxy
  [System.Net.WebRequest]::DefaultWebProxy = $null
  $r = Invoke-RestMethod -Uri 'https://api.github.com/repos/Hitech-Global/psi-inventory' -Headers @{ 'User-Agent' = 'diag' } -TimeoutSec 25
  Write-Output ("  ✅ 直连 .NET 请求成功：" + $r.full_name)
} catch {
  Write-Output ("  ❌ 直连 .NET 请求失败：" + $_.Exception.Message)
} finally {
  [System.Net.WebRequest]::DefaultWebProxy = $prev
}
try {
  $r2 = Invoke-RestMethod -Uri 'https://api.github.com/repos/Hitech-Global/psi-inventory' -Headers @{ 'User-Agent' = 'diag' } -TimeoutSec 25
  Write-Output ("  ✅ 走系统代理的 .NET 请求成功：" + $r2.full_name)
} catch {
  Write-Output ("  ❌ 走系统代理的 .NET 请求失败：" + $_.Exception.Message)
  Write-Output '     ↑ 这一条失败，就是 auto-deploy 查不到 CI 的原因'
}

Section '6. 自动部署计划任务'
Get-ScheduledTask -ErrorAction SilentlyContinue |
  Where-Object { $_.TaskName -match 'Shopee|deploy|Deploy' } |
  ForEach-Object {
    $info = $_ | Get-ScheduledTaskInfo -ErrorAction SilentlyContinue
    Write-Output ("  " + $_.TaskName + " | state=" + $_.State + " | lastRun=" + $info.LastRunTime + " | lastResult=" + $info.LastTaskResult)
  }
$log = 'D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027\shopee-analytics\deploy\desktop\runtime\auto-deploy.log'
if (Test-Path $log) {
  Write-Output ''
  Write-Output '  auto-deploy.log 最后 12 行：'
  Get-Content $log -Tail 12 | ForEach-Object { Write-Output ('    ' + $_) }
}

if ($Fix) {
  Section '7. 修复：关闭 WinINET 系统代理'
  Set-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -Name ProxyEnable -Value 0
  Write-Output '  ✅ ProxyEnable 已置 0（.NET 将不再走 127.0.0.1:7890）'
  Write-Output '  提示：Clash Verge 以后要用代理时，它自己会再把开关打开。'
} else {
  Write-Output ''
  Write-Output '（本次是只读报告。确认要关代理时，加 -Fix 重跑即可。）'
}
