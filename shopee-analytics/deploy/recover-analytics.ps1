<#
.SYNOPSIS
    Production recovery: bring the shopee-analytics stack back up using the
    images that already exist on this machine. No build, no pull, no schema.

.DESCRIPTION
    WHY THIS EXISTS (2026-12-08):
      An image build failed and the deploy script exited without restarting
      the running services, so the whole site went dark - the API container
      was gone and the site was unreachable from the internet.

      This script is the safe, single-purpose way back:
        - it NEVER builds, NEVER runs schema, NEVER touches the database;
        - it only does `compose up -d --no-build`, i.e. start the containers
          that already have images;
        - it verifies the result by asking the health endpoint.

    It is also what the deploy script falls back to when anything fails,
    so both paths behave identically.

    KEEP THIS FILE ASCII-ONLY except for the strings that must be Chinese.
    (See bootstrap-self-deploy.ps1 for why ASCII matters on cp936 machines.)

.PARAMETER RepoRoot
    Production working directory. Defaults to the usual D: path.

.PARAMETER SkipComposeRestart
    Only diagnose (engine reachable? containers running?) and change nothing.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File recover-analytics.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File recover-analytics.ps1 -SkipComposeRestart
#>
[CmdletBinding()]
param(
    [string]$RepoRoot = 'D:\电商数据分析系统\psi-inventory-feishu-auth',
    [switch]$SkipComposeRestart
)

$ErrorActionPreference = 'Continue'

function Step([string]$Title) {
    Write-Host ''
    Write-Host "=== $Title ===" -ForegroundColor Cyan
}
function Ok([string]$Message) { Write-Host "  OK  $Message" -ForegroundColor Green }
function Warn([string]$Message) { Write-Host "  !   $Message" -ForegroundColor Yellow }
function Bad([string]$Message) { Write-Host "  X   $Message" -ForegroundColor Red }

$workDir = Join-Path $RepoRoot 'shopee-analytics'
$desktopDir = Join-Path $workDir 'deploy\desktop'
$envFile = Join-Path $desktopDir 'runtime\.env'

Step '1. Locations'
if (-not (Test-Path -LiteralPath $desktopDir)) {
    Bad "not found: $desktopDir"
    Bad 'pass -RepoRoot if the project lives somewhere else'
    exit 1
}
Ok "compose dir : $desktopDir"
if (-not (Test-Path -LiteralPath $envFile)) {
    Bad "missing config: $envFile  (cannot start the services without it)"
    exit 1
}
Ok "config file : $envFile"

# ---- docker ----
$dockerCandidates = @(
    'C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin',
    'C:\Program Files\Docker\Docker\resources\bin',
    'C:\Program Files\Docker\resources\bin',
    "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin"
)
foreach ($dir in $dockerCandidates) {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue) -and (Test-Path (Join-Path $dir 'docker.exe'))) {
        $env:PATH = "$dir;$env:PATH"
    }
}
$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if (-not $dockerCmd) { Bad 'docker not found on this machine'; exit 1 }
Ok "docker      : $($dockerCmd.Source)"

Step '2. Docker engine'
# ★ 生产实测：引擎处于「半死」状态时，`docker info` 会**一直卡住不返回**
#   （等待的是那个已经挂起的引擎会话）。没有超时的话，
#   脚本看起来就像「永远停在 2. Docker engine」，人只能干等。
#   这里给每次探测设上限，超时就重试 —— 引擎常在这几十秒里自己恢复。
$engineOk = $false
$apiBroken = $false
for ($attempt = 1; $attempt -le 3; $attempt++) {
    $probeFile = Join-Path $env:TEMP ("docker-info-$PID-$attempt.txt")
    $proc = Start-Process -FilePath $dockerCmd.Source `
        -ArgumentList @('info', '--format', '{{.ServerVersion}}') `
        -NoNewWindow -PassThru -RedirectStandardOutput $probeFile -RedirectStandardError "$probeFile.err"
    if (-not $proc.WaitForExit(45000)) {
        try { $proc.Kill() } catch { }
        Write-Host ("      attempt {0}: no answer within 45s (engine not responding)" -f $attempt) -ForegroundColor Yellow
        Start-Sleep -Seconds 10
        continue
    }
    $engineOut = @()
    if (Test-Path -LiteralPath $probeFile) { $engineOut = @(Get-Content -LiteralPath $probeFile) }
    # ★★ 2026-12-08 20:50 生产实测：引擎内部损坏时，`docker info` 退出码是 **0**，
    #   但输出里是一句 `request returned 500 Internal Server Error for API route ...`。
    #   只看退出码就会打印 `OK engine` —— 假阳性，后面每一步都必然失败，
    #   却让人误以为是「镜像没了」。所以必须**校验输出内容像不像一个版本号**。
    $engineLine = if ($engineOut.Count -gt 0) { ([string]$engineOut[0]).Trim() } else { '' }
    $looksLikeVersion = $engineLine -match '^\d+\.\d+'
    $hasApiError = $engineLine -match 'Internal Server Error|request returned \d{3}|check if the server supports'
    if ($proc.ExitCode -eq 0 -and $looksLikeVersion -and -not $hasApiError) {
        $engineOk = $true
        Ok "engine      : $engineLine  (attempt $attempt)"
        break
    }
    $errText = @()
    if (Test-Path -LiteralPath "$probeFile.err") { $errText = @(Get-Content -LiteralPath "$probeFile.err") }
    $detail = if ($hasApiError) { $engineLine } else { (($errText | Select-Object -First 2) -join ' ') }
    Write-Host ("      attempt {0}: exit {1}  {2}" -f $attempt, $proc.ExitCode, $detail) -ForegroundColor Yellow
    if ($hasApiError) {
        # API 500 不会因为重试而消失 —— 引擎进程活着但内部坏了。
        Write-Host '      -> the engine answers, but every API call fails with 500.' -ForegroundColor Red
        $apiBroken = $true
        break
    }
    Start-Sleep -Seconds 10
}
if (-not $engineOk -and $apiBroken) {
    Bad 'the docker engine is running but EVERY API call returns 500.'
    Write-Host ''
    Write-Host '  This is a broken engine, not a missing image. Do these in order:' -ForegroundColor Yellow
    Write-Host ''
    Write-Host '   1) Quit and restart Docker Desktop completely:' -ForegroundColor Yellow
    Write-Host '      right-click the tray icon -> Quit Docker Desktop,' -ForegroundColor Yellow
    Write-Host '      wait for every Docker process to exit, then start it again.' -ForegroundColor Yellow
    Write-Host '      Wait until the UI says "Engine running".' -ForegroundColor Yellow
    Write-Host ''
    Write-Host '   2) If it is still 500, restart the engine service:' -ForegroundColor Yellow
    Write-Host '      Restart-Service com.docker.service -Force' -ForegroundColor Yellow
    Write-Host ''
    Write-Host '   3) If it is still 500, reset the WSL backend (very common cause):' -ForegroundColor Yellow
    Write-Host '      wsl --shutdown        then start Docker Desktop again' -ForegroundColor Yellow
    Write-Host ''
    Write-Host '   4) Last resort: Docker Desktop -> Troubleshoot -> Clean / Purge data.' -ForegroundColor Yellow
    Write-Host '      This deletes images and build cache (the pg data VOLUME is kept,' -ForegroundColor Yellow
    Write-Host '      but ask before doing it - images must then be rebuilt).' -ForegroundColor Yellow
    Write-Host ''
    Write-Host '  Check the engine directly with:  docker version' -ForegroundColor Yellow
    Write-Host '  (look at the SERVER section - a 500 there confirms this diagnosis)' -ForegroundColor Yellow
    exit 1
}
if (-not $engineOk) {
    Bad 'the docker engine is NOT reachable (three probes, 45s each).'
    Write-Host ''
    Write-Host '  What this means, and what to do:' -ForegroundColor Yellow
    Write-Host '    1) Docker Desktop is not running, or still starting.' -ForegroundColor Yellow
    Write-Host '       Log in as hitec, open Docker Desktop, wait until it says' -ForegroundColor Yellow
    Write-Host '       "Engine running", then run this script again.' -ForegroundColor Yellow
    Write-Host '    2) The engine is hung. Restart it:' -ForegroundColor Yellow
    Write-Host '       right-click the Docker tray icon -> Restart,' -ForegroundColor Yellow
    Write-Host '       or run:  Restart-Service com.docker.service' -ForegroundColor Yellow
    Write-Host '    3) Still stuck? Send me the output of:' -ForegroundColor Yellow
    Write-Host '       Get-Process | Where-Object Name -like "Docker*" | Format-Table Name,Id,CPU' -ForegroundColor Yellow
    exit 1
}

# ---- compose ----
$composeExe = $dockerCmd.Source
$composePrefix = @('compose')
$probe = & $composeExe compose version 2>&1
if ($LASTEXITCODE -ne 0) {
    $bin = Split-Path -Parent $dockerCmd.Source
    foreach ($candidate in @(
            (Join-Path $bin 'docker-compose.exe'),
            (Join-Path $bin '../cli-plugins/docker-compose.exe'),
            'C:\Users\hitec\.docker\cli-plugins\docker-compose.exe',
            'C:\Program Files\Docker\cli-plugins\docker-compose.exe')) {
        if (-not (Test-Path -LiteralPath $candidate)) { continue }
        $probe = & $candidate version 2>&1
        if ($LASTEXITCODE -eq 0) { $composeExe = $candidate; $composePrefix = @(); break }
    }
}
if ($LASTEXITCODE -ne 0) { Bad "compose unavailable: $($probe -join ' ')"; exit 1 }
Ok "compose     : $composeExe $($composePrefix -join ' ')"

Set-Location $desktopDir

function ShowContainers {
    Step '3. Current containers'
    $output = & $composeExe @composePrefix --env-file 'runtime/.env' ps 2>&1
    $output | ForEach-Object { Write-Host "      $_" }
}

ShowContainers

if ($SkipComposeRestart) {
    Step 'done (no changes made)'
    exit 0
}

Step '4. Starting the services that already have images (no build)'
# --no-build 是关键：绝不在恢复路径上触发构建。
# 只要镜像还在，这一条就能把服务拉回来。
$up = & $composeExe @composePrefix --env-file 'runtime/.env' up -d --no-build --force-recreate app oauth worker ad-group-import-worker 2>&1
$upCode = $LASTEXITCODE
$up | ForEach-Object { Write-Host "      $_" }
if ($upCode -ne 0) {
    Bad "compose up failed (exit $upCode)"
    Bad 'the images may be gone. Check:  docker images | Select-String shopee'
    exit 1
}
Ok 'containers started'

Step '5. Health check'
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
    try {
        $health = Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
        $oauth = Invoke-WebRequest -Uri 'http://127.0.0.1:3091/health' -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
        if ($health.StatusCode -eq 200 -and $oauth.StatusCode -eq 200) { $ok = $true; break }
    } catch { }
    Start-Sleep -Seconds 5
}

ShowContainers

if ($ok) {
    Step 'Recovered'
    Ok 'app (3090) and oauth (3091) both answer 200'
    Ok 'open the site and confirm; then tell the deploy job to retry'
    exit 0
}

Step 'Not recovered'
Bad 'the containers are up but the health endpoint still does not answer.'
Write-Host ''
Write-Host '  Next: read the app log for the actual error:' -ForegroundColor Yellow
Write-Host "    $composeExe $($composePrefix -join ' ') --env-file runtime/.env logs --tail 80 app" -ForegroundColor Yellow
exit 1
