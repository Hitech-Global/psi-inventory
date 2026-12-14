<#
.SYNOPSIS
    Turn the deployment directory into a git worktree so deployments fetch incrementally.

.DESCRIPTION
    为什么要做这一步
    ----------------
    归档部署每次都要从 codeload.github.com 拉整个仓库快照（实测 4.66 MB，
    跨境链路上只有 30–50 KB/s，单这一步就要 160 秒）。

    把部署目录本身变成 git 工作树之后，日常部署只需要 fetch 目标分支的
    最新提交，增量通常只有几 KB，实测 1–2 秒。

    ★ 这个脚本是**一次性**的引导动作，不是常规部署的一部分。
      常规部署由 auto-deploy.ps1 完成，它在没有 .git 时会自动退回归档路径。

    ★ 引导过程会下载一份完整快照（约 15 MB，跨境约 9 分钟），
      这是把「每次 160 秒」换成「一次 9 分钟 + 以后每次 1–2 秒」。

.PARAMETER Branch
    要跟踪的分支。

.PARAMETER RepoRoot
    部署目录（仓库根）。必须包含 shopee-analytics/deploy/desktop/runtime/.env。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File bootstrap-git-source.ps1 `
        -RepoRoot 'D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027'
#>
[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z0-9_./-]+$')]
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    [string]$RepoRoot = '',
    [string]$Repo = 'Hitech-Global/psi-inventory'
)

$ErrorActionPreference = 'Stop'

if (-not $RepoRoot) {
    $RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
}
$runtimeDir = Join-Path $RepoRoot 'shopee-analytics/deploy/desktop/runtime'
if (-not (Test-Path -LiteralPath (Join-Path $runtimeDir '.env'))) {
    throw 'Production runtime/.env missing; provide the correct -RepoRoot.'
}
$logFile = Join-Path $runtimeDir 'bootstrap-git-source.log'
# 生产机的系统 DNS 把 github.com 解析到连不通的节点，
# git fetch 因此一直连不上 —— 可达地址的解析逻辑放在同目录的 helper 里。
$dnsHelper = Join-Path $PSScriptRoot 'github-dns.ps1'
if (Test-Path -LiteralPath $dnsHelper) { . $dnsHelper }
$githubIpCache = Join-Path $runtimeDir 'github-ips.txt'

function Write-Log([string]$Message) {
    $line = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    for ($attempt = 1; $attempt -le 5; $attempt++) {
        try {
            Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8 -ErrorAction Stop
            Write-Host $line
            return
        } catch {
            if ($attempt -lt 5) { Start-Sleep -Milliseconds (200 * $attempt) }
        }
    }
    Write-Host $line
}

function Invoke-Git {
    param([Parameter(Mandatory = $true)][string[]]$Arguments, [switch]$ResolveGithub)
    # 直连 + HTTP/1.1 + 放宽低速判定：理由同 auto-deploy.ps1 里的说明。
    # postBuffer/maxRequests=1：让 git 把 pack 尽量一次发出去，减少长连接被中间设备重置的概率。
    $gitArguments = @(
        '-c', 'safe.directory=*',
        '-c', 'http.proxy=',
        '-c', 'https.proxy=',
        '-c', 'http.version=HTTP/1.1',
        '-c', 'http.lowSpeedLimit=1',
        '-c', 'http.lowSpeedTime=1800',
        '-c', 'http.postBuffer=524288000',
        '-c', 'http.maxRequests=1'
    ) + $Arguments
    # ★ 联网的 git 操作要指定可达的 github.com 地址。
    #   生产机的系统 DNS 把 github.com 解析到 20.205.243.166，
    #   那个地址 12 秒都握不上手（而 api/codeload 一直可达）。
    #   实测改用备用 DNS 的 20.247.166.64 后，同一条 fetch 107 秒就成功了。
    if ($ResolveGithub) {
        $override = Get-GitHubResolveOverrides -CachePath $githubIpCache
        if ($override) {
            $gitArguments = @('-c', "http.curloptResolve=$override") + $gitArguments
        }
    }
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & git @gitArguments 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    $lines = @($output | ForEach-Object { [string]$_ })
    return [pscustomobject]@{ Code = $code; Output = $lines; Text = ($lines -join "`n") }
}

# ★ 首次引导必须能扛住跨境链路的连接重置。
#   归档下载（4.66 MB 的 zip）实测能通，但 git pack 走的是
#   POST + chunked transfer，中间设备更容易把它掐掉 ——
#   实测一次 fetch 跑了 27 秒就收到 "Recv failure: Connection was reset"。
#   git 没有断点续传，失败只能从头再来，所以这里靠重试堆成功率。
function Invoke-GitChecked {
    param(
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [string]$What,
        [int]$Attempts = 3,
        [switch]$ResolveGithub
    )
    for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
        $result = Invoke-Git -Arguments $Arguments -ResolveGithub:$ResolveGithub
        if ($result.Code -eq 0) { return $result }
        if ($attempt -lt $Attempts) {
            $detail = ($result.Text -replace '\s+', ' ').Trim()
            Write-Log ("git $What attempt {0}/{1} failed: {2}" -f $attempt, $Attempts, $detail)
            # 退避：连接被重置常常是链路瞬时拥塞，隔开一点再试成功率更高。
            Start-Sleep -Seconds (10 * $attempt)
        } else {
            throw ("git $What failed (exit $($result.Code)): " + ($result.Text -replace '\s+', ' ').Trim())
        }
    }
    throw ("git $What failed")
}

try {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'git executable not found.' }
    Write-Log "Bootstrapping the git source in $RepoRoot (branch $Branch)."

    $gitDir = Join-Path $RepoRoot '.git'
    if (-not (Test-Path -LiteralPath $gitDir)) {
        Write-Log 'Initializing a git repository in the deployment directory.'
        Invoke-GitChecked -Arguments @('-C', $RepoRoot, 'init') -What 'init' | Out-Null
    }

    $remotes = Invoke-Git -Arguments @('-C', $RepoRoot, 'remote')
    if ($remotes.Text -match '(?m)^\s*origin\s*$') {
        Write-Log 'Updating the existing origin remote.'
        Invoke-GitChecked -Arguments @('-C', $RepoRoot, 'remote', 'set-url', 'origin', "https://github.com/$Repo.git") -What 'remote set-url' | Out-Null
    } else {
        Write-Log "Adding the origin remote ($Repo)."
        Invoke-GitChecked -Arguments @('-C', $RepoRoot, 'remote', 'add', 'origin', "https://github.com/$Repo.git") -What 'remote add' | Out-Null
    }

    # ★ 先记下 live 的 compose 指纹。
    #   checkout 会覆盖 deploy/desktop/docker-compose.yml，
    #   如果生产机上这份被改过而与远程不一致，就必须把它保留下来，
    #   否则 auto-deploy 的「compose 变更需人工介入」保护会永远拦住部署。
    $liveCompose = Join-Path $RepoRoot 'shopee-analytics/deploy/desktop/docker-compose.yml'
    $liveComposeBackup = $null
    $liveComposeSha = ''
    if (Test-Path -LiteralPath $liveCompose) {
        $liveComposeSha = (Invoke-GitChecked -Arguments @('-C', $RepoRoot, 'hash-object', '--', $liveCompose) -What 'hash-object').Text.Trim()
        $liveComposeBackup = Join-Path ([IO.Path]::GetTempPath()) ("compose-" + [guid]::NewGuid().ToString('N') + '.yml')
        Copy-Item -LiteralPath $liveCompose -Destination $liveComposeBackup -Force -ErrorAction Stop
    }

    Write-Log 'Fetching the target branch (first run downloads the full snapshot, expect several minutes).'
    $startedAt = Get-Date
    # 首次 fetch 要传整份快照，跨境链路容易掉线 —— 给足重试次数。
    Invoke-GitChecked -Arguments @(
        '-C', $RepoRoot,
        'fetch', '--depth=1', '--no-tags', '--force', 'origin',
        "+refs/heads/${Branch}:refs/remotes/origin/${Branch}"
    ) -What 'fetch' -Attempts 8 -ResolveGithub | Out-Null
    $elapsed = [int]((Get-Date) - $startedAt).TotalSeconds
    Write-Log "Fetch finished in $elapsed seconds."

    $commit = (Invoke-GitChecked -Arguments @('-C', $RepoRoot, 'rev-parse', "refs/remotes/origin/${Branch}") -What 'rev-parse').Text.Trim()
    if ($commit -notmatch '^[0-9a-f]{40}$') { throw "Fetched an invalid commit SHA: $commit" }

    Invoke-GitChecked -Arguments @('-C', $RepoRoot, 'checkout', '--force', '--detach', "refs/remotes/origin/${Branch}") -What 'checkout' | Out-Null

    # compose 被覆盖了就还原生产机上的版本，并说明原因。
    if ($liveComposeBackup) {
        $afterSha = (Invoke-Git -Arguments @('-C', $RepoRoot, 'hash-object', '--', $liveCompose)).Text.Trim()
        if ($afterSha -ne $liveComposeSha) {
            Copy-Item -LiteralPath $liveComposeBackup -Destination $liveCompose -Force -ErrorAction Stop
            Write-Log 'The live Compose file differed from the remote revision; the live copy was restored and left untouched.'
            Write-Log 'auto-deploy will keep deferring until this difference is resolved by hand.'
        } else {
            Write-Log 'The live Compose file matches the remote revision.'
        }
        Remove-Item -LiteralPath $liveComposeBackup -Force -ErrorAction Continue
    }

    foreach ($required in @('package.json', 'package-lock.json', 'shopee-analytics/deploy/deploy-analytics-windows.ps1', 'skills/shopee-gmv-max')) {
        if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot $required))) {
            throw "Checked-out revision missing required build input: $required"
        }
    }

    Write-Log "Git source is ready at commit $commit. Future deployments fetch incrementally."
    exit 0
} catch {
    $failureMessage = $_.Exception.Message
    Write-Log ("Bootstrap failed: " + $failureMessage)
    exit 1
}
