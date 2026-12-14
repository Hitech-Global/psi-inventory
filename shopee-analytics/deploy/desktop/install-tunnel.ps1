#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Installs the tunnel keeper: one owner for the Cloudflare Tunnel.

.DESCRIPTION
    ★ Run this ONCE, from an elevated PowerShell.
      The site was returning 502 for roughly 9 requests out of 10 while the
      origin was healthy (see keep-tunnel.ps1 for the full diagnosis).

      Before this there were THREE separate things starting cloudflared:
        · the scheduled task 'CFTest1'          (running)
        · the scheduled task 'CloudFlaredTunnel' (ready)
        · the Windows service  'Cloudflared'     (automatic, but stopped)
      Each instance holds four connections to the Cloudflare edge, and the
      edge spreads incoming traffic across all of them — so one unhealthy
      instance turned a large share of requests into 502s.

      This script leaves exactly one owner (the keeper task) and retires the
      other three.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install-tunnel.ps1
#>

[CmdletBinding()]
param(
  [string]$KeeperScript = 'C:\cloudflared\keep-tunnel.ps1',
  [string]$TaskName = 'CloudFlaredKeeper'
)

$ErrorActionPreference = 'Stop'

function Write-Step([string]$Message) {
  Write-Host ('  ' + $Message)
}

Write-Host 'Installing the tunnel keeper' -ForegroundColor Cyan

# ── 1. 停掉会重复拉起隧道的旧通道 ──────────────────────────────
Write-Host '[1/4] retiring the old launch paths' -ForegroundColor Yellow

foreach ($name in @('CFTest1', 'CloudFlaredTunnel')) {
  $task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  if (-not $task) {
    Write-Step ('task ' + $name + ': not present')
    continue
  }
  try {
    Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    Disable-ScheduledTask -TaskName $name -ErrorAction Stop | Out-Null
    Write-Step ('task ' + $name + ': stopped and disabled')
  } catch {
    Write-Step ('task ' + $name + ': could not disable (' + $_.Exception.Message + ')')
  }
}

$service = Get-Service -Name 'Cloudflared' -ErrorAction SilentlyContinue
if ($service) {
  try {
    if ($service.Status -ne 'Stopped') { Stop-Service -Name 'Cloudflared' -Force -ErrorAction SilentlyContinue }
    Set-Service -Name 'Cloudflared' -StartupType Disabled -ErrorAction Stop
    Write-Step 'service Cloudflared: stopped and set to disabled'
  } catch {
    Write-Step ('service Cloudflared: could not disable (' + $_.Exception.Message + ')')
  }
} else {
  Write-Step 'service Cloudflared: not present'
}

# ── 2. 确认守护脚本在位 ────────────────────────────────────────
Write-Host '[2/4] checking the keeper script' -ForegroundColor Yellow
if (-not (Test-Path $KeeperScript)) {
  throw ('keeper script not found: ' + $KeeperScript)
}
Write-Step ('found ' + $KeeperScript)

# ── 3. 注册守护计划任务 ────────────────────────────────────────
Write-Host '[3/4] registering the keeper task' -ForegroundColor Yellow

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Step ('replaced the existing task ' + $TaskName)
}

# ★ 「以最高权限运行」是必需的：轮换时要结束旧的 cloudflared 进程，
#   而那个进程属于提权上下文 —— 没有提升的令牌就杀不掉。
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $KeeperScript + '"')
$trigger = New-ScheduledTaskTrigger -AtStartup
$trigger.Delay = 'PT1M'
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
  -Principal $principal -Settings $settings -Force | Out-Null
Write-Step ('registered ' + $TaskName + ' (as SYSTEM, highest privileges, restarts on failure)')

# ── 4. 立刻跑起来 ──────────────────────────────────────────────
Write-Host '[4/4] starting the keeper' -ForegroundColor Yellow
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 8
$state = (Get-ScheduledTask -TaskName $TaskName).State
Write-Step ('keeper task state: ' + $state)

# ── 收尾：把现在的隧道实例交代清楚 ──────────────────────────────
$instances = @(Get-Process cloudflared -ErrorAction SilentlyContinue)
Write-Host ''
Write-Host ('cloudflared instances now: ' + $instances.Count) -ForegroundColor Cyan
foreach ($instance in $instances) {
  Write-Host ('  pid=' + $instance.Id + '  started=' + $instance.StartTime)
}
Write-Host ''
Write-Host 'Give it a minute, then check the site:' -ForegroundColor Cyan
Write-Host ('  curl -s -o /dev/null -w "%{http_code}" ' + 'https://analytics.hitechanalysis.top/')
Write-Host ''
Write-Host 'The keeper log is at C:\cloudflared\keep-tunnel.log' -ForegroundColor DarkGray
