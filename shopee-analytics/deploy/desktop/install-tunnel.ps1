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
$LogPath = 'C:\cloudflared\install-tunnel.log'

function Write-Step([string]$Message) {
  Write-Host ('  ' + $Message)
  # ★ 提权窗口是隐藏的，出错就什么都看不到 ——
  #   所以每一步都要落盘，否则「任务没注册」这种问题无从查起。
  try { Add-Content -Path $LogPath -Value ((Get-Date).ToString('HH:mm:ss') + '  ' + $Message) -Encoding UTF8 } catch { }
}

try { Remove-Item $LogPath -Force -ErrorAction SilentlyContinue } catch { }
Write-Step 'install-tunnel starting'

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

# ── 1b. 清掉现存的 cloudflared 实例 ──────────────────────────────
# ★ 提权之后才杀得动 —— 它们属于另一个（提权的）上下文。
#   2026-12-14 实测：不提权时 taskkill 直接报「拒绝访问」，
#   而留着它们就等于留着一个带失效代理的坏实例，
#   Cloudflare 边缘把请求摊到所有连接上 → 一半请求 502。
Write-Host '[1b/4] clearing leftover cloudflared instances' -ForegroundColor Yellow
$leftovers = @(Get-Process cloudflared -ErrorAction SilentlyContinue)
foreach ($instance in $leftovers) {
  try {
    Stop-Process -Id $instance.Id -Force -ErrorAction Stop
    Write-Step ('killed leftover instance pid=' + $instance.Id)
  } catch {
    Write-Step ('could not kill pid=' + $instance.Id + ' (' + $_.Exception.Message + ')')
  }
}
Start-Sleep -Seconds 2
Write-Step ('cloudflared instances remaining: ' + @(Get-Process cloudflared -ErrorAction SilentlyContinue).Count)

# ── 2. 确认守护脚本在位 ────────────────────────────────────────
Write-Host '[2/4] checking the keeper script' -ForegroundColor Yellow
if (-not (Test-Path $KeeperScript)) {
  throw ('keeper script not found: ' + $KeeperScript)
}
Write-Step ('found ' + $KeeperScript)

# ★ 顺带部署**同目录**的配套脚本到 C:\cloudflared。
#   这些脚本与 keeper 是同一套东西，缺一个整条链就不完整：
#     tunnel-relay.ps1        建立到中转机的 ssh -R 反向隧道
#     tunnel-relay-keeper.ps1 每分钟探活，隧道断了就重连
#     reset-edge.ps1          应急：清掉边缘缓存的「死 connector」路由
#   ★ 必须写成 **UTF-8 with BOM** —— PowerShell 5.1 读无 BOM 的 UTF-8 会按 ANSI 解析，
#     中文注释会直接把语法搞崩（报「字符串缺少终止符」）。
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
foreach ($companion in @('tunnel-relay.ps1', 'tunnel-relay-keeper.ps1', 'reset-edge.ps1')) {
  $src = Join-Path $scriptDir $companion
  if (-not (Test-Path $src)) { continue }
  $dst = Join-Path 'C:\cloudflared' $companion
  try {
    $content = [IO.File]::ReadAllText($src, (New-Object System.Text.UTF8Encoding($false)))
    [IO.File]::WriteAllText($dst, $content, (New-Object System.Text.UTF8Encoding($true)))
    Write-Step ('deployed ' + $companion)
  } catch {
    Write-Step ('could not deploy ' + $companion + ': ' + $_.Exception.Message)
  }
}

# ── 3. 注册守护计划任务 ────────────────────────────────────────
Write-Host '[3/4] registering the keeper task' -ForegroundColor Yellow

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Step ('replaced the existing task ' + $TaskName)
}

# ★ 清理**旧名字**的守护任务。
#   这个脚本以前把任务注册成 'CloudflaredTunnel-Keeper'，后来改名成
#   'CloudFlaredKeeper'。改名时没有清掉旧的那个 —— 它就留在那儿了：
#   状态是 Ready、触发器是 AtStartup，看起来一切正常，
#   于是「任务在、脚本在、隧道就是没人管」。
#   两个任务同名不同名都留着，只会让下次排查更迷路。
foreach ($legacyName in @('CloudflaredTunnel-Keeper', 'CloudFlaredTunnel-Keeper')) {
  if ($legacyName -eq $TaskName) { continue }
  $legacy = Get-ScheduledTask -TaskName $legacyName -ErrorAction SilentlyContinue
  if ($legacy) {
    try {
      Stop-ScheduledTask -TaskName $legacyName -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskName $legacyName -Confirm:$false -ErrorAction SilentlyContinue
      Write-Step ('removed the legacy keeper task ' + $legacyName)
    } catch {
      Write-Step ('could not remove the legacy task ' + $legacyName + ': ' + $_.Exception.Message)
    }
  }
}

# ★ 「以最高权限运行」是必需的：轮换时要结束旧的 cloudflared 进程，
#   而那个进程属于提权上下文 —— 没有提升的令牌就杀不掉。
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $KeeperScript + '"')
# ★ 不要去设 $trigger.Delay —— New-ScheduledTaskTrigger -AtStartup 返回的对象
#   没有可写的 Delay 属性，一赋值就抛错，整个注册流程直接失败。
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

# ★ 设置项分两步来：先只用**确定安全**的参数建出来，再逐项用属性赋值补。
#   2026-12-14 实测：把 RestartCount / RestartInterval / ExecutionTimeLimit /
#   MultipleInstances 一股脑塞进 New-ScheduledTaskSettingsSet 的参数里，
#   PS 5.1 的参数集校验直接抛错 —— 整个注册流程失败，
#   而注册失败没有日志（提权窗口是隐藏的），查起来很费劲。
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
try {
    $settings.RestartCount = 5
    # ★ RestartInterval 同样必须是 **ISO-8601 duration**，不能给 TimeSpan 对象。
    #   给 [TimeSpan] 会被序列化成 '00:01:00'，而任务 XML 的 schema
    #   只接受 duration 形式 —— 注册直接失败：
    #     任务 XML 包含格式不正确或超出范围的值。 (38,28):Interval:00:01:00
    #   'PT1M' = 一分钟。
    $settings.RestartInterval = 'PT1M'
    # ★ ExecutionTimeLimit 必须写成 **ISO-8601 duration**。
    #   直接给 [TimeSpan]::Zero 会被序列化成 '00:00:00'，
    #   而任务 XML 的 schema 只接受 duration 形式 —— 注册会直接失败：
    #     任务 XML 包含格式不正确或超出范围的值。
    #       (35,36):ExecutionTimeLimit:00:00:00
    #   'PT0S' = 零秒 = 不限制执行时长（守护脚本是常驻循环，正需要这个）。
    $settings.ExecutionTimeLimit = 'PT0S'
    $settings.MultipleInstances = 'IgnoreNew'
} catch {
    Write-Step ('some settings could not be applied (they are optional): ' + $_.Exception.Message)
}

try {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
    -Principal $principal -Settings $settings -Force | Out-Null
} catch {
  Write-Step ('registration failed: ' + $_.Exception.Message)
  throw
}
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
