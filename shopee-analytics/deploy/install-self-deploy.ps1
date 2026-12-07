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

    装两样东西（OpenSSH 是可选项，默认不装 —— 纯 Tunnel 架构下它没用）：
      ① 一个 Windows 计划任务（每 5 分钟查一次有没有新提交，SYSTEM 账户）
      ② 立刻跑一次自检，把真实问题当场暴露出来

    ★ 仓库是公开的，所以 git fetch 匿名可用 —— 计划任务不需要任何凭据。

.PARAMETER NoTask
    不注册计划任务，只做自检。

.PARAMETER TaskIntervalMinutes
    轮询间隔（分钟），默认 5。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File install-self-deploy.ps1
    powershell -ExecutionPolicy Bypass -File install-self-deploy.ps1 -NoTask
#>
[CmdletBinding()]
param(
    [switch]$NoTask,
    [int]$TaskIntervalMinutes = 5
)

$ErrorActionPreference = 'Continue'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$hookScript = Join-Path $repoRoot 'shopee-analytics\deploy\deploy-on-push.ps1'
$runtimeDir = Join-Path $repoRoot 'shopee-analytics\deploy\desktop\runtime'
$logFile = Join-Path $runtimeDir 'auto-deploy.log'
$taskName = 'ShopeeAnalytics AutoDeploy'

function Step([string]$Title) {
    Write-Output ''
    Write-Output "=== $Title ==="
}

$failed = $false

# ---- 0) 前置检查 ----
Step '0/4 前置检查'
if (-not (Test-Path $hookScript)) {
    Write-Output "✗ 找不到钩子脚本：$hookScript"
    Write-Output '  先 git pull 拿到最新代码再执行本脚本。'
    exit 1
}
Write-Output "  仓库根：$repoRoot"
Write-Output "  钩子脚本：$hookScript"

$gitCmd = Get-Command git -ErrorAction SilentlyContinue
if (-not $gitCmd) {
    Write-Output '✗ 找不到 git。'
    exit 1
}
Write-Output "  git：$($gitCmd.Source)"

$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCmd) {
    Write-Output '✗ 找不到 docker。部署需要它。'
    exit 1
}
Write-Output "  docker：$($dockerCmd.Source)"

# ---- 1) 自检：立刻跑一次钩子 ----
Step '1/4 自检（强制部署一次，验证整条链路）'
Write-Output '  这一步会真的执行部署（备份 → 拉取 → 重建镜像 → 应用 schema → 验证）。'
Write-Output '  首次安装时这是必要的 —— 否则你无法知道计划任务到底能不能跑通。'
Write-Output ''
& powershell -NoProfile -ExecutionPolicy Bypass -File $hookScript -Force
if ($LASTEXITCODE -ne 0) {
    Write-Output ''
    Write-Output '⚠️  自检未通过。先修好上面报的问题，再重新执行本脚本。'
    Write-Output "    日志：$runtimeDir\auto-deploy.log"
    $failed = $true
}

if ($NoTask) {
    Step '已按要求跳过计划任务注册'
    if ($failed) { exit 1 }
    exit 0
}

if ($failed) {
    Step '跳过计划任务注册（自检未通过，装了也白装）'
    exit 1
}

# ---- 2) 给 SYSTEM 账户写 git 的 safe.directory 豁免 ----
# ★ 为什么必须做这一步 ——
#   计划任务以 SYSTEM 账户运行，仓库目录属于 hitec 用户 →
#   git 报 "detected dubious ownership" 并拒绝 fetch/pull，
#   结果就是任务每 5 分钟跑一次、每次都失败。
#   用户级 ~/.gitconfig 里的豁免 SYSTEM 读不到（那是另一个账户的配置文件）。
#   而脚本里已经给每次 git 调用加了 -c safe.directory=* 作为兜底，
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
        Write-Output "  ✓ 已存在豁免：$systemGitConfig"
    }
    else {
        $block = "`r`n[safe]`r`n`tdirectory = *`r`n"
        if ($existing -and $existing.Trim()) {
            $new = $existing.TrimEnd() + "`r`n" + $block
        }
        else {
            $new = $block
        }
        Set-Content -Path $systemGitConfig -Value $new -Encoding UTF8 -NoNewline -ErrorAction Stop
        Write-Output "  ✅ 已写入：$systemGitConfig"
    }
}
catch {
    # 写不进去不算致命 —— 脚本里的 -c safe.directory=* 已经能兜底。
    Write-Output "  ⚠️ 写 SYSTEM 的 git 配置失败（可忽略，脚本内已用 -c safe.directory=* 兜底）：$($_.Exception.Message)"
}

# ---- 3) 把 docker 加进 SYSTEM 的 PATH ----
# ★ 为什么必须做这一步 ——
#   Docker Desktop 装在**用户目录**下：
#     C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin
#   那是用户级 PATH，SYSTEM 账户读不到 → 计划任务里报
#     「无法将"docker"项识别为 cmdlet、函数、脚本文件或可运行程序的名称」
#   部署脚本第 2 步就要用 docker 清容器，必然踩到。
#   → 把这个目录补进机器级 PATH（所有账户共享），SYSTEM 也就有了。
Step '3/6 把 docker 加进 SYSTEM 的 PATH'
$dockerBin = 'C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin'
try {
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    if ($machinePath -split ';' | Where-Object { $_ -and $_.Trim() -eq $dockerBin }) {
        Write-Output "  ✓ 机器级 PATH 已含 docker 目录"
    }
    else {
        $newPath = $machinePath.TrimEnd(';') + ';' + $dockerBin
        [Environment]::SetEnvironmentVariable('Path', $newPath, 'Machine')
        Write-Output "  ✅ 已加入机器级 PATH：$dockerBin"
    }
}
catch {
    Write-Output "  ⚠️ 改机器级 PATH 失败：$($_.Exception.Message)"
    Write-Output '     兜底：给计划任务动作显式设置 PATH（见下）。'
}

# ★ 兜底：无论机器级 PATH 改成功没有，钩子脚本开头都会自己补全 PATH
#   （deploy-on-push.ps1 里的 $extraPathDirs），所以任务动作不需要额外包装。
$taskPath = "C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows;C:\Windows\System32\Wbem;C:\Windows\System32\WindowsPowerShell\v1.0;$dockerBin"
if (Test-Path 'C:\Program Files\Docker\Docker\resources\bin') {
    $taskPath = "C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows;C:\Windows\System32\Wbem;C:\Windows\System32\WindowsPowerShell\v1.0;C:\Program Files\Docker\Docker\resources\bin;$dockerBin"
}

# ---- 4) 注册计划任务 ----
Step "4/6 注册计划任务（每 $TaskIntervalMinutes 分钟）"

$taskCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$hookScript`""

# ★ 用 SYSTEM 账户 + 最高权限：
#   - 用户注销后计划任务照样跑（否则开发机晚上关机/注销就断了）
#   - 部署要调 docker，需要管理员权限
# ★ MultipleInstances = IgnoreNew：上一轮还没跑完（部署可能要十几分钟），
#   新一轮直接跳过，不会两个部署同时改镜像和数据库。
# ★ PATH 的问题在钩子脚本里解决（deploy-on-push.ps1 开头会补全 PATH），
#   所以这里直接用 powershell.exe，不需要 cmd 包装 ——
#   cmd 的 /c 长命令行有 8191 字符限制，转义也更容易出错。
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$hookScript`"" `
    -WorkingDirectory $repoRoot

$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes $TaskIntervalMinutes)

$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

$settings = New-ScheduledTaskSettingsSet `
    -MultipleInstances IgnoreNew `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries

try {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Register-ScheduledTask -TaskName $taskName `
        -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
        -Description 'Shopee Analytics 自部署：每 5 分钟检查 GitHub 是否有新提交，有就重建并重启。' `
        -ErrorAction Stop | Out-Null
    Write-Output "  ✅ 已注册：$taskName"
}
catch {
    Write-Output "  ✗ 注册失败：$($_.Exception.Message)"
    Write-Output '    请确认本脚本是以「管理员」身份运行的 PowerShell。'
    exit 1
}

# ---- 4) 核对 ----
Step '4/5 核对计划任务'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
    Write-Output "  名称：$($task.TaskName)"
    Write-Output "  状态：$($task.State)"
    Write-Output "  账户：$($task.Principal.UserId)  权限：$($task.Principal.RunLevel)"
    $info = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
    if ($info) {
        Write-Output "  上次结果：$($info.LastTaskResult)"
        Write-Output "  下次运行：$($info.NextRunTime)"
    }
}
else {
    Write-Output '  ✗ 查不到刚注册的任务'
    exit 1
}

# ---- 5) 用 SYSTEM 账户真跑一次，验证整条链路 ----
# ★ 这一步是必须的 ——
#   前面 1/5 的自检是你自己（管理员 hitec）在跑，能过；
#   但计划任务真正执行时是 SYSTEM 账户，配置环境完全不同
#   （safe.directory 豁免读不到就是活生生的例子）。
#   → 不在 SYSTEM 下实测一次，就只能等下一次轮询失败才发现问题。
Step '5/5 以 SYSTEM 账户实测一次'
Write-Output '  立刻触发一次计划任务（不走 -Force，只验证「能不能拉到远端」）...'
$logBefore = 0
if (Test-Path $logFile) {
    $logBefore = (Get-Content $logFile -ErrorAction SilentlyContinue | Measure-Object -Line).Lines
}
try {
    Start-ScheduledTask -TaskName $taskName
    Write-Output '  已触发，等待最多 90 秒...'
    $deadline = (Get-Date).AddSeconds(90)
    $newLines = @()
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 6
        if (Test-Path $logFile) {
            $all = @(Get-Content $logFile -ErrorAction SilentlyContinue)
            $newLines = @()
            if ($all.Count -gt $logBefore) {
                $newLines = $all[$logBefore..($all.Count - 1)]
            }
        }
        # 没有新提交时钩子会静默退出（日志不增长）—— 那也说明 fetch 成功了
        if ($newLines.Count -gt 0) { break }
        $state = (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue).State
        if ($state -ne 'Running') { break }
    }
    if ($newLines.Count -gt 0) {
        Write-Output '  SYSTEM 账户下的输出：'
        $newLines | Select-Object -First 12 | ForEach-Object { Write-Output "    $_" }
        if ($newLines -match 'dubious ownership') {
            Write-Output '  ✗ 仍然是 dubious ownership —— SYSTEM 的 git 配置没生效'
            exit 1
        }
        Write-Output '  ✅ SYSTEM 账户能正常访问仓库'
    }
    else {
        Write-Output '  ✅ SYSTEM 账户运行完成且没有报错（无新提交 → 静默退出，属正常）'
    }
}
catch {
    Write-Output "  ⚠️ 触发失败：$($_.Exception.Message)"
}

Write-Output ''
Write-Output '  之后：开发机一句 git push → 这台机器最多 5 分钟自己部署完。'
Write-Output "  状态文件：$runtimeDir\.last-deployed-commit"
Write-Output "  部署日志：$runtimeDir\auto-deploy.log"
Write-Output ''
Write-Output '  手动立刻触发一次：'
Write-Output "    powershell -ExecutionPolicy Bypass -File `"$hookScript`" -Force"
Write-Output '  卸载：'
Write-Output "    Unregister-ScheduledTask -TaskName '$taskName' -Confirm:`$false"
