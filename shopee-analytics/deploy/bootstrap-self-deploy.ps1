<#
.SYNOPSIS
    Bootstrap for the production self-deploy setup.

.DESCRIPTION
    WHY THE COMMENTS HERE ARE IN ENGLISH:
    The one-line install command pipes this script through `iex`:
        irm <url> | iex
    On Windows PowerShell 5.1 that path silently breaks on non-ASCII text:

      1. `irm` downloads bytes and decodes them to a string, and a leading
         UTF-8 BOM is CONSUMED during that decode - the BOM is gone.
      2. `iex` then parses that string, and PowerShell 5.1 re-encodes it
         using the current ANSI code page (cp936 on Chinese Windows).
      3. UTF-8 Chinese bytes read as cp936 produce mojibake, and some byte
         combinations break the statement structure, so the parser reports
         "unexpected token" rather than a syntax error.

    Keeping the prose ASCII removes that whole class of failure: every code
    page reads it identically.

    WHAT IT DOES (2026-12-08 redesign):
      1. Downloads the branch archive (zip) from GitHub - anonymous, no
         credentials, and completely independent of the machine's git state.
      2. Runs install-self-deploy.ps1 from that fresh copy.

    WHY NOT GIT ANY MORE:
    The whole chain used to fetch code with `git fetch` + `git reset --hard`
    on the production box. Every failure of 2026-12-08 was in that layer:
    single-branch clone without the remote-tracking ref, unknown origin URL,
    "dubious ownership", refs pruned by --prune, and a `$null` inside a
    double-quoted string being expanded by PowerShell.
    Fixing the fetcher required fetching the fix - a deadlock.
    The archive path has none of those failure modes.

.EXAMPLE
    irm https://raw.githubusercontent.com/Hitech-Global/psi-inventory/<sha>/shopee-analytics/deploy/bootstrap-self-deploy.ps1 | iex

.EXAMPLE
    $u = 'https://raw.githubusercontent.com/Hitech-Global/psi-inventory/<sha>/shopee-analytics/deploy/bootstrap-self-deploy.ps1'
    irm $u -OutFile "$env:TEMP\bs.ps1"
    & "$env:TEMP\bs.ps1"
#>
[CmdletBinding()]
param(
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    [string]$Repo = 'Hitech-Global/psi-inventory',
    # The production path contains Chinese characters, so this file cannot
    #   simply spell it out: the whole file is kept ASCII so that the
    #   `irm | iex` path cannot mis-decode it on a cp936 machine.
    #
    #   The path is assembled from char codes instead.
    #   PowerShell does NOT understand C-style \uXXXX escapes - neither in
    #     single quotes nor in double quotes. The portable way to write a
    #     character by code point is [char]0xNNNN, which every version
    #     (3.0 through 7.x) understands.
    [string]$RepoRoot = ('D:\' +
        [char]0x7535 + [char]0x5546 + [char]0x6570 + [char]0x636E +
        [char]0x5206 + [char]0x6790 + [char]0x7CFB + [char]0x7EDF +
        '\psi-inventory-feishu-auth'),
    [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'

function Step([string]$Title) {
    Write-Output ''
    Write-Host "=== $Title ===" -ForegroundColor Cyan
}
function Ok([string]$Message) { Write-Host "  OK  $Message" -ForegroundColor Green }
function Warn([string]$Message) { Write-Host "  !   $Message" -ForegroundColor Yellow }
function Fail([string]$Message) { Write-Host "  X   $Message" -ForegroundColor Red }

# Verify elevation before downloading or modifying the installed scripts.
if (-not $SkipInstall) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principalCheck = New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $principalCheck.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        Fail 'Administrator privileges are required. Open PowerShell with Run as administrator.'
        exit 1
    }
}

# ---- 1) download the branch archive ----
Step '1. Download the newest code (archive, not git)'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$tmpDir = Join-Path $env:TEMP "sa-bootstrap-$stamp"
$zipPath = "$tmpDir.zip"
$zipUrl = "https://github.com/$Repo/archive/refs/heads/$Branch.zip"

try {
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing -TimeoutSec 300
    Ok "downloaded $zipUrl"
}
catch {
    Warn "download failed: $($_.Exception.Message)"
    try {
        # Keep HTTPS certificate verification while bypassing broken local DNS.
        $commit = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/commits/$Branch" -Headers @{ 'User-Agent' = 'shopee-bootstrap' } -TimeoutSec 60 -ErrorAction Stop
        if ([string]$commit.sha -notmatch '^[0-9a-f]{40}$') { throw 'Invalid source commit.' }
        $archiveHost = 'codeload.github.com'
        $addresses = @(Resolve-DnsName -Name $archiveHost -Type A -Server '119.29.29.29' -DnsOnly -ErrorAction Stop |
            Where-Object { $_.IPAddress -match '^\d{1,3}(\.\d{1,3}){3}$' } |
            Select-Object -ExpandProperty IPAddress -Unique)
        $downloaded = $false
        foreach ($address in $addresses) {
            $previous = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            try {
                & curl.exe --fail --show-error --silent --noproxy $archiveHost --connect-timeout 20 --max-time 300 --resolve "${archiveHost}:443:$address" --output $zipPath "https://$archiveHost/$Repo/zip/$($commit.sha)"
                $curlCode = $LASTEXITCODE
            } finally { $ErrorActionPreference = $previous }
            if ($null -ne $curlCode -and $curlCode -eq 0) { $downloaded = $true; break }
        }
        if (-not $downloaded) { throw 'Archive download failed through alternate DNS.' }
        Ok "downloaded immutable archive $($commit.sha)"
    } catch {
        Fail "download failed: $($_.Exception.Message)"
        exit 1
    }
}

try {
    Expand-Archive -Path $zipPath -DestinationPath $tmpDir -Force
}
catch {
    Fail "extract failed: $($_.Exception.Message)"
    exit 1
}

$srcRoot = $null
try {
    $srcRoot = (Get-ChildItem -Path $tmpDir -Directory -ErrorAction Stop | Select-Object -First 1).FullName
}
catch {
    Fail "no directory inside the archive: $($_.Exception.Message)"
    exit 1
}
Ok "extracted to $srcRoot"

$installScript = Join-Path $srcRoot 'shopee-analytics\deploy\install-self-deploy.ps1'
if (-not (Test-Path $installScript)) {
    Fail "install script not found in the archive: $installScript"
    exit 1
}
Ok 'install script found (fresh copy from the archive)'

if (-not (Test-Path $RepoRoot)) {
    Fail "production directory not found: $RepoRoot"
    Fail 'if it lives elsewhere, pass -RepoRoot'
    exit 1
}
Ok "production directory: $RepoRoot"

if ($SkipInstall) {
    Step 'done (install skipped)'
    Ok "run it with: powershell -ExecutionPolicy Bypass -File `"$installScript`" -SourceRoot `"$srcRoot`""
    exit 0
}

# ---- 2) install ----
Step '2. Install self-deploy (OpenSSH + scheduled task)'
Write-Output '  This registers a scheduled task that downloads the newest'
Write-Output '  archive every cycle and deploys it - no git involved.'
Write-Output ''
& powershell -NoProfile -ExecutionPolicy Bypass -File $installScript -Branch $Branch -SourceRoot $srcRoot -RepoRoot $RepoRoot
$installCode = $LASTEXITCODE

Step 'Result'
if ($installCode -eq 0) {
    Ok 'install finished'
    Write-Output ''
    Write-Host 'From now on: push from the dev machine and the production box' -ForegroundColor Cyan
    Write-Output 'deploys itself within 5 minutes - no remote channel needed.'
    Write-Output 'To deploy right now:'
    Write-Output "     powershell -ExecutionPolicy Bypass -File `"$RepoRoot\shopee-analytics\deploy\auto-deploy.ps1`" -Force"
}
else {
    Warn "the install script returned exit code $installCode - read the output above"
    Write-Output 'To check whether the scheduled task got registered:'
    Write-Output "   Get-ScheduledTask -TaskName 'ShopeeAnalytics AutoDeploy'"
    Write-Output 'To read the deployment log:'
    Write-Output "   Get-Content '$RepoRoot\shopee-analytics\deploy\desktop\runtime\auto-deploy.log' -Tail 50"
    Write-Output 'NOTE: registering the task needs an ADMIN PowerShell.'
}
exit $installCode
