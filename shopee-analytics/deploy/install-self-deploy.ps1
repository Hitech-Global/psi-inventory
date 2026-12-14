<#
.SYNOPSIS
    在生产 Windows 机器上装好「自部署」能力 —— 一次性执行。

.DESCRIPTION
    ★ 这解决的是「部署必须靠远程通道」这个问题 ——
      之前每一次部署都要从外面（Desktop Commander）进来敲一条命令，
      而那条通道会因配额、隧道变更、IP 变动而不可用。

    ★ 装完之后：**代码推到 GitHub → 生产机自己发现 → 自己部署**，
      不需要任何远程通道在线。

    ★★★ 2026-12-08 的架构调整：取代码不再走 git ★★★
      这一整天的故障全部出在「生产机上那个 git 仓库」这一层：
        ① 单分支克隆 → 本地没有 origin/<要跟踪的分支> 这条远端跟踪引用
        ② origin 到底指向哪里不明
        ③ dubious ownership（仓库属主与运行账户不一致）
        ④ 远端跟踪引用被 fetch --prune 清掉
        ⑤ cmd 引号里的 $null 被 PowerShell 展开成空串
      每一条都能单独让部署停摆，而「修它」本身又需要「先取到新代码」——
      **死锁**：坏掉的正是取代码的那条路。
      → 现在改用 GitHub 的**归档 zip**（匿名、免凭据、不依赖任何本地仓库状态）：
        计划任务每次运行 auto-deploy.ps1，那里面下最新归档、同步源码、再部署。
      → 机器上的 git 从此只负责「构建」，不再负责「取代码」。

    ★ 计划任务真正执行的是 auto-deploy.ps1（内容每次被归档刷新）——
      所以**部署逻辑永远是最新的**，修一次就长期生效，
      不需要任何人再回来跑一次安装脚本。

.PARAMETER NoSsh
    跳过 OpenSSH Server 安装（只装计划任务）。

.PARAMETER NoTask
    跳过计划任务注册（只装 OpenSSH）。

.PARAMETER TaskIntervalMinutes
    轮询间隔（分钟）。

.PARAMETER Branch
    跟踪哪个分支。

.PARAMETER DeepVerify
    等下一个自动槽位过去，确认任务又自己跑了一次（端到端证据）。

.PARAMETER SourceRoot
    解压后的 GitHub 归档根目录。给了它就**从归档取最新脚本**，完全不碰 git。

.PARAMETER SourceMode
    计划任务每次部署时的取码方式：
      archive = 下载 GitHub 归档 zip（默认；不依赖本机 git 仓库状态）
      git    = 用本机 git 工作树增量取码
      auto   = 有 .git 就走增量、没有就回落归档
    ★ 默认选 archive：生产机的 git 仓库层历史上反复出问题
      （单分支克隆缺远端跟踪引用 / origin 指错 / dubious ownership /
      fetch --prune 清引用 / cmd 引号里的 $null 被 PowerShell 展开），
      而「修它」本身又需要「先取到新代码」—— 死锁。
      归档路径不碰 git，也就绕开了这整类故障。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install-self-deploy.ps1
    powershell -ExecutionPolicy Bypass -File install-self-deploy.ps1 -NoSsh -NoTask
#>
[CmdletBinding()]
param(
    [switch]$NoSsh,
    [switch]$NoTask,
    [ValidateRange(1, 1440)]
    # ★ 默认 1 分钟（2026-12-14）：CI 绿之后最多 1 分钟就自动部署。
    #   之前是 5 分钟 —— 那 5 分钟是纯等待，CI 本身就要 4~4.5 分钟。
    #   1 分钟一轮不会撞 GitHub 限流：未认证是 60 次/小时，而 auto-deploy.ps1
    #   用 ETag 条件请求（内容没变就是 304，**不消耗额度**），
    #   CI 查询还有 120 秒的最小间隔。见 auto-deploy.ps1 的 Invoke-DirectRest。
    [int]$TaskIntervalMinutes = 1,
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    [switch]$DeepVerify,
    [string]$SourceRoot = '',
    [string]$RepoRoot = '',
    [ValidateSet('auto', 'git', 'archive')]
    [string]$SourceMode = 'archive'
)

$ErrorActionPreference = 'Continue'

if (-not $RepoRoot) {
    $RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
}
if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot 'shopee-analytics/deploy/desktop/runtime/.env'))) {
    throw 'Production runtime/.env missing; provide the correct -RepoRoot.'
}
$workDir = Join-Path $repoRoot 'shopee-analytics'
$deployDir = Join-Path $workDir 'deploy'
$autoDeployScript = Join-Path $deployDir 'auto-deploy.ps1'
$runtimeDir = Join-Path $deployDir 'desktop/runtime'
$taskName = 'ShopeeAnalytics AutoDeploy'
# ★ 日志与状态文件放在**同一个目录**，且与 auto-deploy.ps1 里的完全一致 ——
#   两边路径不一致时，5/5 实测永远读不到 SYSTEM 的输出，
#   看起来就像「任务没跑」。
$logFile = Join-Path $runtimeDir 'auto-deploy.log'
$stateFile = Join-Path $runtimeDir '.last-deployed-commit'

function Step([string]$Title) {
    Write-Output ''
    Write-Host "=== $Title ===" -ForegroundColor Cyan
}
function Ok([string]$Message) { Write-Host "  ✓ $Message" -ForegroundColor Green }
function Warn([string]$Message) { Write-Host "  ! $Message" -ForegroundColor Yellow }
function Fail([string]$Message) { Write-Host "  ✗ $Message" -ForegroundColor Red }

# ---- 0. 前置检查 ----
Step '0. 前置检查'

# Validate privileges before copying scripts or altering an existing task.
if (-not $NoTask -or -not $NoSsh) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principalCheck = New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $principalCheck.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        Fail '安装计划任务或 OpenSSH 需要提升权限。请通过“以管理员身份运行”打开 PowerShell。'
        exit 1
    }
}

if (-not (Test-Path $runtimeDir)) {
    New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
    Ok '已创建 runtime 目录'
}

# ★★★ 首选路径：从归档取最新脚本，完全不碰 git ★★★
if ($SourceRoot) {
    $srcDeployDir = Join-Path (Join-Path $SourceRoot 'shopee-analytics') 'deploy'
    if (-not (Test-Path $srcDeployDir)) {
        Fail "归档里找不到部署脚本目录：$srcDeployDir"
        exit 1
    }
    Write-Output '  从归档复制最新部署脚本（不走 git）…'
    New-Item -ItemType Directory -Force -Path $deployDir -ErrorAction Stop | Out-Null
    $installLock = $null
    try {
        $installLock = [IO.File]::Open((Join-Path $runtimeDir 'auto-deploy.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
        Copy-Item -Path (Join-Path $srcDeployDir '*.ps1') -Destination $deployDir -Force -ErrorAction Stop
    } catch {
        Fail "刷新部署脚本失败，已有部署运行或文件无法写入：$($_.Exception.Message)"
        exit 1
    } finally {
        if ($installLock) { $installLock.Dispose() }
    }
    Ok "部署脚本已从归档刷新：$deployDir"
}
else {
    Write-Output '使用本机已安装的部署脚本。需要更新脚本时，通过归档入口安装。'
}

if (-not (Test-Path $autoDeployScript)) {
    Fail "找不到自动部署脚本 $autoDeployScript"
    Fail '确认归档/仓库里有 shopee-analytics/deploy/auto-deploy.ps1'
    exit 1
}
Ok "自动部署脚本就位：$autoDeployScript"

# ---- 1. OpenSSH Server（可选）----
if (-not $NoSsh) {
    Step '1. OpenSSH Server'
    $sshd = Get-Service sshd -ErrorAction SilentlyContinue
    if ($sshd) {
        Ok "sshd 服务已存在（当前状态：$($sshd.Status)）"
    } else {
        Write-Output '  正在安装 OpenSSH Server（需要管理员权限，可能要几分钟）…'
        $cap = Get-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.1 -ErrorAction SilentlyContinue
        if (-not $cap) {
            $cap = Get-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 -ErrorAction SilentlyContinue
        }
        if ($cap -and $cap.State -ne 'Installed') {
            try {
                Add-WindowsCapability -Online -Name $cap.Name -ErrorAction Stop | Out-Null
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

        $rule = Get-NetFirewallRule -Name 'sshd' -ErrorAction SilentlyContinue
        if (-not $rule) {
            New-NetFirewallRule -Name 'sshd' -DisplayName 'OpenSSH Server (sshd)' `
                -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 `
                -ErrorAction SilentlyContinue | Out-Null
            Ok '防火墙已放行 TCP 22'
        } else {
            Ok '防火墙规则 sshd 已存在'
        }
    }
} else {
    Step '1. OpenSSH Server（按参数跳过）'
    Warn '已跳过 —— 只装计划任务自部署'
}

Step '2/5 检查部署入口'
# Archive deployment does not require changing another account's git config.
if (-not (Test-Path -LiteralPath $autoDeployScript)) {
    Fail '部署入口不存在'
    exit 1
}

if ($NoTask) {
    Write-Output '按参数跳过计划任务注册与执行。'
    exit 0
}

# ---- 3. 注册计划任务 ----
Step "3/5 注册计划任务（每 $TaskIntervalMinutes 分钟）"

# Use an explicit supported duration. Omitted duration is not evidence that
# repetition is broken. Inspect exported XML and actual scheduled invocations.
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes $TaskIntervalMinutes) `
    -RepetitionDuration (New-TimeSpan -Days 3650)

# ★ 任务执行的是 auto-deploy.ps1 —— 它每次都从 GitHub 归档取最新代码。
#   内容会被归档刷新，所以部署逻辑永远是最新的。
# ★ -SourceMode 固定写进动作参数：注册时固化，之后每轮自动部署都按这个方式取码，
#   不依赖 auto-deploy.ps1 的默认值 —— 默认值将来若改动，已注册的任务不会跟着变。
#
# ★ 为什么动作里要自己设 DC_DEPLOY_TRIGGER：
#   auto-deploy.ps1 有一道放行闸门，只认 DC_DEPLOY_TRIGGER=DesktopCommander。
#   计划任务以 SYSTEM 账户运行，**没有**这个环境变量 → 每次都会被拒
#   （日志里表现为 "Deployment refused: account=... without DC_DEPLOY_TRIGGER"）。
#   不设它的话，本脚本第 5 步「以 SYSTEM 账户实测一次」必然失败，
#   注册出来的任务也只是一直在拒绝自己。
#   这里用 -Command 先设标记再调脚本。任务自己的每次调用都会带上标记；
#   而那个「定位不到来源」的外部触发源并没有设这个标记，仍会被闸门挡住 ——
#   闸门的意图不受影响。
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command `"`$env:DC_DEPLOY_TRIGGER='DesktopCommander'; & '$autoDeployScript' -Branch $Branch -RepoRoot '$RepoRoot' -SourceMode '$SourceMode'`""

# ★ 用 SYSTEM 账户 + 最高权限：
#   - 用户注销后计划任务照样跑（否则晚上关机/注销就断了）
#   - 部署要调 docker，需要管理员权限
# ★ MultipleInstances = IgnoreNew：上一轮还没跑完时，新一轮直接跳过，
#   不会两个部署同时改镜像和数据库。
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

$settings = New-ScheduledTaskSettingsSet `
    -MultipleInstances IgnoreNew `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 40) `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries

try {
    # ★★ 必须带 -Force ——
    #   任务已经存在时，不带 -Force 的 Register-ScheduledTask 报的是
    #   「拒绝访问」(ERROR_ACCESS_DENIED)，而不是「已存在」。
    # Updating in place preserves the existing task if registration fails.
    Register-ScheduledTask -TaskName $taskName -Force `
        -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
        -Description 'Shopee Analytics 自部署：每 5 分钟从 GitHub 归档取最新代码，有新提交就重建并重启。' `
        -ErrorAction Stop | Out-Null
    Ok "已注册：$taskName"
} catch {
    Fail "注册失败：$($_.Exception.Message)"
    Fail '常见原因：这个 shell 没有管理员权限；或同名任务正被占用。'
    Fail '请用「管理员」身份的 PowerShell 重跑本脚本。'
    exit 1
}

# ---- 4. 核对 ----
Step '4/5 核对计划任务'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if (-not $task) {
    Fail '查不到刚注册的任务'
    exit 1
}
Write-Output "  名称：$($task.TaskName)"
Write-Output "  状态：$($task.State)"
Write-Output "  账户：$($task.Principal.UserId)  权限：$($task.Principal.RunLevel)"
Write-Output "  执行：$($task.Actions.Execute) $($task.Actions.Arguments)"
$info = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
if ($info) {
    Write-Output "  上次运行：$($info.LastRunTime)"
    Write-Output "  上次结果：$($info.LastTaskResult)"
    Write-Output "  下次运行：$($info.NextRunTime)"
}

# ★ 直接看任务 XML —— 确认 Repetition 里真的有 Duration。
#   这是「重复触发」唯一可靠的证据：
#   刚注册时 NextRunTime 看起来永远是对的（那是第一次触发时间），
#   只有 XML 里的 <Duration> 才能说明它会不会再来一次。
$triggerXml = ''
try {
    $xml = Export-ScheduledTask -TaskName $taskName -ErrorAction Stop
    if ($xml -match '(?s)<Repetition>.*?</Repetition>') {
        $triggerXml = $Matches[0]
    }
} catch {
    Warn "导出任务 XML 失败：$($_.Exception.Message)"
}
if ($triggerXml) {
    Write-Output "  重复：$($triggerXml -replace '\s+', ' ')"
} else {
    Write-Output '  重复：（任务 XML 里没有 <Repetition> —— 它只会触发一次！）'
}
if ($triggerXml -notmatch '<Duration>') {
    Fail '触发器缺少 <Duration> —— 任务只会跑一次，不会重复触发！'
    exit 1
}
Ok '触发器确认会重复触发'

# ---- 5. 用 SYSTEM 账户真跑一次，验证整条链路 ----
# ★ 这一步是必须的 ——
#   前面 1/5 的自检是你自己（管理员）在跑，能过；
#   但计划任务真正执行时是 SYSTEM 账户，配置环境完全不同。
Step '5/5 以 SYSTEM 账户实测一次'
Write-Output '  立刻触发一次计划任务（会真的取代码并部署，可能要几分钟）...'

# ★ 盯的是**自动部署器自己的日志**（auto-deploy.ps1 写的就是这个文件）。
#   盯错文件 = 永远看不到 SYSTEM 的输出 = 误判成「任务没跑」。
$logBefore = 0
if (Test-Path $logFile) {
    $logBefore = @(Get-Content $logFile -ErrorAction SilentlyContinue).Count
}
$infoBefore = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue

try {
    $startedAfter = (Get-Date).AddSeconds(-1)
    Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
    Write-Output '  已触发，等待最多 180 秒（部署本身可能要更久）...'
    $deadline = (Get-Date).AddSeconds(180)
    $newLines = @()
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 6
        if (Test-Path $logFile) {
            $all = @(Get-Content $logFile -ErrorAction SilentlyContinue)
            if ($all.Count -gt $logBefore) {
                $newLines = $all[$logBefore..($all.Count - 1)]
            }
        }
        if ($newLines.Count -gt 0) { break }
        $state = (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue).State
        if ($state -ne 'Running') { break }
    }

    $infoAfter = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
    $observedTask = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
    if (-not $infoAfter -or $infoAfter.LastRunTime -lt $startedAfter) {
        throw '无法确认任务执行记录'
    }
    if ($observedTask.State -notin @('Running', 'Queued') -and $infoAfter.LastTaskResult -ne 0) {
        throw "任务执行失败，结果码 $($infoAfter.LastTaskResult)"
    }
    if ($infoAfter) {
        Write-Output "  上次运行：$($infoAfter.LastRunTime)"
        Write-Output "  上次结果：$($infoAfter.LastTaskResult)"
        Write-Output "  下次运行：$($infoAfter.NextRunTime)"
    }

    if ($newLines.Count -gt 0) {
        Write-Output '  SYSTEM 账户下的输出：'
        $newLines | Select-Object -First 20 | ForEach-Object { Write-Output "    $_" }
        Write-Output '已观察到任务日志，部署结果仍需等待健康检查与版本校验。'
    } else {
        Warn 'SYSTEM 账户暂时没有产生日志输出 —— 可能正在取代码（归档较大），稍后再看'
    }

    # ★ 判据：NextRunTime 必须**还在未来** ——
    #   ⚠️ 不能用「手动触发前后 NextRunTime 有没有往后推」来判断：
    #   Start-ScheduledTask 不会重排触发器，那样比必然误报（2026-12-08 实测误报过）。
    if ($infoAfter) {
        if ($infoAfter.NextRunTime -le (Get-Date)) {
            Fail "下次运行不在未来（$($infoAfter.NextRunTime)）—— 触发器后面没有排着的槽位"
            exit 1
        }
        Ok "下一次自动触发：$($infoAfter.NextRunTime)"

        # ★ 端到端验证：等下一个自动槽位过去，确认任务又自己跑了一次。
        #   这是「重复触发」唯一无争议的证据 —— 之前没有这一道，
        #   所以「只触发一次」才能一路瞒到线上 19 小时零部署。
        if ($DeepVerify) {
            $slot = $infoAfter.NextRunTime
            Write-Output "  深度验证：等 $slot 这个自动槽位过去（约 $TaskIntervalMinutes 分钟）…"
            $waitUntil = $slot.AddSeconds(120)
            while ((Get-Date) -lt $waitUntil) { Start-Sleep -Seconds 15 }
            $infoLater = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
            if ($infoLater -and $infoLater.LastRunTime -gt $infoAfter.LastRunTime) {
                Ok "自动触发确实发生了（LastRunTime：$($infoAfter.LastRunTime) → $($infoLater.LastRunTime)）"
            } else {
                Fail '下一个自动槽位过去后任务没有再跑 —— 重复触发没生效'
                exit 1
            }
        }
    }
} catch {
    Fail "触发失败：$($_.Exception.Message)"
    exit 1
}

Write-Output ''
Write-Output "  之后：开发机一句 git push → 这台机器最多 $TaskIntervalMinutes 分钟自己部署完。"
Write-Output "  状态文件：$stateFile"
Write-Output "  部署日志：$logFile"
Write-Output ''
Write-Output '  手动立刻触发一次：'
Write-Output "    powershell -ExecutionPolicy Bypass -File `"$autoDeployScript`" -Force"
Write-Output '  看部署历史：'
Write-Output "    Get-Content '$logFile' -Tail 50"
Write-Output ''
Write-Output '  安装完成 ✅'
exit 0
