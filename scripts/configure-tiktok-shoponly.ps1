<#
  TikTok Shop 凭据配置（非交互投放版）
  ============================================================
  这个文件不含任何凭据值。三个值在运行时交互输入，屏幕不回显。

  为什么坚持交互输入：
    凭据一旦写进 .ps1 文件，就留在磁盘上（还要被 git 追踪、被备份复制、
    被同步工具上传）。交互输入的值只在内存里，落地时直接进 runtime\.env。

  用法（生产 Windows 主机，管理员 PowerShell）：
    1. cd 到生产机的 shopee-analytics\deploy\desktop 目录
    2. 整段粘贴执行本文件
    3. 按提示粘贴 3 个值并回车（屏幕不显示输入，属正常）
    4. 脚本备份 .env → 写入 → 重建容器 → 只输出「配了/没配」

  ★ 本次只配 Shop 侧（TIKTOK_APP_KEY / TIKTOK_APP_SECRET / TIKTOK_SERVICE_ID）。
    Marketing 侧（广告线 GMV Max）需要另一个应用的凭据，之后再补。
#>

$ErrorActionPreference = 'Stop'

function Read-Secret([string]$label) {
  $secure = Read-Host -Prompt $label -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

# ---- 1. 定位 runtime\.env -------------------------------------------------
$envPath = $null
$candidates = @(
  (Join-Path $PSScriptRoot 'runtime\.env'),
  (Join-Path $PSScriptRoot '..\..\..\shopee-analytics\deploy\desktop\runtime\.env'),
  (Join-Path $PSScriptRoot '..\runtime\.env')
)
foreach ($c in $candidates) {
  if (Test-Path -LiteralPath $c) { $envPath = (Resolve-Path -LiteralPath $c).Path; break }
}
if (-not $envPath) {
  # 兜底：在 D:\ShopeeCode 下找
  foreach ($root in @('D:\ShopeeCode', 'C:\ShopeeCode')) {
    if (-not (Test-Path -LiteralPath $root)) { continue }
    $hit = Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction SilentlyContinue |
           Where-Object { $_.Name -eq '.env' -and $_.FullName -match 'shopee-analytics.*deploy.*desktop.*runtime' } |
           Select-Object -First 1
    if ($hit) { $envPath = $hit.FullName; break }
  }
}
if (-not $envPath) { throw "找不到 runtime\.env。请在 shopee-analytics\deploy\desktop 目录下执行本脚本。" }
Write-Host "runtime\.env: $envPath"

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
}

# ---- 2. 备份 ---------------------------------------------------------------
$bak = "$envPath.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
Copy-Item -LiteralPath $envPath -Destination $bak -Force
Write-Host "已备份到: $bak"

# ---- 3. 交互读取 -----------------------------------------------------------
Write-Host ''
Write-Host '下面逐项粘贴值后回车（屏幕不显示输入，属正常）。'
Write-Host '★ 不要把值发到聊天里，也不要贴进 Git。'
Write-Host ''
$values = [ordered]@{
  'TIKTOK_APP_KEY'    = Read-Secret '① Shop 应用 App Key'
  'TIKTOK_APP_SECRET' = Read-Secret '② Shop 应用 App Secret'
  'TIKTOK_SERVICE_ID' = Read-Secret '③ Shop 应用 Service ID（应用详情 → 授权的 API 服务）'
}
foreach ($k in $values.Keys) {
  if ([string]::IsNullOrWhiteSpace($values[$k])) { throw "$k 为空，已中止（原文件未改动）。" }
}

# 这两个不是秘密，直接写死；必须与 Partner Center 登记的完全一致。
$values['TIKTOK_REDIRECT_URL'] =
  'https://analytics.hitechanalysis.top/api/shopee-analytics/tiktok/oauth/callback'
$values['TIKTOK_REGION_GROUP'] = 'ROW'

# ---- 4. 只替换/追加这几行，其余变量与注释原样保留 --------------------------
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
  $toAppend = @('', '# ===== TikTok（由 configure-tiktok-shoponly.ps1 写入）=====') + $toAppend
  [void]$remaining.AddRange([string[]]$toAppend)
}
$text = ($remaining -join "`r`n") + "`r`n"
# .env 必须无 BOM —— 带 BOM 时第一行的变量名会带上不可见前缀，读不出来。
[IO.File]::WriteAllText($envPath, $text, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "已写入 $($values.Count) 个变量（其它配置未改动）。"

# ---- 5. 重建容器（env_file 是启动时读的，必须重建才生效）------------------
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
  throw "找不到可用的 Docker Compose。请确认 Docker Desktop 已运行；配置已写入 $envPath，可在 Compose 可用后手动重建容器。"
}

Push-Location -LiteralPath $desktop
try {
  $composeArgs = @('--env-file', 'runtime/.env', 'up', '-d', '--force-recreate', 'app', 'oauth', 'worker')
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & $composeExecutable @composePrefix @composeArgs 2>&1
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previous }
  $output | Out-Host
  if ($null -eq $code -or $code -ne 0) {
    throw "容器重建失败（退出码 $code）。配置已写入 $envPath，请检查 Docker Desktop 后重试或手动重建。"
  }
} finally { Pop-Location }

# ---- 6. 自检：只回「配了/没配」，绝不回值 --------------------------------
Write-Host ''
Write-Host '=== 配置自检（不显示值）==='
$check = @(Get-Content -LiteralPath $envPath -Encoding UTF8)
foreach ($k in $values.Keys) {
  $present = $false
  foreach ($l in $check) {
    if ($l -match "^\s*$([regex]::Escape($k))\s*=\s*(.+)$") {
      if (-not [string]::IsNullOrWhiteSpace($Matches[1])) { $present = $true }
      break
    }
  }
  Write-Host ("  {0,-38} {1}" -f $k, $(if ($present) { '已配置' } else { '★ 未配置' }))
}
Write-Host ''
Write-Host '下一步：登录 https://analytics.hitechanalysis.top →「平台接入」→ TikTok Shop tab'
Write-Host '        点「授权」→ 在 TikTok 页面勾选店铺 → 回来应能看到店铺台账。'
Write-Host ''
Write-Host '★ 本次只配了 Shop 侧 —— 广告线（GMV Max）需要 TikTok for Business 门户的'
Write-Host '  另一套应用凭据（App ID / App Secret），之后用 configure-tiktok.ps1 补。'
Write-Host ''
Write-Host '★ 自动部署会排除 runtime\ 与 .env（robocopy /XD runtime /XF .env），'
Write-Host '  上面写入的凭据不会被后续发版覆盖。'
