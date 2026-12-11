# diag-prod-network.ps1 — 生产机网络/DNS/隧道 一体诊断（纯只读，不需要外网）
#
# 用法：在生产台式机的 PowerShell 里**直接粘贴**（不需要下载，本文件内容即命令）。
# 全部是只读检查：不改任何配置、不重启任何东西。
#
# 为什么要单独查网络
#   2026-12-11 15:14：`irm https://raw.githubusercontent.com/...` 报「无法连接到远程服务器」，
#   而同一台机上 Cloudflare 隧道从 14:42 起全 502。
#   历史记录显示这台机的 DNS 长期不稳（12-09、12-10 多次「未能解析此远程名称」）。
#   auto-deploy 内置了备用 DNS 重试所以能撑住，cloudflared 没有这层保护。
#   → 必须先分清：DNS 坏了 / 出网被封 / 只是这一个域名不通 / 隧道自己挂了。

Write-Host "`n========== 0. 基本信息 ==========" -ForegroundColor Cyan
Write-Host ("机器: {0}" -f $env:COMPUTERNAME)
Write-Host ("时间: {0}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
try { Write-Host ("上次开机: {0}" -f (Get-CimInstance Win32_OperatingSystem).LastBootUpTime) } catch { }

Write-Host "`n========== 1. DNS 解析（系统默认） ==========" -ForegroundColor Cyan
foreach ($h in @('raw.githubusercontent.com','api.github.com','github.com',
                 'region1.v2.argotunnel.com','cloudflare.com')) {
    try {
        $ips = @(Resolve-DnsName -Name $h -Type A -ErrorAction Stop |
                 Where-Object { $_.IPAddress -match '^\d{1,3}(\.\d{1,3}){3}$' } |
                 Select-Object -ExpandProperty IPAddress -Unique)
        Write-Host ("  {0,-34} → {1}" -f $h, ($(if ($ips.Count) { $ips -join ', ' } else { '无 A 记录' }))) -ForegroundColor Green
    } catch {
        Write-Host ("  {0,-34} → ✗ 解析失败: {1}" -f $h, $_.Exception.Message) -ForegroundColor Red
    }
}

Write-Host "`n========== 2. DNS 解析（备用服务器） ==========" -ForegroundColor Cyan
foreach ($dns in @('119.29.29.29','223.5.5.5','114.114.114.114')) {
    try {
        $ips = @(Resolve-DnsName -Name 'raw.githubusercontent.com' -Type A -Server $dns -DnsOnly -ErrorAction Stop |
                 Where-Object { $_.IPAddress -match '^\d{1,3}(\.\d{1,3}){3}$' } |
                 Select-Object -ExpandProperty IPAddress -Unique)
        Write-Host ("  DNS {0,-16} → {1}" -f $dns, ($ips -join ', ')) -ForegroundColor Green
    } catch {
        Write-Host ("  DNS {0,-16} → ✗ {1}" -f $dns, $_.Exception.Message) -ForegroundColor Yellow
    }
}

Write-Host "`n========== 3. TCP 连通性（443） ==========" -ForegroundColor Cyan
foreach ($h in @('raw.githubusercontent.com','api.github.com','region1.v2.argotunnel.com','1.1.1.1')) {
    $r = Test-NetConnection -ComputerName $h -Port 443 -WarningAction SilentlyContinue
    Write-Host ("  {0,-34} TcpTestSucceeded={1}" -f $h, $r.TcpTestSucceeded) -ForegroundColor $(if ($r.TcpTestSucceeded) { 'Green' } else { 'Red' })
}

Write-Host "`n========== 4. 代理设置 ==========" -ForegroundColor Cyan
try { Write-Host ("  WinHTTP: " + ((netsh winhttp show proxy) -join ' | ')) } catch { }
try {
    $ie = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction Stop
    Write-Host ("  IE/系统代理: ProxyEnable={0}  ProxyServer={1}" -f $ie.ProxyEnable, $ie.ProxyServer)
} catch { Write-Host '  （读不到 IE 代理项）' }
$envProxy = Get-ChildItem Env: | Where-Object { $_.Name -match '(?i)proxy' }
if ($envProxy) { foreach ($e in $envProxy) { Write-Host ("  环境变量: {0}={1}" -f $e.Name, $e.Value) } }
else { Write-Host '  环境变量: 无 proxy 相关' }

Write-Host "`n========== 5. cloudflared 进程与服务 ==========" -ForegroundColor Cyan
$proc = Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue
if ($proc) {
    foreach ($p in $proc) {
        Write-Host ("  进程 PID {0}" -f $p.ProcessId) -ForegroundColor Cyan
        Write-Host ("    命令行: {0}" -f $p.CommandLine) -ForegroundColor Cyan
        try {
            $start = (Get-Process -Id $p.ProcessId -ErrorAction Stop).StartTime
            Write-Host ("    启动时间: {0}" -f $start) -ForegroundColor Cyan
        } catch { Write-Host '    启动时间: 读不到（进程可能已僵死）' -ForegroundColor Yellow }
    }
} else { Write-Host '  ✗ cloudflared 进程不存在' -ForegroundColor Red }

Get-Service -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -like '*cloudflared*' -or $_.DisplayName -like '*cloudflared*' -or $_.Name -like '*tunnel*'
} | ForEach-Object {
    Write-Host ("  服务: {0}  状态={1}  启动类型={2}" -f $_.Name, $_.Status, $_.StartType) -ForegroundColor Cyan
}

Write-Host "`n========== 6. 本地源站（不经隧道） ==========" -ForegroundColor Cyan
foreach ($p in @(@{port=3090;name='app  '}, @{port=3091;name='oauth'})) {
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:$($p.port)/health" -TimeoutSec 8 -UseBasicParsing
        Write-Host ("  {0} :{1} → HTTP {2}" -f $p.name, $p.port, $r.StatusCode) -ForegroundColor Green
    } catch {
        Write-Host ("  {0} :{1} → ✗ {2}" -f $p.name, $p.port, $_.Exception.Message) -ForegroundColor Red
    }
}

Write-Host "`n========== 7. 公网（经隧道） ==========" -ForegroundColor Cyan
foreach ($u in @('https://analytics.hitechanalysis.top/api/shopee-analytics/health',
                 'https://auth.hitechanalysis.top/health')) {
    try {
        $r = Invoke-WebRequest -Uri $u -TimeoutSec 15 -UseBasicParsing
        Write-Host ("  {0} → HTTP {1}" -f $u, $r.StatusCode) -ForegroundColor Green
    } catch {
        Write-Host ("  {0} → ✗ {1}" -f $u, $_.Exception.Message) -ForegroundColor Red
    }
}

Write-Host "`n========== 8. 容器状态 ==========" -ForegroundColor Cyan
try { docker ps --format 'table {{.Names}}\t{{.Status}}' 2>&1 | ForEach-Object { Write-Host "  $_" } }
catch { Write-Host '  （docker 不可用）' }

Write-Host "`n========== 完成 ==========" -ForegroundColor Cyan
Write-Host '把这段输出发我，我据此给出准确的修复动作。' -ForegroundColor Green
