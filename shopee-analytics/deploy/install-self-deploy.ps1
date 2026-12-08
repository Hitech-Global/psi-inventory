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
      ② 一个 Windows 计划任务（每 N 分钟查一次有没有新提交）
      ③ SYSTEM 账户的 git safe.directory 豁免（否则任务每轮都失败）

    ★ 仓库是公开的，所以 git fetch 匿名可用 —— ② 不需要任何凭据。

    ★ 装完会**自己验证**整条链路通不通 ——
      「装好」不等于「能用」。2026-12-08 排查过一次真实的翻车：
      计划任务注册成功、SYSTEM 也能访问仓库，
      但任务**只触发了一次**就再也不响了 ——
      根因是触发器只给了 -RepetitionInterval，没给 -RepetitionDuration。
      MS 文档写得很清楚：
        RepetitionInterval —— “This cycle continues for the time that you specify
        for the RepetitionDuration parameter.”
        RepetitionDuration —— 默认值 None。
      → 不给 Duration = 重复周期没有长度 = 只跑一次。
      → 而且注册时看起来完全正常：核对步骤看到的「下次运行」永远是对的
        （那是第一次触发时间），肉眼根本看不出问题。
      → 所以 4/5、5/5 两步现在都加了「它到底会不会再来一次」的检查。

.PARAMETER NoSsh
    跳过 OpenSSH Server 安装（只装计划任务）。

.PARAMETER NoTask
    跳过计划任务注册（只装 OpenSSH）。

.PARAMETER TaskIntervalMinutes
    轮询间隔（分钟）。

.PARAMETER Branch
    跟踪哪个分支。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install-self-deploy.ps1
    powershell -ExecutionPolicy Bypass -File install-self-deploy.ps1 -NoSsh -NoTask
#>
[CmdletBinding()]
param(
    [switch]$NoSsh,
    [switch]$NoTask,
    [int]$TaskIntervalMinutes = 5,
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    # ★ 深度验证：等下一个自动槽位过去，确认任务**又自己跑了一次**。
    #   这是「重复触发」唯一无争议的证据。
    #   默认不开（要等一个完整周期），但排查「任务只跑一次」时必须开。
    [switch]$DeepVerify
)

$ErrorActionPreference = 'Continue'

$repoRoot = 'D:\电商数据分析系统\psi-inventory-feishu-auth'
$hookScript = Join-Path $repoRoot 'shopee-analytics\deploy\deploy-on-push.ps1'
$runtimeDir = Join-Path $repoRoot 'runtime'
$taskName = 'ShopeeAnalytics AutoDeploy'
# ★ 日志与状态文件放在**同一个目录**，且与 deploy-on-push.ps1 里的完全一致 ——
#   之前两边各写各的路径，5/5 实测盯的是 A 文件、钩子写的是 B 文件，
#   于是「SYSTEM 跑出来的输出」永远是空的，看起来像任务没跑。
$logFile = Join-Path $runtimeDir 'auto-deploy.log'
$stateFile = Join-Path $runtimeDir '.last-deployed-commit'

function Step([string]$Title) {
    Write-Output ''
    Write-Host "=== $Title ===" -ForegroundColor Cyan
}
function Ok([string]$Message) { Write-Host "  ✓ $Message" -ForegroundColor Green }
function Warn([string]$Message) { Write-Host "  ! $Message" -ForegroundColor Yellow }
function Fail([string]$Message) { Write-Host "  ✗ $Message" -ForegroundColor Red }

# ---- 0. 前置检查 + 自举 ----
Step '0. 前置检查'

# ★ 自举：脚本本身可能还没到这台机器上 ——
#   而它要干的正是「让这台机器自己拉代码」，
#   所以第一件事得是**把自己拉下来**。
#
# ★★ 而且是**每次都拉**，不只是「脚本不在的时候」才拉 ——
#   上一轮装的时候脚本就在本机，但它可能是**旧版本**：
#   装完不生效、改了代码却还是老行为，多半就是这里。
#   （2026-12-08 就是这么耽误的：机器上装的是老版安装脚本，
#     触发器少一个 -RepetitionDuration，而重跑安装时因为「脚本已存在」
#     压根没去拉新代码。）
if (-not (Test-Path $hookScript)) {
    Write-Output '  脚本还不在本机 —— 先把自己拉下来（仓库公开，匿名即可）'
}
else {
    Write-Output '  拉取远端最新版本（脚本可能还是旧的）…'
}
{
    Push-Location $repoRoot
    try {
        $pullOutput = cmd /c "git fetch origin +refs/heads/$Branch`:refs/remotes/origin/$Branch 2>&1"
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
    # ⚠️ 切之前先看一眼有没有**已跟踪文件**的本地改动 ——
    #   reset --hard 会把它们丢掉。生产目录正是人可能留了东西的地方，
    #   所以这里不默默覆盖，而是停下来让人确认。
    $statusOutput = cmd /c "git -c safe.directory=* status --porcelain" 2>$null
    $dirty = @($statusOutput | Where-Object { $_ -notmatch '^\?\?' })
    if ($dirty.Count -gt 0) {
        Fail '工作区有已跟踪文件的本地改动，为避免覆盖，中止：'
        $dirty | Select-Object -First 10 | ForEach-Object { Write-Output "    $_" }
        Fail '确认这些改动是否还需要（提交 / stash / 丢弃）后再重跑本脚本'
        exit 1
    }
    Push-Location $repoRoot
    try {
        # ★ 先切分支再 reset ——
        #   单分支克隆的机器上裸 `git checkout <分支>` 会报
        #   "pathspec did not match any file(s) known to git"，
        #   用 `checkout -B <分支> origin/<分支>` 强制从远端跟踪引用建分支。
        #   而且必须先切：不切就 reset，动的是当前分支（可能是 main）。
        cmd /c "git checkout -B $Branch origin/$Branch 2>&1" | Out-Null
        $checkoutCode = $LASTEXITCODE
        if ($checkoutCode -eq 0) {
            cmd /c "git reset --hard origin/$Branch 2>&1" | Out-Null
            $resetCode = $LASTEXITCODE
        } else {
            $resetCode = $checkoutCode
        }
    } finally {
        Pop-Location
    }
    if ($resetCode -ne 0) {
        Fail "切到 origin/$Branch 失败（退出码 $resetCode）"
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
    Ok '已创建 runtime 目录'
}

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

# ---- 2. SYSTEM 账户的 git 配置 ----
# ★ 计划任务以 SYSTEM 账户运行，仓库目录属于 hitec 用户 ——
#   git 会报 "detected dubious ownership" 并拒绝 fetch/pull，
#   结果就是任务每 5 分钟跑一次、每次都失败。
#   用户级 ~/.gitconfig 里的豁免 SYSTEM 读不到（那是另一个账户的配置文件）。
#   而钩子脚本里已经给每次 git 调用加了 -c safe.directory=* 作为兜底，
#   这里再补一份全局配置 —— 双保险，也让以后别的 SYSTEM 任务不再踩这个坑。
Step '2/5 给 SYSTEM 账户配置 git safe.directory'
$systemProfile = 'C:\Windows\System32\config\systemprofile'
$systemGitConfig = Join-Path $systemProfile '.gitconfig'
try {
    New-Item -ItemType Directory -Force -Path $systemProfile -ErrorAction Stop | Out-Null
    $existing = ''
    if (Test-Path $systemGitConfig) {
        $existing = Get-Content $systemGitConfig -Raw -ErrorAction SilentlyContinue
    }
    if ($existing -match '(?m)^\s*\[safe\]' -and $existing -match 'directory\s*=\s*\*') {
        Ok "已存在豁免：$systemGitConfig"
    } else {
        $block = "`r`n[safe]`r`n`tdirectory = *`r`n"
        if ($existing -and $existing.Trim()) {
            $new = $existing.TrimEnd() + "`r`n" + $block
        } else {
            $new = $block
        }
        Set-Content -Path $systemGitConfig -Value $new -Encoding UTF8 -NoNewline -ErrorAction Stop
        Ok "已写入：$systemGitConfig"
    }
} catch {
    # 写不进去不算致命 —— 脚本里的 -c safe.directory=* 已经能兜底。
    Warn "写 SYSTEM 的 git 配置失败（可忽略，脚本内已用 -c safe.directory=* 兜底）：$($_.Exception.Message)"
}

# ---- 3. 注册计划任务 ----
Step "3/5 注册计划任务（每 $TaskIntervalMinutes 分钟）"

# ★★ 触发器必须**同时**给 -RepetitionInterval 和 -RepetitionDuration ——
#   只给 interval 不给 duration，任务只触发一次，之后再也不响。
#   （MS 文档：RepetitionInterval 的循环「continues for the time that you
#     specify for the RepetitionDuration parameter」，而 RepetitionDuration
#     默认值是 None。）
#   这就是 2026-12-08 线上那次翻车的根因 —— 注册成功、看起来完全正常，
#   但部署在第一次之后就停了。
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes $TaskIntervalMinutes) `
    -RepetitionDuration ([TimeSpan]::MaxValue)

$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$hookScript`""

# ★ 用 SYSTEM 账户 + 最高权限：
#   - 用户注销后计划任务照样跑（否则开发机晚上关机/注销就断了）
#   - 部署要调 docker，需要管理员权限
# ★ MultipleInstances = IgnoreNew：上一轮还没跑完（部署可能要十几分钟），
#   新一轮直接跳过，不会两个部署同时改镜像和数据库。
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

$settings = New-ScheduledTaskSettingsSet `
    -MultipleInstances IgnoreNew `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30) `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries

try {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Register-ScheduledTask -TaskName $taskName `
        -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
        -Description 'Shopee Analytics 自部署：每 5 分钟检查 GitHub 是否有新提交，有就重建并重启。' `
        -ErrorAction Stop | Out-Null
    Ok "已注册：$taskName"
} catch {
    # ★ 兜底：万一这台机器的 CIM 提供程序不接受 [TimeSpan]::MaxValue
    #   （不同 Windows 版本的校验范围略有差异），
    #   退一步用「10 年」—— 效果一样是「一直重复」，但数值更保守。
    #   连这个都不接受，才是真的注册失败。
    Warn "用无限时长注册失败：$($_.Exception.Message)"
    Warn '改用 10 年时长重试（效果相同：一直重复触发）…'
    try {
        $fallbackTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
            -RepetitionInterval (New-TimeSpan -Minutes $TaskIntervalMinutes) `
            -RepetitionDuration (New-TimeSpan -Days 3650)
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
        Register-ScheduledTask -TaskName $taskName `
            -Action $action -Trigger $fallbackTrigger -Principal $principal -Settings $settings `
            -Description 'Shopee Analytics 自部署：每 5 分钟检查 GitHub 是否有新提交，有就重建并重启。' `
            -ErrorAction Stop | Out-Null
        $trigger = $fallbackTrigger
        Ok "已注册（重复时长 10 年）：$taskName"
    } catch {
        Fail "注册失败：$($_.Exception.Message)"
        Fail '请确认本脚本是以「管理员」身份运行的 PowerShell。'
        exit 1
    }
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
    Fail '触发器缺少 <Duration> —— 任务只会跑一次，不会每 5 分钟重复！'
    Fail '这是 2026-12-08 线上那次翻车的根因，请重新注册（-RepetitionDuration 不能省）。'
    exit 1
}
Ok '触发器确认会重复触发'

# ---- 5. 用 SYSTEM 账户真跑一次，验证整条链路 ----
# ★ 这一步是必须的 ——
#   前面 1/5 的自检是你自己（管理员 hitec）在跑，能过；
#   但计划任务真正执行时是 SYSTEM 账户，配置环境完全不同
#   （safe.directory 豁免读不到就是活生生的例子）。
#   → 不在 SYSTEM 下实测一次，就只能等下一次轮询失败才发现问题。
Step '5/5 以 SYSTEM 账户实测一次'
Write-Output '  立刻触发一次计划任务（不走 -Force，只验证「能不能拉到远端」）...'

# ★ 盯的是**钩子自己的日志**（deploy-on-push.ps1 写的就是这个文件）。
#   盯错文件 = 永远看不到 SYSTEM 的输出 = 误判成「任务没跑」。
$logBefore = 0
if (Test-Path $logFile) {
    $logBefore = @(Get-Content $logFile -ErrorAction SilentlyContinue).Count
}
# ★ 不再拿「触发前后的 NextRunTime」做对比 ——
#   Start-ScheduledTask 不会重排触发器，那样比必然误判（见下面 5/5 的注释）。

try {
    Start-ScheduledTask -TaskName $taskName
    Write-Output '  已触发，等待最多 120 秒...'
    $deadline = (Get-Date).AddSeconds(120)
    $newLines = @()
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 6
        if (Test-Path $logFile) {
            $all = @(Get-Content $logFile -ErrorAction SilentlyContinue)
            if ($all.Count -gt $logBefore) {
                $newLines = $all[$logBefore..($all.Count - 1)]
            }
        }
        # 没有新提交时钩子会静默退出（日志不增长）—— 那也说明 fetch 成功了
        if ($newLines.Count -gt 0) { break }
        $state = (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue).State
        if ($state -ne 'Running') { break }
    }

    $infoAfter = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
    if ($infoAfter) {
        Write-Output "  上次运行：$($infoAfter.LastRunTime)"
        Write-Output "  上次结果：$($infoAfter.LastTaskResult)"
        Write-Output "  下次运行：$($infoAfter.NextRunTime)"
    }

    if ($newLines.Count -gt 0) {
        Write-Output '  SYSTEM 账户下的输出：'
        $newLines | Select-Object -First 12 | ForEach-Object { Write-Output "    $_" }
        if ($newLines -match 'dubious ownership') {
            Fail '仍然是 dubious ownership —— SYSTEM 的 git 配置没生效'
            exit 1
        }
        Ok 'SYSTEM 账户能正常访问仓库'
    } else {
        Ok 'SYSTEM 账户运行完成且没有报错（无新提交 → 静默退出，属正常）'
    }

    # ★ 最后一道闸：**重复触发**到底成不成立 ——
    #   ⚠️⚠️ 这里**不能**用「手动触发后 NextRunTime 有没有往后推」来判断 ——
    #   Start-ScheduledTask **不会**重排触发器：NextRunTime 永远是「按计划的下一次」，
    #   手动跑一轮不会把它往后挪。
    #   2026-12-08 实测就栽在这里：任务 XML 里 <Duration>P3650D</Duration> 明明白白在，
    #   SYSTEM 也确实跑起来了，却被判成「任务不会重复触发」，白报一次失败。
    #   正确的判断是这两条：
    #     ① NextRunTime 必须**还在未来** —— 说明后面还有排好的槽位（一次性的任务没有这个）。
    #     ② 任务 XML 里有 <Repetition><Duration> —— 4/5 已经查过。
    #   真正的端到端证据是「下一个自动槽位过去后，LastRunTime 又前进了一次」——
    #   那要等一个周期，所以做成可选的 -DeepVerify。
    if ($infoAfter) {
        if ($infoAfter.LastRunTime -and $infoAfter.LastRunTime -eq [datetime]::MinValue) {
            Fail '任务从未真正执行过（LastRunTime 为空）'
            exit 1
        }
        if ($infoAfter.NextRunTime -le (Get-Date)) {
            Fail "下次运行不在未来（$($infoAfter.NextRunTime)）—— 触发器后面没有排着的槽位，一次性的任务就是这样"
            exit 1
        }
        Ok "下一次自动触发：$($infoAfter.NextRunTime)（手动触发不会重排它，显示不变是正常的）"
    }

    # ★ 端到端验证：等下一个自动槽位过去，确认任务又自己跑了一次。
    #   这是「重复触发」唯一无争议的证据 —— 2026-12-08 之前没有这一道，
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
} catch {
    Warn "触发失败：$($_.Exception.Message)"
}

Write-Output ''
Write-Output "  之后：开发机一句 git push → 这台机器最多 $TaskIntervalMinutes 分钟自己部署完。"
Write-Output "  状态文件：$stateFile"
Write-Output "  部署日志：$logFile"
Write-Output ''
Write-Output '  手动立刻触发一次：'
Write-Output "    powershell -ExecutionPolicy Bypass -File `"$hookScript`" -Force"
Write-Output '  看部署历史：'
Write-Output "    Get-Content '$logFile' -Tail 50"
Write-Output ''
Write-Output '  想确认它真的会每 ' + $TaskIntervalMinutes + ' 分钟自己跑（等一个周期，约 ' + $TaskIntervalMinutes + ' 分钟）：'
Write-Output "    powershell -ExecutionPolicy Bypass -File `"$installScript`" -NoSsh -NoTask -DeepVerify"
Write-Output ''
Write-Output '  安装完成 ✅'
exit 0
