<#
.SYNOPSIS
    把 shopee-analytics 模块更新到运行中的桌面栈。

.DESCRIPTION
    生产架构：Cloudflare → Tunnel → Hitech 台式机 → Docker → Shopee Analytics。
    app 跑在 127.0.0.1:3090，oauth 跑在 127.0.0.1:3091。

    ★★★ 2026-12-08 事故（必须记住）★★★
      镜像构建失败后，脚本直接退出，**没有把正在跑的服务拉起来**，
      于是整站（首页 / 静态资源 / API 全部）跟着下线。
      一次「部署失败」变成了「服务中断」——这是本脚本最严重的缺陷。
      → 现在：**任何一步失败，都必须回到「用已有的镜像把服务拉起来」**。
        这正是 docker compose 的语义：构建失败时，`up -d --no-build`
        会沿用上一次构建好的镜像。所以回滚不需要额外保存镜像。
      → 并且每次构建**之前**就记下「当前正在用的镜像 ID」，失败后对比，
        确认服务真的回到了部署前的镜像，而不是停在半路。

    执行顺序（7 步）：
      1 当前版本 → 2 清理已退出的一次性容器 → 3 备份数据库（pg_dump）
      → 4 源码版本 → 5 记录回滚点 → 6 构建/schema/启动（失败自动回滚）→ 7 验证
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
    # 代码已经由 auto-deploy.ps1 从 GitHub 归档同步过来了 → 不要再 git pull。
    [switch]$SkipPull,
    # Initial upgrade from workers without the maintenance handshake must be supervised.
    [switch]$LegacyMaintenanceWindow,
    [ValidatePattern('^([0-9a-f]{40})?$')]
    [string]$SourceCommit = ''
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $repoRoot

# ★★ 显式定位 docker —— 不能只靠 PATH。
#   Docker Desktop 装在**用户目录**下：
#     C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin
#   那是用户级 PATH，计划任务以 SYSTEM 账户运行时读不到。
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

# Fail 只负责「报告 + 退出」。回滚由外层 try/catch 完成 ——
# 这样任何一步失败都能回到可用状态，而不是停在半路。
function Fail([string]$message) {
    Write-Host ""
    Write-Host "✗ $message" -ForegroundColor Red
    exit 1
}

# ---------------------------------------------------------------------------
# 引擎健康检查
#   Docker Desktop 是按用户跑的桌面应用。SYSTEM 账户下常常连不上，
#   表现为 `docker info` 返回 500 或直接断管道。
# ---------------------------------------------------------------------------
function Test-DockerEngine {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = docker info --format '{{.ServerVersion}}' 2>&1
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $previous }
    return [pscustomobject]@{
        Ok     = ($null -ne $code -and $code -eq 0)
        Detail = (($output | Select-Object -First 3) -join ' ')
    }
}

# ---------------------------------------------------------------------------
# Compose 解析
#   用户目录里装的 CLI 插件在 SYSTEM 账户下可能看不见（cli-plugins 在用户级）。
#   先试 `docker compose`，不行再找独立的 docker-compose.exe。
# ---------------------------------------------------------------------------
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
# 当 $ErrorActionPreference = 'Stop' 时，native command 的 stderr 输出会被当成
# terminating error。而 docker compose 的正常输出走的就是 stderr。
#
# ★ 调用方式必须是 `& $composeExecutable @composePrefix @Arguments`（数组展开），
#   **不能**拼字符串再交给 cmd /c —— 参数里有中文路径 / 空格时会错位。
function Invoke-DockerCompose {
    param(
        [string[]]$Arguments,
        [switch]$Quiet,          # 只看退出码，不打印输出（用于输出很长的命令）
        [switch]$AllowFailure    # 失败时不退出，把结果交给调用方处理（用于回滚路径）
    )

    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & $composeExecutable @composePrefix @Arguments 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    $failed = ($null -eq $code -or $code -ne 0)
    if (-not $Quiet -or $failed) { $output | Out-Host }
    if ($failed -and -not $AllowFailure) {
        Fail "docker compose $($Arguments -join ' ') 失败（退出码 $code）"
    }
    return [pscustomobject]@{ Code = $code; Output = $output }
}

# ---------------------------------------------------------------------------
# ★★★ 回滚：用**已经存在的镜像**把服务拉起来
#   构建失败时需要的镜像还在（上一次构建或上次运行留下的），
#   `up -d --no-build` 会直接用它 —— 这就是最可靠的回滚。
# ---------------------------------------------------------------------------
function Restore-RunningServices {
    param([string]$Reason)
    # Restore the exact image references from the containers that were running.
    foreach ($svc in $previousImages.Keys) {
        docker tag $previousImages[$svc] $previousRefs[$svc] | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Host "Cannot restore image reference for $svc"; return $false }
    }

    Write-Host ''
    Write-Host "⚠️  $Reason —— 正在用已有镜像恢复服务（不重新构建）" -ForegroundColor Yellow
    $engine = Test-DockerEngine
    if (-not $engine.Ok) {
        Write-Host "✗ docker 引擎不可用，无法恢复：$($engine.Detail)" -ForegroundColor Red
        Write-Host '  处理：登录这台机器，确认 Docker Desktop 已启动，然后重跑本脚本。' -ForegroundColor Yellow
        return $false
    }
    $result = Invoke-DockerCompose -AllowFailure -Arguments @(
        '--env-file', 'runtime/.env', 'up', '-d', '--no-build', '--no-deps', '--force-recreate',
        'app', 'oauth', 'worker', 'ad-group-import-worker'
    )
    if ($result.Code -ne 0) {
        Write-Host "✗ 恢复失败（退出码 $($result.Code)）—— 需要人工介入" -ForegroundColor Red
        return $false
    }
    # 恢复成功的唯一证据是「服务真的能响应」。
    $deadline = (Get-Date).AddSeconds(150)
    while ((Get-Date) -lt $deadline) {
        try {
            $health = Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
            $oauthHealth = Invoke-WebRequest -Uri 'http://127.0.0.1:3091/health' -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
            $imagesMatch = $true
            foreach ($svc in $previousImages.Keys) {
                $idResult = Invoke-DockerCompose -Quiet -AllowFailure -Arguments @('--env-file','runtime/.env','ps','-q',$svc)
                $cid = ([string]($idResult.Output | Select-Object -First 1)).Trim()
                if (-not $cid) { $imagesMatch = $false; break }
                $actual = ([string](docker inspect --format '{{.Image}}' $cid)).Trim()
                if ($LASTEXITCODE -ne 0 -or $actual -ne $previousImages[$svc]) { $imagesMatch = $false; break }
            }
            if ($health.StatusCode -eq 200 -and $oauthHealth.StatusCode -eq 200 -and $imagesMatch) {
                Write-Host '✓ 服务已恢复（health 200）—— 线上回到部署前的版本' -ForegroundColor Green
                return $true
            }
        } catch { }
        Start-Sleep -Seconds 5
    }
    Write-Host '✗ 服务容器已启动但健康接口仍不响应' -ForegroundColor Red
    return $false
}

# 引擎不可达时**直接退出**，不做任何事 ——
# 此时服务多半还在原样跑着，贸然去动它只会把正常服务弄坏。
$engine = Test-DockerEngine
if (-not $engine.Ok) {
    Write-Host ''
    Write-Host "✗ docker 引擎不可达：$($engine.Detail)" -ForegroundColor Red
    Write-Host '  Docker Desktop 是按用户运行的桌面应用，SYSTEM 账户下常常是停的。' -ForegroundColor Yellow
    Write-Host '  处理：登录这台机器，确认 Docker Desktop 已启动；或让任务在登录用户的会话里跑。' -ForegroundColor Yellow
    exit 1
}

Write-Step '1/7 当前版本'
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
# 一次性 bootstrap 容器退出后仍留在列表里，每次 compose 都会输出一行 warning。
# 只删除**已退出**的容器（Exited 状态）—— 服务容器绝不在此列。
$exitedContainers = docker ps -a --filter 'status=exited' --filter 'label=com.docker.compose.project=shopee-analytics' --filter 'label=com.docker.compose.oneoff=True' --format '{{.ID}} {{.Names}}' 2>$null
if ($exitedContainers) {
    foreach ($line in $exitedContainers) {
        $parts = $line -split '\s+', 2
        if ($parts.Count -lt 2) { continue }
        $cid = $parts[0].Trim()
        $cname = $parts[1].Trim()
        if (-not $cid) { continue }
        Write-Host "  清理已退出容器: $cname ($cid)"
        $previousRm = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        docker rm -f $cid | Out-Null
        $ErrorActionPreference = $previousRm
    }
}

Write-Step '3/7 备份数据库'
# 这一步是**真正的备份**（pg_dump + pg_restore --list 校验），不是 DDL。
$desktopDir = Join-Path $repoRoot 'shopee-analytics\deploy\desktop'
Set-Location $desktopDir
if (-not (Test-Path 'runtime\.env')) {
    Fail '未找到 runtime\.env，无法确认备份配置，中止部署'
}
$cfg = @{}
Get-Content 'runtime\.env' | ForEach-Object {
    $line = $_.Trim()
    if ($line -and -not $line.StartsWith('#')) {
        $parts = $line.Split('=', 2)
        if ($parts.Count -eq 2) { $cfg[$parts[0]] = $parts[1] }
    }
}
if (-not $cfg['POSTGRES_USER'] -or -not $cfg['POSTGRES_DB']) {
    Fail 'runtime\.env 缺少 POSTGRES_USER / POSTGRES_DB，中止部署'
}

# postgres 容器没在跑时 pg_dump 一定失败 —— 先把它拉起来（用已有镜像）。
$pgIdResult = Invoke-DockerCompose -Quiet -AllowFailure -Arguments @('--env-file', 'runtime/.env', 'ps', '-q', 'postgres')
$pgRunning = ([string]($pgIdResult.Output | Select-Object -First 1)).Trim()
if (-not $pgRunning) {
    Write-Host '  postgres 容器不在运行 —— 先用已有镜像把它拉起来' -ForegroundColor Yellow
    $pgUp = Invoke-DockerCompose -AllowFailure -Arguments @('--env-file', 'runtime/.env', 'up', '-d', '--no-build', 'postgres')
    if ($pgUp.Code -ne 0) { Fail 'postgres 无法启动，无法备份，中止部署' }
    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline) {
        $pgIdResult = Invoke-DockerCompose -Quiet -AllowFailure -Arguments @('--env-file', 'runtime/.env', 'ps', '-q', 'postgres')
        if (([string]($pgIdResult.Output | Select-Object -First 1)).Trim()) { break }
        Start-Sleep -Seconds 3
    }
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$fileName = "shopee-analytics-$stamp.dump"
$backupDir = Join-Path $desktopDir 'runtime\backups'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$localFile = Join-Path $backupDir $fileName

Invoke-DockerCompose -Arguments @('--env-file', 'runtime/.env', 'exec', '-T', 'postgres',
    'pg_dump', '-U', $cfg['POSTGRES_USER'], '-d', $cfg['POSTGRES_DB'], '-Fc', '-f', "/tmp/$fileName") | Out-Null
Invoke-DockerCompose -Quiet -Arguments @('--env-file', 'runtime/.env', 'exec', '-T', 'postgres',
    'pg_restore', '--list', "/tmp/$fileName") | Out-Null

# Invoke-DockerCompose returns a [pscustomobject]@{ Code; Output }, NOT a plain string.
# Casting the object straight to [string] yields "@{Code=0; Output=<id>}", which then
# becomes literally "No such container: @{Code=0; Output=...}" on `docker cp`.
# Must read .Output first — same pattern used at line 278 above.
$pgIdResult = Invoke-DockerCompose -Quiet -Arguments @('--env-file', 'runtime/.env', 'ps', '-q', 'postgres')
$containerId = ([string]($pgIdResult.Output | Select-Object -First 1)).Trim()
if (-not $containerId) { Fail 'PostgreSQL container ID missing' }
$containerId = $containerId.Trim()
docker cp "${containerId}:/tmp/$fileName" $localFile
if ($LASTEXITCODE -ne 0) { Fail '备份文件取出失败，中止部署' }
Invoke-DockerCompose -Quiet -Arguments @('--env-file', 'runtime/.env', 'exec', '-T', 'postgres', 'rm', '-f', "/tmp/$fileName") | Out-Null

$hash = (Get-FileHash -Algorithm SHA256 $localFile).Hash.ToLower()
Write-Host "  ✅ 备份完成: $fileName ($((Get-Item $localFile).Length) bytes)"
Write-Host "     sha256: $hash"

# 部署前的备份**只增不删**是磁盘被堆满的原因之一 —— 只保留最近 5 份。
$keepDeploy = Get-ChildItem $backupDir -Filter "shopee-analytics-*.dump" -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 5
Get-ChildItem $backupDir -Filter "shopee-analytics-*.dump" -File -ErrorAction SilentlyContinue |
    Where-Object { $keepDeploy.FullName -notcontains $_.FullName } |
    ForEach-Object {
        Write-Host "     🧹 清理旧备份: $($_.Name)"
        Remove-Item $_.FullName -Force -ErrorAction SilentlyContinue
    }

Write-Step '4/7 源码版本'
Set-Location $repoRoot
if ($SkipPull) {
    Write-Host "来源版本（归档同步）：$SourceCommit"
    Write-Host '（源码已由 auto-deploy.ps1 从 GitHub 归档同步，这里不拉代码）'
} else {
    Write-Host "分支：$(git -c safe.directory=* rev-parse --abbrev-ref HEAD)"
    git -c safe.directory=* log --oneline -1
}

if ($NoRestart) {
    Write-Step '已按要求跳过重建'
    exit 0
}

if (-not $SourceCommit) {
    $SourceCommit = [string](git -c safe.directory=* rev-parse HEAD)
    if ($LASTEXITCODE -ne 0 -or $SourceCommit -notmatch '^[0-9a-f]{40}$') { Fail '无法确定构建版本' }
}

# ---------------------------------------------------------------------------
# 5/7 记录回滚点：构建之前，先记下「现在正在用的镜像 ID」
# ---------------------------------------------------------------------------
Write-Step '5/7 记录回滚点'
Set-Location $desktopDir
$previousImages = @{}
$previousRefs = @{}
$previousContainers = @{}
foreach ($svc in @('app', 'oauth', 'worker', 'ad-group-import-worker')) {
    $idResult = Invoke-DockerCompose -Quiet -AllowFailure -Arguments @('--env-file', 'runtime/.env', 'ps', '-q', $svc)
    $cid = ([string]($idResult.Output | Select-Object -First 1)).Trim()
    if (-not $cid) { Fail "Cannot safely deploy: $svc is not running" }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $imageId = ([string](docker inspect --format '{{.Image}}' $cid 2>&1)).Trim() } finally { $ErrorActionPreference = $previous }
    if ($imageId -match '^sha256:') {
        $previousImages[$svc] = $imageId
        $ref = ([string](docker inspect --format '{{.Config.Image}}' $cid)).Trim()
        if ($LASTEXITCODE -ne 0 -or -not $ref -or $ref -match '@sha256:|^sha256:') { Fail "Cannot safely record image reference for $svc" }
        $previousRefs[$svc] = $ref
        $previousContainers[$svc] = $cid
        # Keep one explicit rollback tag per service. Do not prune during deployment.
        docker tag $imageId "shopee-analytics-rollback-${svc}:previous" | Out-Null
        if ($LASTEXITCODE -ne 0) { Fail "Cannot retain rollback image for $svc" }
        Write-Host "  $svc：$($imageId.Substring(7, 12))"
    }
}
if ($previousImages.Count -ne 4) { Fail 'Cannot safely deploy without all four rollback images' }

# The maintenance protocol is fail-closed: both workers must acknowledge
# this unique request while idle, before any container is recreated.
$maintenancePath = Join-Path $desktopDir 'runtime\deploy-maintenance.request'
$maintenanceToken = [guid]::NewGuid().ToString('N')
$maintenanceOwned = $false
$cutoverStarted = $false

function Enter-DeploymentMaintenance {
    if (Test-Path -LiteralPath $maintenancePath) { throw 'Existing maintenance request; inspect before clearing it.' }
    $tmp = "$maintenancePath.$maintenanceToken.tmp"
    [IO.File]::WriteAllText($tmp, $maintenanceToken)
    [IO.File]::Move($tmp, $maintenancePath)
    $script:maintenanceOwned = $true
    # ★ 等待窗口从 60 秒放宽到 180 秒（2026-12-14 实测）。
    #   60 秒时，hourly 同步（整点第 10 分触发）常常跑不完 ——
    #   部署拿到拿不到两个 worker 的 ack 就 fail-closed 拒绝切换，
    #   表现为 "Workers did not acknowledge idle maintenance"（exit 1）。
    #   线上无损（容器照旧运行），但部署会白跑一次。
    #   180 秒能覆盖绝大多数单轮同步；仍然超时说明同步真的很长，
    #   那时**推迟部署**才是对的（不能打断正在跑的同步）。
    #   可用环境变量覆盖：SHOPEE_DEPLOY_MAINTENANCE_TIMEOUT_SEC。
    $waitSeconds = 180
    $envOverride = [string]$env:SHOPEE_DEPLOY_MAINTENANCE_TIMEOUT_SEC
    if ($envOverride -match '^\d+$' -and [int]$envOverride -ge 10) { $waitSeconds = [int]$envOverride }
    $deadline = (Get-Date).AddSeconds($waitSeconds)
    Write-Host "  等待两个 worker 确认空闲维护（最多 $waitSeconds 秒）..." -ForegroundColor Cyan
    do {
        $ready = $true
        foreach ($workerName in @('sync-worker','ad-import-worker')) {
            $ack = Join-Path $desktopDir "runtime\deploy-maintenance.$workerName.ack"
            if (-not (Test-Path -LiteralPath $ack) -or ([string](Get-Content -LiteralPath $ack -Raw -ErrorAction SilentlyContinue)).Trim() -ne $maintenanceToken) {
                $ready = $false
                break
            }
        }
        if ($ready) { return }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    if (-not $LegacyMaintenanceWindow) { throw 'Workers did not acknowledge idle maintenance; deployment deferred without restarting services.' }
    # First rollout only, explicitly supervised; old workers do not understand the request.
    # Check both known sync child processes and the import queue, and refuse if busy.
    $top = Invoke-DockerCompose -Quiet -AllowFailure -Arguments @('--env-file','runtime/.env','top','worker')
    if ($top.Code -ne 0 -or ($top.Output -join ' ') -match 'sync-all-shops\.cjs|run-daily-skill-reports\.cjs|process-product-card-inbox\.cjs') { throw 'Legacy sync worker busy or unavailable' }
    $q = Invoke-DockerCompose -Quiet -AllowFailure -Arguments @('--env-file','runtime/.env','exec','-T','postgres','psql','-U',$cfg['POSTGRES_USER'],'-d',$cfg['POSTGRES_DB'],'-Atc',"SELECT count(*) FROM shopee_ad_group_import_jobs WHERE status = 'RUNNING';")
    if ($q.Code -ne 0 -or ([string]($q.Output | Select-Object -First 1)).Trim() -ne '0') { throw 'Legacy import queue busy or unavailable' }
    Write-Host 'Supervised legacy cutover: idle snapshot only; keep users from starting new jobs.' -ForegroundColor Yellow
}

# ---------------------------------------------------------------------------
# 6/7 构建 → schema → 启动。全程 try/catch：**任何一步失败都要回滚**。
# ---------------------------------------------------------------------------
Write-Step '6/7 重建镜像、应用 schema、启动服务'
Set-Location $desktopDir

try {
    # 构建上下文 = 仓库根（compose 里 context: ../../..）。
    # 2026-12-08 实测这里被撑到 2.2GB，构建失败在「Sending build context」。
    # 先量一次：只按 .dockerignore 的口径统计（运行时目录不计入）。
    # ★ 排除规则必须与 Dockerfile.dockerignore 对齐 ——
    #   漏一条，这个估算就会比 Docker 实际收到的上下文大一大截，
    #   于是「构建上下文异常大」的警告会一直误报，
    #   让人以为构建真的在传 2.5 GB（其实 .dockerignore 已经挡住了）。
    $contextBytes = 0
    foreach ($item in @('shopee-analytics', 'skills')) {
        $p = Join-Path $repoRoot $item
        if (-not (Test-Path $p)) { continue }
        $measured = Get-ChildItem -LiteralPath $p -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notmatch '\\node_modules\\|\\deploy\\desktop\\runtime\\|\\deploy\.bak-' }
        $contextBytes += ($measured | Measure-Object -Property Length -Sum).Sum
    }
    foreach ($item in @('package.json', 'package-lock.json')) {
        $p = Join-Path $repoRoot $item
        if (Test-Path $p) { $contextBytes += (Get-Item $p).Length }
    }
    $contextMb = [math]::Round($contextBytes / 1MB, 0)
    Write-Host "  构建上下文（估算，按 .dockerignore 口径）：$contextMb MB"
    if ($contextMb -gt 800) {
        Write-Host '  ⚠️ 构建上下文异常大 —— 检查生产目录里是否有没被 .dockerignore 排除的大文件' -ForegroundColor Yellow
    }

    $buildResult = Invoke-DockerCompose -AllowFailure -Arguments @(
        '--env-file', 'runtime/.env', '--profile', 'tools', 'build', '--pull=false',
        '--build-arg', "SHOPEE_SOURCE_COMMIT=$SourceCommit"
    )
    if ($buildResult.Code -ne 0) {
        throw "镜像构建失败（退出码 $($buildResult.Code)）"
    }

    # Verify the build actually produced the requested immutable version.
    foreach ($svc in $previousRefs.Keys) {
        $candidateEnv = @(docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' $previousRefs[$svc])
        if ($LASTEXITCODE -ne 0 -or $candidateEnv -notcontains "SHOPEE_SOURCE_COMMIT=$SourceCommit") {
            throw "Candidate image for $svc does not contain the requested commit"
        }
    }

    # Fail closed on schema changes: image rollback cannot reverse committed DDL.
    # Existing production schema was initialized and verified during migration.
    $hashCommand = 'sha256sum /app/shopee-analytics/schema*.sql /app/shopee-analytics/scripts/apply-schema.cjs'
    $oldHashes = @(docker exec $previousContainers['app'] sh -c $hashCommand)
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect running schema files' }
    $newHashes = @(docker run --rm --network none --entrypoint sh $previousRefs['app'] -c $hashCommand)
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect candidate schema files' }
    if (($oldHashes -join "`n") -ne ($newHashes -join "`n")) {
        throw 'Schema files changed: supervised database migration required; no automatic DDL or restart performed.'
    }
    # Compose changes can also invalidate rollback; do not apply them unattended.
    $composeHash = 'sha256sum /app/shopee-analytics/deploy/desktop/docker-compose.yml'
    $oldCompose = @(docker exec $previousContainers['app'] sh -c $composeHash)
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect running compose file' }
    $newCompose = @(docker run --rm --network none --entrypoint sh $previousRefs['app'] -c $composeHash)
    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect candidate compose file' }
    if (($oldCompose -join "`n") -ne ($newCompose -join "`n") -and -not $LegacyMaintenanceWindow) {
        throw 'Compose configuration changed: supervised maintenance required.'
    }
    Enter-DeploymentMaintenance
    $cutoverStarted = $true

    # 必须重建 worker 与 ad-group-import-worker ——
    # 只 up app/oauth 会让后台任务停在旧代码上（前端更新了、同步还是旧的）。
    $upResult = Invoke-DockerCompose -AllowFailure -Arguments @(
        '--env-file', 'runtime/.env', 'up', '-d', '--no-build', '--no-deps', '--force-recreate',
        'app', 'oauth', 'worker', 'ad-group-import-worker'
    )
    if ($upResult.Code -ne 0) {
        throw "启动服务失败（退出码 $($upResult.Code)）"
    }

    Write-Step '7/7 验证'
    $verified = $false
    $deadline = (Get-Date).AddSeconds(150)
    $lastReason = '尚未就绪'
    while ((Get-Date) -lt $deadline) {
        try {
            $health = Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 10 -ErrorAction Stop
            $oauthHealth = Invoke-WebRequest -Uri 'http://127.0.0.1:3091/health' -UseBasicParsing -TimeoutSec 10 -ErrorAction Stop
            $status = Invoke-RestMethod -Uri 'http://127.0.0.1:3090/api/shopee-analytics/deploy/status' -TimeoutSec 10 -ErrorAction Stop
            if ($health.StatusCode -eq 200 -and $oauthHealth.StatusCode -eq 200 -and $status.runningCommit -eq $SourceCommit) {
                $verified = $true
                break
            }
            $lastReason = "运行版本未对齐（当前 $($status.runningCommit) / 期望 $SourceCommit）"
            Write-Host "  等待：$lastReason"
        } catch {
            $lastReason = $_.Exception.Message
            Write-Host "  等待服务就绪：$lastReason"
        }
        Start-Sleep -Seconds 5
    }
    if (-not $verified) { throw "健康或运行版本校验失败：$lastReason" }
    Write-Host "部署验证通过，运行版本 $SourceCommit" -ForegroundColor Green
    exit 0
}
catch {
    $reason = $_.Exception.Message
    Write-Host ''
    Write-Host "✗ 部署未完成：$reason" -ForegroundColor Red
    if (-not $cutoverStarted) {
        # Build/defer failure may have changed local tags but has not touched the
        # running services. Restore references without recreating any container.
        foreach ($svc in $previousImages.Keys) {
            docker tag $previousImages[$svc] $previousRefs[$svc] | Out-Null
            if ($LASTEXITCODE -ne 0) { Write-Host "Failed to restore local reference for $svc" -ForegroundColor Red }
        }
        Write-Host 'Cutover not started; existing production containers left running.'
        exit 1
    }
    $restored = $false
    try { $restored = Restore-RunningServices -Reason $reason }
    catch { Write-Host "Rollback exception: $($_.Exception.Message)" -ForegroundColor Red }
    if (-not $restored) {
        # Keep workers paused if cutover and rollback both failed. Operator must inspect.
        $maintenanceOwned = $false
        Write-Host '✗ 自动恢复失败 —— 线上可能不可用，需要人工介入' -ForegroundColor Red
        exit 1
    }
    # 回滚后核验「跑的是不是部署前那个镜像」。
    foreach ($svc in $previousImages.Keys) {
        $idResult = Invoke-DockerCompose -Quiet -AllowFailure -Arguments @('--env-file', 'runtime/.env', 'ps', '-q', $svc)
        $cid = ([string]($idResult.Output | Select-Object -First 1)).Trim()
        if (-not $cid) { Write-Host "  ⚠️ $svc 没有容器在跑" -ForegroundColor Yellow; continue }
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try { $nowImage = ([string](docker inspect --format '{{.Image}}' $cid 2>&1)).Trim() } finally { $ErrorActionPreference = $previous }
        if ($nowImage -eq $previousImages[$svc]) {
            Write-Host "  ✓ $svc 已回到部署前的镜像" -ForegroundColor Green
        } else {
            Write-Host "  ⚠️ $svc 当前镜像与部署前不同" -ForegroundColor Yellow
        }
    }
    exit 1
}

finally {
    if ($maintenanceOwned -and (Test-Path -LiteralPath $maintenancePath)) {
        if (([string](Get-Content -LiteralPath $maintenancePath -Raw)).Trim() -eq $maintenanceToken) {
            Remove-Item -LiteralPath $maintenancePath -Force -ErrorAction Continue
        }
    }
}
