<#
.SYNOPSIS
    自部署主程序：每次运行都从 GitHub 下载最新代码并部署。**全程不依赖 git。**

.DESCRIPTION
    ★ 为什么彻底不用 git 取代码 ——
      2026-12-08 这一整轮排查，故障全出在「生产机上那个 git 仓库」这一层：
        ① 单分支克隆 → 本地没有 origin/<要跟踪的分支> 这条远端跟踪引用
        ② origin 到底指向哪里不明
        ③ dubious ownership（仓库属主与运行账户不一致）
        ④ 远端跟踪引用被 fetch --prune 清掉
        ⑤ cmd 引号里的 $null 被 PowerShell 展开成空串
      → 每一层都能单独让部署停摆，而修复它本身又需要「先取到新代码」——
        **死锁**：出问题的正是取代码的那条路。

    ★ 换成 GitHub 的**归档 zip**：
        https://github.com/<owner>/<repo>/archive/refs/heads/<branch>.zip
      - 匿名可下，不需要任何凭据（仓库是公开的）
      - 不需要 git、不需要远端跟踪引用、不涉及仓库属主
      - 拿到的就是**那个分支的最新内容**，天然自更新
      → 机器上的 git 从此只负责「构建」，不再负责「取代码」。

    流程：
      1. 下载分支最新归档（zip）→ 解压到临时目录
      2. 把归档里的应用源码同步到生产工作区
         （保留 runtime/ 配置卷、.git、以及未跟踪的机器生成文件）
      3. 取该分支当前提交号（GitHub API），与上次部署记录比较；没变就跳过
      4. 执行部署（备份 → 重建镜像 → 应用 schema → 验证）
      5. **成功才**写状态文件；失败保持旧记录，下一轮自动重试

    ★ 与计划任务的关系 ——
      计划任务调的就是本脚本（路径固定，内容每次被上面的同步刷新）→
      **部署逻辑永远是最新的**，修一次就长期生效，不需要任何人再跑安装脚本。

.PARAMETER Force
    不管有没有新提交都部署一次。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File auto-deploy.ps1
    powershell -ExecutionPolicy Bypass -File auto-deploy.ps1 -Force
#>
[CmdletBinding()]
param(
    [switch]$Force
)

$ErrorActionPreference = 'Continue'

$repo = 'Hitech-Global/psi-inventory'
$branch = 'fix/shopee-brand-portal-modern-oauth-20261027'
$repoRoot = 'D:\电商数据分析系统\psi-inventory-feishu-auth'
$workDir = Join-Path $repoRoot 'shopee-analytics'
$runtimeDir = Join-Path $repoRoot 'runtime'
$logFile = Join-Path $runtimeDir 'auto-deploy.log'
$stateFile = Join-Path $runtimeDir '.last-deployed-commit'
$versionFile = Join-Path $runtimeDir '.deployed-source-version'
$deployScript = Join-Path $workDir 'deploy\deploy-analytics-windows.ps1'

function Write-Log([string]$Message) {
    $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    try {
        Add-Content -Path $logFile -Value $line -Encoding UTF8
    } catch {
        # 日志写不进去也要继续干活 —— 不能因为日志失败就不部署。
    }
    Write-Output $line
}

# ★ 心跳写在最前面 ——
#   「任务根本没跑起来」和「跑起来了但失败」在日志里长得完全一样。
Write-Log "▶ 开始（账户=$env:USERNAME，分支=$branch）"

if (-not (Test-Path $runtimeDir)) {
    New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
}

# ---- 1. 下载分支最新归档 ----
#   用 GitHub 的 zip 归档，不用 git：匿名、无凭据、不依赖任何本地仓库状态。
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$tmpDir = Join-Path $env:TEMP "sa-deploy-$stamp"
$zipPath = "$tmpDir.zip"
$zipUrl = "https://github.com/$repo/archive/refs/heads/$branch.zip"

Write-Log "↓ 下载 $zipUrl"
try {
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing -TimeoutSec 300
}
catch {
    Write-Log "✗ 下载归档失败：$($_.Exception.Message)"
    Write-Log '  检查这台机器能不能出网访问 github.com'
    exit 1
}

try {
    Expand-Archive -Path $zipPath -DestinationPath $tmpDir -Force
}
catch {
    Write-Log "✗ 解压失败：$($_.Exception.Message)"
    exit 1
}

$srcRoot = $null
try {
    $srcRoot = (Get-ChildItem $Path $tmpDir -Directory -ErrorAction Stop | Select-Object -First 1).FullName
}
catch {
    Write-Log "✗ 归档里没找到解压目录：$($_.Exception.Message)"
    exit 1
}
$srcShopee = Join-Path $srcRoot 'shopee-analytics'
if (-not (Test-Path $srcShopee)) {
    Write-Log "✗ 归档结构不对：找不到 $srcShopee"
    exit 1
}
Write-Log "✓ 归档已解压：$srcRoot"

# ---- 2. 取该分支当前提交号 ----
#   用 GitHub API（匿名可调，60 次/小时；每 5 分钟一次绰绰有余）。
$remoteCommit = $null
try {
    $api = "https://api.github.com/repos/$repo/commits/$branch"
    $json = Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'shopee-auto-deploy' } -TimeoutSec 60
    if ($json.sha) { $remoteCommit = $json.sha }
}
catch {
    Write-Log "! 取提交号失败：$($_.Exception.Message)"
}
if (-not $remoteCommit) {
    Write-Log '✗ 拿不到分支的提交号 —— 退出（不知道该不该部署）'
    exit 1
}
Write-Log "远端提交 = $remoteCommit"

$lastDeployed = $null
if (Test-Path $stateFile) {
    $lastDeployed = (Get-Content $stateFile -Raw -ErrorAction SilentlyContinue).Trim()
}
Write-Log "上次部署 = $(if ($lastDeployed) { $lastDeployed } else { '(无记录)' })"

if (-not $Force -and $remoteCommit -eq $lastDeployed) {
    Write-Log '· 没有新提交 —— 什么都不做'
    Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    exit 0
}

# ---- 3. 同步源码到生产工作区 ----
#   ★ 用 robocopy 而不是 git：
#     - 不受「工作区有本地改动」的检查限制（归档是权威来源）
#     - runtime/ 配置卷、.git、以及机器生成的文件原样保留
#   ★ 排除项：
#     .git                     —— 不动 git 元数据
#     runtime                  —— 配置卷（.env、备份、日志）
#     node_modules             —— 镜像里重装
#     deploy\desktop\runtime   —— 备份产物
#   robocopy 的退出码 0-7 都算成功，≥8 才是真失败。
$excludeDirs = @('.git', 'node_modules', 'runtime')
$excludeFiles = @('.env')
$rcArgs = @(
    $srcShopee, $workDir,
    '/E',                          # 复制子目录，包括空目录
    '/XD', 'node_modules', 'runtime',
    '/XF', '.env',
    '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/NC', '/NS',
    '/R:1', '/W:1'
)
$robocopyOutput = & robocopy @rcArgs 2>&1
$rcCode = $LASTEXITCODE
if ($rcCode -ge 8) {
    Write-Log "✗ 同步源码失败（robocopy 退出码 $rcCode）"
    $robocopyOutput | Select-Object -First 10 | ForEach-Object { Write-Log "    $_" }
    exit 1
}
Write-Log "✓ 源码已同步（robocopy 退出码 $rcCode）"

# ---- 4. 执行部署 ----
if (-not (Test-Path $deployScript)) {
    Write-Log "✗ 找不到部署脚本 $deployScript —— 退出"
    exit 1
}
# ★ -SkipPull：代码刚由归档同步过来，**不能再让部署脚本去 git pull** ——
#   那条路正是这一整天在出问题的地方。
Set-Content -Path $versionFile -Value $remoteCommit -Encoding UTF8 -NoNewline
Write-Log "▶ 开始部署（$remoteCommit）"
$output = & powershell -NoProfile -ExecutionPolicy Bypass -File $deployScript -Branch $branch -SkipPull 2>&1
$code = $LASTEXITCODE
$output | ForEach-Object { Write-Log "  $_" }

# ---- 5. 记账 ----
if ($code -eq 0) {
    # ★ 部署成功了才记这个状态 —— 失败时保持旧记录，下一轮还会再试。
    Set-Content -Path $stateFile -Value $remoteCommit -Encoding UTF8 -NoNewline
    Write-Log "✓ 部署完成，已记录到 $stateFile"
    Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    exit 0
}

Write-Log "✗ 部署失败（退出码 $code）—— 状态文件未更新，下一轮会重试"
exit $code
