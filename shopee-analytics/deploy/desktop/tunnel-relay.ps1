<#
.SYNOPSIS
    维护一条到亚洲中转机的 SSH 反向隧道，把生产机的两个本地端口送到中转机上。

.DESCRIPTION
    ★ 为什么要它
    第二个 cloudflared connector 跑在亚洲（香港/新加坡/日本），它必须能代理到源站。
    而生产机的源站只绑 127.0.0.1（3090 应用、3091 飞书 OAuth），
    公网 14.127.7.157:3090 不通 —— 中转机直接连源站是不可能的。

    ⇒ 改成：**生产机主动出站**建立一条 ssh -R 反向隧道。
    生产机因此**不需要开任何新的入站端口**（连 sshd 都不用装），
    源站也不会暴露到公网。

    ★ 两个端口都要转 —— 少一个登录页就崩
      13090 → 127.0.0.1:3090   应用本体
      13091 → 127.0.0.1:3091   飞书 OAuth（auth.hitechanalysis.top）
    config.yml 里有两个 hostname，少转一个，那个域名就会 502。

.PARAMETER VpsHost
    中转机地址（IP 或域名）。

.PARAMETER VpsUser
    中转机上的 SSH 用户。

.PARAMETER VpsPort
    中转机的 SSH 端口，默认 22。

.EXAMPLE
    .\tunnel-relay.ps1 -VpsHost 1.2.3.4 -VpsUser root
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$VpsHost,
    [Parameter(Mandatory = $true)][string]$VpsUser,
    [int]$VpsPort = 22,
    [string]$KeyFile = 'C:\Users\Administrator\.ssh\tunnel-relay-ed25519',
    [int]$AppPort = 13092,
    [int]$OauthPort = 13093,
    [string]$LogPath = 'C:\cloudflared\tunnel-relay.log'
)

$ErrorActionPreference = 'Continue'

function Write-RelayLog([string]$Message) {
    $line = ('{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message)
    Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
    Write-Output $line
}

if (-not (Test-Path -LiteralPath $KeyFile)) {
    Write-RelayLog ('ABORT: private key not found: ' + $KeyFile)
    exit 1
}

# ── 先清掉旧的隧道进程 ────────────────────────────────────────
# ssh -R 的端口是独占的：旧进程还在，新进程会因为「转发端口已被占用」直接失败。
$existing = @(Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like ('*13092*' + $VpsHost + '*') })
foreach ($p in $existing) {
    Write-RelayLog ('killing stale relay pid=' + $p.ProcessId)
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { Write-RelayLog ('kill failed: ' + $_.Exception.Message) }
}
if ($existing.Count -gt 0) { Start-Sleep -Seconds 3 }

# ── 起隧道 ────────────────────────────────────────────────────
$target = '{0}@{1}' -f $VpsUser, $VpsHost
$sshArgs = @(
    '-N',                                   # 不执行远端命令，只做转发
    '-T',                                   # 不分配终端
    '-R', ('{0}:127.0.0.1:3090' -f $AppPort),
    '-R', ('{0}:127.0.0.1:3091' -f $OauthPort),
    '-o', 'ExitOnForwardFailure=yes',       # 转发端口被占用就退出，不要静默挂着
    # ★ 心跳必须**比家宽 NAT 的空闲超时更短**。否则连接会被中途静默丢弃 ——
    #   而丢弃发生在中间，两端都还以为连着：生产机侧进程活着、转发却已经 EOF
    #   （VPS 上会留下一个 etimes 很大的 'sshd: root@notty' 残留会话，
    #    VPS 上的 cloudflared 于是报 "Unable to reach the origin service ... EOF" ⇒ 用户 502）。
    #   2026-12-15 实测：ServerAliveInterval=30 时隧道每分钟断一次；
    #   改成 15 秒 + TCPKeepAlive 之后稳定。
    '-o', 'ServerAliveInterval=15',         # 每 15 秒发一次心跳
    '-o', 'ServerAliveCountMax=4',          # 连续 4 次没回应就断开（约 60 秒发现）
    '-o', 'TCPKeepAlive=yes',               # 启用 TCP 层保活
    '-o', 'StrictHostKeyChecking=accept-new',# 首次连接自动接受主机密钥
    '-o', 'ConnectTimeout=15',
    '-i', $KeyFile,
    '-p', $VpsPort,
    $target
)

Write-RelayLog ('starting relay to ' + $target + ' (app=' + $AppPort + ' oauth=' + $OauthPort + ')')
$proc = Start-Process -FilePath 'ssh.exe' -ArgumentList $sshArgs -WindowStyle Hidden -PassThru

# ── 等它真的把端口转起来（起来 ≠ 转发成功）────────────────────
# 转发失败时 ssh 会因为 ExitOnForwardFailure 立刻退出 —— 所以「进程还活着」
# 就等于「两个端口都转起来了」。真正的验证在**中转机**上做：
#   ss -tlnp | grep 13090
Start-Sleep -Seconds 6
if ($proc.HasExited) {
    Write-RelayLog ('FAILED: ssh exited immediately, code=' + $proc.ExitCode +
        ' —— 多半是远端端口已被占用，或密钥没被接受')
    exit 1
}

Write-RelayLog ('relay started, ssh pid=' + $proc.Id +
    ' （转发端口占用会在 6 秒内让 ssh 退出；进程活着即两个端口都已转起来）')
exit 0
