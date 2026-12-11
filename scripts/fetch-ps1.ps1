# fetch-ps1.ps1 — 在网络/DNS 不稳的机器上可靠地下载并执行一个脚本
#
# 用法（生产台式机，PowerShell）：
#   irm <本文件的 raw 地址> | iex
# 或者：
#   .\fetch-ps1.ps1 -Url 'https://raw.githubusercontent.com/.../guard-prod-tunnel.ps1' -OutFile 'C:\temp\guard.ps1'
#
# ★ 为什么需要它
#   这台生产机的 DNS/外网一直不稳（12-09、12-10 都记录过「未能解析此远程名称」，
#   12-11 更是连 raw.githubusercontent.com 都连不上）。
#   而 `irm <url> | iex` 完全依赖系统 DNS + 默认路由，一旦 DNS 抖动就整条命令失败。
#
# ★ 它的做法（与 shopee-analytics/deploy/auto-deploy.ps1 里已验证过的方案一致）
#   1. 先用系统 DNS 试一次
#   2. 失败 → 用备用 DNS（腾讯 119.29.29.29 / 阿里 223.5.5.5）解析出 A 记录
#   3. 用 curl.exe --resolve <host>:443:<ip> 直连该 IP
#      —— --resolve 保留 URL 里的 hostname，SNI 与证书校验都正常
#      —— 同时加 --noproxy，避免系统代理把 CONNECT 搞挂
#   4. 逐个备用 IP 重试
#
# 用法示例（下载并执行守护脚本）：
#   irm https://raw.githubusercontent.com/Hitech-Global/psi-inventory/de276b2a/scripts/fetch-ps1.ps1 | iex
#   # 上面这条本身也要网络……若也不通，就用下面的离线方式：
#
# ★ 完全离线的兜底
#   把目标脚本内容存成 base64，在本机生成一行命令粘过去：
#     [IO.File]::WriteAllBytes('C:\temp\guard.ps1', [Convert]::FromBase64String('<BASE64>'))
#   本机生成 base64 的命令见本文件末尾注释。

[CmdletBinding()]
param(
    [string]$Url = '',
    [string]$OutFile = '',
    [switch]$Execute
)

$ErrorActionPreference = 'Continue'

function Info([string]$m) { Write-Host "  [i] $m" -ForegroundColor Cyan }
function Ok([string]$m) { Write-Host "  [OK] $m" -ForegroundColor Green }
function Warn([string]$m) { Write-Host "  [!]  $m" -ForegroundColor Yellow }
function Die([string]$m) { Write-Host "  [XX] $m" -ForegroundColor Red; exit 1 }

if (-not $Url) {
    Die '缺少 -Url。用法： .\fetch-ps1.ps1 -Url "<脚本地址>" [-OutFile <路径>] [-Execute]'
}

$host_ = ([Uri]$Url).Host
Info "目标: $Url"
Info "主机: $host_"

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("fetch-" + [guid]::NewGuid().ToString('N') + ".tmp")
$got = $false

# ---- 1. 系统 DNS 直连 ----
Info '尝试 1/3：系统默认方式'
try {
    Invoke-WebRequest -Uri $Url -OutFile $tmp -UseBasicParsing -TimeoutSec 60 -ErrorAction Stop
    $got = $true
    Ok '系统 DNS 直连成功'
} catch {
    Warn ("失败: " + $_.Exception.Message)
}

# ---- 2. 备用 DNS + curl --resolve ----
if (-not $got) {
    if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) {
        Die '系统也没有 curl.exe —— 无法用备用 DNS 方案。'
    }
    foreach ($dns in @('119.29.29.29', '223.5.5.5', '114.114.114.114')) {
        if ($got) { break }
        Info "尝试 2/3：备用 DNS $dns 解析 $host_"
        try {
            $addresses = @(Resolve-DnsName -Name $host_ -Type A -Server $dns -DnsOnly -ErrorAction Stop |
                Where-Object { $_.IPAddress -match '^\d{1,3}(\.\d{1,3}){3}$' } |
                Select-Object -ExpandProperty IPAddress -Unique)
        } catch {
            Warn ("DNS $dns 解析失败: " + $_.Exception.Message)
            continue
        }
        if (-not $addresses.Count) { Warn "DNS $dns 没返回地址"; continue }
        foreach ($address in $addresses) {
            Info ("尝试直连 {0}:443（保留 SNI，证书校验正常）" -f $address)
            $previous = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            try {
                & curl.exe --fail --show-error --silent --noproxy $host_ `
                    --connect-timeout 20 --max-time 120 `
                    --resolve "${host_}:443:$address" `
                    --output $tmp $Url 2>&1 | Out-Null
                $code = $LASTEXITCODE
            } finally { $ErrorActionPreference = $previous }
            if ($code -eq 0) {
                Ok "下载成功（$address）"
                $got = $true
                break
            }
            Warn "该地址失败（curl 退出码 $code）"
        }
    }
}

if (-not $got) {
    Die '所有方式都失败了。请改用离线兜底（见本文件末尾注释）。'
}

# ---- 3. 输出或执行 ----
if ($OutFile) {
    Copy-Item -LiteralPath $tmp -Destination $OutFile -Force
    Ok "已保存到 $OutFile"
} elseif ($Execute) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $tmp
} else {
    Get-Content -LiteralPath $tmp -Raw | Invoke-Expression
}

Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue

# ============================================================================
# ★ 离线兜底（本机生成 base64，粘贴到生产机执行）
#
#   在你自己的机器上：
#     base64 -i guard-prod-tunnel.ps1 | tr -d '\n'
#   在生产机上：
#     [IO.File]::WriteAllBytes('C:\temp\guard.ps1', [Convert]::FromBase64String('<上面那串>'))
#     powershell -NoProfile -ExecutionPolicy Bypass -File 'C:\temp\guard.ps1'
#
#   macOS/Linux 一次性生成完整命令：
#     echo "[IO.File]::WriteAllBytes('C:\temp\guard.ps1', [Convert]::FromBase64String('$(base64 -i guard-prod-tunnel.ps1 | tr -d '\n')'))" > /tmp/cmd.txt
# ============================================================================
