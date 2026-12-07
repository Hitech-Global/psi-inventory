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

    触发方式：
      ① 计划任务 —— 每 5 分钟查一次（install-self-deploy.ps1 注册）
      ② 手动执行 —— 任何人在这台机器上敲一条命令就能立刻部署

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

# ★★ 补全 PATH —— 必须在最前面做。
#   计划任务以 SYSTEM 账户运行，而 Docker Desktop 装在**用户目录**下：
#     C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin
#   那是用户级 PATH，SYSTEM 读不到 → 部署脚本里报
#   「无法将"docker"项识别为 cmdlet」，第 2 步就挂。
#   → 在这里把 docker 与 git 目录补进本进程的 PATH，
#     后面所有子进程（部署脚本 → docker）都继承得到。
#   注意 $env:LOCALAPPDATA 在 SYSTEM 下不可用，路径必须写死。
$extraPathDirs = @(
    'C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin',
    'C:\Program Files\Docker\Docker\resources\bin',
    'C:\Program Files\Git\cmd'
)
foreach ($dir in $extraPathDirs) {
    if ((Test-Path $dir) -and ($env:PATH -notlike "*$dir*")) {
        $env:PATH = "$dir;$env:PATH"
    }
}

# ★ 仓库根 = 本脚本往上三层（deploy → shopee-analytics → 仓库根）
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$deployScript = Join-Path $repoRoot 'shopee-analytics\deploy\deploy-analytics-windows.ps1'
$runtimeDir = Join-Path $repoRoot 'shopee-analytics\deploy\desktop\runtime'
$stateFile = Join-Path $runtimeDir '.last-deployed-commit'
$logFile = Join-Path $runtimeDir 'auto-deploy.log'

if (-not (Test-Path $runtimeDir)) {
    New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
}

function Write-Log([string]$message) {
    $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message
    Write-Output $line
    # 日志只留最近 2000 行，避免长期运行把磁盘写满
    Add-Content -Path $logFile -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
    $lines = Get-Content $logFile -ErrorAction SilentlyContinue
    if ($lines -and $lines.Count -gt 2000) {
        $lines | Select-Object -Last 2000 | Set-Content -Path $logFile -Encoding UTF8
    }
}

function Invoke-Git {
    param([string[]]$Arguments)
    # ★ 绝不能用 2>&1：PS 5.1 在 ErrorActionPreference='Stop' 下会把 native command
    #   的 stderr 当成 terminating error，而 git 的正常输出（"From https://github.com/..."）
    #   就走 stderr。用 cmd /c 包一层，重定向由 cmd 完成，退出码照常从 $LASTEXITCODE 取。
    #
    # ★★ 必须带 -c safe.directory=*：
    #   计划任务以 SYSTEM 账户运行，而仓库目录属于 hitec 用户 →
    #   git 报 "detected dubious ownership" 并拒绝 fetch。
    #   用户级 ~/.gitconfig 里的 safe.directory 豁免 SYSTEM 读不到（那是另一个账户），
    #   系统级 etc/gitconfig 又要管理员权限才能改。
    #   → 显式 -c 让豁免只作用于本次命令，与运行账户、配置状态完全解耦。
    $cmd = 'git -c safe.directory=* ' + ($Arguments -join ' ') + ' 2>&1'
    $output = & cmd /c $cmd
    return @{ Code = $LASTEXITCODE; Output = ($output | Out-String) }
}

if (-not (Test-Path $deployScript)) {
    Write-Log "✗ 找不到部署脚本：$deployScript"
    exit 1
}

# ★ 每次运行都记下账户 —— SYSTEM 与 hitec 的 PATH/git 配置完全不同，
#   出问题时第一眼就要知道「这次是谁在跑」。
Write-Log "运行账户：$env:USERNAME  docker：$((Get-Command docker -ErrorAction SilentlyContinue).Source)"

# ---- 1) 取远端最新 commit（匿名 fetch，公开仓库不需要凭据）----
Set-Location $repoRoot
$fetch = Invoke-Git -Arguments @('fetch', 'origin', '--prune')
if ($fetch.Code -ne 0) {
    Write-Log "✗ git fetch 失败（网络问题，下次再试）：$($fetch.Output.Trim())"
    exit 0   # ★ 退出码 0：网络抖动不该被计划任务当成「任务失败」
}

$remote = Invoke-Git -Arguments @('rev-parse', "origin/$Branch")
if ($remote.Code -ne 0) {
    Write-Log "✗ 远端分支不存在：origin/$Branch"
    exit 1
}
$remoteSha = $remote.Output.Trim()

# ---- 2) 比对上次部署成功的 commit ----
$lastSha = ''
if (Test-Path $stateFile) {
    $lastSha = (Get-Content $stateFile -Raw -ErrorAction SilentlyContinue).Trim()
}

if (-not $Force -and $lastSha -eq $remoteSha) {
    # 没有新提交 —— 静默退出（计划任务每 5 分钟跑一次，不该刷日志）
    exit 0
}

Write-Log "发现新提交：$($lastSha.Substring(0, [Math]::Min(8, $lastSha.Length))) -> $($remoteSha.Substring(0, 8))，开始部署"

# ---- 3) 调真正的部署脚本 ----
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    $output = & powershell -NoProfile -ExecutionPolicy Bypass -File $deployScript -Branch $Branch 2>&1
    $code = $LASTEXITCODE
}
finally {
    $ErrorActionPreference = $previous
}

$output | ForEach-Object { Write-Log "  $_" }

if ($code -eq 0) {
    # ★ 只有部署成功才写状态文件。
    #   失败时保持旧记录 → 下一次计划任务会自动重试，
    #   不会出现「以为已经部署过了，其实没成」这种最难查的状态。
    Set-Content -Path $stateFile -Value $remoteSha -Encoding UTF8 -NoNewline
    Write-Log "✅ 部署成功，记录 $($remoteSha.Substring(0, 8))"
    exit 0
}
else {
    Write-Log "✗ 部署失败（退出码 $code），不写状态文件，下次自动重试"
    exit 1
}
