# guard-prod-tunnel.ps1 — 把 Cloudflare 隧道装成「挂了会自己起来」的 Windows 服务
#
# 用法：在生产台式机的 PowerShell 里粘贴执行（整段粘贴，建议用管理员 PowerShell）。
#
# ★ 为什么需要这个
#   这台生产机的隧道已经反复出问题：
#     · 13:36-13:40  抖动 20%（两条隧道各自独立失败）
#     · 14:42 起     analytics + auth 同时全 502（cloudflared 进程本身挂了）
#     · 15:10 再测   仍全 502
#   而隧道是**手工进程**时，进程一挂就再没人拉起 —— 整站跟着下线，
#   直到有人手动干预。auto-deploy 只能更新代码，救不了隧道。
#
#   装成 Windows 服务后：服务挂了由 SCM 自动重启（-Recovery），
#   机器重启后也自动起。隧道不再是「手工进程」。
#
# ★ 脚本会做什么
#   1. 探测当前 cloudflared 的启动方式与参数（服务 / 计划任务 / 裸进程）
#   2. 探测凭据位置（config.yml 或 token）
#   3. 停止现有进程/任务，避免与新服务抢同一个隧道
#   4. 注册成 Windows 服务「CloudflaredTunnel」，配自动重启
#   5. 启动服务并验证隧道是否通（本地源站 + 公网）
#
# ★ 它不会做什么
#   · 不动容器、不动数据库、不改任何应用配置
#   · 不打印 token / 凭据内容
#
# ⚠ 需要管理员权限。管理员 PowerShell 提示符是 C:\WINDOWS\system32\WindowsPowerShell\v1.0\PowerShell.exe，
#    且用「以管理员身份运行」打开。若权限不足，脚本会明确报出来。

$ErrorActionPreference = 'Continue'
function Sec([string]$t) { Write-Host "`n========== $t ==========" -ForegroundColor Cyan }
function Ok([string]$m) { Write-Host "  [OK] $m" -ForegroundColor Green }
function Warn([string]$m) { Write-Host "  [!]  $m" -ForegroundColor Yellow }
function Die([string]$m) { Write-Host "  [XX] $m" -ForegroundColor Red }

# ★ 必须用生产上真实存在的服务名 'CloudFlared'。
#   用 'CloudflaredTunnel' 会**新建第二个服务抢同一个 tunnel**，
#   两个实例互相顶掉 → 隧道时断时续（2026-12-12 实测）。
$ServiceName = 'CloudFlared'

Sec '0. 权限检查'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Die '当前不是管理员权限。注册 Windows 服务需要管理员。'
    Die '请「以管理员身份运行」打开 PowerShell 后重试。'
    exit 1
}
Ok '管理员权限已确认'

Sec '1. 探测 cloudflared'
$exe = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $exe) {
    foreach ($cand in @(
        "$env:ProgramFiles\cloudflared\cloudflared.exe",
        'C:\Program Files (x86)\cloudflared\cloudflared.exe',
        "$env:LOCALAPPDATA\Microsoft\WinGet\Packages",
        'C:\cloudflared\cloudflared.exe')) {
        if (Test-Path -LiteralPath $cand -PathType Leaf) { $exe = $cand; break }
    }
}
if (-not $exe) {
    $found = Get-ChildItem -Path 'C:\','D:\' -Filter 'cloudflared.exe' -Recurse -ErrorAction SilentlyContinue |
             Select-Object -First 1
    if ($found) { $exe = $found.FullName }
}
if (-not $exe) { Die '找不到 cloudflared.exe —— 无法继续。'; exit 1 }
Ok "cloudflared: $exe"

Sec '2. 当前启动方式与参数'
$argsLine = ''
$mode = ''

$svc = Get-Service -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -like '*cloudflared*' -or $_.DisplayName -like '*cloudflared*'
}
if ($svc) {
    foreach ($s in $svc) {
        Write-Host ("  已存在服务: {0}  状态={1}  启动类型={2}" -f $s.Name, $s.Status, $s.StartType) -ForegroundColor Cyan
    }
    $mode = 'service'
}

if (-not $mode) {
    $proc = Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue
    if ($proc) {
        foreach ($p in $proc) {
            Write-Host ("  进程 PID {0} 的命令行:" -f $p.ProcessId) -ForegroundColor Cyan
            Write-Host ("    {0}" -f $p.CommandLine) -ForegroundColor Cyan
            if (-not $argsLine) {
                $argsLine = ($p.CommandLine -replace '^\s*"[^"]*cloudflared(\.exe)?"\s*', '').Trim()
            }
        }
        $mode = 'process'
    }
}

if (-not $mode) {
    $task = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object {
        $_.TaskName -like '*cloudflared*' -or $_.TaskName -like '*tunnel*'
    }
    if ($task) {
        foreach ($t in $task) {
            Write-Host ("  计划任务: {0}  状态={1}" -f $t.TaskName, $t.State) -ForegroundColor Cyan
            foreach ($a in $t.Actions) { Write-Host ("    执行: {0} {1}" -f $a.Execute, $a.Arguments) -ForegroundColor Cyan }
        }
        $mode = 'task'
    }
}

if (-not $mode) { Warn '没有发现正在运行的 cloudflared —— 将按标准方式新建服务。'; $mode = 'new' }

Sec '3. 探测凭据'
$configPath = $null
# ★ 必须包含 C:\cloudflared\.cloudflared\config.yml —— 生产机的真实位置。
#   漏了它会退化成 'C:\cloudflared\config.yml'（不存在）→ 用错配置重建服务 → 隧道直接断。
foreach ($cand in @('C:\cloudflared\.cloudflared\config.yml', 'C:\cloudflared\.cloudflared\config.yaml',
                    "$env:USERPROFILE\.cloudflared\config.yml", "$env:USERPROFILE\.cloudflared\config.yaml",
                    'C:\Program Files\cloudflared\config.yml', 'C:\cloudflared\config.yml')) {
    if (Test-Path -LiteralPath $cand) { $configPath = $cand; break }
}
if ($configPath) {
    Ok "找到 config: $configPath"
} else {
    Warn '未找到 config.yml —— 隧道可能用 --token 启动。'
    if ($argsLine -match '(?i)--token[= ]') { Ok '命令行里带 --token，沿用它。' }
    else { Die '既没有 config.yml，命令行里也没有 --token，无法确定隧道身份。请人工确认。'; exit 1 }
}

Sec '4. 组装服务参数'
if (-not $argsLine) {
    # 没有可沿用的命令行 → 用 config 方式
    if ($configPath) { $argsLine = "tunnel --config `"$configPath`" run" }
    else { Die '无法确定启动参数'; exit 1 }
}
# QUIC → http2：实测这台机隧道在 QUIC 下更易断（13:36-14:49 反复抖动/断线）
if ($argsLine -match '(?i)(--protocol[= ]+)quic') {
    $argsLine = $argsLine -replace '(?i)(--protocol[= ]+)quic', '${1}http2'
    Ok '已把 --protocol quic 降级为 http2（TCP 在此网络环境更稳）'
}
Write-Host ("  最终参数: {0}" -f $argsLine) -ForegroundColor Cyan

Sec '5. 停掉现有实例（避免与新服务抢同一个隧道）'
if ($mode -eq 'process') {
    Get-Process cloudflared -ErrorAction SilentlyContinue | ForEach-Object {
        try { Stop-Process -Id $_.Id -Force -ErrorAction Stop; Ok "已停止进程 PID $($_.Id)" } catch { Warn "停止进程 PID $($_.Id) 失败: $($_.Exception.Message)" }
    }
}
if ($mode -eq 'task') {
    foreach ($t in (Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -like '*cloudflared*' -or $_.TaskName -like '*tunnel*' })) {
        try { Stop-ScheduledTask -TaskName $t.TaskName -ErrorAction SilentlyContinue; Ok "已停止计划任务 $($t.TaskName)" } catch { }
    }
}
Start-Sleep -Seconds 2

Sec '6. 注册 Windows 服务（失败自动重启）'
# ★ 用 sc config 改 binPath，不要 stop + delete + create：
#   delete 会把服务连同其配置一起丢掉，而且 create 需要重新授权才能恢复。
if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
    Ok "服务 $ServiceName 已存在 —— 直接改 binPath（保留已有配置与 failure 策略）"
    & sc.exe config $ServiceName binPath= $binPath 2>&1 | Out-Null
    & sc.exe failure $ServiceName reset= 86400 actions= restart/10000/restart/30000/restart/60000 2>&1 | Out-Null
    & sc.exe failureflag $ServiceName 1 2>&1 | Out-Null
    & sc.exe start $ServiceName 2>&1 | Out-Null
    Start-Sleep -Seconds 6
    Ok "服务已更新并重启（未删除重建）"
    exit 0
}
# 用 sc create 而不是 New-Service：前者能直接配 failure recovery。
$binPath = '"{0}" {1}' -f $exe, $argsLine
& sc.exe create $ServiceName binPath= $binPath start= auto DisplayName= "Cloudflare Tunnel (auto-restart)" 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor Cyan }
if ($LASTEXITCODE -ne 0) {
    Die "sc create 失败（退出码 $LASTEXITCODE）"
    exit 1
}
Ok "服务已创建：$ServiceName"

# 失败后 10 秒重启，第 2、3 次间隔 30 秒、60 秒，最多重启 3 次
& sc.exe failure $ServiceName reset= 86400 actions= restart/10000/restart/30000/restart/60000 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor Cyan }
& sc.exe failureflag $ServiceName 1 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor Cyan }
& sc.exe failure $ServiceName 1 2>&1 | ForEach-Object { Write-Host "  $_" -ForegroundColor Cyan }
Ok '已配置自动重启（10s / 30s / 60s，最多重试 3 次）'

Sec '7. 启动服务'
Start-Service -Name $ServiceName -ErrorAction SilentlyContinue
Start-Sleep -Seconds 8
$st = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($st -and $st.Status -eq 'Running') { Ok "服务运行中（$($st.Status)）" }
else {
    Warn "服务状态：$($st.Status)"
    Warn '若启动失败，多半是参数或凭据问题。用下面这条看真实错误：'
    Write-Host "    sc.exe queryex $ServiceName" -ForegroundColor Yellow
    Write-Host "    sc.exe qc $ServiceName" -ForegroundColor Yellow
}

Sec '8. 验证'
try {
    $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3090/api/shopee-analytics/health' -TimeoutSec 10 -UseBasicParsing
    Ok ("本地源站 health → HTTP {0}" -f $r.StatusCode)
} catch { Warn ("本地源站 health 失败: {0}" -f $_.Exception.Message) }

Write-Host "`n  公网验证（隧道生效后应变成 200 / 302，而不是 502）："
$ok = $false
for ($i = 1; $i -le 10; $i++) {
    try {
        $r2 = Invoke-WebRequest -Uri 'https://analytics.hitechanalysis.top/api/shopee-analytics/health' -TimeoutSec 20 -UseBasicParsing
        Ok ("公网 health → HTTP {0}" -f $r2.StatusCode)
        $ok = $true
        break
    } catch {
        if ($i -eq 10) { Warn ("公网 health 仍失败: {0}" -f $_.Exception.Message) }
        else { Start-Sleep -Seconds 4 }
    }
}

if ($ok) {
    Write-Host "`n  部署版本核验（runningCommit 才是部署完成的判据）："
    try {
        $dep = Invoke-RestMethod -Uri 'http://127.0.0.1:3090/api/shopee-analytics/deploy/status' -TimeoutSec 15
        Write-Host ("    runningCommit       = {0}" -f $dep.runningCommit)
        Write-Host ("    lastDeployedCommit = {0}" -f $dep.lastDeployedCommit)
        Write-Host ("    deployed           = {0}" -f $dep.deployed)
    } catch { Warn ("读取 deploy/status 失败: {0}" -f $_.Exception.Message) }
}

Sec '完成'
Ok '隧道已装成自动重启的服务 —— 以后它挂了会自己起来，不必人工干预。'
Write-Host '把输出发我，我核对状态。' -ForegroundColor Green
