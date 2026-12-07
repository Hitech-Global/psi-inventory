<#
.SYNOPSIS
    生产机自部署钩子：拉到新代码就重建并重启。

.DESCRIPTION
    ★ 这解决的是「部署必须靠远程通道」这个问题 ——
      之前每一次部署都要从外面（Desktop Commander / SSH）进来敲一条命令，
      而那条通道随时可能不可用（配额、隧道、IP 变更）。
    ★ 仓库是**公开**的（api.github.com 查过：private=False），
      所以生产机 `git fetch origin` **匿名就能拿到代码**，不需要任何凭据。
      → 于是「谁触发部署」可以变成生产机自己：
        定时看一眼远端有没有新 commit，有就部署。

    两种触发方式（都装上，互为冗余）：
      ① 计划任务 —— 每 5 分钟查一次（windows-task）
      ② SSH 登录触发 —— 任何人 ssh 上来敲 deploy 就能立刻部署

    ★ 它只做一件事：git fetch → 有新提交就调 deploy-analytics-windows.ps1。
      真正的部署逻辑在那个脚本里（备份 → 拉取 → 重建镜像 → 应用 schema → 验证），
      本脚本**不重复**那套逻辑 —— 免得两处走偏。

.PARAMETER Branch
    跟踪哪个分支。默认与 deploy-analytics-windows.ps1 一致。

.PARAMETER Force
    不管有没有新提交都部署一次（用于首次安装后的自检）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File deploy-on-push.ps1
    powershell -ExecutionPolicy Bypass -File deploy-on-push.ps1 -Force
#>
[CmdletBinding()]
param(
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    [switch]$Force
)

$ErrorActionPreference = 'Continue'

$repoRoot = 'D:\电商数据分析系统\psi-inventory-feishu-auth'
$deployScript = Join-Path $repoRoot 'shopee-analytics\deploy\deploy-analytics-windows.ps1'
$stateFile = Join-Path $repoRoot 'runtime\.last-deployed-commit'
$logFile = Join-Path $repoRoot 'runtime\auto-deploy.log'

function Write-Log([string]$Message) {
    $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Add-Content -Path $logFile -Value $line -Encoding UTF8
    Write-Output $line
}

if (-not (Test-Path $deployScript)) {
    Write-Log "✗ 找不到部署脚本 $deployScript —— 退出"
    exit 1
}

Write-Log '── 检查远端 ──'

# ★ fetch 要走 cmd /c 包一层 ——
#   PowerShell 5.1 在 $ErrorActionPreference='Stop' 下
#   会把 native command 的 stderr 当成 terminating error，
#   而 git 的正常输出（"From https://github.com/..."）走的就是 stderr。
#   不包这一层，脚本会在 fetch 正常成功时反而判定失败。
Push-Location $repoRoot
try {
    $fetchOutput = cmd /c "git fetch origin --prune 2>&1"
    $fetchCode = $LASTEXITCODE
} finally {
    Pop-Location
}

if ($fetchCode -ne 0) {
    Write-Log "✗ git fetch 失败（退出码 $fetchCode）"
    Write-Log ($fetchOutput | Out-String)
    exit 1
}

# 远端分支上最新的提交
$remoteLine = cmd /c "git rev-parse origin/$Branch" 2>$null
$remoteCommit = ($remoteLine | Select-Object -First 1).Trim()
if (-not $remoteCommit) {
    Write-Log "✗ 取不到 origin/$Branch 的提交 —— 退出"
    exit 1
}

$localCommit = (cmd /c "git rev-parse HEAD" 2>$null | Select-Object -First 1).Trim()

# 上次部署到哪个提交了
$lastDeployed = $null
if (Test-Path $stateFile) {
    $lastDeployed = (Get-Content $stateFile -Raw -ErrorAction SilentlyContinue).Trim()
}

Write-Log "本地 HEAD = $localCommit"
Write-Log "远端     = $remoteCommit"
Write-Log "上次部署 = $(if ($lastDeployed) { $lastDeployed } else { '(无记录)' })"

if (-not $Force -and $remoteCommit -eq $lastDeployed) {
    Write-Log '· 没有新提交 —— 什么都不做'
    exit 0
}

if (-not $Force -and $remoteCommit -eq $localCommit -and $localCommit -eq $lastDeployed) {
    Write-Log '· 本地已是最新 —— 什么都不做'
    exit 0
}

Write-Log "▶ 发现新提交，开始部署 ($remoteCommit)"

# ★ 真正的部署交给那个脚本 ——
#   它自己会做 pg_dump 备份、拉代码、重建镜像、应用 schema、验证。
#   本脚本不重复它的逻辑。
$output = & powershell -NoProfile -ExecutionPolicy Bypass -File $deployScript -Branch $Branch 2>&1
$code = $LASTEXITCODE

$output | ForEach-Object { Write-Log "  $_" }

if ($code -eq 0) {
    # ★ 部署成功了才记这个状态 ——
    #   失败时保持旧记录，下次还会再试。
    Set-Content -Path $stateFile -Value $remoteCommit -Encoding UTF8 -NoNewline
    Write-Log "✓ 部署完成，已记录到 $stateFile"
    exit 0
}

Write-Log "✗ 部署失败（退出码 $code）—— 状态文件未更新，下次会重试"
exit $code
