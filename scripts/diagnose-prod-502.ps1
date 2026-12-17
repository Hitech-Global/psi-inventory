# diagnose-prod-502.ps1 — 生产 502 一键诊断（只读，不改任何东西）
#
# 用法：在生产台式机的 PowerShell 里粘贴执行（整段粘贴即可）。
# 只读诊断：不重启、不改配置、不删文件。
#
# 排查顺序与故障树：
#   502 = Cloudflare 边缘连不上源站。源站侧只有两种可能：
#     A) cloudflared 隧道进程没跑  → 最常见
#     B) app/oauth 容器没跑或崩了 → 隧道在，但源站无服务
#   先看 §1/§2 就能定位到 A 还是 B。

$ErrorActionPreference = 'Continue'

function Sec([string]$t) { Write-Host "`n========== $t ==========" -ForegroundColor Cyan }

Sec '0. 环境'
Write-Host ("机器: {0}" -f $env:COMPUTERNAME)
Write-Host ("用户: {0}" -f $env:USERNAME)
Write-Host ("时间: {0}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
Write-Host ("上次开机: {0}" -f (Get-CimInstance Win32_OperatingSystem).LastBootUpTime)

Sec '1. 隧道进程（cloudflared）★ 最可能的故障点'
$cf = Get-Process -Name 'cloudflared' -ErrorAction SilentlyContinue
if ($cf) {
    Write-Host "✅ cloudflared 正在运行 (PID $($cf.Id -join ', '))" -ForegroundColor Green
    $cf | ForEach-Object { Write-Host ("   启动时间: {0}" -f $_.StartTime) }
} else {
    Write-Host '❌ cloudflared 没有在运行  ← 极可能就是它' -ForegroundColor Red
    Write-Host '   （隧道挂 → analytics 与 auth 两个域名会同时 502，与现象一致）'
}

Sec '2. 本地源站直连（绕过隧道，判断容器是否活着）'
foreach ($p in @(@{port=3090;name='app  (shopee-analytics)'}, @{port=3091;name='oauth (shopee-oauth)'})) {
    try {
        $r = Invoke-WebRequest -Uri "http://127.0.0.1:$($p.port)/health" -TimeoutSec 8 -UseBasicParsing
        Write-Host ("✅ {0} :{1} → HTTP {2}  {3}" -f $p.name, $p.port, $r.StatusCode, ($r.Content.Substring(0,[Math]::Min(120,$r.Content.Length)))) -ForegroundColor Green
    } catch {
        Write-Host ("❌ {0} :{1} → {2}" -f $p.name, $p.port, $_.Exception.Message) -ForegroundColor Red
    }
}

Sec '3. Docker 引擎与容器'
try {
    docker version --format '{{.Server.Version}}' 2>&1 | ForEach-Object { Write-Host "Docker 引擎版本: $_" }
} catch {
    Write-Host '❌ Docker 引擎不可用  ← Docker Desktop 可能没起来' -ForegroundColor Red
}
Write-Host "`n-- 容器状态 --"
docker ps -a --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' 2>&1

Sec '4. 自动部署计划任务（决定 7f479c4b 能否自动上线）'
$task = Get-ScheduledTask -TaskName 'ShopeeAnalytics AutoDeploy' -ErrorAction SilentlyContinue
if ($task) {
    Write-Host "✅ 任务已注册  State=$($task.State)" -ForegroundColor Green
    $info = Get-ScheduledTaskInfo -TaskName 'ShopeeAnalytics AutoDeploy'
    Write-Host ("   上次运行: {0}   上次结果: {1}" -f $info.LastRunTime, $info.LastTaskResult)
    Write-Host ("   下次运行: {0}" -f $info.NextRunTime)
    if ($info.LastTaskResult -ne 0) {
        Write-Host ("   ⚠️ 上次运行返回码 {0}（0x{1:X}）" -f $info.LastTaskResult, $info.LastTaskResult) -ForegroundColor Yellow
    }
} else {
    Write-Host '❌ 找不到计划任务 ShopeeAnalytics AutoDeploy' -ForegroundColor Red
}

Sec '5. 部署状态文件与日志尾部'
$repo = $null
foreach ($cand in @('D:\电商数据分析系统\psi-inventory-feishu-auth','D:\电商数据分析系统')) {
    if (Test-Path -LiteralPath $cand) { $repo = $cand; break }
}
if (-not $repo) {
    # 退而求其次：在 D:\ 下找含 runtime 目录的仓库根
    $hit = Get-ChildItem -Path 'D:\' -Directory -ErrorAction SilentlyContinue |
           Where-Object { Test-Path (Join-Path $_.FullName 'shopee-analytics\deploy\desktop\runtime') } |
           Select-Object -First 1
    if ($hit) { $repo = $hit.FullName }
}
if ($repo) {
    Write-Host "仓库根: $repo" -ForegroundColor Green
    $rt = Join-Path $repo 'shopee-analytics\deploy\desktop\runtime'
    foreach ($f in @('.last-deployed-commit', '.deployed-source-version')) {
        $fp = Join-Path $rt $f
        if (Test-Path -LiteralPath $fp) {
            Write-Host ("{0} = {1}" -f $f, (Get-Content -LiteralPath $fp -Raw).Trim())
        } else {
            Write-Host ("{0} 不存在" -f $f) -ForegroundColor Yellow
        }
    }
    $log = Join-Path $rt 'auto-deploy.log'
    if (Test-Path -LiteralPath $log) {
        Write-Host "`n-- auto-deploy.log 最后 25 行 --" -ForegroundColor Yellow
        Get-Content -LiteralPath $log -Tail 25
    } else {
        Write-Host 'auto-deploy.log 不存在' -ForegroundColor Yellow
    }
} else {
    Write-Host '❌ 找不到生产仓库目录（试 D:\ 下的目录）' -ForegroundColor Red
}

Sec '6. 外网出口自查（DNS / GitHub 可达性 —— 历史故障高频点）'
try {
    $ip = (Resolve-DnsName -Name 'api.github.com' -Type A -ErrorAction Stop | Where-Object {$_.IPAddress} | Select-Object -First 1).IPAddress
    Write-Host "api.github.com 解析: $ip"
} catch { Write-Host "❌ DNS 解析 api.github.com 失败: $($_.Exception.Message)" -ForegroundColor Red }
try {
    $r = Invoke-WebRequest -Uri 'https://api.github.com/rate_limit' -TimeoutSec 15 -UseBasicParsing -Headers @{'User-Agent'='diag'}
    Write-Host "✅ GitHub API 可达 (HTTP $($r.StatusCode))" -ForegroundColor Green
} catch { Write-Host "❌ GitHub API 不可达: $($_.Exception.Message)" -ForegroundColor Red }

Sec '完成'
Write-Host '把以上输出发回给我，我据此给出准确的修复动作。' -ForegroundColor Green
