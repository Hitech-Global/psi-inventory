<#
.SYNOPSIS
    解析 github.com 的**可达**地址，供 git 的 http.curloptResolve 使用。

.DESCRIPTION
    为什么要这个
    ------------
    生产机上系统 DNS 把 github.com 解析到一个连不通的地址：

        系统 DNS      → 20.205.243.166   curl 12 秒超时，拿不到任何响应
        备用 DNS      → 20.247.166.64    HTTP 200，正常
        codeload      → 20.6.7.16        正常（所以归档下载一直是通的）

    git 的 fetch 走的是 github.com，于是每次都卡在
    「Failed to connect to github.com port 443 after 21093 ms」，
    偶尔连上了也会在传 pack 的中途被重置。

    这不是 GitHub 的问题，也不是代理的问题 ——
    api.github.com 和 codeload.github.com 一直可达，只有 github.com 这个主机
    被解析到了走不通的节点。

    怎么绕开
    --------
    git 支持 http.curloptResolve（对应 curl 的 --resolve）：
    保留 URL 里的主机名做 TLS/SNI 校验，只把解析结果换掉。
    这里把备用 DNS 查到的地址也纳入候选，并**逐个探测可达性**，
    把通的地址排在前面 —— curl 会在地址之间依次尝试。

    为什么要探测
    ------------
    不同网络、不同时间，可达的地址会变。硬编码一个 IP 过几个月就会失效。
    实测每个不可达地址要等 6–12 秒，所以只探测少量候选，并把结果缓存下来。

.EXAMPLE
    $override = Get-GitHubResolveOverrides -CachePath 'D:\...\runtime\github-ips.txt'
    git -c "http.curloptResolve=$override" fetch ...
#>

function Get-GitHubResolveOverrides {
    param(
        [string]$HostName = 'github.com',
        [int]$Port = 443,
        [string]$CachePath = '',
        [int]$CacheSeconds = 21600
    )

    # ── 先看缓存 ────────────────────────────────────────────────────
    if ($CachePath -and (Test-Path -LiteralPath $CachePath)) {
        try {
            $age = (Get-Date) - (Get-Item -LiteralPath $CachePath).LastWriteTime
            if ($age.TotalSeconds -lt $CacheSeconds) {
                $cached = @([IO.File]::ReadAllText($CachePath) -split "`n" |
                    Where-Object { $_.Trim() } | ForEach-Object { $_.Trim() })
                if ($cached.Count -gt 0) { return "${HostName}:${Port}:$($cached[0])" }
            }
        } catch {
            # 缓存读不出来不算失败 —— 重新解析就是了。
        }
    }

    # ── 收集候选地址 ────────────────────────────────────────────────
    # 系统 DNS 的结果也留着：有些网络里它是唯一能通的。
    $candidates = New-Object 'System.Collections.Generic.List[string]'
    foreach ($server in @($null, '119.29.29.29', '223.5.5.5')) {
        try {
            # ★ 哈希表里**不能**再放 ErrorAction。
            #   下面显式传了 -ErrorAction Stop，两处都指定同一个参数，
            #   PowerShell 会直接报「无法绑定参数，因为参数"ErrorAction"被指定了多次」，
            #   于是每一次 DNS 查询都失败，候选地址一个都拿不到，
            #   函数静悄悄返回空串 —— 部署不会报错，只是又退回用系统解析。
            $parameters = @{ Name = $HostName; Type = 'A' }
            if ($server) { $parameters['Server'] = $server; $parameters['DnsOnly'] = $true }
            $addresses = @(Resolve-DnsName @parameters -ErrorAction Stop |
                Where-Object { $_.IPAddress -match '^\d{1,3}(\.\d{1,3}){3}$' } |
                Select-Object -ExpandProperty IPAddress -Unique)
            foreach ($address in $addresses) {
                if (-not $candidates.Contains($address)) { $candidates.Add($address) }
            }
        } catch {
            # 某个 DNS 服务器不可用就跳过，不影响其他来源。
        }
    }
    if ($candidates.Count -eq 0) { return '' }

    # ── 逐个探测可达性 ──────────────────────────────────────────────
    # 通的排前面 —— curl 会按顺序尝试，所以第一个可用的就是最终用的。
    #
    # ★ 必须先确认 curl 存在。
    #   Windows 上是 curl.exe，Linux/macOS 上通常只有 curl。
    #   而「命令不存在」在 PowerShell 里是 terminating error ——
    #   它会直接冲出这个函数，把整个 fetch 打断，
    #   于是 CI（Ubuntu）上部署必失败，而 Windows 生产机上一路绿灯。
    $curlCommand = $null
    foreach ($candidate in @('curl.exe', 'curl')) {
        if (Get-Command $candidate -ErrorAction SilentlyContinue) { $curlCommand = $candidate; break }
    }
    $reachable = New-Object 'System.Collections.Generic.List[string]'
    if ($curlCommand) {
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            foreach ($address in $candidates) {
                try {
                    $code = & $curlCommand --noproxy $HostName `
                        --resolve ("${HostName}:${Port}:$address") `
                        --connect-timeout 6 --max-time 10 -s -o NUL -w '%{http_code}' `
                        ("https://${HostName}/") 2>&1
                    $status = ($code | ForEach-Object { [string]$_ }) -join ''
                    if ($status -match '200|30[12]') { $reachable.Add($address) }
                } catch {
                    # 单个地址探测失败就跳过，不影响其他地址。
                }
            }
        } finally {
            $ErrorActionPreference = $previous
        }
    }

    if ($reachable.Count -eq 0) {
        # 一个都探不通 —— 交给 git 用系统解析碰运气，总好过直接放弃。
        return "${HostName}:${Port}:$($candidates[0])"
    }

    # ── 写缓存 ──────────────────────────────────────────────────────
    if ($CachePath) {
        try {
            $directory = Split-Path -Parent $CachePath
            if ($directory -and -not (Test-Path -LiteralPath $directory)) {
                New-Item -ItemType Directory -Force -Path $directory | Out-Null
            }
            [IO.File]::WriteAllText($CachePath, ($reachable[0] + "`n"))
        } catch {
            # 缓存写不进去不影响本次使用。
        }
    }
    # ★ git 的 http.curloptResolve 只接受**单个** host:port:addr。
    #   curl 命令行可以用逗号分隔多个地址（失败会依次尝试），
    #   但 git 会直接报 "Couldn't parse CURLOPT_RESOLVE entry" 而拒绝执行。
    #   所以这里只给第一个可达地址 —— 探测时已经按可达性排过序了。
    return "${HostName}:${Port}:$($reachable[0])"
}
