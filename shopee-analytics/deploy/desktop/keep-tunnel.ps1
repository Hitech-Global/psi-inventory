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
  [int]$ProbeIntervalSeconds = 15,
  # ★ 30 → 360 分钟（2026-12-15）。
  #   每次轮换都会**杀掉当前 connector**，而边缘会缓存指向这个死 connector 的路由
  #   ⇒ 那个边缘随后就是 502。轮换越频繁，被污染的边缘越多。
  #   30 分钟一次太密（2026-12-15 实测每一轮都在制造新的坏边缘）。
  #   连接老化是小时级的问题，6 小时一次足够；
  #   而且现在**香港中转机上还有一个常驻 connector**，美西这条即便老化，
  #   亚洲用户也照样有直连。
  [int]$RotateIntervalMinutes = 360,
  [int]$FailuresBeforeRotate = 2,
  [string]$CloudflaredExe = 'C:\cloudflared\cloudflared.exe',
  [string]$ConfigPath = 'C:\cloudflared\.cloudflared\config.yml',
  [string]$LogPath = 'C:\cloudflared\keep-tunnel.log',
  [string]$TunnelLog = 'C:\cloudflared\tunnel-keeper.log',
  [string]$TunnelErrLog = 'C:\cloudflared\tunnel-keeper.err.log',
  [string]$ProbeLog = 'C:\cloudflared\probe.log'
)

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Continue'

function Write-TunnelLog([string]$Message) {
  $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $Message
  try { Add-Content -Path $LogPath -Value $line -Encoding UTF8 -ErrorAction Stop } catch { }
}

# Record every probe (successes included). Failures-only logs hid the fact
# that one of four edge connections was bad and failed a share of requests.
function Write-ProbeLog([string]$Message) {
  $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $Message
  try { Add-Content -Path $ProbeLog -Value $line -Encoding UTF8 -ErrorAction Stop } catch { }
}

# ── 启动一个隧道实例 ────────────────────────────────────────────
#
# ★ 刻意不设 HTTP_PROXY / HTTPS_PROXY。
#   本机没有 7897 那个代理了（设了也连不上），
#   而带着它 cloudflared 的 DNS 与出站都会失败。
#
# ★★ 必须带 --proxy-dns（2026-12-15 实测）：
#   这条线路（深圳电信）的 DNS 对 region1/region2.v2.argotunnel.com 与
#   api.cloudflare.com **只返回 IPv6**，而这里的 IPv6 7844/443 是被封的
#   ⇒ 不走 DoH 的话 cloudflared 会启动即退（est=0，连 precheck 都不打印）。
#   阿里 DoH 国内 443 可达；Cloudflare 自己的 api.cloudflare.com:443 从这里不通。
#   ⚠ 这两个参数**只能走命令行**，写进 config.yml 不生效（2026.12.0 会让
#     它解析异常、连不上）；要写进 config.yml 必须用纯 ASCII 且确认被识别。
function Start-TunnelInstance {
  Write-TunnelLog 'starting a tunnel instance'
  try {
    $cfArgs = @(
      '--config', $ConfigPath,
      '--edge-ip-version', '4',
      '--proxy-dns',
      '--proxy-dns-address', 'https://dns.alidns.com/dns-query',
      'tunnel', 'run'
    )
    return Start-Process -FilePath $CloudflaredExe `
      -ArgumentList $cfArgs `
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
  # Use curl.exe, not Invoke-WebRequest: with -MaximumRedirection 0 the 302
  # this site returns throws a WebException whose Response is null, so the old
  # probe returned 0 (treated as failure) while the site was perfectly fine.
  # That made the keeper rotate the tunnel every 3 minutes for no reason.
  try {
    $code = 0
    $raw = & 'C:\Windows\System32\curl.exe' -s -o NUL -w '%{http_code}' --max-time 20 $ProbeUrl 2>$null
    $text = ([string]$raw).Trim()
    if ($text.Length -ge 3) { [void][int]::TryParse($text.Substring(0, 3), [ref]$code) }
    return $code
  } catch {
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
        Write-TunnelLog ('cannot stop the old instance (pid=' + $OldProcess.Id + '): ' + $_.Exception.Message + ' -- it will be replaced the next time it exits')
      }
    }
    return $new
  }

  Write-TunnelLog 'the new instance never registered; keeping the old one'
  try { Stop-Process -Id $new.Id -Force -ErrorAction SilentlyContinue } catch { }
  return $OldProcess
}

# --- main loop ------------------------------------------------------------
Write-TunnelLog ('keeper starting; probing ' + $ProbeUrl + ' every ' + $ProbeIntervalSeconds + 's')

function Get-CloudflaredInstances {
  return @(Get-Process cloudflared -ErrorAction SilentlyContinue | Sort-Object StartTime)
}

$current = $null
Write-TunnelLog ('instances at start: [' + ((Get-CloudflaredInstances | ForEach-Object { $_.Id }) -join ',') + ']')

$failures = 0
$lastRotation = Get-Date
$nextProbe = (Get-Date).AddSeconds($ProbeIntervalSeconds)

while ($true) {
  Start-Sleep -Seconds 10

  # ---- exactly one instance must be alive --------------------------------
  # auto-deploy.ps1 refreshes the tunnel after every deployment (it starts its
  # own instance writing C:\cloudflared\tunnel.log), so the process we manage
  # can be replaced by someone else at any moment. Therefore: adopt whatever
  # single instance exists, never start a second one, and stop any extras.
  $all = Get-CloudflaredInstances
  if ($current) {
    $stillThere = $false
    foreach ($p in $all) { if ($p.Id -eq $current.Id) { $stillThere = $true } }
    if (-not $stillThere) {
      Write-TunnelLog ('managed instance (pid=' + $current.Id + ') is gone')
      $current = $null
    }
  }

  if ($all.Count -eq 0) {
    Write-TunnelLog 'no instance running; starting one'
    $current = Start-TunnelInstance
    if ($current -and (Wait-TunnelReady $current)) {
      Write-TunnelLog ('instance ready (pid=' + $current.Id + ')')
    } else {
      Write-TunnelLog 'the new instance did not register; retrying on the next tick'
      $current = $null
    }
  } elseif (-not $current) {
    $current = $all[$all.Count - 1]
    Write-TunnelLog ('adopting the existing instance (pid=' + $current.Id + ')')
  }

  if ($current) {
    foreach ($p in (Get-CloudflaredInstances)) {
      if ($p.Id -ne $current.Id) {
        Write-TunnelLog ('stopping extra instance (pid=' + $p.Id + ')')
        try {
          Stop-Process -Id $p.Id -Force -ErrorAction Stop
        } catch {
          Write-TunnelLog ('could not stop extra instance (pid=' + $p.Id + '): ' + $_.Exception.Message)
        }
      }
    }
  }

  # ---- public probe + rotation -------------------------------------------
  if ((Get-Date) -lt $nextProbe) { continue }
  $nextProbe = (Get-Date).AddSeconds($ProbeIntervalSeconds)

  $sw = [Diagnostics.Stopwatch]::StartNew()
  $code = Test-PublicSite
  $sw.Stop()
  Write-ProbeLog ('code=' + $code + ' ms=' + $sw.ElapsedMilliseconds)

  if ($code -ge 500 -or $code -eq 0) {
    # One 502 can be Cloudflare's own hiccup. Confirm three seconds later
    # before rotating a healthy tunnel: a rotation also costs ~15 s of probes.
    Start-Sleep -Seconds 3
    $confirm = Test-PublicSite
    Write-ProbeLog ('confirm code=' + $confirm)
    if ($confirm -ge 500 -or $confirm -eq 0) {
      $failures += 1
      Write-TunnelLog ('public probe failed (code=' + $code + '/' + $confirm + ') [' + $failures + '/' + $FailuresBeforeRotate + ']')
    } else {
      Write-TunnelLog ('public probe transient (code=' + $code + '), recovered on confirm')
      $failures = 0
    }
  } else {
    if ($failures -gt 0) { Write-TunnelLog ('public probe recovered (code=' + $code + ')') }
    $failures = 0
  }

  $minutesSinceRotation = ((Get-Date) - $lastRotation).TotalMinutes
  $dueForRotation = $minutesSinceRotation -ge $RotateIntervalMinutes

  # ★★ 公网探测失败**不再**触发轮换（2026-12-15 实测出来的）。
  #
  #   当时的故障是：Cloudflare 的某些边缘（NRT/东京）缓存了指向**已死 connector**
  #   的路由 ⇒ 中国用户落到那个边缘就是 502。
  #   而这个 502 是**边缘侧**的问题，不是本机实例的问题 ——
  #   于是旧逻辑（探测失败就轮换）做了一件最坏的事：
  #   **轮换会杀掉当前 connector，制造一个新的死 connector**，
  #   更多边缘于是缓存了新的死路由，探测继续失败，继续轮换 ——
  #   「轮换 → 更多 502 → 更多轮换」的恶性循环。
  #
  #   ★ 实例真的死了不需要靠探测兜底：上面那段
  #     「no instance running; starting one」已经在管了。
  if ($failures -ge $FailuresBeforeRotate) {
    Write-TunnelLog ('public probe keeps failing (code=' + $code + ') but NOT rotating: ' +
      'a 502 from the public side is an edge-side problem (the edge cached a dead connector route); ' +
      'rotating would only create another dead connector.')
  }

  if ($dueForRotation) {
    $reason = 'scheduled rotation'
    Write-TunnelLog ('rotating the tunnel because ' + $reason)
    $current = Rotate-Tunnel $current
    $failures = 0
    $lastRotation = Get-Date
  }
}
