<#
.SYNOPSIS
    一条命令装好生产机的自部署能力（引导脚本）。

.DESCRIPTION
    ★ 为什么要有这个 ——
      自部署脚本本身要在这台机器上才能跑，
      而「把它弄到这台机器上」这一步以前需要人工。
      这个引导脚本解决的就是这一步：
      它从 GitHub 匿名拉一个 bootstrap 脚本下来执行
      （仓库是公开的 → 匿名 clone/fetch 都能成，不需要任何凭据）。

    用法（生产机上，管理员 PowerShell）：
      irm https://raw.githubusercontent.com/Hitech-Global/psi-inventory/fix/shopee-brand-portal-modern-oauth-20261027/shopee-analytics/deploy/bootstrap-self-deploy.ps1 | iex

    ★ 或者更稳的方式（先看内容再执行）：
      $url = 'https://raw.githubusercontent.com/Hitech-Global/psi-inventory/fix/shopee-brand-portal-modern-oauth-20261027/shopee-analytics/deploy/bootstrap-self-deploy.ps1'
      irm $url -OutFile $env:TEMP\bootstrap.ps1
      notepad $env:TEMP\bootstrap.ps1     # 看一眼
      & $env:TEMP\bootstrap.ps1

    ★ 它只做三件事：
      1) 在生产目录里 git fetch + reset --hard 到远端最新（拿到安装脚本）
      2) 执行 install-self-deploy.ps1（装 OpenSSH + 注册计划任务 + 立即自检）
      3) 把结果打印出来

    ★ 不做认证绕过、不装后门、不改系统其它部分 ——
      全部动作都在那台机器的管理员 PowerShell 里，由你亲手执行。
#>
[CmdletBinding()]
param(
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    [string]$RepoRoot = 'D:\电商数据分析系统\psi-inventory-feishu-auth',
    [switch]$SkipInstall
)

$ErrorActionPreference = 'Continue'

function Step([string]$Title) {
    Write-Output ''
    Write-Output "=== $Title ===" -ForegroundColor Cyan
}
function Ok([string]$Message) { Write-Output "  ✓ $Message" -ForegroundColor Green }
function Warn([string]$Message) { Write-Output "  ! $Message" -ForegroundColor Yellow }
function Fail([string]$Message) { Write-Output "  ✗ $Message" -ForegroundColor Red }

# ---- 1) 确认机器上有 git ----
Step '0. 环境检查'
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Fail '这台机器上没有 git —— 先装 Git for Windows'
    exit 1
}
Ok 'git 可用'

if (-not (Test-Path $RepoRoot)) {
    Fail "生产目录不存在：$RepoRoot"
    Fail '如果生产目录换了位置，用 -RepoRoot 指定'
    exit 1
}
Ok "生产目录：$RepoRoot"

# ---- 2) 拉远端最新（拿到安装脚本）----
Step '1. 拉取远端最新代码'
Push-Location $RepoRoot
try {
    # ★ 用 cmd /c 包一层 ——
    #   PowerShell 5.1 在 $ErrorActionPreference='Stop' 下会把 native command 的
    #   stderr 当成 terminating error，而 git 的正常输出走的就是 stderr。
    #   不包这层会在成功时误判失败。
    $fetchOutput = cmd /c "git fetch origin --prune 2>&1"
    $fetchCode = $LASTEXITCODE
    if ($fetchCode -ne 0) {
        Fail "git fetch 失败（退出码 $fetchCode）"
        Write-Output ($fetchOutput | Out-String)
        Pop-Location
        exit 1
    }
    Ok 'fetch 完成'

    # ★ 工作区有已跟踪文件的本地改动时**不要**直接 reset --hard ——
    #   那是把别人在生产机上改的东西无声抹掉。
    #   生产目录里确实可能有运行期生成的东西，
    #   而 deploy/ 与 runtime/ 是最容易被顺手改到的地方。
    #   → 先看一眼是什么改动，再决定。
    $dirty = cmd /c "git status --porcelain" 2>&1 | Where-Object { $_ -notmatch '^\?\?' }
    if ($dirty) {
        Warn '工作区有已跟踪文件的本地改动：'
        $dirty | Select-Object -First 10 | ForEach-Object { Write-Output "      $_" }
        Warn '这些改动会被 reset --hard 覆盖。如果它们是运行期生成物（可以重新生成），继续。'
        $answer = Read-Host '  真的要覆盖吗？输入 yes 继续，其它任意键取消'
        if ($answer -ne 'yes') {
            Fail '已取消 —— 什么都没改'
            Pop-Location
            exit 1
        }
        Warn '按你的选择继续覆盖'
    }

    # ★ 必须用 fetch + reset --hard，不能用 git pull ——
    #   pull 在有本地改动的分支上会失败，而生产目录里可能有运行期生成的东西。
    $resetOutput = cmd /c "git reset --hard origin/$Branch 2>&1"
    $resetCode = $LASTEXITCODE
    if ($resetCode -ne 0) {
        Fail "git reset --hard origin/$Branch 失败（退出码 $resetCode）"
        Write-Output ($resetOutput | Out-String)
        Pop-Location
        exit 1
    }
    $now = (cmd /c "git rev-parse --short HEAD" | Select-Object -First 1).Trim()
    Ok "已切到 origin/$Branch（$now）"
} finally {
    Pop-Location
}

$installScript = Join-Path $RepoRoot 'shopee-analytics\deploy\install-self-deploy.ps1'
if (-not (Test-Path $installScript)) {
    Fail "拉取之后仍然找不到安装脚本：$installScript"
    exit 1
}
Ok '安装脚本就位'

if ($SkipInstall) {
    Step '完成（按参数跳过安装）'
    Ok "要安装时执行：powershell -ExecutionPolicy Bypass -File `"$installScript`""
    exit 0
}

# ---- 3) 装自部署 ----
Step '2. 安装自部署（OpenSSH + 计划任务）'
Write-Output '  这一步会装 OpenSSH Server、注册计划任务，并立刻自检一次（会真的部署一次）。'
Write-Output ''
& powershell -NoProfile -ExecutionPolicy Bypass -File $installScript -Branch $Branch
$installCode = $LASTEXITCODE

Step '结果'
if ($installCode -eq 0) {
    Ok '安装完成'
    Write-Output ''
    Write-Output '★ 以后发布代码：开发机 git push 完就等它自己部署（最多 5 分钟）。' -ForegroundColor Cyan
    Write-Output '★ 想立刻部署：'
    Write-Output "     powershell -ExecutionPolicy Bypass -File `"$installScript`" -NoSsh -NoTask"
    Write-Output "     （或者直接跑自部署钩子：deploy-on-push.ps1 -Force）"
} else {
    Warn "安装脚本返回退出码 $installCode —— 看上面的输出定位"
    Write-Output '★ 计划任务通常仍已注册，可以查：'
    Write-Output "     Get-ScheduledTask -TaskName 'ShopeeAnalytics AutoDeploy'"
    Write-Output '★ 部署日志：'
    Write-Output "     Get-Content '$RepoRoot\runtime\auto-deploy.log' -Tail 50"
}
exit $installCode
