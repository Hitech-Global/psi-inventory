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
$engineOut = & docker info --format '{{.ServerVersion}}' 2>&1
if ($LASTEXITCODE -ne 0) {
    Bad 'the docker engine is NOT reachable:'
    $engineOut | Select-Object -First 5 | ForEach-Object { Write-Host "      $_" }
    Bad 'Docker Desktop is a per-user desktop app - make sure it is running'
    Bad 'while logged in as this user, then run this script again.'
    exit 1
}
Ok "engine      : $($engineOut | Select-Object -First 1)"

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
