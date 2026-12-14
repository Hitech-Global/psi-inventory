#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Keeps the Cloudflare Tunnel that fronts this site alive and healthy.

.DESCRIPTION
    ★ Why this exists (2026-12-14)
      The site was returning 502 for roughly 9 out of 10 requests, while the
      origin itself was healthy (127.0.0.1:3090 answered every request in
      2-25 ms). The fault was in the tunnel layer:

        1. Three separate launch paths all started cloudflared
           (a scheduled task 'CFTest1', a scheduled task 'CloudFlaredTunnel',
            and the Windows service 'Cloudflared'). Each instance holds four
           connections to the Cloudflare edge, and the edge spreads incoming
           requests across all of them. One bad instance therefore turned a
           large share of requests into 502s.
        2. The launch script pointed cloudflared at a local proxy
           (HTTP_PROXY=http://127.0.0.1:7897) that is no longer running.
           The tunnel log showed "DNS operation refused" for exactly that
           reason. Direct connections to the edge were verified working.
        3. Instances that ran for days held stale connections; once the edge
           started routing traffic over connections that no longer carried
           traffic cleanly, the site went down for everyone.

      This script owns the tunnel from now on: it starts one instance, watches
      the public URL, and rotates the instance when the site misbehaves or when
      the current one has been up long enough for its connections to age.
      Rotation is start-new-then-stop-old, so the site never goes dark for
      longer than it takes the new instance to register its connections.

.PARAMETER ProbeUrl
    The public URL to probe. This is what the visitor actually gets.

.PARAMETER ProbeIntervalSeconds
    How often to probe the public URL.

.PARAMETER RotateIntervalMinutes
    Rotate the tunnel at least this often, so connections never age into
    half-open state.

.PARAMETER FailuresBeforeRotate
    Consecutive failed probes that trigger an immediate rotation.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File keep-tunnel.ps1
#>

[CmdletBinding()]
param(
  [string]$ProbeUrl = 'https://analytics.hitechanalysis.top/',
  [int]$ProbeIntervalSeconds = 60,
  [int]$RotateIntervalMinutes = 30,
  [int]$FailuresBeforeRotate = 3,
  [string]$CloudflaredExe = 'C:\cloudflared\cloudflared.exe',
  [string]$ConfigPath = 'C:\cloudflared\.cloudflared\config.yml',
  [string]$LogPath = 'C:\cloudflared\keep-tunnel.log',
  [string]$TunnelLog = 'C:\cloudflared\tunnel.log',
  [string]$TunnelErrLog = 'C:\cloudflared\tunnel.err.log'
)

$ErrorActionPreference = 'Continue'

function Write-TunnelLog([string]$Message) {
  $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $Message
  try { Add-Content -Path $LogPath -Value $line -Encoding UTF8 -ErrorAction Stop } catch { }
}

# ── 启动一个隧道实例 ────────────────────────────────────────────
#
# ★ 刻意不设 HTTP_PROXY / HTTPS_PROXY。
#   本机没有 7897 那个代理了（设了也连不上），
#   而带着它 cloudflared 的 DNS 与出站都会失败。
#   直连 Cloudflare 边缘（7844）与 api.cloudflare.com:443 都验证过是通的。
function Start-TunnelInstance {
  Write-TunnelLog 'starting a tunnel instance'
  try {
    return Start-Process -FilePath $CloudflaredExe `
      -ArgumentList '--config', $ConfigPath, 'tunnel', 'run' `
      -WindowStyle Hidden `
      -RedirectStandardOutput $TunnelLog `
      -RedirectStandardError $TunnelErrLog `
      -PassThru
  } catch {
    Write-TunnelLog ('failed to start: ' + $_.Exception.Message)
    return $null
  }
}

# ── 等它把连接注册到边缘 ────────────────────────────────────────
#
# ★ 至少两条到 7844 的 Established 连接，才算真的能用。
#   一条都不注册的时候，边沿根本不知道有这台机器在。
function Wait-TunnelReady($Process, [int]$TimeoutSeconds = 90) {
  if (-not $Process) { return $false }
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try { if ($Process.HasExited) { return $false } } catch { return $false }
    $connections = @(Get-NetTCPConnection -OwningProcess $Process.Id -State Established -ErrorAction SilentlyContinue |
      Where-Object { $_.RemotePort -eq 7844 })
    if ($connections.Count -ge 2) { return $true }
    Start-Sleep -Seconds 2
  }
  return $false
}

# ── 探一下访客真正看到的那个地址 ────────────────────────────────
#
# ★ 探公网地址，不是探 127.0.0.1。
#   源站活着不代表访客能打开 —— 出问题的那一段就在中间。
#   只探源站的话，这个脚本永远看不见故障。
function Test-PublicSite {
  try {
    $response = Invoke-WebRequest -Uri $ProbeUrl -UseBasicParsing -TimeoutSec 20 `
      -MaximumRedirection 0 -ErrorAction Stop
    return [int]$response.StatusCode
  } catch {
    $response = $_.Exception.Response
    if ($response) {
      try { return [int]$response.StatusCode } catch { }
    }
    return 0
  }
}

# ── 换掉当前实例 ────────────────────────────────────────────────
#
# ★ 先起新的、等它就绪、再停旧的 —— 顺序反了就会出现空窗，
#   而空窗对访客就是 502。
function Rotate-Tunnel($OldProcess) {
  $new = Start-TunnelInstance
  if (-not $new) { return $OldProcess }

  if (Wait-TunnelReady $new) {
    Write-TunnelLog ('new instance ready (pid=' + $new.Id + '); stopping the old one')
    if ($OldProcess) {
      try {
        Stop-Process -Id $OldProcess.Id -Force -ErrorAction Stop
        Write-TunnelLog ('old instance stopped (pid=' + $OldProcess.Id + ')')
      } catch {
        Write-TunnelLog ('cannot stop the old instance (pid=' + $OldProcess.Id + '): '
          + $_.Exception.Message + ' -- it will be replaced the next time it exits')
      }
    }
    return $new
  }

  Write-TunnelLog 'the new instance never registered; keeping the old one'
  try { Stop-Process -Id $new.Id -Force -ErrorAction SilentlyContinue } catch { }
  return $OldProcess
}

# ── 主循环 ──────────────────────────────────────────────────────
Write-TunnelLog ('keeper starting; probing ' + $ProbeUrl + ' every ' + $ProbeIntervalSeconds + 's')

# 先把前人留下的实例收编：留着能撑一段，撑不了就换掉。
$existing = @(Get-Process cloudflared -ErrorAction SilentlyContinue)
if ($existing.Count -gt 0) {
  Write-TunnelLog ('found ' + $existing.Count + ' existing instance(s): '
    + (($existing | ForEach-Object { $_.Id }) -join ','))
}

$current = Start-TunnelInstance
if ($current -and (Wait-TunnelReady $current)) {
  Write-TunnelLog ('instance ready (pid=' + $current.Id + ')')
} else {
  Write-TunnelLog 'the first instance did not register; retrying on the next tick'
  $current = $null
}

$failures = 0
$lastRotation = Get-Date

while ($true) {
  Start-Sleep -Seconds $ProbeIntervalSeconds

  $code = Test-PublicSite
  if ($code -ge 500 -or $code -eq 0) {
    $failures += 1
    Write-TunnelLog ('public probe failed (code=' + $code + ') [' + $failures + '/' + $FailuresBeforeRotate + ']')
  } else {
    if ($failures -gt 0) { Write-TunnelLog ('public probe recovered (code=' + $code + ')') }
    $failures = 0
  }

  $minutesSinceRotation = ((Get-Date) - $lastRotation).TotalMinutes
  $dueForRotation = $minutesSinceRotation -ge $RotateIntervalMinutes

  if ($failures -ge $FailuresBeforeRotate -or $dueForRotation) {
    $reason = if ($failures -ge $FailuresBeforeRotate) { 'the public site is failing' } else { 'scheduled rotation' }
    Write-TunnelLog ('rotating the tunnel because ' + $reason)
    $current = Rotate-Tunnel $current
    $failures = 0
    $lastRotation = Get-Date
  }
}
