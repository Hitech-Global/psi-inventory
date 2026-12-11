# recover-prod-tunnel.ps1 — 生产隧道恢复 + 部署状态核验
#
# 用法：在生产台式机的 PowerShell 里粘贴执行（整段粘贴）。
#
# ★ 为什么先跑这个而不是重新部署
#   截图显示：5 个容器全部 Up（app / oauth / worker 都是 47 分钟前 Up，
#   postgres 18 小时），而 cloudflared 进程存在却读不出 StartTime。
#   容器在跑 = 应用侧正常；外网 502 = 隧道层断了。
#   且容器 47 分钟前 Up ≈ 12:38，正好是 4a1cd7ef 的 CI 通过之后
#   —— auto-deploy 很可能**已经部署成功**，只是隧道断了所以外网看不到。
#   所以：先恢复隧道，再核验 runningCommit，不要盲目重新部署。
#
# 本脚本会做的事（都是安全的）：
#   1. 测本地源站 3090 / 3091（区分「隧道断」与「应用断」）
#   2. 采集 cloudflared 的启动方式（服务 / 计划任务 / 裸进程）+ 凭据位置
#   3. 按实际方式重启隧道
#   4. 本地与公网双向验证
#   5. 打印 deploy/status 的 runningCommit，核验部署版本
#
# 它不会动容器、不会动数据库、不会改任何配置。

$ErrorActionPreference = 'Continue'
function Sec([string]$t) { Write-Host "`n========== $t ==========" -ForegroundColor Cyan }
function Ok([string]$m) { Write-Host "  [OK] $m" -ForegroundColor Green }
function Bad([string]$m) { Write-Host "  [!]  $m" -ForegroundColor Yellow }
function Die([string]$m) { Write-Host "  [XX] $m" -ForegroundColor Red }

Sec '1. 本地源站（不经隧道）'
$appOk = $false
foreach ($p in @(@{port=3090;name='app'}, @{port=3091;name='oauth'})) {
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:$($p.port)/health" -TimeoutSec 8 -UseBasicParsing
        Ok ("{0} :{1} → HTTP {2}" -f $p.name, $p.port, $r.StatusCode)
        if ($p.port -eq 3090) { $appOk = $true }
    } catch {
        Bad ("{0} :{1} → {2}" -f $p.name, $p.port, $_.Exception.Message)
    }
}
if ($appOk) { Ok '应用侧正常 —— 问题在隧道层，继续第 2 步。' }
else { Die '应用本地也不通 —— 隧道之外还有问题。请把输出发我。' }

Sec '2. cloudflared 当前状态与启动方式'
$proc = Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue
if ($proc) {
    foreach ($p in $proc) {
        Write-Host ("  PID {0}" -f $p.ProcessId) -ForegroundColor Cyan
        Write-Host ("  命令行: {0}" -f $p.CommandLine) -ForegroundColor Cyan
    }
} else {
    Bad 'cloudflared 进程不存在（可能已被杀掉）'
}

$svc = Get-Service -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -like '*cloudflared*' -or $_.DisplayName -like '*cloudflared*' -or $_.DisplayName -like '*Cloudflare*'
}
if ($svc) {
    foreach ($s in $svc) { Write-Host ("  服务: {0}  状态={1}  启动类型={2}" -f $s.Name, $s.Status, $s.StartType) -ForegroundColor Cyan }
} else {
    Bad '未找到 cloudflared Windows 服务'
}

$task = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object {
    $_.TaskName -like '*cloudflared*' -or $_.TaskName -like '*tunnel*' -or $_.TaskName -like '*Cloudflare*'
}
if ($task) {
    foreach ($t in $task) { Write-Host ("  计划任务: {0}  状态={1}" -f $t.TaskName, $t.State) -ForegroundColor Cyan }
} else {
    Bad '未找到 cloudflared 相关计划任务'
}

Sec '3. 凭据与配置位置（重启时要沿用）'
foreach ($d in @("$env:USERPROFILE\.cloudflared", 'C:\Program Files\cloudflared', 'C:\cloudflared', 'D:\电商数据分析系统')) {
    if (Test-Path -LiteralPath $d) {
        $files = Get-ChildItem -LiteralPath $d -File -ErrorAction SilentlyContinue |
                 Where-Object { $_.Name -match 'config|\.yml$|\.yaml$|\.json$|\.toml$' }
        if ($files) {
            foreach ($f in $files) { Write-Host ("  {0}" -f $f.FullName) -ForegroundColor Cyan }
        }
    }
}

Sec '4. 重启隧道'
$restarted = $false

# 方式 A：Windows 服务（最常见，也是最稳的）
if ($svc) {
    foreach ($s in $svc) {
        try {
            if ($s.Status -ne 'Stopped') { Stop-Service -Name $s.Name -Force -ErrorAction Stop }
            Start-Service -Name $s.Name -ErrorAction Stop
            Ok ("服务 {0} 已重启" -f $s.Name)
            $restarted = $true
        } catch {
            Bad ("重启服务 {0} 失败: {1}" -f $s.Name, $_.Exception.Message)
        }
    }
}

# 方式 B：计划任务
if (-not $restarted -and $task) {
    foreach ($t in $task) {
        try {
            Stop-ScheduledTask -TaskName $t.TaskName -ErrorAction SilentlyContinue
            Start-ScheduledTask -TaskName $t.TaskName -ErrorAction Stop
            Ok ("计划任务 {0} 已启动" -f $t.TaskName)
            $restarted = $true
        } catch {
            Bad ("启动计划任务 {0} 失败: {1}" -f $t.TaskName, $_.Exception.Message)
        }
    }
}

# 方式 C：裸进程 —— 停掉后按**原命令行**重启（命令行里通常带 tunnel 名或 token）
if (-not $restarted -and $proc) {
    foreach ($p in $proc) {
        $cmd = $p.CommandLine
        $exe = $p.ExecutablePath
        if (-not $exe) { $exe = 'cloudflared.exe' }

        # 去掉可执行文件本身，只留参数
        $args = ($cmd -replace '^\s*"[^"]*cloudflared(\.exe)?"\s*', '').Trim()

        # ★ 协议降级：QUIC → HTTP/2
        #   实测这台机隧道抖动时，两个域名是**各自独立**地失败
        #   （analytics 失败 7/20、auth 失败 2/20，且大多不同时失败），
        #   特征是 cloudflared↔Cloudflare 边缘的单条连接不稳定，
        #   而不是源站整体挂掉。
        #   QUIC 在部分国内网络上更容易抖动，HTTP/2 (TCP) 通常更稳。
        #   只在命令行里显式写了 --protocol quic 时才替换 —— 没写就用它自己的默认。
        $usedHttp2 = $false
        if ($args -match '(?i)(--protocol[= ]+|--protocol=)quic') {
            $args = $args -replace '(?i)(--protocol[= ]+)quic', '${1}http2'
            $usedHttp2 = $true
            Write-Host '     检测到 --protocol quic，降级为 http2（TCP 在此网络环境更稳）' -ForegroundColor Yellow
        }

        try {
            Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop
            Start-Sleep -Seconds 2
            Start-Process -FilePath $exe -ArgumentList $args -WindowStyle Hidden
            Ok ("已按原命令行重启 cloudflared (PID {0}){1}" -f $p.ProcessId, $(if ($usedHttp2) { ' [protocol=http2]' } else { '' }))
            Write-Host ("     新参数: {0}" -f $args) -ForegroundColor Cyan
            $restarted = $true
        } catch {
            Bad ("按原命令行重启失败: {1}" -f $_.Exception.Message)
            Write-Host "     原始命令行: $cmd" -ForegroundColor Yellow
        }
    }
}

if (-not $restarted) {
    Die '没有可用的重启方式（服务/计划任务/裸进程都没找到）。请把第 2、3 节的输出发我。'
}

Start-Sleep -Seconds 8

Sec '5. 验证'
try {
    $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -TimeoutSec 10 -UseBasicParsing
    Ok ("本地 health → HTTP {0}" -f $r.StatusCode)
} catch { Bad ("本地 health 失败: {0}" -f $_.Exception.Message) }

Write-Host "`n  公网验证（隧道生效后应变成 200 / 302，而不是 502）："
try {
    $r2 = Invoke-WebRequest -Uri 'https://analytics.hitechanalysis.top/api/shopee-analytics/health' -TimeoutSec 20 -UseBasicParsing
    Ok ("公网 health → HTTP {0}" -f $r2.StatusCode)
    Write-Host ("    {0}" -f $r2.Content)
} catch {
    Bad ("公网 health 仍失败: {0}" -f $_.Exception.Message)
    Bad '若仍 502：请把第 2 节的命令行原样发我，并检查 cloudflared 的日志输出。'
}

Sec '6. 部署版本核验（关键：runningCommit 才是部署完成的判据）'
try {
    $dep = Invoke-RestMethod -Uri 'http://127.0.0.1:3090/api/shopee-analytics/deploy/status' -TimeoutSec 15
    Write-Host ("  runningCommit        = {0}" -f $dep.runningCommit)
    Write-Host ("  lastDeployedCommit  = {0}" -f $dep.lastDeployedCommit)
    Write-Host ("  deployed            = {0}" -f $dep.deployed)
    if ($dep.runningCommit -like '4a1cd7ef*') {
        Ok '★ runningCommit = 4a1cd7ef —— 本次 WAC 守卫修复已真正上线。'
    } else {
        Bad ("runningCommit 不是 4a1cd7ef（当前 {0}）。" -f $dep.runningCommit)
        Bad '若容器是 47 分钟前 Up，说明部署可能没跑或被 CI 门槛 defer。'
        Bad '可手动触发： powershell -ExecutionPolicy Bypass -File "<仓库根>\shopee-analytics\deploy\auto-deploy.ps1" -Force'
    }
} catch {
    Bad ("读取 deploy/status 失败: {0}" -f $_.Exception.Message)
}

Sec '完成'
Write-Host '把完整输出发我。' -ForegroundColor Green
