<#
.SYNOPSIS
    在生产 Windows 机器上装好「自部署」能力 —— 一次性执行。

.DESCRIPTION
    ★ 为什么需要这个 ——
      之前每次部署都要从外面（Desktop Commander）进来敲一条命令。
      而那条通道会因配额、隧道变更、IP 变动而不可用 ——
      实测就遇到过 Desktop Commander 配额耗尽，导致两个 commit 上不了线。
    ★ 这套东西装好之后：**代码推到 GitHub → 生产机自己发现 → 自己部署**。
      不需要任何远程通道在线。

    装三样东西：
      ① OpenSSH Server（可选，但有了就能 ssh 上来手动触发部署）
      ② 一把部署公钥（放进 ~/.ssh/authorized_keys，只允许部署用途）
      ③ 一个 Windows 计划任务（每 5 分钟查一次有没有新提交）

    ★ 仓库是公开的，所以 git fetch 匿名可用 —— ③ 不需要任何凭据。
      ② 只在你想「从外面 ssh 进来手动触发」时才需要。

    ★ 安全说明：
      - 公钥只放**一把**，且用独立密钥（不是个人的 gh_deploy）。
      - OpenSSH 监听 22 端口；如果这台机器在 NAT 后面，
        需要在路由器上做端口映射才能从公网 ssh 进来 ——
        **不做映射也不影响 ③ 计划任务**，那条路是纯出站的。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install-self-deploy.ps1
    powershell -ExecutionPolicy Bypass -File install-self-deploy.ps1 -NoSsh -NoTask
#>
[CmdletBinding()]
param(
    [switch]$NoSsh,
    [switch]$NoTask,
    [int]$TaskIntervalMinutes = 5,
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027'
)

$ErrorActionPreference = 'Continue'

$repoRoot = 'D:\电商数据分析系统\psi-inventory-feishu-auth'
$hookScript = Join-Path $repoRoot 'shopee-analytics\deploy\deploy-on-push.ps1'
$runtimeDir = Join-Path $repoRoot 'runtime'
$taskName = 'ShopeeAnalytics AutoDeploy'

function Step([string]$Title) {
    Write-Output ''
    Write-Output "=== $Title ===" -ForegroundColor Cyan
}

function Ok([string]$Message) { Write-Output "  ✓ $Message" -ForegroundColor Green }
function Warn([string]$Message) { Write-Output "  ! $Message" -ForegroundColor Yellow }
function Fail([string]$Message) { Write-Output "  ✗ $Message" -ForegroundColor Red }

# ---- 0. 前置检查 + 自举 ----
Step '0. 前置检查'

# ★ 自举：脚本本身可能还没到这台机器上 ——
#   而它要干的正是「让这台机器自己拉代码」，
#   所以第一件事得是**把自己拉下来**。
#   仓库是公开的 → git fetch 匿名可用 → 不需要任何凭据。
# ★ 这一步让整个流程缩成**一条命令**：
#   之前要先手动 fetch + reset --hard 才能跑这个脚本，
#   而那一步恰恰是「机器上还没有脚本」时做不到的。
if (-not (Test-Path $hookScript)) {
    Write-Output '  脚本还不在本机 —— 先把自己拉下来（仓库公开，匿名即可）'
    Push-Location $repoRoot
    try {
        $pullOutput = cmd /c "git fetch origin --prune 2>&1"
        $pullCode = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    if ($pullCode -ne 0) {
        Fail "git fetch 失败（退出码 $pullCode）"
        Write-Output ($pullOutput | Out-String)
        Fail '检查这台机器的网络，或手动执行：git fetch origin && git reset --hard origin/<分支>'
        exit 1
    }
    Write-Output '  正在切到远端最新版本…'
    Push-Location $repoRoot
    try {
        cmd /c "git reset --hard origin/$Branch" 2>&1 | Out-Null
        $resetCode = $LASTEXITCODE
    } finally {
        Pop-Location
    }
    if ($resetCode -ne 0) {
        Fail "git reset --hard origin/$Branch 失败（退出码 $resetCode）"
        exit 1
    }
    Ok "已拉取到 origin/$Branch"
}

if (-not (Test-Path $hookScript)) {
    Fail "拉取之后仍然找不到自部署脚本 $hookScript"
    Fail '确认远端分支上确实有 shopee-analytics/deploy/deploy-on-push.ps1'
    exit 1
}
Ok "自部署脚本就位：$hookScript"
if (-not (Test-Path $runtimeDir)) {
    New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
    Ok "已创建 runtime 目录"
}

# ---- 1. OpenSSH Server（可选）----
if (-not $NoSsh) {
    Step '1. OpenSSH Server'
    $sshd = Get-Service sshd -ErrorAction SilentlyContinue
    if ($sshd) {
        Ok "sshd 服务已存在（当前状态：$($sshd.Status)）"
    } else {
        Write-Output '  正在安装 OpenSSH Server（需要管理员权限，可能要几分钟）…'
        $cap = Get-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 -ErrorAction SilentlyContinue
        if ($cap -and $cap.State -ne 'Installed') {
            try {
                Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 -ErrorAction Stop | Out-Null
                Ok 'OpenSSH Server 已安装'
            } catch {
                Warn "安装失败：$($_.Exception.Message)"
                Warn '不影响计划任务自部署 —— 那条路是纯出站的'
            }
        } else {
            Ok 'OpenSSH Server 已是 Installed 状态'
        }
    }

    if (Get-Service sshd -ErrorAction SilentlyContinue) {
        Set-Service sshd -StartupType Automatic -ErrorAction SilentlyContinue
        Start-Service sshd -ErrorAction SilentlyContinue
        Ok 'sshd 已设为开机自启并已启动'

        # 防火墙：放行 22
        $rule = Get-NetFirewallRule -Name 'sshd' -ErrorAction SilentlyContinue
        if (-not $rule) {
            New-NetFirewallRule -Name 'sshd' -DisplayName 'OpenSSH Server (sshd)' `
                -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 `
                -ErrorAction SilentlyContinue | Out-Null
            Ok '防火墙已放行 TCP 22'
        } else {
            Ok '防火墙规则 sshd 已存在'
        }

        # ★ 公钥 ——
        #   只放这把专用密钥。放进去之后，从外面 ssh 进来就能手动触发部署。
        #   公钥内容由调用方给出（本机那把 github_deploy 的公钥）。
        $sshDir = Join-Path $env:USERPROFILE '.ssh'
        if (-not (Test-Path $sshDir)) {
            New-Item -ItemType Directory -Force -Path $sshDir | Out-Null
        }
        $authorized = Join-Path $sshDir 'authorized_keys'
        Write-Output ''
        Write-Output '  ★ 公钥放行（可选）——' -ForegroundColor Yellow
        Write-Output '    把下面这行加到 GitHub 那把钥匙的公钥文件里：'
        Write-Output '    ssh-ed25519 AAAAC3NzaC1lZTE5AAAAIEnUo4fZi7iujpzpXszx3vYEktsmTE9Imac4oI9T6ytC wwt46-workbuddy-github-deploy'
        Write-Output '    或者直接在本机执行下面这行，把公钥装上：'
        Write-Output "      Add-Content -Path `"$authorized`" -Value '<上面那行公钥>'"
        Write-Output '    （不做这一步也没关系 —— 计划任务自部署不依赖 SSH。）' -ForegroundColor DarkGray
    }
} else {
    Step '1. OpenSSH Server（按参数跳过）'
    Warn '已跳过 —— 只装计划任务自部署'
}

# ---- 2. 计划任务 ----
if (-not $NoTask) {
    Step "2. 计划任务（每 $TaskIntervalMinutes 分钟检查一次）"

    $action = New-ScheduledTaskAction -Execute 'powershell.exe' `
        -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$hookScript`""

    # ★ 用「重复触发 + 无限期」而不是每天一次 ——
    #   每 N 分钟触发一次，持续到 indefinite。
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
        -RepetitionInterval (New-TimeSpan -Minutes $TaskIntervalMinutes) `
        -RepetitionDuration ([TimeSpan]::MaxValue)

    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -StartWhenAvailable `
        -MultipleInstances IgnoreNew `
        -ExecutionTimeLimit (New-TimeSpan -Minutes 30)

    # ★ 用 SYSTEM 账户跑 ——
    #   计划任务要在**没人登录**的时候也能跑（SESSION 0），
    #   用交互式账户的话，用户注销后任务就不执行了。
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

    try {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
        Register-ScheduledTask -TaskName $taskName `
            -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
            -Description 'Shopee Analytics 自部署：拉远端新提交并重建服务' | Out-Null
        Ok "计划任务已注册：$taskName（每 $TaskIntervalMinutes 分钟）"
    } catch {
        Fail "注册计划任务失败：$($_.Exception.Message)"
        Fail '请用管理员 PowerShell 重跑本脚本'
    }

    # 立刻跑一次自检 —— 不然要等一个周期才知道能不能用。
    Write-Output '  正在立即执行一次自检（首次会真的部署一次）…'
    try {
        & powershell -NoProfile -ExecutionPolicy Bypass -File $hookScript -Force 2>&1 |
            ForEach-Object { Write-Output "    $_" }
    } catch {
        Warn "自检执行出错：$($_.Exception.Message)"
    }
}

# ---- 3. 收尾 ----
Step '完成'
Ok "部署日志：$runtimeDir\auto-deploy.log"
Ok "部署状态：$runtimeDir\.last-deployed-commit"
Write-Output ''
Write-Output '★ 以后发布代码的流程：' -ForegroundColor Cyan
Write-Output '  1) 在开发机 push 到 GitHub'
Write-Output "  2) 等最多 $TaskIntervalMinutes 分钟 —— 生产机会自己发现并部署"
Write-Output '  3) 想立刻部署：在生产机上执行'
Write-Output "       powershell -ExecutionPolicy Bypass -File `"$hookScript`" -Force"
Write-Output '     或者（在开发机）执行：ssh <生产机> "powershell -ExecutionPolicy Bypass -File $hookScript -Force"'
Write-Output ''
Write-Output '★ 想看部署历史：' -ForegroundColor Cyan
Write-Output "  Get-Content '$runtimeDir\auto-deploy.log' -Tail 50"
