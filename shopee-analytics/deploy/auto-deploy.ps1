<#
.SYNOPSIS
    Resolve a commit, download its immutable archive, and deploy under a shared lock.
#>
[CmdletBinding()]
param(
    [switch]$Force,
    [ValidatePattern('^[A-Za-z0-9_./-]+$')]
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
$repo = 'Hitech-Global/psi-inventory'

# ★ 生产机的系统代理指向 Clash Verge（127.0.0.1:7890）。Clash 没在跑时，
#   所有走系统代理的 HTTPS 请求都会失败 → CI 检查拿不到 run → 部署被无限期推迟
#   （日志表现为 "Deployment deferred: CI for <sha> is missing"）。
#   GitHub 直连是通的（api.github.com:443 / codeload.github.com:443 均可达），
#   所以这里显式把 .NET 的默认代理置空，强制直连。
function Invoke-DirectRest {
    param([Parameter(Mandatory = $true)][string]$Uri, [int]$TimeoutSec = 60)
    $prev = [System.Net.WebRequest]::DefaultWebProxy
    try {
        [System.Net.WebRequest]::DefaultWebProxy = $null
        Invoke-RestMethod -Uri $Uri -Headers @{ 'User-Agent' = 'shopee-auto-deploy' } -TimeoutSec $TimeoutSec -ErrorAction Stop
    } finally {
        [System.Net.WebRequest]::DefaultWebProxy = $prev
    }
}
if (-not $RepoRoot) {
    $RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
}
if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot 'shopee-analytics/deploy/desktop/runtime/.env'))) {
    throw 'Production runtime/.env missing; provide the correct -RepoRoot.'
}
$workDir = Join-Path $RepoRoot 'shopee-analytics'
# Compose mounts this exact directory at /runtime.
$runtimeDir = Join-Path $workDir 'deploy/desktop/runtime'
$logFile = Join-Path $runtimeDir 'auto-deploy.log'
$stateFile = Join-Path $runtimeDir '.last-deployed-commit'
$versionFile = Join-Path $runtimeDir '.deployed-source-version'
$deployScript = Join-Path $workDir 'deploy/deploy-analytics-windows.ps1'
$lock = $null
$tmpDir = $null
$zipPath = $null
$interactiveStarted = $false

function Write-Log([string]$Message) {
    $line = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    # ★ 日志写入绝不能让部署失败。
    #
    #   Windows 上 Add-Content 打开文件时若别人正持有该文件的句柄
    #   （例如另一个 PowerShell 正在 Get-Content 它，或上一轮进程尚未完全退出），
    #   会抛「文件正由另一进程使用，因此该进程无法访问此文件」。
    #   原来的 -ErrorAction Stop 让这个**纯记录性的动作**直接把整轮部署判成失败 ——
    #   镜像都构建完了、容器都起来了，却因为一行日志写不进去而报「部署失败」。
    #
    #   更糟的是 catch 块里也要写日志，于是第二次失败会覆盖掉最初的错误，
    #   现场只留下「文件被占用」这条误导性信息，真正的失败原因反而丢了。
    #
    #   所以：占用就重试；仍写不进去就退回控制台输出。
    #   部署的成功与否由状态文件与健康校验决定，不由日志决定。
    for ($attempt = 1; $attempt -le 5; $attempt++) {
        try {
            Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8 -ErrorAction Stop
            Write-Host $line
            return
        } catch {
            if ($attempt -lt 5) {
                Start-Sleep -Milliseconds (200 * $attempt)
            }
        }
    }
    # 重试仍失败 —— 写控制台，不抛异常。
    Write-Host $line
    Write-Host ("  (日志暂不可写，已跳过：{0})" -f $logFile)
}

function Write-CommitFile([string]$Path, [string]$Commit) {
    $temporary = "$Path.$([guid]::NewGuid().ToString('N')).tmp"
    [IO.File]::WriteAllText($temporary, $Commit, (New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $temporary -Destination $Path -Force -ErrorAction Stop
}

function Sync-Source([string]$Source, [string]$Destination) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & robocopy $Source $Destination /E /XD .git node_modules runtime /XF .env /NFL /NDL /NJH /NJS /NP /R:1 /W:1 2>&1
        $result = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    if ($null -eq $result -or $result -ge 8) {
        throw "Source copy failed (exit $result): $($output -join ' ')"
    }
}

# ★ 部署只允许由 Desktop Commander 触发。
#
#   背景：除 DC 之外还有一个外部触发源，每 5 分钟以 WIN-20260427OUT$ 账户
#   发起一次部署。它**不在本机的任何计划任务里** ——
#   Get-ScheduledTask 查不到引用 auto-deploy 的任务，TaskScheduler 的
#   Operational 日志是关闭的（读不到任何事件），也没有 WMI 永久事件订阅、
#   没有 WinRM 监听。定位不到来源，就没法从源头关掉它。
#
#   于是改为在脚本层面设闸：非 DC 调用一律拒绝、且不碰锁，
#   不会干扰正在进行的合法部署。
#
#   ★ 用**环境变量**而不是参数 —— 传新参数会让还没升级的旧脚本报
#     「找不到参数」而整个部署失败；环境变量对旧脚本是透明的，
#     升级期间新旧两版可以并存。
#
#   闸门放在取锁之前：拒绝时完全不参与部署流程。
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
if ($env:DC_DEPLOY_TRIGGER -ne 'DesktopCommander') {
    Write-Log ("Deployment refused: account=" + $env:USERNAME + " without DC_DEPLOY_TRIGGER=DesktopCommander. Only the Desktop Commander path may deploy.")
    exit 0
}

try {
    New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
    # FileShare.None serializes scheduled and manual entry points across accounts.
    try {
        $lock = [IO.File]::Open((Join-Path $runtimeDir 'auto-deploy.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    } catch [IO.IOException] {
        Write-Log 'Another deployment holds the lock. Skipping this invocation.'
        exit 0
    }
    Write-Log "Deployment started (account=$env:USERNAME, branch=$Branch)"

    $api = "https://api.github.com/repos/$repo/commits/$Branch"
    $json = Invoke-DirectRest -Uri $api -TimeoutSec 60
    $remoteCommit = [string]$json.sha
    if ($remoteCommit -notmatch '^[0-9a-f]{40}$') { throw 'GitHub did not return a valid commit SHA.' }
    Write-Log "Resolved source commit $remoteCommit"
    $lastDeployed = if (Test-Path -LiteralPath $stateFile) { [string](Get-Content -LiteralPath $stateFile -Raw) } else { '' }
    if (-not $Force -and $remoteCommit -eq $lastDeployed.Trim()) {
        Write-Log 'Already deployed. No archive download needed.'
        exit 0
    }

    # A direct push can arrive before CI is finished. Never deploy untested
    # commits: check the exact SHA, not the branch's most recent green run.
    $ciApi = "https://api.github.com/repos/$repo/actions/workflows/shopee-analytics-ci.yml/runs?head_sha=$remoteCommit&event=push&per_page=10"
    $ci = Invoke-DirectRest -Uri $ciApi -TimeoutSec 60
    $run = $ci.workflow_runs | Where-Object { $_.head_sha -eq $remoteCommit -and $_.event -eq 'push' } | Select-Object -First 1
    if (-not $run -or $run.status -ne 'completed' -or $run.conclusion -ne 'success') {
        $why = if (-not $run) { "no workflow run found for head_sha (event=push)" }
               elseif ($run.status -ne 'completed') { "run status=$($run.status)" }
               else { "run conclusion=$($run.conclusion)" }
        Write-Log "Deployment deferred: CI for $remoteCommit is missing, pending or unsuccessful ($why)."
        exit 0
    }

    $tmpDir = Join-Path ([IO.Path]::GetTempPath()) ('sa-deploy-' + [guid]::NewGuid().ToString('N'))
    $zipPath = "$tmpDir.zip"
    # Resolve first, then download that exact immutable commit.
    $zipUrl = "https://github.com/$repo/archive/$remoteCommit.zip"
    Write-Log "Downloading archive for $remoteCommit"
    try {
        Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing -TimeoutSec 300 -ErrorAction Stop
    } catch {
        Write-Log ("Archive download failed: " + $_.Exception.Message)
        if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) { throw }
        # Query an alternate DNS server without changing machine DNS settings.
        # --resolve preserves the URL hostname for TLS/SNI and certificate checks.
        $archiveHost = 'codeload.github.com'
        $addresses = @(Resolve-DnsName -Name $archiveHost -Type A -Server '119.29.29.29' -DnsOnly -ErrorAction Stop |
            Where-Object { $_.IPAddress -match '^\d{1,3}(\.\d{1,3}){3}$' } |
            Select-Object -ExpandProperty IPAddress -Unique)
        if (-not $addresses.Count) { throw 'Alternate DNS returned no archive server address.' }
        $downloaded = $false
        foreach ($address in $addresses) {
            Write-Log "Retrying archive with alternate DNS address $address"
            $previous = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            try {
                $curlOutput = & curl.exe --fail --show-error --silent --noproxy $archiveHost --connect-timeout 20 --max-time 300 --resolve "${archiveHost}:443:$address" --output $zipPath "https://$archiveHost/$repo/zip/$remoteCommit" 2>&1
                $curlCode = $LASTEXITCODE
            } finally { $ErrorActionPreference = $previous }
            if ($null -ne $curlCode -and $curlCode -eq 0) { $downloaded = $true; break }
            Write-Log ("Archive retry failed: " + ($curlOutput -join ' '))
        }
        if (-not $downloaded) { throw 'Archive download failed through alternate DNS.' }
    }
    Expand-Archive -Path $zipPath -DestinationPath $tmpDir -Force -ErrorAction Stop
    $roots = @(Get-ChildItem -LiteralPath $tmpDir -Directory -ErrorAction Stop)
    if ($roots.Count -ne 1) { throw 'Archive must contain exactly one root directory.' }
    $srcRoot = $roots[0].FullName
    foreach ($required in @('package.json', 'package-lock.json', 'shopee-analytics/deploy/deploy-analytics-windows.ps1', 'skills/shopee-gmv-max')) {
        if (-not (Test-Path -LiteralPath (Join-Path $srcRoot $required))) { throw "Archive missing required build input: $required" }
    }

    # Do not overwrite the live Compose definition with an unreviewed config.
    # Initial installation of the maintenance protocol is a supervised rollout.
    $liveCompose = Join-Path $workDir 'deploy/desktop/docker-compose.yml'
    $candidateCompose = Join-Path $srcRoot 'shopee-analytics/deploy/desktop/docker-compose.yml'
    if (Test-Path -LiteralPath $liveCompose) {
        if (-not (Test-Path -LiteralPath $candidateCompose) -or
            (Get-FileHash -LiteralPath $liveCompose).Hash -ne (Get-FileHash -LiteralPath $candidateCompose).Hash) {
            Write-Log 'Deployment deferred: Compose configuration changed; supervised maintenance required.'
            exit 0
        }
    }

    # Sync every Dockerfile COPY input. Runtime/config directories are excluded.
    Sync-Source (Join-Path $srcRoot 'shopee-analytics') $workDir
    Sync-Source (Join-Path $srcRoot 'skills/shopee-gmv-max') (Join-Path $RepoRoot 'skills/shopee-gmv-max')
    Copy-Item -LiteralPath (Join-Path $srcRoot 'package.json'), (Join-Path $srcRoot 'package-lock.json') -Destination $RepoRoot -Force -ErrorAction Stop
    Write-CommitFile $versionFile $remoteCommit
    Write-Log 'All Docker build inputs synchronized.'

    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        foreach ($candidate in @('C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin', 'C:\Program Files\Docker\Docker\resources\bin', "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin")) {
            if (Test-Path (Join-Path $candidate 'docker.exe')) { $env:PATH = "$candidate;$env:PATH"; break }
        }
    }
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker executable not found.' }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $engineOutput = & docker info 2>&1
        $engineCode = $LASTEXITCODE
    } finally { $ErrorActionPreference = $previous }

    $ranAs = $env:USERNAME
    if ($null -ne $engineCode -and $engineCode -eq 0) {
        Write-Log "Starting build and verification for $remoteCommit"
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & powershell -NoProfile -ExecutionPolicy Bypass -File $deployScript -Branch $Branch -SkipPull -SourceCommit $remoteCommit 2>&1 | ForEach-Object { Write-Log ([string]$_) }
            $code = $LASTEXITCODE
        } finally { $ErrorActionPreference = $previous }
    } else {
        Write-Log ("Docker preflight failed: " + ($engineOutput -join ' '))
        $sessionUser = (Get-CimInstance Win32_ComputerSystem -ErrorAction Stop).UserName
        if (-not $sessionUser) { throw 'Docker is unavailable and no interactive user is logged in.' }
        $fallbackTask = 'ShopeeAnalytics Deploy (Interactive)'
        # No time trigger: an immediate manual start must not also run a minute later.
        $fbAction = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $RepoRoot `
            -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$deployScript`" -Branch $Branch -SkipPull -SourceCommit $remoteCommit"
        $fbPrincipal = New-ScheduledTaskPrincipal -UserId $sessionUser -LogonType Interactive -RunLevel Highest
        $fbSettings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 25)
        $existing = Get-ScheduledTask -TaskName $fallbackTask -ErrorAction SilentlyContinue
        if ($existing -and $existing.State -eq 'Running') { throw 'An interactive deployment is already running.' }
        Register-ScheduledTask -TaskName $fallbackTask -Force -Action $fbAction -Principal $fbPrincipal -Settings $fbSettings -ErrorAction Stop | Out-Null
        $startedAfter = (Get-Date).AddSeconds(-1)
        Start-ScheduledTask -TaskName $fallbackTask -ErrorAction Stop
        $interactiveStarted = $true
        $deadline = (Get-Date).AddMinutes(26)
        $code = $null
        while ((Get-Date) -lt $deadline) {
            Start-Sleep -Seconds 5
            $fbInfo = Get-ScheduledTaskInfo -TaskName $fallbackTask -ErrorAction Stop
            $fbTask = Get-ScheduledTask -TaskName $fallbackTask -ErrorAction Stop
            if ($fbInfo.LastRunTime -ge $startedAfter -and $fbTask.State -notin @('Running', 'Queued')) {
                $code = $fbInfo.LastTaskResult
                break
            }
        }
        if ($null -eq $code) {
            # Keep the parent lock until the worker has been stopped.
            Stop-ScheduledTask -TaskName $fallbackTask -ErrorAction Stop
            throw 'Interactive deployment timed out and was stopped.'
        }
        $interactiveStarted = $false
        $ranAs = $sessionUser
    }
    if ($null -eq $code -or $code -ne 0) { throw "Deployment failed (exit $code, account=$ranAs)." }
    Write-CommitFile $stateFile $remoteCommit
    Write-Log "Deployment verified and committed: $remoteCommit (account=$ranAs)"
    exit 0
} catch {
    # Write-Log 本身已不会抛异常（写不进去就退回控制台），
    # 所以这里能安全地记录**原始**异常，不会再被二次异常覆盖。
    $failureMessage = $_.Exception.Message
    if (Test-Path -LiteralPath $runtimeDir) { Write-Log ("Deployment failed: " + $failureMessage) }
    else { Write-Error $failureMessage -ErrorAction Continue }
    exit 1
} finally {
    if ($interactiveStarted) { Stop-ScheduledTask -TaskName $fallbackTask -ErrorAction Continue }
    if ($lock) { $lock.Dispose() }
    # Only remove staging paths generated by this invocation.
    if ($tmpDir -and (Test-Path -LiteralPath $tmpDir)) { Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction Continue }
    if ($zipPath -and (Test-Path -LiteralPath $zipPath)) { Remove-Item -LiteralPath $zipPath -Force -ErrorAction Continue }
}
