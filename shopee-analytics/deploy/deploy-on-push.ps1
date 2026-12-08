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

# ★★ 心跳写在**最前面** ——
#   「任务根本没跑起来」和「跑起来了但失败」在日志里长得完全不一样：
#   前者一行日志都没有，后者有一行心跳 + 失败原因。
#   没有心跳的话，每次排查都得先猜到底是哪一种 ——
#   2026-12-08 那次排查就卡在这里：日志停在两天前，
#   到底是「任务没触发」还是「触发了但 git 失败」，光看日志分不出来。
Write-Log "▶ 轮询开始（账户=$env:USERNAME，间隔=每 5 分钟）"

if (-not (Test-Path $deployScript)) {
    Write-Log "✗ 找不到部署脚本 $deployScript —— 退出"
    exit 1
}

# ★ fetch 要走 cmd /c 包一层 ——
#   PowerShell 5.1 在 $ErrorActionPreference='Stop' 下
#   会把 native command 的 stderr 当成 terminating error，
#   而 git 的正常输出（"From https://github.com/..."）走的就是 stderr。
#   不包这一层，脚本会在 fetch 正常成功时反而判定失败。
# ★★ git 命令一律带 -c safe.directory=* ——
#   计划任务以 SYSTEM 账户运行，仓库目录属于 hitec 用户，
#   git 会报 "detected dubious ownership" 拒绝一切操作。
#   显式 -c 让豁免只作用于本次命令，与运行账户、配置状态解耦。
Push-Location $repoRoot
try {
    # ★ 远端没有这个分支时，多半是 origin 指向错了 ——
    #   （镜像、fork、另一个账号）。那台机器只应该指向这一个公开仓库。
    #   诊断并修正，免得每次都卡在「取不到远端提交」。
    $expectedOrigin = 'https://github.com/Hitech-Global/psi-inventory.git'
    # ⚠️⚠️ 重定向必须写在引号**外面** ——
    #   "git ... 2>$null" 里的 $null 会被 PowerShell 当变量展开成空串，
    #   整条命令变成 "git ... 2>" → cmd.exe 报「命令语法不正确」，
    #   git 根本没跑起来（2026-12-08 15:59 生产机实测）。
    #   本机 pwsh 复现：字符串实际内容 = "git ... 2>"。
    # ★★ stderr 不再吞掉（2>&1 收进变量，失败时打出来）——
    #   之前用 2>$null 把 git 的真实报错丢了，
    #   结果只看到「ls-remote 也没返回」这种没有信息量的话，
    #   白排查了好几轮（2026-12-08 16:20 实测）。
    $originUrl = (cmd /c "git -c safe.directory=* remote get-url origin" 2>&1 | Select-Object -First 1)
    $probe = cmd /c "git -c safe.directory=* ls-remote origin refs/heads/$Branch" 2>&1
    $probeFirst = ($probe | Select-Object -First 1)
    if (-not ($probeFirst -match '^[0-9a-f]{40}')) {
        $originText = if ($originUrl) { $originUrl.Trim() } else { '(读取不到)' }
        if ($originUrl -and $originText -ne $expectedOrigin) {
            Write-Log "⚠️ origin 指向 $originText，那里没有这个分支 —— 改回 $expectedOrigin"
            cmd /c "git -c safe.directory=* remote set-url origin $expectedOrigin 2>&1" | Out-Null
        } else {
            Write-Log "⚠️ 远端没有 refs/heads/$Branch（origin = $originText）"
        }
        # ★ 把 git 到底说了什么打出来 ——
        #   没有这段就只剩一句「也没返回」，谁也看不出是权限、网络还是远端不对。
        Write-Log "    git ls-remote 的原始输出："
        $probe | Select-Object -First 5 | ForEach-Object { Write-Log "      $_" }
        Write-Log "    自查：git ls-remote origin refs/heads/$Branch 能不能返回 sha"
    }

    # ★★ 用**显式 refspec** fetch，不要用 `fetch origin --prune` ——
    #   生产机上那个仓库是**单分支克隆**（只跟踪 main），
    #   本地从来没有 origin/<要跟踪的分支> 这个远端跟踪引用。
    #   显式 refspec 会把它建出来，而且不受本地克隆方式的影响。
    $fetchOutput = cmd /c "git -c safe.directory=* fetch origin +refs/heads/$Branch`:refs/remotes/origin/$Branch 2>&1"
    $fetchCode = $LASTEXITCODE
} finally {
    Pop-Location
}

if ($fetchCode -ne 0) {
    Write-Log "✗ git fetch 失败（退出码 $fetchCode）"
    Write-Log ($fetchOutput | Out-String)
    exit 1
}

# ★★ 远端提交号改用 `git ls-remote` 取 ——
#   不再依赖本地的 origin/<分支> 引用。
#   ★ 2026-12-08 15:06 实测踩到的坑：
#     生产机是单分支克隆（只跟踪 main），本地压根没有
#     origin/fix/shopee-brand-portal-modern-oauth-20261027 这个引用，
#     `git rev-parse origin/<分支>` 返回空 →
#     「不能对 Null 值表达式调用方法」→ 钩子第一件事就退出，
#     部署根本没开始。（当时还误以为是 docker 的问题。）
#   ls-remote 是**直接问远端**，本地克隆成什么样都不影响。
$remoteCommit = $null
$remoteLine = cmd /c "git -c safe.directory=* ls-remote origin refs/heads/$Branch" 2>&1
if ($remoteLine) {
    $remoteParts = ($remoteLine | Select-Object -First 1) -split '\s+'
    if ($remoteParts -and $remoteParts[0] -match '^[0-9a-f]{40}$') { $remoteCommit = $remoteParts[0] }
}
if (-not $remoteCommit) {
    Write-Log "✗ 取不到 origin/$Branch 的远端提交（ls-remote 也没返回）—— 退出"
    Write-Log '  git ls-remote 的原始输出：'
    $remoteLine | Select-Object -First 5 | ForEach-Object { Write-Log "    $_" }
    Write-Log "  自查：git ls-remote origin refs/heads/$Branch 能不能返回 sha"
    exit 1
}

$localCommit = (cmd /c "git -c safe.directory=* rev-parse HEAD" 2>&1 | Select-Object -First 1).Trim()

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

# ★★ 先把代码切到最新，再做依赖 docker 的重建 ——
#   为什么要提前做这一步：
#   真正的部署脚本（deploy-analytics-windows.ps1）是「清理容器 → 备份数据库 →
#   拉代码 → 重建镜像」，拉代码排在 docker 操作的后面。
#   → 一旦 docker 那一环出问题（比如 Docker Desktop 没起来），
#     代码就永远拉不下来 —— 修 docker 的补丁也永远上不了线，死锁。
#   → 提前切到最新提交，这台机器上的脚本就永远是最新的那版，
#     下一轮即使还失败，用的也已经是修好的脚本（自愈）。
#   ⚠️ 只在**已跟踪文件没有本地改动**时才切 —— 不覆盖别人留在机器上的改动。
Push-Location $repoRoot
try {
    $dirty = @(cmd /c "git -c safe.directory=* status --porcelain" 2>$null |
        Where-Object { $_ -notmatch '^\?\?' })
} finally {
    Pop-Location
}
if ($dirty.Count -gt 0) {
    Write-Log '⚠️ 工作区有已跟踪文件的本地改动 —— 为避免覆盖，本轮不自动切分支，请人工确认'
    $dirty | Select-Object -First 5 | ForEach-Object { Write-Log "    $_" }
}
else {
    Push-Location $repoRoot
    try {
        # ★ 先切到要跟踪的分支 ——
        #   用 `checkout -B <分支> origin/<分支>`（强制从远端跟踪引用建/重置本地分支），
        #   **不能**用裸的 `checkout <分支>` ——
        #   单分支克隆的机器上（本地 refspec 只跟踪 main），
        #   裸 checkout 会报 "pathspec did not match any file(s) known to git"。
        #   （本地已实测复现。）
        $currentBranch = (cmd /c "git -c safe.directory=* rev-parse --abbrev-ref HEAD" 2>$null |
            Select-Object -First 1)
        $onBranch = ($currentBranch -and $currentBranch.Trim() -eq $Branch)
        $checkedOut = $true
        if (-not $onBranch) {
            cmd /c "git -c safe.directory=* checkout -B $Branch origin/$Branch 2>&1" | Out-Null
            if ($LASTEXITCODE -ne 0) {
                Write-Log "⚠️ 切到 $Branch 失败 —— 不动当前分支，本轮跳过预拉"
                $checkedOut = $false
            }
        }
        if ($checkedOut) {
            cmd /c "git -c safe.directory=* reset --hard origin/$Branch 2>&1" | Out-Null
            $resetCode = $LASTEXITCODE
            if ($resetCode -ne 0) {
                Write-Log "✗ 切到 origin/$Branch 失败（退出码 $resetCode）—— 继续尝试部署"
            } else {
                Write-Log "· 工作区已切到 origin/$Branch"
            }
        }
    } finally {
        Pop-Location
    }
}

# ★ docker 引擎预检 ——
#   部署要 docker，而 Docker Desktop 是**按用户**跑的桌面应用：
#   SYSTEM 账户下它可能根本没起来，表现为
#   「error during connect: ... open //./pipe/docker_engine」。
#   先探一次，把原因说清楚，比让部署脚本在第 2 步莫名失败好得多。
$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCmd) {
    $dockerCandidates = @(
        'C:\Program Files\Docker\Docker\resources\bin',
        'C:\Program Files\Docker\Docker\resources',
        "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin"
    )
    foreach ($dir in $dockerCandidates) {
        if (Test-Path (Join-Path $dir 'docker.exe')) {
            $env:PATH = "$dir;$env:PATH"
            break
        }
    }
    $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
}
$dockerReachable = $false
if ($dockerCmd) {
    $prevPreflight = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $engineOut = & cmd /c "docker info 2>&1" 2>&1
    $engineCode = $LASTEXITCODE
    $ErrorActionPreference = $prevPreflight
    if ($engineCode -eq 0) {
        $dockerReachable = $true
    } else {
        Write-Log "⚠️ docker 引擎不可达（账户 $env:USERNAME）"
        Write-Log ("    " + (($engineOut | Select-Object -First 3) -join ' | '))
        Write-Log '    常见原因：Docker Desktop 是按用户跑的桌面应用，SYSTEM 账户下引擎常常是停的'
    }
} else {
    Write-Log '✗ 找不到 docker —— 这台机器上 Docker Desktop 装了吗？'
}

# ★★ SYSTEM 跑不了 docker 时，改由**已登录用户的会话**执行这次部署 ——
#   Docker Desktop 的引擎跑在登录用户的会话里。SYSTEM 虽然能连命名管道，
#   但只要 Docker Desktop 没起来（或没人登录），它就连不上。
#   做法：临时注册一个一次性计划任务，主体是当前登录的交互式用户，
#   触发后它跑在那个用户的会话里 → docker 一定可用。
#   → 这让「自动部署」在有人登录的时段自愈，不必等人来手动干预。
$code = 0
$ranAs = 'SYSTEM'

if ($dockerReachable) {
    # ★ 真正的部署交给那个脚本 ——
    #   它自己会做 pg_dump 备份、拉代码、重建镜像、应用 schema、验证。
    #   本脚本不重复它的逻辑。
    $output = & powershell -NoProfile -ExecutionPolicy Bypass -File $deployScript -Branch $Branch 2>&1
    $code = $LASTEXITCODE
    $output | ForEach-Object { Write-Log "  $_" }
} else {
    $sessionUser = $null
    try {
        $sessionUser = (Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).UserName
    } catch {
        Write-Log "  取当前登录用户失败：$($_.Exception.Message)"
    }
    if (-not $sessionUser) {
        Write-Log '✗ 当前没有登录中的用户会话，无法转交 —— 本轮放弃（下一轮再看）'
        Write-Log '  处理：登录这台机器并启动 Docker Desktop，之后任务会自己把部署补上'
        exit 1
    }
    Write-Log "  → 转交给交互式用户 $sessionUser 的会话执行本次部署"
    $fallbackTask = 'ShopeeAnalytics Deploy (Interactive)'
    try {
        $fbAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
            -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$deployScript`" -Branch $Branch"
        $fbTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1)
        $fbPrincipal = New-ScheduledTaskPrincipal -UserId $sessionUser -LogonType Interactive -RunLevel Highest
        $fbSettings = New-ScheduledTaskSettingsSet `
            -AllowStartIfOnBatteries `
            -DontStopIfGoingOnBatteries `
            -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
        Unregister-ScheduledTask -TaskName $fallbackTask -Confirm:$false -ErrorAction SilentlyContinue
        Register-ScheduledTask -TaskName $fallbackTask `
            -Action $fbAction -Trigger $fbTrigger -Principal $fbPrincipal -Settings $fbSettings `
            -Description '临时任务：把部署转交给已登录用户的会话执行（SYSTEM 下 docker 不可用时）' `
            -ErrorAction Stop | Out-Null
        Start-ScheduledTask -TaskName $fallbackTask
        Write-Log '  → 已触发，等待它跑完（最多 30 分钟）…'
        $fbDeadline = (Get-Date).AddMinutes(30)
        $fbResult = 267009   # 0x41301 = 正在运行
        while ((Get-Date) -lt $fbDeadline) {
            Start-Sleep -Seconds 20
            $fbInfo = Get-ScheduledTaskInfo -TaskName $fallbackTask -ErrorAction SilentlyContinue
            if (-not $fbInfo) { continue }
            $fbResult = $fbInfo.LastTaskResult
            if ($fbResult -ne 267009) { break }
        }
        $code = $fbResult
        $ranAs = $sessionUser
        Write-Log "  → 交互式会话里的部署结束，结果码 $code"
    } catch {
        Write-Log "✗ 转交失败：$($_.Exception.Message)"
        $code = 1
    }
}

if ($code -eq 0) {
    # ★ 部署成功了才记这个状态 ——
    #   失败时保持旧记录，下次还会再试。
    Set-Content -Path $stateFile -Value $remoteCommit -Encoding UTF8 -NoNewline
    Write-Log "✓ 部署完成（执行账户 $ranAs），已记录到 $stateFile"
    exit 0
}

Write-Log "✗ 部署失败（退出码 $code，执行账户 $ranAs）—— 状态文件未更新，下次会重试"
exit $code
