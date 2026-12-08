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
    page reads it identically. (The BOM is still added - it is required when
    the file is executed directly - but it is no longer load-bearing for the
    `irm | iex` path.)

    What it does:
      1. Fetches the newest code into the production directory.
      2. Runs install-self-deploy.ps1 (OpenSSH + scheduled task + self-test).

    The repository is public, so step 1 works anonymously - no credentials.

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

$ErrorActionPreference = 'Continue'

function Step([string]$Title) {
    Write-Output ''
    Write-Host "=== $Title ===" -ForegroundColor Cyan
}
function Ok([string]$Message) { Write-Host "  OK  $Message" -ForegroundColor Green }
function Warn([string]$Message) { Write-Host "  !   $Message" -ForegroundColor Yellow }
function Fail([string]$Message) { Write-Host "  X   $Message" -ForegroundColor Red }

# ---- 1) git must be there ----
Step '0. Environment check'
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Fail 'git is not installed on this machine - install Git for Windows first'
    exit 1
}
Ok 'git found'

if (-not (Test-Path $RepoRoot)) {
    Fail "production directory not found: $RepoRoot"
    Fail 'if it lives elsewhere, pass -RepoRoot'
    exit 1
}
Ok "production directory: $RepoRoot"

# ---- 2) fetch the newest code ----
Step '1. Fetch the newest code'
Push-Location $RepoRoot
try {
    # NOTE: `cmd /c` wraps the call on purpose.
    #   Windows PowerShell 5.1 treats a native command's stderr as a
    #   terminating error when $ErrorActionPreference is 'Stop', and git
    #   writes its normal output ("From https://github.com/...") to stderr.
    #   Without the wrapper the script reports failure on success.
    # NOTE: `cmd /c` is a Windows-only shell. If it is missing, fall back to
    #   calling git directly - the wrapper exists to stop PowerShell 5.1 from
    #   treating git's stderr as a terminating error, and on a box without
    #   cmd that fallback is the only option anyway.
    # NOTE: make sure the remote actually HAS the branch we track.
    #   On a box whose "origin" points somewhere else (a mirror, a fork,
    #   another account), the branch is simply not there - and the failure
    #   shows up much later, far away from its cause, as
    #   "cannot resolve origin/<branch>".
    #   Check it up front and repair an obviously wrong URL.
    $expectedOrigin = 'https://github.com/Hitech-Global/psi-inventory.git'
    $originLine = cmd /c "git remote get-url origin 2>&1"
    $currentOrigin = ''
    if ($LASTEXITCODE -eq 0 -and $originLine) {
        $currentOrigin = ((($originLine | Select-Object -First 1) -split '\s+') | Where-Object { $_ })[0]
    }
    $probe = cmd /c "git ls-remote origin refs/heads/$Branch 2>&1"
    $probeFirst = ($probe | Select-Object -First 1)
    if (-not ($probeFirst -match '^[0-9a-f]{40}')) {
        if ($currentOrigin -and ($currentOrigin -ne $expectedOrigin)) {
            Warn "origin points to $currentOrigin - and that remote does not have this branch."
            Warn "switching it to $expectedOrigin"
            cmd /c "git remote set-url origin $expectedOrigin 2>&1" | Out-Null
            $probe = cmd /c "git ls-remote origin refs/heads/$Branch 2>&1"
            $probeFirst = ($probe | Select-Object -First 1)
        }
        if (-not ($probeFirst -match '^[0-9a-f]{40}')) {
            Fail "the remote does not have refs/heads/$Branch (origin = $currentOrigin)"
            Write-Output ($probe | Out-String)
            Fail "fix it with: git remote set-url origin $expectedOrigin"
            Pop-Location
            exit 1
        }
    }
    Ok "remote has the branch (origin = $currentOrigin)"

    # NOTE: fetch with an EXPLICIT refspec, not `git fetch origin --prune`.
    #   The production clone is a SINGLE-BRANCH clone: its local refspec only
    #   tracks main, so `origin/<the branch we track>` does not exist locally.
    #   `fetch --prune` does not create that reference.
    #   An explicit refspec creates it, whatever the clone looks like.
    $fetchOutput = if (Get-Command cmd -ErrorAction SilentlyContinue) {
        cmd /c "git fetch origin +refs/heads/$Branch`:refs/remotes/origin/$Branch 2>&1"
    } else {
        git fetch origin "+refs/heads/$Branch`:refs/remotes/origin/$Branch" 2>&1
    }
    $fetchCode = $LASTEXITCODE
    if ($fetchCode -ne 0) {
        Fail "git fetch failed (exit code $fetchCode)"
        Write-Output ($fetchOutput | Out-String)
        Pop-Location
        exit 1
    }
    Ok 'fetch done'

    # NOTE: ask before overwriting tracked local changes.
    #   A bare `reset --hard` would silently discard them, and the
    #   production directory is exactly where someone might have left
    #   something. Untracked files (`??`) are left alone.
    $statusOutput = if (Get-Command cmd -ErrorAction SilentlyContinue) {
        cmd /c "git status --porcelain" 2>&1
    } else {
        git status --porcelain 2>&1
    }
    $dirty = $statusOutput | Where-Object { $_ -notmatch '^\?\?' }
    if ($dirty) {
        Warn 'the worktree has local changes to tracked files:'
        $dirty | Select-Object -First 10 | ForEach-Object { Write-Output "      $_" }
        Warn 'these will be overwritten by reset --hard.'
        $answer = Read-Host '  continue anyway? type yes to proceed, anything else to cancel'
        if ($answer -ne 'yes') {
            Fail 'cancelled - nothing was changed'
            Pop-Location
            exit 1
        }
        Warn 'continuing as requested'
    }

    # NOTE: `git checkout -B <branch> origin/<branch>` before the reset.
    #   A plain `git checkout <branch>` relies on DWIM guessing from the
    #   remote-tracking refs, and on a single-branch clone it fails with
    #   "pathspec did not match any file(s) known to git" (reproduced).
    #   -B creates or resets the local branch from origin/<branch> directly.
    #   Doing the checkout FIRST also matters: resetting before switching
    #   would move whatever branch happens to be checked out (main).
    $checkoutOutput = if (Get-Command cmd -ErrorAction SilentlyContinue) {
        cmd /c "git checkout -B $Branch origin/$Branch 2>&1"
    } else {
        git checkout -B $Branch "origin/$Branch" 2>&1
    }
    $checkoutCode = $LASTEXITCODE
    if ($checkoutCode -ne 0) {
        Fail "git checkout -B $Branch origin/$Branch failed (exit code $checkoutCode)"
        Write-Output ($checkoutOutput | Out-String)
        Pop-Location
        exit 1
    }

    # NOTE: `git reset --hard` (not `git pull`).
    #   pull refuses to run when the worktree has local changes, it needs a
    #   merge, and it fails outright on a shallow clone.
    #   What we want is the worktree aligned exactly on the remote commit.
    $resetOutput = if (Get-Command cmd -ErrorAction SilentlyContinue) {
        cmd /c "git reset --hard origin/$Branch 2>&1"
    } else {
        git reset --hard origin/$Branch 2>&1
    }
    $resetCode = $LASTEXITCODE
    if ($resetCode -ne 0) {
        Fail "git reset --hard origin/$Branch failed (exit code $resetCode)"
        Write-Output ($resetOutput | Out-String)
        Pop-Location
        exit 1
    }
    $revParse = if (Get-Command cmd -ErrorAction SilentlyContinue) {
        cmd /c "git rev-parse --short HEAD"
    } else {
        git rev-parse --short HEAD
    }
    $now = ($revParse | Select-Object -First 1).Trim()
    Ok "switched to origin/$Branch ($now)"
} finally {
    Pop-Location
}

$installScript = Join-Path $RepoRoot 'shopee-analytics\deploy\install-self-deploy.ps1'
if (-not (Test-Path $installScript)) {
    Fail "install script still missing after the fetch: $installScript"
    exit 1
}
Ok 'install script found'

# ---- make sure the script we are about to run has a UTF-8 BOM ----
# NOTE: why this is done at run time rather than committed:
#   THIS file deliberately has NO BOM.
#     `irm <url> | iex` turns a leading BOM into three '?' characters
#     (the ANSI code page cannot represent it), and the block comment
#     that follows no longer starts at the beginning of a line - so the
#     parser treats the whole file as code and reports a wall of
#     "unexpected token" errors.
#     Measured: with the BOM the parse produced 14 errors, without it 0.
#   But install-self-deploy.ps1 IS executed as a FILE
#     (`powershell -File ...`), and PowerShell 5.1 reads a BOM-less file
#     with the ANSI code page - which mangles its Chinese comments and
#     can break the statement structure.
#   -> So: this file ships without a BOM, and puts one on the other
#      script right before running it.
$installBytes = [System.IO.File]::ReadAllBytes($installScript)
$installHasBom = ($installBytes.Length -ge 3 -and
    $installBytes[0] -eq 0xEF -and $installBytes[1] -eq 0xBB -and $installBytes[2] -eq 0xBF)
if (-not $installHasBom) {
    $patched = New-Object byte[] ($installBytes.Length + 3)
    $patched[0] = 0xEF; $patched[1] = 0xBB; $patched[2] = 0xBF
    [Array]::Copy($installBytes, 0, $patched, 3, $installBytes.Length)
    [System.IO.File]::WriteAllBytes($installScript, $patched)
    Ok 'added the UTF-8 BOM the install script needs'
} else {
    Ok 'install script already carries a UTF-8 BOM'
}

if ($SkipInstall) {
    Step 'done (install skipped)'
    Ok "run it with: powershell -ExecutionPolicy Bypass -File `"$installScript`""
    exit 0
}

# ---- 3) install the self-deploy setup ----
Step '2. Install self-deploy (OpenSSH + scheduled task)'
Write-Output '  This installs OpenSSH Server, registers the scheduled task,'
Write-Output '  and runs one self-test (which does perform a deployment).'
Write-Output ''
& powershell -NoProfile -ExecutionPolicy Bypass -File $installScript -Branch $Branch
$installCode = $LASTEXITCODE

Step 'Result'
if ($installCode -eq 0) {
    Ok 'install finished'
    Write-Output ''
    Write-Host 'From now on: push from the dev machine and the production box' -ForegroundColor Cyan
    Write-Output 'deploys itself within 5 minutes - no remote channel needed.'
    Write-Output 'To deploy right now:'
    Write-Output "     powershell -ExecutionPolicy Bypass -File `"$installScript`" -NoSsh -NoTask"
    Write-Output "     (or run the self-deploy hook directly: deploy-on-push.ps1 -Force)"
} else {
    Warn "the install script returned exit code $installCode - read the output above"
    Write-Output 'To check whether the scheduled task got registered:'
    Write-Output "   Get-ScheduledTask -TaskName 'ShopeeAnalytics AutoDeploy'"
    Write-Output 'To read the deployment log:'
    Write-Output "     Get-Content '$RepoRoot\runtime\auto-deploy.log' -Tail 50"
}
exit $installCode
