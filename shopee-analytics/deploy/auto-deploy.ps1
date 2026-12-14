<#
.SYNOPSIS
    Resolve a commit, materialize its source, and deploy under a shared lock.
#>
[CmdletBinding()]
param(
    [switch]$Force,
    [ValidatePattern('^[A-Za-z0-9_./-]+$')]
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    [string]$RepoRoot = '',
    # ★ auto  = 有 .git 就走增量取码，没有就退回归档下载（首次引导前的状态）
    #   git   = 强制增量取码，没有 .git 直接失败
    #   archive = 强制走归档下载（保底路径，跨境慢但不需要 git）
    [ValidateSet('auto', 'git', 'archive')]
    [string]$SourceMode = 'auto'
)

$ErrorActionPreference = 'Stop'
$repo = 'Hitech-Global/psi-inventory'

# ★ 生产机的系统代理指向 Clash Verge（127.0.0.1:7890）。Clash 没在跑时，
#   所有走系统代理的 HTTPS 请求都会失败 → CI 检查拿不到 run → 部署被无限期推迟
#   （日志表现为 "Deployment deferred: CI for <sha> is missing"）。
#   GitHub 直连是通的（api.github.com:443 / codeload.github.com:443 均可达），
#   所以这里显式把 .NET 的默认代理置空，强制直连。
#
# ★ 这里必须 catch 住网络异常并返回 $null，**不能**让它冒泡。
#   原因（2026-12-13 实测）：生产机的 DNS 走路由器，偶尔解析不了
#   api.github.com（今天 4 次 "未能解析此远程名称: 'api.github.com'"）。
#   之前这里只有 try/finally、**没有 catch** → Invoke-RestMethod 的异常
#   直接冒泡终止整个部署脚本，调用方那三轮解析重试**根本没机会跑** ——
#   形同虚设。现在网络失败只算「这一轮没拿到数据」，由调用方重试。
#
# ★★ ETag 条件请求（2026-12-14 加）—— 让「每分钟轮询」不撞限流
#   未认证的 GitHub API 是 **60 次/小时/IP**。计划任务改成每分钟一轮后，
#   光查分支 tip 就要 60 次/小时，再加 CI 查询必然超限（超了会拿到 403，
#   部署就会被无限期推迟）。
#   实测（生产机）：带 If-None-Match 请求同一个 URL，内容没变时返回 **304**，
#   而 **304 不消耗限流额度**（前后 remaining 只差了一次 rate_limit 查询本身）。
#   ⇒ 这里把 ETag + 响应体缓存到 runtime 下，内容没变就复用缓存，
#     每分钟的轮询几乎不花额度；只有真的变了（拿到 200）才计一次。
function Get-ApiCache {
    if (-not (Test-Path -LiteralPath $apiCacheFile)) { return $null }
    try {
        return Get-Content -LiteralPath $apiCacheFile -Raw | ConvertFrom-Json
    } catch {
        return $null
    }
}

function Save-ApiCache($cache) {
    try {
        # ★ 深度给 10：即使有意外嵌套也不会被截断成无效 JSON。
        #   （Depth 6 时 GitHub 的 commit 响应（含 files[].patch）会被截断，
        #     实测写出过语法无效的 JSON。）
        $json = $cache | ConvertTo-Json -Depth 10 -Compress
        # ★ 必须 UTF8 **无 BOM**：PS 5.1 的 -Encoding UTF8 会写 BOM，
        #   后续 ConvertFrom-Json 读它会报错。
        [IO.File]::WriteAllText($apiCacheFile, $json, (New-Object System.Text.UTF8Encoding($false)))
    } catch {
        # 缓存写不进去不影响部署 —— 只是下次多花一次额度。
    }
}

function Invoke-DirectRest {
    param(
        [Parameter(Mandatory = $true)][string]$Uri,
        [int]$TimeoutSec = 60,
        # 给了这个键就走 ETag 条件请求；响应没变时复用缓存内容。
        [string]$CacheKey = ''
    )
    $prev = [System.Net.WebRequest]::DefaultWebProxy
    try {
        [System.Net.WebRequest]::DefaultWebProxy = $null
        $headers = @{ 'User-Agent' = 'shopee-auto-deploy' }
        # ★ 带 token 的话，未认证的 60 次/小时限流就绕开了 ——
        #   带 token 是 5000 次/小时。
        #   ★ 为什么需要：生产机与开发机往往共用同一个公网出口 IP，
        #   一次开发性的密集查询（比如连续查 CI 状态）就会把额度耗光，
        #   于是**生产机的部署**跟着一起 403 —— 部署被无限期推迟，
        #   而且报错是「网络失败」，跟真网络故障分不开。
        # ★ token 不写死在脚本里：从环境变量 GITHUB_TOKEN 或
        #   runtime/github-token.txt 读，都没有就照旧走未认证。
        $token = $env:GITHUB_TOKEN
        if (-not $token) {
            $tokenFile = Join-Path (Split-Path -Parent $PSScriptRoot) 'deploy\desktop\runtime\github-token.txt'
            if (Test-Path $tokenFile) {
                try { $token = ([IO.File]::ReadAllText($tokenFile)).Trim() } catch { $token = '' }
            }
        }
        if ($token) { $headers['Authorization'] = 'Bearer ' + $token }
        $cache = $null
        if ($CacheKey) { $cache = Get-ApiCache }

        $etag = ''
        if ($CacheKey -and $cache -and $cache.PSObject.Properties.Name -contains $CacheKey) {
            $entry = $cache.$CacheKey
            if ($entry -and $entry.etag) { $etag = [string]$entry.etag; $headers['If-None-Match'] = $etag }
        }

        $response = $null
        $notModified = $false
        try {
            $response = Invoke-WebRequest -Uri $Uri -Headers $headers -UseBasicParsing -TimeoutSec $TimeoutSec -ErrorAction Stop
        } catch [System.Net.WebException] {
            # 304 在 PS 5.1 里表现为 WebException，不是正常响应。
            $status = 0
            if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
            if ($status -eq 304) { $notModified = $true } else { throw }
        }

        if ($notModified) {
            if ($CacheKey -and $cache -and $cache.PSObject.Properties.Name -contains $CacheKey) {
                # ★ 直接返回缓存里的对象，**不能再 ConvertFrom-Json**。
                #   缓存文件读出来时已经 ConvertFrom-Json 过了，body 本身
                #   就是 PSCustomObject；再解析一次会报「无效的 JSON 基元」。
                #   这个 bug 只在**真的拿到 304** 时才暴露 —— 而 1 分钟轮询
                #   恰好每分钟都会走到这里（2026-12-14 生产实测踩到）。
                #   后果不轻：每轮失败重试 3 次 = 180 次/小时 API 调用，
                #   必然撞上 60 次/小时的未认证限流。
                return $cache.$CacheKey.body
            }
            # 没有可复用的缓存（缓存被清了）—— 当作没拿到数据，让调用方重试。
            return $null
        }

        $body = $response.Content | ConvertFrom-Json
        if ($CacheKey) {
            # ★ 每次都**重建**缓存对象，而不是往旧对象上加键再删旧键。
            #   · 重建 ⇒ 天然不会累积
            #   · 不需要任何「删除成员」操作 ——
            #     PowerShell 里删 PSCustomObject 成员的写法太容易踩坑：
            #       `$cache | PSObject.Properties.Remove($x)` → 管道让它变成命令名，报「识别为 cmdlet 名称不正确」
            #       `$cache.PSObject.Properties.Remove($x)` → 生产机 PS 5.1 上重载解析成另一个参数名，报「名为 'name' 的参数无效」
            #     两者都会让整个部署被误判成网络失败、连重试三轮（2026-12-14 CI 与生产机同时挂在这行）。
            #     重建只用 Add-Member，已在生产机 PS 5.1 上实测可靠。
            #   · 只保留 commits 与**当前**这个 SHA 的 CI 结论 —— 旧 SHA 的结论没有意义。
            $newCache = [pscustomobject]@{}
            if ($cache) {
                # ★ 不用三元运算符 `? :` —— 那是 **PowerShell 7+** 的语法，
                #   生产机是 PowerShell 5.1，会直接报语法错误。
                $keepCiKey = ''
                if ($CacheKey.StartsWith('ci-')) { $keepCiKey = $CacheKey }
                foreach ($existing in @($cache.PSObject.Properties.Name)) {
                    if ($existing -eq 'commits' -or ($keepCiKey -and $existing -eq $keepCiKey)) {
                        $newCache | Add-Member -NotePropertyName $existing -NotePropertyValue $cache.$existing -Force
                    }
                }
            }
            $cache = $newCache
            $newEtag = ''
            # ★ 用 Select-Object -First 1：PS 的 WebHeaderCollection 索引访问
            #   在某些情况下会返回**数组**，直接 [string] 转换会得到
            #   "System.String[]" 之类的东西，带 If-None-Match 发出去就匹配不上
            #   ⇒ 永远拿不到 304 ⇒ 每轮都 200 ⇒ 撞限流。
            if ($response.Headers['ETag']) {
                $newEtag = [string](@($response.Headers['ETag'])[0])
            }
            # ★★ 缓存**只存精简后的字段**，不存整个响应体。
            #   原因（2026-12-14 生产实测踩到）：GitHub 的 commit 响应里带着
            #   `files[].patch`（该提交改动的**完整 diff**，动辄几万字符），
            #   嵌套又深。整份存下来 ConvertTo-Json -Depth 6 会**截断**，
            #   写出**语法无效的 JSON** → 下次 ConvertFrom-Json 直接抛
            #   ArgumentException → 缓存失效 → 每分钟都变成 200 → 撞限流。
            #   只留驱动真正要用的字段，缓存就小且浅，JSON 必然有效。
            $slim = $null
            if ($CacheKey -eq 'commits') {
                $slim = [pscustomobject]@{ sha = [string]$body.sha }
            } elseif ($CacheKey.StartsWith('ci-')) {
                $runs = @()
                if ($body.workflow_runs) {
                    foreach ($r in $body.workflow_runs) {
                        $runs += [pscustomobject]@{
                            head_sha = [string]$r.head_sha
                            event = [string]$r.event
                            status = [string]$r.status
                            conclusion = [string]$r.conclusion
                        }
                    }
                }
                $slim = [pscustomobject]@{ workflow_runs = $runs }
            } else {
                $slim = $body
            }
            $cache | Add-Member -NotePropertyName $CacheKey -NotePropertyValue ([pscustomobject]@{
                etag = $newEtag
                body = $slim
                fetchedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
            }) -Force
            Save-ApiCache $cache
        }
        return $body
    } catch {
        # ★ 网络/DNS 失败不是致命错误 —— 返回 $null，让调用方按轮次重试。
        Write-Log ("Direct REST request failed for $Uri : " + $_.Exception.Message)
        $null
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
# GitHub API 的 ETag 缓存（304 不消耗未认证限流额度，见 Invoke-DirectRest 注释）。
$apiCacheFile = Join-Path $runtimeDir 'github-api-cache.json'
$deployScript = Join-Path $workDir 'deploy/deploy-analytics-windows.ps1'
# 生产机的系统 DNS 把 github.com 解析到连不通的节点，
# git fetch 因此一直连不上 —— 可达地址的解析逻辑放在同目录的 helper 里。
$dnsHelper = Join-Path $PSScriptRoot 'github-dns.ps1'
if (Test-Path -LiteralPath $dnsHelper) { . $dnsHelper }
$githubIpCache = Join-Path $runtimeDir 'github-ips.txt'
$lock = $null
$tmpDir = $null
$zipPath = $null
$srcRoot = $null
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

# ── 隧道连接保鲜 ────────────────────────────────────────────────
#
# ★ 为什么在部署脚本里做这件事
#   cloudflared 的连接会老化：一个跑了两天的实例，Cloudflare 边缘仍会把
#   请求摊到它那条已经半开的连接上 → 访客看到 502，而源站一切正常。
#   2026-12-14 实测（同一时刻）：
#     生产机内部打 127.0.0.1:3090  → 20/20 全 200，2–25ms
#     从外面打 https://analytics.hitechanalysis.top/ → 26/30 是 502
#   坏掉的那个实例属于**提权上下文**，普通会话里 taskkill 直接报
#   「拒绝访问」—— 所以只能由有权限的上下文来清。
#
# ★ 这里做的是**无缝轮换**：先起一个新实例，等它把连接注册到边缘，
#   再结束老的。顺序反了就会出现空窗，而空窗对访客就是 502。
#
# ★ 为什么阈值是 20 分钟
#   轮换太频繁 → 边缘正在往老连接发请求时它被丢掉，会有少量失败；
#   轮换太稀 → 连接老化窗口太长，502 随之变多。
#   20 分钟 + 无缝轮换，是这两头之间的折中。
function Invoke-TunnelRefresh {
    try {
        # ★ 用 CIM 读启动时间，而不是 Get-Process 的 StartTime。
        #   Get-Process 的 StartTime 要 SeDebugPrivilege，而轮换起来的新实例
        #   是以 SYSTEM 启动的 —— 于是**以 Administrator 身份触发的部署**
        #   读它们会报「拒绝访问」，每一轮检查都直接跳过（那一轮就白跑了）。
        #   实测 2026-12-14 20:15 起就是这个现象，每分钟一条 skipped 日志。
        #   CIM 的 Win32_Process.CreationDate 不需要那个权限。
        # ★ 注意：CIM 对象没有 .Id，进程号是 .ProcessId —— 下面用到的都改了。
        $instances = @(Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue)
        if ($instances.Count -eq 0) { return }

        $oldest = $instances | Sort-Object -Property CreationDate | Select-Object -First 1
        $ageMinutes = ((Get-Date) - $oldest.CreationDate).TotalMinutes
        if ($ageMinutes -lt 20) { return }

        $exe = 'C:\cloudflared\cloudflared.exe'
        $cfg = 'C:\cloudflared\.cloudflared\config.yml'
        if (-not (Test-Path -LiteralPath $exe)) { return }
        if (-not (Test-Path -LiteralPath $cfg)) { return }

        Write-Log ("Tunnel refresh: oldest instance pid=" + $oldest.ProcessId + " has been up " + [int]$ageMinutes + " minutes; rotating.")

        $new = Start-Process -FilePath $exe `
            -ArgumentList '--config', $cfg, 'tunnel', 'run' `
            -WindowStyle Hidden `
            -RedirectStandardOutput 'C:\cloudflared\tunnel.log' `
            -RedirectStandardError 'C:\cloudflared\tunnel.err.log' `
            -PassThru

        # 等它把连接注册到边缘 —— 至少两条到 7844 的 Established。
        $deadline = (Get-Date).AddSeconds(60)
        $ready = $false
        while ((Get-Date) -lt $deadline) {
            Start-Sleep -Seconds 3
            try {
                if ($new.HasExited) { break }
                $established = @(Get-NetTCPConnection -OwningProcess $new.Id -State Established -ErrorAction SilentlyContinue |
                    Where-Object { $_.RemotePort -eq 7844 })
                if ($established.Count -ge 2) { $ready = $true; break }
            } catch { }
        }

        if (-not $ready) {
            # 新实例没接上 → 保留老的，别把仅存的一条通道也弄没。
            try { Stop-Process -Id $new.Id -Force -ErrorAction SilentlyContinue } catch { }
            Write-Log 'Tunnel refresh skipped: the new instance did not register its connections.'
            return
        }

        foreach ($old in $instances) {
            try { Stop-Process -Id $old.ProcessId -Force -ErrorAction SilentlyContinue } catch { }
        }
        Write-Log ("Tunnel refreshed: replaced " + $instances.Count + " old instance(s) with pid " + $new.Id + ".")
    } catch {
        Write-Log ("Tunnel refresh skipped: " + $_.Exception.Message)
    }
}

function Write-CommitFile([string]$Path, [string]$Commit) {
    $temporary = "$Path.$([guid]::NewGuid().ToString('N')).tmp"
    [IO.File]::WriteAllText($temporary, $Commit, (New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $temporary -Destination $Path -Force -ErrorAction Stop
}

# ★★ 自更新：让 auto-deploy.ps1 能通过部署流程更新**它自己**
#   背景（2026-12-14 生产实测）：robocopy 同步源码时**覆盖不了**
#   auto-deploy.ps1 —— PowerShell 5.1 执行 .ps1 时会一直持有文件句柄，
#   而当前进程正是这个文件 → robocopy 跳过它（文件被占用）。
#   结果：**每次改部署脚本，线上永远落后一版**，只能靠人工推文件。
#   这与「部署全自动」直接冲突。
#
#   解法：部署成功后启动一个**独立的后台进程**，等当前进程退出、句柄释放后
#   再覆盖文件。Start-Process 起的子进程与父进程无关，父进程退出不影响它。
#
#   用 .next 中转：先把新版本落成 auto-deploy.ps1.next，
#   后台进程等几秒后把它覆盖到 auto-deploy.ps1。
#   （直接覆盖的失败原因就是句柄占用，中转文件则能在后台进程里安全改名。）
function Invoke-SelfUpdate([string]$ArchiveRoot) {
    if (-not $ArchiveRoot) { return }
    # ★ 用 $PSCommandPath，**不要**用 $MyInvocation.MyCommand.Path ——
    #   后者在函数内部指向**函数自己**，而且在 -File 方式运行时可能为空。
    #   生产机 PS 5.1 实测：$PSCommandPath 正确给出脚本自身路径。
    $selfPath = $PSCommandPath
    if (-not $selfPath) { return }
    $newSelf = Join-Path $ArchiveRoot 'shopee-analytics/deploy/auto-deploy.ps1'
    if (-not (Test-Path -LiteralPath $newSelf)) { return }
    try {
        $old = (Get-FileHash -LiteralPath $selfPath -Algorithm SHA256).Hash
        $new = (Get-FileHash -LiteralPath $newSelf -Algorithm SHA256).Hash
        if ($old -eq $new) { return }
    } catch {
        return
    }
    $nextPath = "$selfPath.next"
    try {
        Copy-Item -LiteralPath $newSelf -Destination $nextPath -Force -ErrorAction Stop
    } catch {
        return
    }
    try {
        # 后台进程：等 3 秒（当前进程退出、句柄释放），再覆盖。
        $cmd = "Start-Sleep -Seconds 3; Move-Item -LiteralPath '$nextPath' -Destination '$selfPath' -Force"
        Start-Process -FilePath 'powershell.exe' `
            -ArgumentList '-NoProfile', '-WindowStyle', 'Hidden', '-Command', $cmd `
            -WindowStyle Hidden -ErrorAction SilentlyContinue
        Write-Log 'Self-update scheduled: this deploy script will be replaced by the newly deployed version.'
    } catch {
        # 自更新失败不影响本次部署的结果。
    }
}

# ★ 心跳日志：轮询间隔改成 1 分钟后，「无需部署」是**九成以上**的轮次。
#   逐条写会把日志刷爆、把真正的失败淹掉（今天一天就 15070 行里 105 条 refused）。
#   ⇒ 这类常态只记心跳：每 30 分钟一条，日志里能看出任务活着，又不刷屏。
function Write-Heartbeat([string]$Message) {
    $heartbeatFile = Join-Path $runtimeDir 'deploy-heartbeat.json'
    $now = Get-Date
    $last = $null
    if (Test-Path -LiteralPath $heartbeatFile) {
        try {
            $raw = Get-Content -LiteralPath $heartbeatFile -Raw | ConvertFrom-Json
            $last = [datetime]::Parse([string]$raw.lastAt)
        } catch {
            $last = $null
        }
    }
    if ($last -and ($now - $last).TotalMinutes -lt 30) { return }
    Write-Log ("Heartbeat: " + $Message)
    try {
        $payload = [pscustomobject]@{ lastAt = $now.ToString('yyyy-MM-dd HH:mm:ss'); message = $Message }
        [IO.File]::WriteAllText($heartbeatFile, ($payload | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
    } catch {
        # 心跳写不进去不影响部署。
    }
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

# ★ 增量取码（方案 A）：生产机上保留一份 git 工作树，
#   部署时只 fetch 目标分支的最新提交，而不是每次下载整个归档。
#
#   为什么值得做：
#     归档路径每次都要从 codeload.github.com 拉 4.66 MB 完整快照，
#     跨境链路上实测只有 30–50 KB/s，单这一步就要 160 秒；
#     增量 fetch 只传变更的对象（几 KB），实测 1–2 秒。
#
#   为什么必须直连 + HTTP/1.1：
#     系统代理（Clash Verge）对 github.com 的 CONNECT 隧道经常返回 502，
#     HTTP/2 的多路复用还会被中途重置（"HTTP2 framing layer" / "Empty reply from server"）。
#   为什么必须放宽低速判定：
#     git 默认「30 秒内低于 1 KB/s 就放弃」，跨境带宽只有几十 KB/s，
#     正常传输会被判成失败。放宽到 900 秒内不低于 1 字节/秒才算断流。
function Invoke-Git {
    param(
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [switch]$ResolveGithub
    )
    $gitArguments = @(
        '-c', 'safe.directory=*',
        '-c', 'http.proxy=',
        '-c', 'https.proxy=',
        '-c', 'http.version=HTTP/1.1',
        '-c', 'http.lowSpeedLimit=1',
        '-c', 'http.lowSpeedTime=900',
        '-c', 'http.postBuffer=524288000',
        '-c', 'http.maxRequests=1'
    ) + $Arguments
    # ★ 联网的 git 操作要指定可达的 github.com 地址。
    #   生产机的系统 DNS 把 github.com 解析到 20.205.243.166，
    #   那个地址 12 秒都握不上手；而 api.github.com / codeload.github.com
    #   一直可达 —— 所以问题只出在 github.com 这一个主机名上。
    #   http.curloptResolve 换掉解析结果，但保留主机名做 TLS/SNI 校验。
    if ($ResolveGithub) {
        $override = Get-GitHubResolveOverrides -CachePath $githubIpCache
        if ($override) {
            $gitArguments = @('-c', "http.curloptResolve=$override") + $gitArguments
        }
    }
    $previous = $ErrorActionPreference
    # ★ PS 5.1 会把 native command 写到 stderr 的正常输出当成 terminating error,
    #   git 的进度信息正是走 stderr —— 不局部降级就会把成功当失败。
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

# 拉取目标分支的最新提交，返回该提交 SHA；失败返回 $null。
#
# ★ 重试是必需的，不是保险。
#   跨境链路传输 git pack 时连接会被重置（实测一次 fetch 跑了 27 秒就收到
#   "Recv failure: Connection was reset"），而 git 没有断点续传，
#   失败只能从头再来。好在日常部署的增量只有几 KB，重试成本很低。
function Invoke-GitFetch {
    param([string]$Root, [string]$BranchName, [int]$Attempts = 5)
    $refSpec = "+refs/heads/${BranchName}:refs/remotes/origin/${BranchName}"
    for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
        $result = Invoke-Git -Arguments @(
            '-C', $Root,
            'fetch', '--depth=1', '--no-tags', '--force', 'origin', $refSpec
        ) -ResolveGithub
        if ($result.Code -eq 0) {
            $rev = Invoke-Git -Arguments @('-C', $Root, 'rev-parse', "refs/remotes/origin/${BranchName}")
            $sha = $rev.Text.Trim()
            if ($rev.Code -eq 0 -and $sha -match '^[0-9a-f]{40}$') { return $sha }
        }
        if ($attempt -lt $Attempts) {
            Write-Log ("Git fetch attempt {0}/{1} failed: {2}" -f $attempt, $Attempts, ($result.Text -replace '\s+', ' ').Trim())
            # 退避：连接被重置常常是链路瞬时拥塞，隔开一点再试成功率更高。
            Start-Sleep -Seconds (5 * $attempt)
        }
    }
    return $null
}

# 删掉「上一版被跟踪、这一版不再跟踪」的孤儿文件。
#
# ★ 为什么需要它
#   归档同步（robocopy /E）不会删除目标端多余的文件，所以旧代码可能留在磁盘上；
#   git checkout 同样不会删除「远程已删、工作树还留着」的文件。
#   这些文件会跟着进入 Docker 构建上下文，轻则让镜像变大，
#   重则让 Dockerfile 的 COPY . 把已经废弃的实现又打进镜像。
#
# ★ 为什么只删文件、不碰目录
#   目录里有未跟踪的运行期资产（runtime/.env、release-backups 备份、审计产物），
#   一旦递归删除就会把生产配置和备份一起抹掉。
#   这里只删「曾经被 git 跟踪、现在不再跟踪」的普通文件，逐个删，绝不递归。
function Remove-OrphanedTrackedFiles {
    param([string]$Root, [string[]]$Old, [string[]]$New)
    if (-not $Old -or -not $New) { return }
    $keep = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
    foreach ($item in $New) { [void]$keep.Add($item) }
    $removed = 0
    foreach ($item in $Old) {
        if ($keep.Contains($item)) { continue }
        $absolute = Join-Path $Root $item
        if (Test-Path -LiteralPath $absolute -PathType Leaf) {
            Remove-Item -LiteralPath $absolute -Force -ErrorAction Continue
            $removed++
        }
    }
    if ($removed -gt 0) {
        Write-Log "Removed $removed file(s) the new revision no longer tracks."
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
#
# ★ 拒绝日志要节流（2026-12-14）：
#   那个外部触发源每 5 分钟来一次 ⇒ 一天 288 条 "Deployment refused"，
#   把真正的失败日志淹没了（实测一天 15070 行里 105 条 refused、
#   174 条真失败 —— 真失败只占 1%）。所以：
#     · 第一次拒绝：完整记一行（谁在拒绝、为什么）。
#     · 之后的连续拒绝：**不写日志**，只累加计数。
#     · 计数变化时（每 60 秒或首次）写一条汇总，含累计次数与首见时间。
#   这样日志里保留「确实有人被挡住了」的事实，又不会淹没真失败。
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
if ($env:DC_DEPLOY_TRIGGER -ne 'DesktopCommander') {
    $refusalStateFile = Join-Path $runtimeDir 'deploy-refusal-throttle.json'
    $now = Get-Date
    $refusalAccount = [string]$env:USERNAME
    $throttle = $null
    if (Test-Path -LiteralPath $refusalStateFile) {
        try { $throttle = Get-Content -LiteralPath $refusalStateFile -Raw | ConvertFrom-Json } catch { $throttle = $null }
    }
    if (-not $throttle -or [string]$throttle.account -ne $refusalAccount) {
        # 第一次拒绝，或换了账户 —— 完整记一行，重新开始计数。
        Write-Log ("Deployment refused: account=" + $refusalAccount + " without DC_DEPLOY_TRIGGER=DesktopCommander. Only the Desktop Commander path may deploy.")
        $throttle = [pscustomobject]@{
            account = $refusalAccount
            count = 1
            firstSeen = $now.ToString('yyyy-MM-dd HH:mm:ss')
            lastReported = $now.ToString('yyyy-MM-dd HH:mm:ss')
        }
    } else {
        $count = 1
        try { $count = [int]$throttle.count + 1 } catch { $count = 1 }
        $throttle.count = $count
        # ★ lastReported 可能损坏（手工改过、被截断）→ 解析失败不能抛。
        #   这段代码在 $ErrorActionPreference='Stop' 下运行，一个坏文件
        #   就能让整个脚本崩掉 —— 而闸门的职责是「干净地拒绝」，不是崩溃。
        $lastReportedAt = $now
        try {
            $parsed = [datetime]::Parse([string]$throttle.lastReported)
            $lastReportedAt = $parsed
        } catch {
            $lastReportedAt = $now.AddMinutes(-60)
            $throttle.lastReported = $now.ToString('yyyy-MM-dd HH:mm:ss')
        }
        # 每 60 分钟汇总一次（而不是每次都写）。
        if (($now - $lastReportedAt).TotalMinutes -ge 60) {
            Write-Log ("Deployment refused (throttled): account=" + $refusalAccount + " refused " + $count + " times since " + $throttle.firstSeen + " (last 60 minutes suppressed).")
            $throttle.lastReported = $now.ToString('yyyy-MM-dd HH:mm:ss')
        }
    }
    try {
        # ★ 必须用 UTF8 **无 BOM**：PS 5.1 的 -Encoding UTF8 会写 BOM，
        #   而 JSON.parse 拒绝带 BOM 的内容（"Unexpected token"）。
        #   这里用 [IO.File]::WriteAllText + UTF8Encoding($false) 明确不要 BOM。
        $json = $throttle | ConvertTo-Json -Compress
        [IO.File]::WriteAllText($refusalStateFile, $json, (New-Object System.Text.UTF8Encoding($false)))
    } catch {
        # 记不住计数不影响闸门本身 —— 拒绝照常发生，只是日志回到逐条记录。
    }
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
    # ★ 这行**不**在这里写 —— 每分钟一轮的话它会变成 1440 条/天的噪音。
    #   真正要部署时，在解析出目标提交之后再记「Deployment started」。
    #   常态（无需部署）走 Write-Heartbeat。

    $lastDeployed = if (Test-Path -LiteralPath $stateFile) { [string](Get-Content -LiteralPath $stateFile -Raw) } else { '' }

    # ── 决定取码方式 ───────────────────────────────────────────────
    $gitDir = Join-Path $RepoRoot '.git'
    $useGit = $false
    if ($SourceMode -ne 'archive') {
        if (Test-Path -LiteralPath $gitDir) {
            $useGit = $true
            Write-Log "Using the local git worktree for incremental source fetch."
        } elseif ($SourceMode -eq 'git') {
            throw 'Git source mode was requested but the deployment directory has no .git. Run deploy/bootstrap-git-source.ps1 first.'
        } else {
            Write-Log 'Git source is not initialized on this host; falling back to archive download.'
        }
    }

    # ── 解析目标提交并确认 CI 通过 ─────────────────────────────────
    # 归档与增量两条路径共用同一套解析逻辑：只有 GitHub 上「精确到这一个 SHA」
    # 的 push 事件 CI 跑绿了才允许部署。
    $remoteCommit = ''
    $resolved = $false
    $networkFailure = $false
    for ($round = 1; $round -le 3 -and -not $resolved; $round++) {
        $api = "https://api.github.com/repos/$repo/commits/$Branch"
        # ★ 走 ETag 缓存：每分钟轮询时内容没变就是 304，不消耗限流额度。
        $json = Invoke-DirectRest -Uri $api -TimeoutSec 60 -CacheKey 'commits'
        # ★ 拿不到数据（DNS/网络抖动）不是致命错误 —— 重试下一轮。
        #   这里绝不能 throw：抛出去整个部署就终止了，
        #   下面这个三轮循环就永远只跑第一轮。
        if (-not $json) {
            $networkFailure = $true
            Write-Log "Source commit resolution failed (network). Round $round of 3."
            if ($round -lt 3) { Start-Sleep -Seconds 5 }
            continue
        }
        $remoteCommit = [string]$json.sha
        if ($remoteCommit -notmatch '^[0-9a-f]{40}$') { throw 'GitHub did not return a valid commit SHA.' }
        Write-Heartbeat ("Resolved source commit $remoteCommit")

        # ★ 隧道连接保鲜放在**这里**，而不是「部署成功之后」。
        #   2026-12-14 踩过的坑：原先把它放在 "Deployment verified and committed"
        #   之后，可「Already deployed」那一支会先 exit 0 ——
        #   而那是九成以上的轮次（每 5 分钟一次，没有新提交就不部署）。
        #   结果这段代码**一次都执行不到**，等于白写。
        #   ★ 它跑在计划任务里（SYSTEM 权限），杀得掉那些属于提权上下文的
        #     旧 cloudflared 实例 —— 普通会话里 taskkill 会报「拒绝访问」。
        Invoke-TunnelRefresh

        if (-not $Force -and $remoteCommit -eq $lastDeployed.Trim()) {
            # ★ 每分钟轮询时，这一条是**常态**（九成以上的轮次都走这里）。
            #   逐条写日志会把日志刷爆、把真失败淹掉 ⇒ 只记心跳。
            Write-Heartbeat ("Already deployed at $remoteCommit; nothing to do.")
            exit 0
        }

        # A direct push can arrive before CI is finished. Never deploy untested
        # commits: check the exact SHA, not the branch's most recent green run.
        $ciApi = "https://api.github.com/repos/$repo/actions/workflows/shopee-analytics-ci.yml/runs?head_sha=$remoteCommit&event=push&per_page=10"
        # ★ CI 查询的最小间隔：同一个 SHA、且上次结论是「没绿」时，
        #   120 秒内不重复查。
        #   为什么：CI 跑一轮要 4~4.5 分钟（实测 255~270 秒），
        #   每分钟查一次就是 60 次/小时 —— 未认证限流正好 60 次/小时，
        #   一旦打满会拿到 403，部署就被无限期推迟。
        #   120 秒 → CI 运行期间只查 3 次，额度绰绰有余；
        #   代价是 CI 绿之后最多多等 2 分钟（可接受：CI 本身就要 4.5 分钟）。
        $ciKey = 'ci-' + $remoteCommit.Substring(0, 8)
        $ciCache = Get-ApiCache
        $ciEntry = $null
        if ($ciCache -and $ciCache.PSObject.Properties.Name -contains $ciKey) { $ciEntry = $ciCache.$ciKey }
        $ciLastChecked = $null
        $ciVerdict = ''
        if ($ciEntry) {
            try { $ciLastChecked = [datetime]::Parse([string]$ciEntry.fetchedAt) } catch { $ciLastChecked = $null }
            $ciVerdict = [string]$ciEntry.verdict
        }
        $ciThrottled = $false
        if ($ciLastChecked -and $ciVerdict -ne 'success' -and ((Get-Date) - $ciLastChecked).TotalSeconds -lt 120) {
            $ciThrottled = $true
        }
        $ci = $null
        if (-not $ciThrottled) {
            $ci = Invoke-DirectRest -Uri $ciApi -TimeoutSec 60
            if ($ci) {
                $run = $ci.workflow_runs | Where-Object { $_.head_sha -eq $remoteCommit -and $_.event -eq 'push' } | Select-Object -First 1
                $verdict = if ($run -and $run.status -eq 'completed' -and $run.conclusion -eq 'success') { 'success' }
                           elseif (-not $run) { 'missing' }
                           elseif ($run.status -ne 'completed') { 'pending' }
                           else { 'failed' }
                # ★ 缓存里**只存精简字段** + 结论，供下一轮做最小间隔判断。
                #   整份 CI 响应嵌套极深（actor / repository / head_commit 全文…），
                #   存下来 ConvertTo-Json 会截断 → 写出**语法无效的 JSON** →
                #   下次读不出来 → 缓存彻底失效 → 每轮都变 200 → 撞限流。
                #   （与 commits 缓存同一个坑，2026-12-14 生产实测。）
                $slimRuns = @()
                if ($ci.workflow_runs) {
                    foreach ($r in $ci.workflow_runs) {
                        $slimRuns += [pscustomobject]@{
                            head_sha = [string]$r.head_sha
                            event = [string]$r.event
                            status = [string]$r.status
                            conclusion = [string]$r.conclusion
                        }
                    }
                }
                # ★ 存盘前**重新读一次**缓存再合并 ——
                #   $ciCache 是本轮开始时读的，而 Invoke-DirectRest（commits 那次）
                #   在这之后又写过一次盘；直接用旧的 $ciCache 会把 commits 键丢掉
                #   ⇒ commits 缓存失效 ⇒ 每轮都变 200。
                $merged = Get-ApiCache
                if (-not $merged) { $merged = [pscustomobject]@{} }
                $merged | Add-Member -NotePropertyName $ciKey -NotePropertyValue ([pscustomobject]@{
                    etag = ''
                    body = [pscustomobject]@{ workflow_runs = $slimRuns }
                    verdict = $verdict
                    fetchedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
                }) -Force
                Save-ApiCache $merged
                $ciCache = $merged
                $ciVerdict = $verdict
            }
        }
        # ★ 同理：CI 查询因网络失败 ≠ 「这个 commit 没有 CI」。
        #   若把 $null 当成「没有 run」，就会误判成 deferred 而静默不部署 ——
        #   那样真正的网络问题就被掩盖了。这里必须重试。
        if (-not $ci -and -not $ciThrottled) {
            $networkFailure = $true
            Write-Log "CI lookup failed (network). Round $round of 3."
            if ($round -lt 3) { Start-Sleep -Seconds 5 }
            continue
        }
        if ($ciThrottled) {
            # 上次刚查过、结论还没变（多半是 CI 还在跑）—— 不重复查，等下一轮。
            Write-Heartbeat ("CI still not green for $remoteCommit (last verdict: $ciVerdict); will re-check shortly.")
            exit 0
        }
        $run = $ci.workflow_runs | Where-Object { $_.head_sha -eq $remoteCommit -and $_.event -eq 'push' } | Select-Object -First 1
        if (-not $run -or $run.status -ne 'completed' -or $run.conclusion -ne 'success') {
            $why = if (-not $run) { "no workflow run found for head_sha (event=push)" }
                   elseif ($run.status -ne 'completed') { "run status=$($run.status)" }
                   else { "run conclusion=$($run.conclusion)" }
            Write-Log "Deployment deferred: CI for $remoteCommit is missing, pending or unsuccessful ($why)."
            exit 0
        }

        # ★ 到这里才真的开始部署 —— 这时候记「Deployment started」才有意义。
        #   （每分钟轮询时，前面那些轮次都不会走到这一行。）
        Write-Log "Deployment started (account=$env:USERNAME, branch=$Branch, source=$SourceMode)"

        if (-not $useGit) { $resolved = $true; break }

        # ── 增量取码 ────────────────────────────────────────────────
        $fetchedCommit = Invoke-GitFetch -Root $RepoRoot -BranchName $Branch
        if (-not $fetchedCommit) {
            # 网络出问题不该让部署停摆 —— 退回归档路径，代价只是慢。
            Write-Log 'Git fetch failed; falling back to archive download for this run.'
            $useGit = $false
            $resolved = $true
            break
        }
        if ($fetchedCommit -ne $remoteCommit) {
            # 分支在解析窗口里又前进了。重新解析并重新确认 CI，
            # 绝不部署一个「API 报的是旧 SHA、git 拉到的是新 SHA」的组合。
            Write-Log "Branch advanced while resolving (fetched $fetchedCommit, api $remoteCommit); re-resolving."
            continue
        }
        $resolved = $true
    }
    if (-not $resolved) {
        # ★ 网络失败与逻辑失败要能区分开：前者是环境抖动，下一轮自己会好；
        #   后者是真问题。混成一句话会让人误判方向。
        if ($networkFailure) {
            throw 'Could not reach GitHub to resolve the source commit after three rounds. The deployment will retry on the next scheduled run.'
        }
        throw 'Could not pin one commit to deploy after three resolution rounds.'
    }

    if ($useGit) {
        # ── git 增量路径：工作树就是部署目录 ─────────────────────────
        #   不需要 robocopy，也不需要解包归档 —— checkout 直接把工作树更新到位。

        # Do not overwrite the live Compose definition with an unreviewed config.
        # Initial installation of the maintenance protocol is a supervised rollout.
        # ★ git 路径同样要拦：checkout 会直接覆盖 live 的 docker-compose.yml。
        #
        # ★ 比对必须用**规范化后**的 blob SHA。
        #   生产机是 Windows，git 默认 core.autocrlf=true：
        #   工作树里的 compose 是 CRLF，而仓库里的 blob 是 LF。
        #   直接 hash-object（不规范化）算出来的是 CRLF 的哈希，
        #   跟远程 LF 的 blob 永远对不上 —— 于是每次部署都被误判成
        #   「compose 变了，需要人工介入」，部署永远推不动。
        #   --path 让 git 按 .gitattributes 的规则先规范化再算哈希，
        #   两边口径一致；同时内容若真被人工改过，哈希照样不同，保护依然有效。
        $liveCompose = Join-Path $workDir 'deploy/desktop/docker-compose.yml'
        if (Test-Path -LiteralPath $liveCompose) {
            $composeBlobPath = 'shopee-analytics/deploy/desktop/docker-compose.yml'
            $remoteComposeSpec = "refs/remotes/origin/${Branch}:$composeBlobPath"
            $liveHash = Invoke-Git -Arguments @('-C', $RepoRoot, 'hash-object', "--path=$composeBlobPath", '--', $liveCompose)
            $remoteHash = Invoke-Git -Arguments @('-C', $RepoRoot, 'rev-parse', $remoteComposeSpec)
            if ($liveHash.Code -ne 0 -or $remoteHash.Code -ne 0) {
                throw 'Cannot compare the live Compose configuration with the remote revision.'
            }
            if ($liveHash.Text.Trim() -ne $remoteHash.Text.Trim()) {
                Write-Log 'Deployment deferred: Compose configuration changed; supervised maintenance required.'
                exit 0
            }
        }

        $oldTracked = @(Invoke-Git -Arguments @('-C', $RepoRoot, 'ls-files', '--cached')).Output
        $checkout = Invoke-Git -Arguments @('-C', $RepoRoot, 'checkout', '--force', '--detach', "refs/remotes/origin/${Branch}")
        if ($checkout.Code -ne 0) {
            throw ("Git checkout failed: " + ($checkout.Text -replace '\s+', ' ').Trim())
        }
        $newTracked = @(Invoke-Git -Arguments @('-C', $RepoRoot, 'ls-files', '--cached')).Output
        Remove-OrphanedTrackedFiles -Root $RepoRoot -Old $oldTracked -New $newTracked

        foreach ($required in @('package.json', 'package-lock.json', 'shopee-analytics/deploy/deploy-analytics-windows.ps1', 'skills/shopee-gmv-max')) {
            if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot $required))) {
                throw "Checked-out revision missing required build input: $required"
            }
        }
        Write-Log "Checked out $remoteCommit in the local git worktree. All Docker build inputs synchronized."
    } else {
        # ── 归档路径（保底）：解包不可变归档并同步到部署目录 ──────────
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
    }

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
    Invoke-SelfUpdate $srcRoot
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
