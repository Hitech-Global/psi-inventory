<#
.SYNOPSIS
    把 shopee-analytics 模块更新到运行中的桌面栈。

.DESCRIPTION
    生产架构：Cloudflare → Tunnel → Hitech 台式机 → Docker → Shopee Analytics。
    app 跑在 127.0.0.1:3090，oauth 跑在 127.0.0.1:3091。

    与 bash 版的差别：
      - 代码是**打进镜像**的，卷只挂了 ./runtime（配置）。
        所以 git pull 之后**必须重建镜像**，前端才会更新 —— 这一点与
        「静态文件由应用直接托管、pull 即生效」的说法相反，因为那是
        源码直跑时的情形。
      - 分支是 fix/shopee-brand-portal-modern-oauth-20261027，不是 main。

    执行顺序（7 步）：
      1 当前版本 → 2 清理已退出的一次性容器 → 3 备份数据库（pg_dump）
      → 4 拉取代码 → 5 拉取后版本 → 6 重建镜像/应用 schema/启动服务 → 7 验证
      备份在第 3 步、改表结构在第 6 步 —— 顺序不能颠倒，
      否则 DDL 出问题时没有可回退的备份点。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File deploy-analytics-windows.ps1
    powershell -ExecutionPolicy Bypass -File deploy-analytics-windows.ps1 -NoRestart
#>
[CmdletBinding()]
param(
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    [switch]$NoRestart,
    # ★ 代码已经由 auto-deploy.ps1 从 GitHub 归档同步过来了 → 不要再 git pull。
    #   那条路（单分支克隆缺引用 / origin 不明 / dubious ownership / 被 prune）
    #   是 2026-12-08 一整天故障的根源，而它的作用只是「取代码」——
    #   既然取代码已经改走归档，这条路就整个去掉。
    [switch]$SkipPull,
    [ValidatePattern('^([0-9a-f]{40})?$')]
    [string]$SourceCommit = ''
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $repoRoot

# ★★ 显式定位 docker —— 不能只靠 PATH。
#   Docker Desktop 装在**用户目录**下：
#     C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin
#   那是用户级 PATH，计划任务以 SYSTEM 账户运行时读不到 →
#   报「无法将"docker"项识别为 cmdlet」，部署在第 2 步就挂掉。
#
#   注意 $env:LOCALAPPDATA 在 SYSTEM 账户下是空的/指向 systemprofile，
#   所以候选列表里必须写死 hitec 用户的实际路径，
#   并且不能依赖注册表（Docker 的卸载信息只在 HKCU 下，SYSTEM 读不到）。
$dockerCandidates = @(
    'C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin',
    'C:\Program Files\Docker\Docker\resources\bin',
    'C:\Program Files\Docker\resources\bin',
    "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin"
)
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    foreach ($dir in $dockerCandidates) {
        if (Test-Path (Join-Path $dir 'docker.exe')) {
            $env:PATH = "$dir;$env:PATH"
            Write-Host "已把 docker 目录加入 PATH：$dir"
            break
        }
    }
}
$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCmd) {
    Write-Host ''
    Write-Host '✗ 找不到 docker。部署需要它。' -ForegroundColor Red
    Write-Host '  候选目录：'
    $dockerCandidates | ForEach-Object { Write-Host "    $_" }
    Write-Host '  装好后重试，或把 docker 目录加进系统 PATH。'
    exit 1
}

function Write-Step([string]$message) {
    Write-Host ''
    Write-Host "=== $message ===" -ForegroundColor Cyan
}

function Fail([string]$message) {
    Write-Host ""
    Write-Host "✗ $message" -ForegroundColor Red
    exit 1
}

# Resolve Compose independently of docker.exe. User-installed CLI plugins may
# be invisible to SYSTEM even when the engine itself is reachable.
$composeExecutable = $dockerCmd.Source
$composePrefix = @('compose')
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    $composeProbe = & $composeExecutable compose version 2>&1
    $composeCode = $LASTEXITCODE
} finally { $ErrorActionPreference = $previous }
if ($null -eq $composeCode -or $composeCode -ne 0) {
    $dockerBin = Split-Path -Parent $dockerCmd.Source
    $composeCandidates = @(
        (Join-Path $dockerBin 'docker-compose.exe'),
        (Join-Path $dockerBin '../cli-plugins/docker-compose.exe'),
        'C:\Users\hitec\.docker\cli-plugins\docker-compose.exe',
        'C:\Program Files\Docker\cli-plugins\docker-compose.exe',
        'C:\Program Files\Docker\Docker\resources\cli-plugins\docker-compose.exe'
    )
    $composeExecutable = $null
    foreach ($candidate in $composeCandidates) {
        if (-not (Test-Path -LiteralPath $candidate)) { continue }
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            $composeProbe = & $candidate version 2>&1
            $composeCode = $LASTEXITCODE
        } finally { $ErrorActionPreference = $previous }
        if ($null -ne $composeCode -and $composeCode -eq 0) {
            $composeExecutable = $candidate
            $composePrefix = @()
            break
        }
    }
    if (-not $composeExecutable) { Fail "Compose plugin unavailable under $env:USERNAME. $($composeProbe -join ' ')" }
}
Write-Host "Compose executable: $composeExecutable $($composePrefix -join ' ')"

# ★★ 为什么所有 docker 调用都要走这个函数
# 这台机器跑的是 Windows PowerShell 5.1。PS 5.1 有个老毛病：
# 当 $ErrorActionPreference = 'Stop' 时，**native command 的 stderr 输出会被当成
# terminating error**。而 docker compose 的正常输出走的就是 stderr ——
# 比如 "Container shopee-analytics-postgres-1 Running" 这类状态行。
# 结果是：schema 那一步明明成功了，却因为一行状态输出被当成失败，
# ps1 直接退出，容器不重建，线上一直停在旧版本。
#
# 做法：用 cmd /c 包一层，stderr 不再被 PowerShell 特殊对待，
# 退出码照常从 $LASTEXITCODE 取。输出照常显示，判断照常生效，两边都不失真。
function Invoke-DockerCompose {
    param(
        [string[]]$Arguments,
        [switch]$Quiet   # 只看退出码，不打印输出（用于输出很长的命令）
    )

    # ★ 重定向必须发生在 cmd 内部。若写成 PowerShell 层的 2>&1，
    #   docker 的 stderr 会被 PowerShell 当成 error record（PS 5.1 下会终止脚本）。
    #   放进 cmd 的命令行里，重定向由 cmd 完成，docker 的 stderr 变成 cmd 的 stdout。
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & $composeExecutable @composePrefix @Arguments 2>&1
        $code = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previous
    }
    if (-not $Quiet) { $output | Out-Host }
    if ($null -eq $code -or $code -ne 0) {
        # 失败时一定要看到输出 —— 那才是原因。
        $output | Out-Host
        Fail "docker compose $($Arguments -join ' ') 失败（退出码 $code）"
    }
    return $output
}

Write-Step '1/7 当前版本'
# ★ 打出运行账户 —— 一眼就能分辨这次是「hitec 手动跑的」还是「SYSTEM 计划任务跑的」。
#   这两个环境的 PATH、git 配置完全不同，之前就是靠这个差别才定位到
#   「SYSTEM 找不到 docker」「SYSTEM 读不到 safe.directory」两个坑。
Write-Host "运行账户：$env:USERNAME  (SID: $([Security.Principal.WindowsIdentity]::GetCurrent().User.Value))"
Write-Host "docker ：$((Get-Command docker -ErrorAction SilentlyContinue).Source)"
if ($SkipPull) {
    if (-not $SourceCommit) { Fail '归档部署必须提供 SourceCommit' }
    Write-Host "来源版本：$SourceCommit"
} else {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    git -c safe.directory=* log --oneline -1
    $ErrorActionPreference = $previous
}

Write-Step '2/7 清理已退出的一次性容器'
# 为什么需要这一步：像 shopee-oauth-bootstrap-1101364305 这类一次性 bootstrap 容器
# 退出后仍留在容器列表里，每次 docker compose 都会为它输出一行 stderr warning。
# 而本脚本设了 $ErrorActionPreference='Stop'，PowerShell 会把 native command 的
# stderr 输出当成 terminating error —— 于是部署在第一步就假失败，实际什么都没做。
# 只删除已退出的容器（Exited 状态），绝不碰正在运行的服务容器。
$exitedContainers = docker ps -a --filter 'status=exited' --format '{{.ID}} {{.Names}}' 2>$null
if ($exitedContainers) {
    foreach ($line in $exitedContainers) {
        $parts = $line -split '\s+', 2
        if ($parts.Count -lt 2) { continue }
        $cid = $parts[0].Trim()
        $cname = $parts[1].Trim()
        if (-not $cid) { continue }
        Write-Host "  清理已退出容器: $cname ($cid)"
        # 同样避开 2>&1 —— docker rm 的正常输出走 stderr。
        $previousRm = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        docker rm -f $cid | Out-Null
        $ErrorActionPreference = $previousRm
    }
}

Write-Step '3/7 备份数据库'
# 注意：这一步是**真正的备份**（pg_dump + pg_restore --list 校验）。
# 第 5 步里那个 schema 容器执行的是 DDL（建表/改表），不是备份 —— 别把两者混为一谈。
$desktopDir = Join-Path $repoRoot 'shopee-analytics\deploy\desktop'
Set-Location $desktopDir
if (Test-Path 'runtime\.env') {
    # 备份不依赖 NAS：pg_dump 导出后用 pg_restore --list 校验，再取出到本地目录。
    # 仓库自带的 backup-postgres.ps1 要求 NAS 路径已配置，未配置时会直接失败。
    $cfg = @{}
    Get-Content 'runtime\.env' | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith('#')) {
            $parts = $line.Split('=', 2)
            if ($parts.Count -eq 2) { $cfg[$parts[0]] = $parts[1] }
        }
    }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $fileName = "shopee-analytics-$stamp.dump"
    $backupDir = Join-Path $desktopDir 'runtime\backups'
    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
    $localFile = Join-Path $backupDir $fileName

    # ★ 备份也走 Invoke-DockerCompose —— 理由同上：PS 5.1 会把 docker 的
    #   stderr 状态输出当成 terminating error。这里失败更致命（备份中断整个部署）。
    Invoke-DockerCompose -Arguments @('--env-file', 'runtime/.env', 'exec', '-T', 'postgres',
        'pg_dump', '-U', $cfg['POSTGRES_USER'], '-d', $cfg['POSTGRES_DB'], '-Fc', '-f', "/tmp/$fileName") | Out-Null

    # 校验用的 pg_restore --list 会列出每个表，输出很长 —— 只看退出码，不刷屏。
    Invoke-DockerCompose -Quiet -Arguments @('--env-file', 'runtime/.env', 'exec', '-T', 'postgres',
        'pg_restore', '--list', "/tmp/$fileName") | Out-Null

    $containerId = [string](Invoke-DockerCompose -Quiet -Arguments @('--env-file', 'runtime/.env', 'ps', '-q', 'postgres') | Select-Object -First 1)
    if (-not $containerId.Trim()) { Fail 'PostgreSQL container ID missing' }
    $containerId = $containerId.Trim()
    docker cp "${containerId}:/tmp/$fileName" $localFile
    if ($LASTEXITCODE -ne 0) { Fail '备份文件取出失败，中止部署' }
    Invoke-DockerCompose -Quiet -Arguments @('--env-file', 'runtime/.env', 'exec', '-T', 'postgres', 'rm', '-f', "/tmp/$fileName") | Out-Null

    $hash = (Get-FileHash -Algorithm SHA256 $localFile).Hash.ToLower()
    Write-Host "  ✅ 备份完成: $fileName ($((Get-Item $localFile).Length) bytes)"
    Write-Host "     sha256: $hash"

    # ★ 部署前的备份**只增不删**是磁盘被堆满的原因之一 ——
    #   每个 dump 随数据库长到 148MB，一次部署留一份，
    #   部署得多了就把 D 盘吃光（实测 D 盘只剩 0GB，PG 的写入都受影响）。
    #   这里只保留最近 5 份，更老的删掉。
    $keepDeploy = Get-ChildItem $backupDir -Filter "shopee-analytics-*.dump" -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 5
    Get-ChildItem $backupDir -Filter "shopee-analytics-*.dump" -File -ErrorAction SilentlyContinue |
        Where-Object { $keepDeploy.FullName -notcontains $_.FullName } |
        ForEach-Object {
            Write-Host "     🧹 清理旧备份: $($_.Name)"
            Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue
        }
}
else {
    Fail '未找到 runtime\.env，无法确认备份配置，中止部署'
}

Write-Step '4/7 拉取代码'
Set-Location $repoRoot

# ★ 网络重试
# 这台机器走代理访问 github.com，git 协议会间歇性失败（CONNECT tunnel 502）。
# 那属于瞬时故障，重试通常就过去了 —— 不重试的话，一次抖动就会让整次部署失败，
# 而仓库里的改动还静静躺在远端。fetch 与 pull 都重试。
function Invoke-GitWithRetry {
    param(
        [string[]]$Arguments,
        [int]$MaxAttempts = 5,
        [int]$BaseDelaySeconds = 3
    )
    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        # ★ 绝不能用 2>&1 —— PS 5.1 会把 native command 的 stderr 当成
        #   terminating error，而 git fetch 的正常输出（"From https://github.com/..."）
        #   就走 stderr。于是明明拉取成功，却被判成失败直接退出。
        #   改成局部把 ErrorActionPreference 降到 Continue：stderr 不再终止脚本，
        #   真实失败仍由退出码判断。
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            # ★★ 必须带 -c safe.directory=* ——
            #   计划任务以 SYSTEM 账户运行，仓库目录属于 hitec 用户，
            #   git 会报 "detected dubious ownership" 拒绝一切操作。
            #   显式 -c 让豁免只作用于本次命令，与运行账户、配置状态解耦。
            $output = & git -c safe.directory=* @Arguments
            $code = $LASTEXITCODE
        }
        finally {
            $ErrorActionPreference = $previous
        }
        # 用 $code 而不是 $LASTEXITCODE —— 后者在 try/finally 之后可能已被重置。
        if ($code -eq 0) { return $output }
        if ($attempt -lt $MaxAttempts) {
            $delay = $BaseDelaySeconds * $attempt
            Write-Host ("  git {0} 失败（第 {1}/{2} 次），{3}s 后重试" -f ($Arguments -join ' '), $attempt, $MaxAttempts, $delay)
            Start-Sleep -Seconds $delay
        }
        else {
            Write-Host $output | Out-Host
        }
    }
    return $output
}

if ($SkipPull) {
    # ★ 代码已由 auto-deploy.ps1 从 GitHub 归档同步过来 → 跳过整个 git 环节。
    #   （脏检查也一并跳过：归档同步本来就会让 git 认为「文件被改了」，
    #     那不是本地改动，是刚同步的新版本。）
    Write-Step '4/7 拉取代码（已由归档同步，跳过）'
    Write-Host "来源版本（归档同步）：$SourceCommit"
}
else {
    # ★★ fetch 用**显式 refspec**，不用 `fetch origin --prune` ——
    #   生产机上那个仓库是**单分支克隆**（只跟踪 main），
    #   本地从来没有 origin/<要跟踪的分支> 这个远端跟踪引用；
    #   而且 `pull --ff-only` 在**浅克隆**上会直接失败。
    #   显式 refspec 会把那个引用建出来，之后 reset --hard 就有据可依。
    Invoke-GitWithRetry -Arguments @('fetch', 'origin', "+refs/heads/$Branch`:refs/remotes/origin/$Branch") | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail 'git fetch 失败（网络不通，重试后仍失败）' }

    if ((git -c safe.directory=* status --porcelain | Where-Object { $_ -notmatch '^\?\?' }).Count -gt 0) {
        Write-Host '⚠️  工作区有已跟踪文件的本地改动，为避免覆盖，中止：' -ForegroundColor Yellow
        git -c safe.directory=* status --short | Select-Object -First 10 | Out-Host
        Fail '请先确认这些改动是否还需要（stash / 提交 / 丢弃），再重新执行'
    }
    if ((git -c safe.directory=* rev-parse --abbrev-ref HEAD) -ne $Branch) {
        # ★ 用 `checkout -B <分支> origin/<分支>`，不用裸的 `checkout <分支>` ——
        #   单分支克隆的机器上（本地 refspec 只跟踪 main），裸 checkout 会报
        #   "pathspec did not match any file(s) known to git"（本地已复现）。
        #   -B 强制从远端跟踪引用建/重置本地分支，不依赖 DWIM 猜测。
        Invoke-GitWithRetry -Arguments @('checkout', '-B', $Branch, "origin/$Branch") | Out-Null
        if ($LASTEXITCODE -ne 0) { Fail "切换到 $Branch 失败" }
    }
    # ★ 用 fetch + reset --hard，不用 pull ——
    #   pull 在浅克隆上会失败，而且它还要处理合并；
    #   这里要的就是「工作区精确对齐远端那个提交」，reset --hard 语义更准。
    Invoke-GitWithRetry -Arguments @('reset', '--hard', "origin/$Branch") | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail '对齐远端提交失败（网络不通或工作区有改动）' }

    Write-Step '5/7 拉取后版本'
    $prevLog = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        git -c safe.directory=* log --oneline -1
        $ErrorActionPreference = $prevLog
    Write-Host "分支：$(git -c safe.directory=* rev-parse --abbrev-ref HEAD)"
}

if ($NoRestart) {
    Write-Step '已按要求跳过重建'
    exit 0
}

Write-Step '6/7 重建镜像、应用 schema、启动服务'
Set-Location $desktopDir

# （docker 调用统一走上面定义的 Invoke-DockerCompose —— 那里写了为什么：
#  PS 5.1 会把 native command 的 stderr 当成 terminating error，
#  docker 的正常状态输出走 stderr，会让这一步假失败。）

# ★ 必须带 --profile tools
# schema 与 preflight 服务在 profiles: ["tools"] 里，而 `docker compose build`
# 默认只构建当前 profile 下的服务 —— 不加 profile 时它们会被跳过，
# 导致 schema 容器跑的是旧镜像里的旧 schema.sql（新增的表不会建出来）。
if (-not $SourceCommit) {
    $SourceCommit = [string](git -c safe.directory=* rev-parse HEAD)
    if ($LASTEXITCODE -ne 0 -or $SourceCommit -notmatch '^[0-9a-f]{40}$') { Fail '无法确定构建版本' }
}
Invoke-DockerCompose -Arguments @('--env-file', 'runtime/.env', '--profile', 'tools', 'build', '--build-arg', "SHOPEE_SOURCE_COMMIT=$SourceCommit") | Out-Null

# ★ 这一步是**执行 schema（DDL）**，不是备份。
# 它会用刚构建的镜像跑 schema.sql 等 DDL 文件（事务包裹 + ROLLBACK 保护，幂等），
# 把新增的表建出来。真正的备份在第 3 步的 pg_dump —— 两者别混为一谈。
# 顺序很重要：先备份（第 3 步）再改表结构（这里），万一 DDL 出问题还有回退点。
Invoke-DockerCompose -Arguments @('--env-file', 'runtime/.env', '--profile', 'tools', 'run', '--rm', 'schema') | Out-Null

# ★ 必须重建 worker
# 原来这里只 `up -d app oauth`，worker 与 oauth 的传递依赖会落后于代码改动 ——
# 表现为「前端已更新但后台同步任务还是旧代码」。
# 上面第 6 步的 build 已经把镜像建好了，所以这里的 --build 只会命中缓存，
# 不会重复构建 —— 它只是确保 app/oauth/worker 三者用的是同一批新镜像。
Invoke-DockerCompose -Arguments @('--env-file', 'runtime/.env', 'up', '-d', '--no-build', '--force-recreate', 'app', 'oauth', 'worker', 'ad-group-import-worker') | Out-Null

Write-Step '7/7 验证'
$verified = $false
$deadline = (Get-Date).AddSeconds(120)
while ((Get-Date) -lt $deadline) {
    try {
        $health = Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 10 -ErrorAction Stop
        $oauthHealth = Invoke-WebRequest -Uri 'http://127.0.0.1:3091/health' -UseBasicParsing -TimeoutSec 10 -ErrorAction Stop
        $status = Invoke-RestMethod -Uri 'http://127.0.0.1:3090/api/shopee-analytics/deploy/status' -TimeoutSec 10 -ErrorAction Stop
        if ($health.StatusCode -eq 200 -and $oauthHealth.StatusCode -eq 200 -and $status.runningCommit -eq $SourceCommit) {
            $verified = $true
            break
        }
        Write-Host "等待运行版本对齐 $SourceCommit（当前 $($status.runningCommit)）"
    } catch {
        Write-Host "等待服务就绪：$($_.Exception.Message)"
    }
    Start-Sleep -Seconds 5
}
if (-not $verified) { Fail "服务健康或运行版本校验失败，期望 $SourceCommit" }
Write-Host "部署验证通过，运行版本 $SourceCommit" -ForegroundColor Green
exit 0
