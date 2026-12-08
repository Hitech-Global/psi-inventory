<#
.SYNOPSIS
    自部署驱动：每次运行都从 GitHub 归档取最新代码并部署。**全程不依赖 git。**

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
         —— docker 引擎不可达时，转交给已登录用户的会话执行
      5. **成功才**写状态文件；失败保持旧记录，下一轮自动重试

.PARAMETER Force
    不管有没有新提交都部署一次。

.PARAMETER Branch
    跟踪哪个分支。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File auto-deploy.ps1
    powershell -ExecutionPolicy Bypass -File auto-deploy.ps1 -Force
#>
[CmdletBinding()]
param(
    [switch]$Force,
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027'
)

$ErrorActionPreference = 'Continue'

$repo = 'Hitech-Global/psi-inventory'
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
Write-Log "▶ 开始（账户=$env:USERNAME，分支=$Branch）"

if (-not (Test-Path $runtimeDir)) {
    New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
}

# ---- 1. 下载分支最新归档 ----
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$tmpDir = Join-Path $env:TEMP "sa-deploy-$stamp"
$zipPath = "$tmpDir.zip"
$zipUrl = "https://github.com/$repo/archive/refs/heads/$Branch.zip"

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
    $srcRoot = (Get-ChildItem -Path $tmpDir -Directory -ErrorAction Stop | Select-Object -First 1).FullName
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
    $api = "https://api.github.com/repos/$repo/commits/$Branch"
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
#   robocopy 的退出码 0-7 都算成功，≥8 才是真失败。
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

# ---- 4. docker 引擎预检 ----
#   部署要 docker，而 Docker Desktop 是**按用户**跑的桌面应用：
#   SYSTEM 账户下它可能根本没起来。
#   预检一次，把原因说清楚；不可达时转交给已登录用户的会话执行。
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

# ---- 5. 执行部署 ----
if (-not (Test-Path $deployScript)) {
    Write-Log "✗ 找不到部署脚本 $deployScript —— 退出"
    exit 1
}

$code = 0
$ranAs = 'SYSTEM'

if ($dockerReachable) {
    # ★ -SkipPull：代码刚由归档同步过来，**不能再让部署脚本去 git pull** ——
    #   那条路正是这一整天在出问题的地方。
    Set-Content -Path $versionFile -Value $remoteCommit -Encoding UTF8 -NoNewline
    Write-Log "▶ 开始部署（$remoteCommit）"
    $output = & powershell -NoProfile -ExecutionPolicy Bypass -File $deployScript -Branch $Branch -SkipPull 2>&1
    $code = $LASTEXITCODE
    $output | ForEach-Object { Write-Log "  $_" }
} else {
    # ★★ SYSTEM 跑不了 docker 时，改由**已登录用户的会话**执行这次部署 ——
    #   Docker Desktop 的引擎跑在登录用户的会话里。SYSTEM 虽然能连命名管道，
    #   但只要 Docker Desktop 没起来（或没人登录），它就连不上。
    #   做法：临时注册一个一次性计划任务，主体是当前登录的交互式用户，
    #   触发后它跑在那个用户的会话里 → docker 一定可用。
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
            -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$deployScript`" -Branch $Branch -SkipPull"
        $fbTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1)
        $fbPrincipal = New-ScheduledTaskPrincipal -UserId $sessionUser -LogonType Interactive -RunLevel Highest
        $fbSettings = New-ScheduledTaskSettingsSet `
            -AllowStartIfOnBatteries `
            -DontStopIfGoingOnBatteries `
            -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
        Unregister-ScheduledTask -TaskName $fallbackTask -Confirm:$false -ErrorAction SilentlyContinue
        Register-ScheduledTask -TaskName $fallbackTask -Force `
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

# ---- 6. 记账 ----
if ($code -eq 0) {
    # ★ 部署成功了才记这个状态 —— 失败时保持旧记录，下一轮还会再试。
    Set-Content -Path $stateFile -Value $remoteCommit -Encoding UTF8 -NoNewline
    Write-Log "✓ 部署完成（执行账户 $ranAs），已记录到 $stateFile"
    Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    exit 0
}

Write-Log "✗ 部署失败（退出码 $code，执行账户 $ranAs）—— 状态文件未更新，下一轮会重试"
exit $code
