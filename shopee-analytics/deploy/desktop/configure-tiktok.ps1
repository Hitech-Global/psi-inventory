<#
  TikTok Shop / TikTok Marketing API 凭据配置
  ============================================================
  在「生产 Windows 主机」上以管理员 PowerShell 运行。

  ★ 安全边界
    - 密钥只在本机交互式输入，屏幕不回显；
    - 不写日志、不写 Git、不进聊天记录；
    - 脚本本身不含任何真实凭据值；
    - 写入前自动备份 runtime\.env。

  ★ 本文件必须保存为「UTF-8 with BOM」+ CRLF
    Windows PowerShell 5.1 读不带 BOM 的 UTF-8 时按 ANSI(cp936) 解码，
    中文注释会变成乱码，某些字节组合会静默破坏语句结构，
    让 cmdlet 收到 null 参数（症状：Register-ScheduledTask Action 为空）。
    仓库的 test/powershell-bom.test.cjs 会挡住无 BOM 的 .ps1。

  用法：
    1. 先 cd 到生产机的  shopee-analytics\deploy\desktop  目录
    2. 把本文件整段粘贴执行（或  .\configure-tiktok.ps1  ）
    3. 按提示逐项粘贴 5 个值并回车
    4. 脚本自动补 2 个回调地址 + ROW 分组，重建容器，最后只输出「配了/没配」
    5. 只有 Shop 应用凭据时加 -ShopOnly，跳过 Marketing（广告线）

  ★ 执行前请在 TikTok Shop Partner Center 确认三件事：
    A. 应用是「测试版」时，要授权的店铺账号必须加入测试用户名单，
       否则授权回调会失败（页面提示：仅对 25 位授权用户开放）。
    B. 应用的 API 服务里要有 Shop Authorized Information / Order /
       Product / Finance 等权限；Service ID 取自该服务。
    C. 两个回调地址都要与应用后台登记的完全一致。
#>

param(
    [string]$RepoRoot = '',
    # 只配 Shop 侧凭据，跳过 Marketing（TikTok for Business 独立应用）。
    # ★ Shop 与 Marketing 是**两组独立判定**：
    #   Shop 侧      = TIKTOK_APP_KEY / TIKTOK_APP_SECRET / TIKTOK_SERVICE_ID
    #   Marketing 侧 = TIKTOK_MARKETING_APP_ID / TIKTOK_MARKETING_APP_SECRET
    #   只有广告线（business-api.tiktok.com 的 GMV Max 报表）才需要 Marketing。
    #   没配 Marketing 时，Shop 授权照常可用，只是广告报表不可用。
    [switch]$ShopOnly
)

$ErrorActionPreference = 'Stop'

function Read-Secret([string]$label) {
  $secure = Read-Host -Prompt $label -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

# ---- 1. 定位 runtime\.env -------------------------------------------------
# ★ -RepoRoot 接受三种指向，任意一种都能定位到 runtime\.env：
#     <仓库根>\  →  <仓库根>\shopee-analytics\deploy\desktop\runtime\.env
#     <仓库根>\shopee-analytics\ → ...\shopee-analytics\deploy\desktop\runtime\.env
#     <仓库根>\shopee-analytics\deploy\desktop\ → ...\runtime\.env
#   主机迁移过，写死绝对路径只会失效 —— 让脚本按结构去找更可靠。
$envPath = $null
if ($RepoRoot) {
  foreach ($c in @(
    (Join-Path $RepoRoot 'shopee-analytics\deploy\desktop\runtime\.env'),
    (Join-Path $RepoRoot 'deploy\desktop\runtime\.env'),
    (Join-Path $RepoRoot 'runtime\.env')
  )) {
    if (Test-Path -LiteralPath $c) { $envPath = $c; break }
  }
} else {
  $here = (Get-Location).Path
  foreach ($c in @(
    (Join-Path $here 'runtime\.env'),
    (Join-Path $here 'deploy\desktop\runtime\.env'),
    (Join-Path $here 'shopee-analytics\deploy\desktop\runtime\.env')
  )) {
    if (Test-Path -LiteralPath $c) { $envPath = $c; break }
  }
  # ★ 向上逐级查找：从当前目录一路走到盘符根，每一级都试仓库的相对位置。
  #   主机迁移过，仓库不再在固定盘符下 —— 与其写死路径，不如让脚本自己找。
  if (-not $envPath) {
    $dir = Get-Item -LiteralPath $here
    while ($null -ne $dir) {
      foreach ($c in @(
        (Join-Path $dir.FullName 'shopee-analytics\deploy\desktop\runtime\.env'),
        (Join-Path $dir.FullName 'runtime\.env')
      )) {
        if (Test-Path -LiteralPath $c) { $envPath = $c; break }
      }
      if ($envPath) { break }
      $dir = $dir.Parent
    }
  }
}
if (-not $envPath -or -not (Test-Path -LiteralPath $envPath)) {
  throw @"
没找到 runtime\.env。
请在仓库目录（含 shopee-analytics 子目录的那一层）里运行本脚本，或用 -RepoRoot 指定仓库根目录。
若不确定位置，可先执行：
  Get-ChildItem -Path C:\ -Filter configure-tiktok.ps1 -Recurse -ErrorAction SilentlyContinue | Select-Object -First 3 FullName
"@
}
# [IO.File] 的静态方法不跟随 PowerShell 的当前目录，必须是绝对路径。
$envPath = [IO.Path]::GetFullPath($envPath)
$desktop = Split-Path -Parent (Split-Path -Parent $envPath)
Write-Host "找到配置文件: $envPath"

# ---- 2. 备份 -------------------------------------------------------------
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$bak = "$envPath.bak.$stamp"
Copy-Item -LiteralPath $envPath -Destination $bak -Force
Write-Host "已备份到: $bak"

# ---- 3. 交互式读取 5 个值（屏幕不回显）----------------------------------
Write-Host ''
Write-Host '下面逐项粘贴值后回车（屏幕不显示输入，属正常）。'
Write-Host '★ 不要把值发到聊天里，也不要贴进 Git。'
Write-Host ''
$values = [ordered]@{
  'TIKTOK_APP_KEY'              = Read-Secret '① Shop 应用 App Key'
  'TIKTOK_APP_SECRET'           = Read-Secret '② Shop 应用 App Secret'
  'TIKTOK_SERVICE_ID'           = Read-Secret '③ Shop 应用 Service ID（应用详情 → 授权的 API 服务）'
}
if (-not $ShopOnly) {
  $values['TIKTOK_MARKETING_APP_ID']     = Read-Secret '④ Marketing 应用 App ID（TikTok for Business 门户）'
  $values['TIKTOK_MARKETING_APP_SECRET'] = Read-Secret '⑤ Marketing 应用 App Secret'
}
foreach ($k in $values.Keys) {
  if ([string]::IsNullOrWhiteSpace($values[$k])) { throw "$k 为空，已中止（原文件未改动）。" }
}
if ($ShopOnly) {
  Write-Host ''
  Write-Host '（-ShopOnly：跳过 Marketing 凭据。Shop 授权与店铺台账不受影响，'
  Write-Host '  仅 GMV Max 广告报表不可用 —— 之后跑一次不带 -ShopOnly 即可补上。）'
  Write-Host ''
}

# 这两个不是秘密，直接写死；必须与 Partner Center 登记的完全一致。
$values['TIKTOK_REDIRECT_URL'] =
  'https://analytics.hitechanalysis.top/api/shopee-analytics/tiktok/oauth/callback'
$values['TIKTOK_REGION_GROUP'] = 'ROW'
# Marketing 回调地址只在配了 Marketing 凭据时才写 ——
# 写一个没有凭据支撑的回调地址，会让「已配置」的自检结果说谎。
if ($values.Contains('TIKTOK_MARKETING_APP_ID')) {
  $values['TIKTOK_MARKETING_REDIRECT_URL'] =
    'https://analytics.hitechanalysis.top/api/shopee-analytics/tiktok/marketing/oauth/callback'
}

# ---- 4. 只替换/追加这几行，其余变量与注释原样保留 ----------------------
$lines = @(Get-Content -LiteralPath $envPath -Encoding UTF8)
$remaining = [System.Collections.Generic.List[string]]::new()
[void]$remaining.AddRange([string[]]$lines)
$seen = @{}
for ($i = 0; $i -lt $remaining.Count; $i++) {
  $line = $remaining[$i]
  if ($line -match '^\s*#') { continue }          # 注释行不动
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
  $toAppend = @('', '# ===== TikTok / Marketing（由 configure-tiktok.ps1 写入）=====') + $toAppend
  [void]$remaining.AddRange([string[]]$toAppend)
}
$text = ($remaining -join "`r`n") + "`r`n"
# .env 必须无 BOM —— 带 BOM 时第一行的变量名会带上不可见前缀，读不出来。
[IO.File]::WriteAllText($envPath, $text, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "已写入 $($values.Count) 个变量（其它配置未改动）。"

# ---- 5. 重建容器（env_file 是启动时读的，必须重建才生效）---------------
# ★ 对齐 deploy/deploy-analytics-windows.ps1 已验证的探测逻辑：
#   用户级 cli-plugins 在 SYSTEM/部分会话里可能看不见，先试插件，
#   失败再按候选路径找独立的 docker-compose.exe。
# ★ PS 5.1 的坑：$ErrorActionPreference='Stop' 时 native command 的 stderr
#   会被当成 terminating error，而 docker compose 的正常输出就走 stderr。
#   所以这一段必须临时改成 Continue，并用数组展开调用，不拼字符串。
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
  $candidates = @()
  if ($dockerBin) {
    $candidates += (Join-Path $dockerBin 'docker-compose.exe')
    $candidates += (Join-Path $dockerBin '../cli-plugins/docker-compose.exe')
  }
  $candidates += @(
    "$env:USERPROFILE\.docker\cli-plugins\docker-compose.exe",
    'C:\Users\hitec\.docker\cli-plugins\docker-compose.exe',
    'C:\Program Files\Docker\cli-plugins\docker-compose.exe',
    'C:\Program Files\Docker\Docker\resources\cli-plugins\docker-compose.exe'
  )
  foreach ($candidate in $candidates) {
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
Write-Host '        广告线另需在平台接入页走一次 Marketing 授权（独立应用）。'
if ($ShopOnly) {
  Write-Host ''
  Write-Host '★ 本次只配了 Shop 侧。Marketing（广告线）之后补：'
  Write-Host '  1. 到 TikTok for Business 门户拿 Marketing 应用的 App ID / App Secret'
  Write-Host '  2. 再跑一次本脚本（不加 -ShopOnly），把两个 Marketing 值输进去'
}
Write-Host ''
Write-Host '★ 自动部署会排除 runtime\ 与 .env（robocopy /XD runtime /XF .env），'
Write-Host '  上面写入的凭据不会被后续发版覆盖。'
