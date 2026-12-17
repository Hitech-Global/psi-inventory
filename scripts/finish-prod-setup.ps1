<#
  生产机一键收尾：TikTok 凭据 + 隧道修复 + 隧道守护
  ============================================================
  ★ 为什么要做成一个脚本
    今天这两件事需要一起做完：
      · TikTok 凭据没配 → 平台接入页显示「未配置凭据」，点授权直接报错
      · 隧道是手工进程 → 挂了就没人拉起，17:04 又断了一次
    分两次做要跑两个脚本，这里合成一条。

  ★ 幂等：每一段都先检查状态，已做过的就跳过。
  ★ 安全边界：只写 runtime\.env 的 TikTok 段、只动隧道进程与服务注册。
    不动容器数据、不动数据库、不改其它应用配置。

  用法（生产 Windows 主机，**管理员** PowerShell）：
    powershell -NoProfile -ExecutionPolicy Bypass -File 'C:\temp\finish-prod-setup.ps1'
#>

$ErrorActionPreference = 'Continue'
function Sec([string]$t) { Write-Host "`n========== $t ==========" -ForegroundColor Cyan }
function Ok([string]$m) { Write-Host "  [OK] $m" -ForegroundColor Green }
function Warn([string]$m) { Write-Host "  [!]  $m" -ForegroundColor Yellow }
function Die([string]$m) { Write-Host "  [XX] $m" -ForegroundColor Red }

$script:Failed = 0

# ============================================================================
# 凭据（由调用方注入；本文件本身不含真实值）
# ============================================================================
$tikTokAppKey    = $env:TIKTOK_APP_KEY
$tikTokSecret    = $env:TIKTOK_APP_SECRET
$tikTokServiceId = $env:TIKTOK_SERVICE_ID

Sec '0. 环境'
Write-Host ("  机器: {0}" -f $env:COMPUTERNAME)
$isAdmin = $false
try {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
} catch {
  # 非 Windows 环境（本地演练）没有 Windows Principal —— 不是错误，按非管理员继续。
  $isAdmin = $false
}
if ($isAdmin) { Ok '管理员权限已确认' }
else { Warn '⚠ 不是管理员。TikTok 配置与隧道服务注册都需要管理员权限。' }

# ============================================================================
# 1. 定位 runtime\.env
# ============================================================================
Sec '1. 定位 runtime\.env'
$envPath = $null
$roots = @()
if ($PSScriptRoot) { $roots += $PSScriptRoot }
$roots += @(
  'D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027\shopee-analytics\deploy\desktop',
  'D:\ShopeeCode',
  'C:\ShopeeCode'
)
foreach ($r in $roots) {
  if (-not $r -or -not (Test-Path -LiteralPath $r)) { continue }
  # ★ 用 -Force + Where-Object 而不是 -Filter '.env'：
  #   以点开头的文件在 Unix 语义的 PowerShell 上是隐藏文件，-Filter 看不到
  #   （要 -Force）。两种写法统一，换环境就不会突然「找不到 .env」。
  $hit = Get-ChildItem -LiteralPath $r -Recurse -File -Force -ErrorAction SilentlyContinue |
         Where-Object { $_.Name -eq '.env' -and $_.FullName -match 'shopee-analytics.*deploy.*desktop.*runtime' } |
         Select-Object -First 1
  if ($hit) { $envPath = $hit.FullName; break }
}
if (-not $envPath) { Die '找不到 runtime\.env —— 后面几步无法继续。'; exit 1 }
Ok "runtime\.env: $envPath"

# ★ docker 目录 = runtime 的上一级（desktop）。
#   $envPath = <...>/desktop/runtime/.env → 去掉 runtime 再去掉文件名 = <...>/desktop
#   ★ 原来多剥了一层，落到 deploy/；fallback 又落到 runtime/ —— 两个都不对，
#     会让 docker compose 在错误目录执行。端到端测试抓到的。
$desktop = Split-Path -Parent (Split-Path -Parent $envPath)
if (-not (Test-Path -LiteralPath (Join-Path $desktop 'docker-compose.yml'))) {
  # 再兜一层：从 runtime 往上找带 docker-compose.yml 的目录
  $probe = Split-Path -Parent $envPath
  for ($up = 0; $up -lt 4 -and $probe; $up++) {
    if (Test-Path -LiteralPath (Join-Path $probe 'docker-compose.yml')) { $desktop = $probe; break }
    $probe = Split-Path -Parent $probe
  }
  if (-not (Test-Path -LiteralPath (Join-Path $desktop 'docker-compose.yml'))) {
    $desktop = Split-Path -Parent (Split-Path -Parent $envPath)
  }
}
Ok "docker 目录: $desktop"

# ============================================================================
# 2. 写入 TikTok 凭据
# ============================================================================
Sec '2. TikTok 凭据'
if ([string]::IsNullOrWhiteSpace($tikTokAppKey) -or
    [string]::IsNullOrWhiteSpace($tikTokSecret) -or
    [string]::IsNullOrWhiteSpace($tikTokServiceId)) {
  Die '凭据未注入（TIKTOK_APP_KEY / TIKTOK_APP_SECRET / TIKTOK_SERVICE_ID）。跳过。'
  $script:Failed++
} else {
  $values = [ordered]@{
    'TIKTOK_APP_KEY'      = $tikTokAppKey
    'TIKTOK_APP_SECRET'   = $tikTokSecret
    'TIKTOK_SERVICE_ID'   = $tikTokServiceId
    'TIKTOK_REDIRECT_URL' = 'https://analytics.hitechanalysis.top/api/shopee-analytics/tiktok/oauth/callback'
    'TIKTOK_REGION_GROUP' = 'ROW'
  }

  # 先看现状：已经配好且值相同就别重写（幂等）
  $current = @{}
  foreach ($l in @(Get-Content -LiteralPath $envPath -Encoding UTF8)) {
    if ($l -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)$') { $current[$Matches[1]] = $Matches[2].Trim() }
  }
  $needWrite = $false
  foreach ($k in $values.Keys) {
    if ($current[$k] -ne $values[$k]) { $needWrite = $true; break }
  }
  if (-not $needWrite) {
    Ok 'TikTok 凭据已是目标值，跳过写入'
  } else {
    $bak = "$envPath.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    Copy-Item -LiteralPath $envPath -Destination $bak -Force
    Ok "已备份到: $bak"

    $lines = @(Get-Content -LiteralPath $envPath -Encoding UTF8)
    $remaining = [System.Collections.Generic.List[string]]::new()
    [void]$remaining.AddRange([string[]]$lines)
    $seen = @{}
    for ($i = 0; $i -lt $remaining.Count; $i++) {
      $line = $remaining[$i]
      if ($line -match '^\s*#') { continue }
      if ($line -notmatch '^\s*([A-Z0-9_]+)\s*=') { continue }
      $key = $Matches[1]
      if ($values.Contains($key) -and -not $seen.ContainsKey($key)) {
        $remaining[$i] = "$key=$($values[$key])"
        $seen[$key] = $true
      }
    }
    $toAppend = @()
    foreach ($k in $values.Keys) {
      if (-not $seen.ContainsKey($k)) { $toAppend += "$k=$($values[$k])" }
    }
    if ($toAppend.Count) {
      $toAppend = @('', '# ===== TikTok（由 finish-prod-setup.ps1 写入）=====') + $toAppend
      [void]$remaining.AddRange([string[]]$toAppend)
    }
    $text = ($remaining -join "`r`n") + "`r`n"
    # .env 必须无 BOM：带 BOM 时第一行变量名会带上不可见前缀，读不出来
    [IO.File]::WriteAllText($envPath, $text, (New-Object System.Text.UTF8Encoding($false)))
    Ok "已写入 $($values.Count) 个变量"
  }

  # 自检：只回「配了/没配」，绝不回值
  Write-Host '  自检（不显示值）:'
  $check = @(Get-Content -LiteralPath $envPath -Encoding UTF8)
  foreach ($k in $values.Keys) {
    $present = $false
    foreach ($l in $check) {
      if ($l -match "^\s*$([regex]::Escape($k))\s*=\s*(.+)$") {
        if (-not [string]::IsNullOrWhiteSpace($Matches[1])) { $present = $true }
        break
      }
    }
    Write-Host ("    {0,-28} {1}" -f $k, $(if ($present) { '已配置' } else { '★ 未配置' }))
  }
}

# ============================================================================
# 3. 修复隧道：找出 cloudflared 与它的启动方式
# ============================================================================
Sec '3. 隧道（cloudflared）'
$exe = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $exe) {
  foreach ($cand in @(
      "$env:ProgramFiles\cloudflared\cloudflared.exe",
      'C:\Program Files (x86)\cloudflared\cloudflared.exe',
      'C:\cloudflared\cloudflared.exe')) {
    if (Test-Path -LiteralPath $cand -PathType Leaf) { $exe = $cand; break }
  }
}
if (-not $exe) {
  $found = Get-ChildItem -Path 'C:\','D:\' -Filter 'cloudflared.exe' -Recurse -ErrorAction SilentlyContinue |
           Select-Object -First 1
  if ($found) { $exe = $found.FullName }
}
if (-not $exe) { Die '找不到 cloudflared.exe —— 隧道这一步无法继续。'; $script:Failed++ }
else { Ok "cloudflared: $exe" }

$argsLine = ''
$proc = Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue
if ($proc) {
  foreach ($p in $proc) {
    Write-Host ("  现有进程 PID {0}：" -f $p.ProcessId) -ForegroundColor Cyan
    Write-Host ("    {0}" -f $p.CommandLine) -ForegroundColor Cyan
  }
  if (-not $argsLine) {
    $argsLine = ($proc[0].CommandLine -replace '^\s*"[^"]*cloudflared(\.exe)?"\s*', '').Trim()
  }
} else {
  Write-Host '  （没有正在运行的 cloudflared 进程）' -ForegroundColor Yellow
}

# 凭据位置
$configPath = $null
foreach ($cand in @("$env:USERPROFILE\.cloudflared\config.yml", "$env:USERPROFILE\.cloudflared\config.yaml",
                    'C:\Program Files\cloudflared\config.yml', 'C:\cloudflared\config.yml')) {
  if (Test-Path -LiteralPath $cand) { $configPath = $cand; break }
}
if ($configPath) { Ok "config: $configPath" }
elseif ($argsLine -match '(?i)--token[= ]') { Ok '命令行里带 --token' }
else { Warn '既没找到 config.yml，命令行里也没有 --token' }

if (-not $argsLine) {
  if ($configPath) { $argsLine = "tunnel --config `"$configPath`" run" }
  else { Die '无法确定隧道启动参数'; $script:Failed++ }
}
# QUIC → http2：实测这台机在 QUIC 下隧道更易断
if ($argsLine -match '(?i)(--protocol[= ]+)quic') {
  $argsLine = $argsLine -replace '(?i)(--protocol[= ]+)quic', '${1}http2'
  Ok '已把 --protocol quic 降级为 http2（TCP 在此网络环境更稳）'
}
Write-Host ("  最终参数: {0}" -f $argsLine) -ForegroundColor Cyan

# ============================================================================
# 4. 装成自重启的 Windows 服务（守护）
# ============================================================================
Sec '4. 隧道守护（自重启服务）'
# ★ 必须用生产上真实存在的服务名 'CloudFlared'。
#   用 'CloudflaredTunnel' 会**新建第二个服务抢同一个 tunnel**，
#   两个实例互相顶掉 → 隧道时断时续（2026-12-12 实测）。
$ServiceName = 'CloudFlared'
if (-not $isAdmin) {
  Warn '非管理员 —— 跳过服务注册（隧道仍会被本次重启拉起来，但没有自恢复）'
} elseif (-not $exe) {
  Warn '找不到 cloudflared —— 跳过服务注册'
} else {
  if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
    Ok "服务 $ServiceName 已存在 —— 更新它的参数"
    & sc.exe stop $ServiceName 2>&1 | Out-Null
    & sc.exe delete $ServiceName 2>&1 | Out-Null
    Start-Sleep -Seconds 2
  }
  $binPath = '"{0}" {1}' -f $exe, $argsLine
  & sc.exe create $ServiceName binPath= $binPath start= auto DisplayName= "Cloudflare Tunnel (auto-restart)" 2>&1 |
    ForEach-Object { Write-Host "  $_" -ForegroundColor Cyan }
  if ($LASTEXITCODE -ne 0) { Warn "sc create 失败（$LASTEXITCODE）"; $script:Failed++ }
  else {
    Ok "服务已创建：$ServiceName（开机自启）"
    & sc.exe failure $ServiceName reset= 86400 actions= restart/10000/restart/30000/restart/60000 2>&1 | Out-Null
    & sc.exe failureflag $ServiceName 1 2>&1 | Out-Null
    Ok '已配置自动重启（10s / 30s / 60s）'
  }
}

# ============================================================================
# 5. 停掉旧进程，由服务接管
# ============================================================================
Sec '5. 重启隧道'
Get-Process cloudflared -ErrorAction SilentlyContinue | ForEach-Object {
  try {
    Stop-Process -Id $_.Id -Force -ErrorAction Stop
    Ok "已停止旧进程 PID $($_.Id)"
  } catch { Warn "停止进程 PID $($_.Id) 失败: $($_.Exception.Message)" }
}
Start-Sleep -Seconds 2
if ($isAdmin -and (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
  Start-Service -Name $ServiceName -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 8
  $st = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  if ($st -and $st.Status -eq 'Running') { Ok "隧道服务运行中" }
  else { Warn "服务状态：$($st.Status) —— 查 sc.exe queryex $ServiceName" }
} elseif ($exe -and $argsLine) {
  Start-Process -FilePath $exe -ArgumentList $argsLine -WindowStyle Hidden
  Start-Sleep -Seconds 6
  if (Get-Process cloudflared -ErrorAction SilentlyContinue) { Ok '隧道进程已启动' }
  else { Warn '隧道进程没起来' }
}

# ============================================================================
# 6. 重建容器（env_file 是启动时读的，必须重建才生效）
# ============================================================================
Sec '6. 重建容器'
$composeExecutable = $null
$composePrefix = @('compose')
$probeCode = $null
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  $null = & docker compose version 2>&1
  $probeCode = $LASTEXITCODE
} finally { $ErrorActionPreference = $previous }
if ($null -ne $probeCode -and $probeCode -eq 0) {
  $composeExecutable = (Get-Command docker -ErrorAction Stop).Source
} else {
  $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
  $dockerBin = if ($dockerCmd) { Split-Path -Parent $dockerCmd.Source } else { '' }
  $cands = @()
  if ($dockerBin) {
    $cands += (Join-Path $dockerBin 'docker-compose.exe')
    $cands += (Join-Path $dockerBin '../cli-plugins/docker-compose.exe')
  }
  $cands += @(
    "$env:USERPROFILE\.docker\cli-plugins\docker-compose.exe",
    'C:\Users\hitec\.docker\cli-plugins\docker-compose.exe',
    'C:\Program Files\Docker\cli-plugins\docker-compose.exe',
    'C:\Program Files\Docker\Docker\resources\cli-plugins\docker-compose.exe'
  )
  foreach ($candidate in $cands) {
    if (-not (Test-Path -LiteralPath $candidate)) { continue }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      $null = & $candidate version 2>&1
      $candidateCode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $previous }
    if ($null -ne $candidateCode -and $candidateCode -eq 0) {
      $composeExecutable = $candidate
      $composePrefix = @()
      break
    }
  }
}
if (-not $composeExecutable) {
  Warn "找不到可用的 Docker Compose —— 容器未重建。凭据已写入，重启 Docker Desktop 后手动执行："
  Write-Host "    cd '$desktop'; docker compose --env-file runtime/.env up -d --force-recreate app oauth worker" -ForegroundColor Yellow
} else {
  Push-Location -LiteralPath $desktop
  try {
    $composeArgs = @('--env-file', 'runtime/.env', 'up', '-d', '--force-recreate', 'app', 'oauth', 'worker')
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      $output = & $composeExecutable @composePrefix @composeArgs 2>&1
      $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $previous }
    $output | Select-Object -Last 8 | Out-Host
    if ($null -eq $code -or $code -ne 0) { Warn "容器重建失败（退出码 $code）"; $script:Failed++ }
    else { Ok '容器已重建（app / oauth / worker）' }
  } finally { Pop-Location }
}

# ============================================================================
# 7. 验证
# ============================================================================
Sec '7. 验证'
try {
  $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -TimeoutSec 12 -UseBasicParsing
  Ok ("本地源站 health → HTTP {0}" -f $r.StatusCode)
} catch { Warn ("本地源站 health 失败: {0}" -f $_.Exception.Message) }

Write-Host '  公网（隧道生效后应为 200/302，不是 502）：'
$publicOk = $false
for ($i = 1; $i -le 12; $i++) {
  try {
    $r2 = Invoke-WebRequest -Uri 'https://analytics.hitechanalysis.top/api/shopee-analytics/health' -TimeoutSec 20 -UseBasicParsing
    Ok ("公网 health → HTTP {0}" -f $r2.StatusCode)
    $publicOk = $true
    break
  } catch {
    if ($i -eq 12) { Warn ('公网 health 仍失败: ' + $_.Exception.Message) }
    else { Start-Sleep -Seconds 5 }
  }
}

if ($publicOk) {
  Write-Host '  部署版本（runningCommit 才是部署完成的判据）：'
  try {
    $dep = Invoke-RestMethod -Uri 'http://127.0.0.1:3090/api/shopee-analytics/deploy/status' -TimeoutSec 15
    Write-Host ("    runningCommit       = {0}" -f $dep.runningCommit)
    Write-Host ("    lastDeployedCommit = {0}" -f $dep.lastDeployedCommit)
    Write-Host ("    deployed           = {0}" -f $dep.deployed)
  } catch { Warn ("读取 deploy/status 失败: {0}" -f $_.Exception.Message) }

  Write-Host '  TikTok 配置状态（/tiktok/status）：'
  try {
    $tk = Invoke-RestMethod -Uri 'http://127.0.0.1:3090/api/shopee-analytics/tiktok/status' -TimeoutSec 15
    Write-Host ("    credentialsConfigured = {0}" -f $tk.credentialsConfigured)
    Write-Host ("    missingCredentials    = {0}" -f $(if ($tk.missingCredentials.Count) { $tk.missingCredentials -join ', ' } else { '(无)' }))
    Write-Host ("    regionGroup          = {0}" -f $tk.regionGroup)
    Write-Host ("    redirectUrl           = {0}" -f $tk.redirectUrl)
    Write-Host ("    已授权店铺数          = {0}" -f @($tk.shops).Count)
  } catch { Warn ("读取 /tiktok/status 失败: {0}" -f $_.Exception.Message) }
}

Sec '完成'
if ($script:Failed -eq 0) {
  Ok '全部步骤完成'
} else {
  Warn ("有 $script:Failed 步未成功 —— 上面有对应的 [XX] 行")
}
Write-Host ''
Write-Host '下一步（浏览器）：登录 https://analytics.hitechanalysis.top →「平台接入」→ TikTok Shop tab'
Write-Host '  点「授权」→ 在 TikTok 页面勾选店铺 → 回来应能看到店铺台账。'
Write-Host '  这一步走完才能确认凭据真的有效（授权流程才是唯一可靠的验证）。'
Write-Host ''
Write-Host '把这段输出发我，我核对状态。'
