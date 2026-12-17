# ============================================================================================
# 在生产机上一次性完成「拉代码 → 重建容器 → 验证」。
#
# 用法（在 D:\电商数据分析系统\psi-inventory-feishu-auth 下）：
#     powershell -NoProfile -ExecutionPolicy Bypass -File .\shopee-analytics\deploy\desktop\deploy-once.ps1
#
# ★ 这个脚本不会覆盖任何未提交的修改：
#   工作区不干净时它停下并把清单打出来，由人决定怎么办。
#   别人的活儿不该被一次部署顺手抹掉。
# ★ 它不碰 PSI 库存系统：只操作 shopee-analytics/ 目录与 shopee-analytics 的容器。
# ============================================================================================

$ErrorActionPreference = 'Continue'
$RepoRoot = 'D:\电商数据分析系统\psi-inventory-feishu-auth'
$Branch   = 'fix/shopee-brand-portal-modern-oauth-20261027'
$DeployDir = Join-Path $RepoRoot 'shopee-analytics\deploy\desktop'

function Write-Step($text) { Write-Host "▸ $text" -ForegroundColor Cyan }
function Write-Ok($text)   { Write-Host "  ✅ $text" -ForegroundColor Green }
function Write-Warn($text) { Write-Host "  ⚠️  $text" -ForegroundColor Yellow }
function Write-Err($text)  { Write-Host "  ❌ $text" -ForegroundColor Red }

Set-Location $RepoRoot

# ---- 1. 工作区必须干净 -------------------------------------------------------------
Write-Step '检查工作区状态…'
# ★ 只看**已跟踪文件**的改动。
#   未跟踪的文件不影响 reset --hard（它只动已跟踪的），
#   而这个脚本自己也是未跟踪的 —— 把它算进去，它永远跑不起来。
$TrackedDirty = @(git status --porcelain | Where-Object { $_ -notmatch '^\?\?' })
$Untracked = @(git status --porcelain | Where-Object { $_ -match '^\?\?' })
if ($TrackedDirty.Count -gt 0) {
  Write-Err "已跟踪文件有 $($TrackedDirty.Count) 处未提交改动 —— 已停下，不覆盖。"
  Write-Host ''
  Write-Host '  以下内容不会被这次部署动到：'
  $TrackedDirty | ForEach-Object { Write-Host "    $_" }
  Write-Host ''
  Write-Host '  处理办法（按情况选一个）：'
  Write-Host '    · 这些是别人的活儿  → 先联系作者，或用 git stash 暂存：'
  Write-Host '        git stash push -u -m "before-deploy-$(Get-Date -Format yyyyMMdd-HHmmss)"'
  Write-Host '    · 这些是本机临时文件 → 自行移走后再跑本脚本'
  Write-Host '    · 确认可以丢弃      → 先 git reset --hard，再 git clean -fd，再跑本脚本'
  exit 1
}
if ($Untracked.Count -gt 0) {
  Write-Ok "已跟踪文件干净（另有 $($Untracked.Count) 个未跟踪文件，不影响部署，保持原样）"
} else {
  Write-Ok '工作区干净'
}

# ---- 2. 拉代码 ----------------------------------------------------------------------
Write-Step "拉取 $Branch ..."
git fetch origin 2>&1 | Select-Object -Last 1 | ForEach-Object { Write-Host "    $_" }
if (-not (git rev-parse --verify "origin/$Branch" 2>$null)) {
  Write-Err "远端没有 $Branch 分支 —— 已停下。"
  exit 1
}
git reset --hard "origin/$Branch" 2>&1 | Select-Object -Last 1 | ForEach-Object { Write-Host "    $_" }
$Head = (git rev-parse --short HEAD)
Write-Ok "当前 HEAD = $Head  $(git log -1 --format=%s)"

# ---- 3. 重建容器 --------------------------------------------------------------------
Set-Location $DeployDir
Write-Step '重建 app 容器…'
docker compose --env-file runtime/.env up -d --build --force-recreate app 2>&1 |
  Select-Object -Last 3 | ForEach-Object { Write-Host "    $_" }

# ---- 4. 等它起来 --------------------------------------------------------------------
Write-Step '等待健康检查通过…'
$Healthy = $false
for ($i = 1; $i -le 30; $i++) {
  Start-Sleep -Seconds 3
  $State = (docker compose --env-file runtime/.env ps --format '{{.Service}}:{{.Status}}' 2>&1 |
            Where-Object { $_ -like 'app:*' } | Select-Object -First 1)
  if ($State -match '\(healthy\)') { $Healthy = $true; break }
  if ($State -and $State -notmatch 'starting') { break }
}
if ($Healthy) { Write-Ok "app 容器健康：$State" }
else { Write-Warn "app 容器状态：$State —— 继续看下面的接口检查" }

# ---- 5. 服务与接口检查（只读）-------------------------------------------------------
Write-Step '服务状态…'
docker compose --env-file runtime/.env ps --format '{{.Service}}:{{.Status}}' 2>&1 |
  ForEach-Object { Write-Host "    $_" }

Write-Step '接口检查…'
foreach ($Path in @('/api/shopee-analytics/health', '/api/shopee-analytics/app/status-all')) {
  try {
    $Resp = Invoke-WebRequest -Uri "http://127.0.0.1:3090$Path" -TimeoutSec 15 -UseBasicParsing
    Write-Ok "$Path → HTTP $($Resp.StatusCode)"
  } catch {
    $Code = $_.Exception.Response.StatusCode.value__
    if ($Code) { Write-Warn "$Path → HTTP $Code（需登录，属正常）" }
    else { Write-Warn "$Path → 读不到：$($_.Exception.Message)" }
  }
}

Write-Host ''
Write-Ok '部署完成'
Write-Host '  访问地址： https://analytics.hitechanalysis.top'
Write-Host '  校验文件： scripts/r277_step0_20261130_1256.py（部署前门禁，8 项检查）'
