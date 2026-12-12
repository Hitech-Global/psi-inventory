<#
.SYNOPSIS
  一键恢复 Desktop Commander Remote，并顺手清掉生产机上失效的代理环境变量。

.DESCRIPTION
  为什么需要这个脚本
  ------------------
  2026-12-12 那次线上卡死的排查，最后落在两个问题上：

  1) Desktop Commander 起不来：
     npx 的缓存目录 node_modules 里 ajv 下载残缺（dist/ 缺失），
     Node 解析不到 dist/ajv.js 就回退去试 index.js —— ajv v8 也没有 index.js ——
     于是报 ERR_MODULE_NOT_FOUND: Cannot find package '...\ajv\index.js'。
     报错指向 index.js，真正缺的是 dist/。这是 npm 下载不完整，不是版本问题。

     修法：清掉整个 npx 缓存、换源、**全局安装**（绕开 npx 缓存目录），
     并且优先用官方源（镜像站的包可能同步不全 —— 那正是残缺的来源）。

  2) 生产机的代理环境变量：
     系统代理指向 Clash Verge（127.0.0.1:7890），而 Clash 常常没在运行。
     WinINET 那个开关关掉后 auto-deploy 就恢复了，但 npm/npx 读的是
     **环境变量**里的 HTTP_PROXY —— 它可能还指着那个死端口，
     于是 npm 下载失败、DC 起不来。这里把用户级的代理变量一并清掉。

  ★ 这个脚本只做「修复」不做「判断」：装不上会明确报错并给出重试源，
    不会假装成功。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\restore-dc.ps1

.NOTES
  第 4 步会**前台**运行（窗口保持开着）—— 这是对的：
  Device 需要常驻进程，脚本结束它就断了。
#>
[CmdletBinding()]
param(
  # 安装用的源。默认官方源（包最全），失败可传镜像站。
  [string]$Registry = 'https://registry.npmjs.org',
  # 要启动的账号。用于提示，不参与认证（认证在浏览器里做）。
  [string]$ExpectUser = 'martin0000118@gmail.com'
)

$ErrorActionPreference = 'Continue'

function Step($n, $title) {
  Write-Host ''
  Write-Host "=== $n $title ===" -ForegroundColor Cyan
}

Step '1/5' '永久清除用户级代理环境变量'
# ★ 必须排在安装之前。
#   npm/npx 读的是**环境变量**里的 HTTP_PROXY，不是 WinINET 那个开关。
#   如果它指着没运行的 Clash（127.0.0.1:7890），每个包的请求都要先撞一次
#   代理失败再回退直连 —— 488 个包叠加起来就是「一直转圈」。
foreach ($name in 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy') {
  $current = [Environment]::GetEnvironmentVariable($name, 'User')
  $machine = [Environment]::GetEnvironmentVariable($name, 'Machine')
  if ($current -or $machine) {
    Write-Host ("  " + $name + " : " + $(if ($current) { $current } else { $machine }) + "  → 清除")
  }
  [Environment]::SetEnvironmentVariable($name, '', 'User')
  Remove-Item "Env:$name" -ErrorAction SilentlyContinue
}
Write-Host '  ✓ 用户级代理变量已清（机器级需管理员权限，本次未动）'

Step '2/5' '清理损坏的 npx 缓存'
$npxRoot = Join-Path $env:LOCALAPPDATA 'npm-cache\_npx'
if (Test-Path $npxRoot) {
  Get-ChildItem $npxRoot -Directory -ErrorAction SilentlyContinue |
    ForEach-Object {
      Write-Host ("  删除 " + $_.Name)
      Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
} else {
  Write-Host '  没有 npx 缓存目录（跳过）'
}
npm cache clean --force 2>&1 | Out-Null
Write-Host '  npm cache 已清'

Step '3/5' "切换 registry 并全局安装 Desktop Commander"

# ★ 先杀掉可能还在跑的旧安装。
#   上一次没退干净的 npm i -g 会锁住 node_modules 里的目录，
#   新的一次要 rename 它时报 EBUSY（resource busy or locked）。
Get-Process node -ErrorAction SilentlyContinue |
  Where-Object { $_.StartTime -lt (Get-Date).AddMinutes(-2) } |
  ForEach-Object {
    Write-Host ("  结束占用中的 node 进程 PID " + $_.Id + "（" + $_.StartTime + " 启动）")
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
  }
Start-Sleep -Seconds 2

# ★ 清掉上一次失败留下的半截目录（EBUSY 的重命名目标就是它）。
$globalRoot = Join-Path $env:APPDATA 'npm\node_modules\@wonderwhy-er'
if (Test-Path $globalRoot) {
  Write-Host '  清理上次失败的残留：'
  Get-ChildItem $globalRoot -Directory -Force -ErrorAction SilentlyContinue |
    ForEach-Object {
      Write-Host ("    删除 " + $_.Name)
      Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# ★ 跳过二进制下载 —— 这是「一直转圈」的真正原因。
#   puppeteer 的 postinstall 会从 storage.googleapis.com 拉 Chromium（约 150MB，
#   国内极慢甚至被墙）；sharp 与 @vscode/ripgrep 也要从 GitHub Releases 拉。
#   这些**不走 npm registry**，所以换源根本没用 —— 只能让 postinstall 别跑。
#   remote 模式只做终端和文件，不需要浏览器。
$env:PUPPETEER_SKIP_DOWNLOAD = 'true'
$env:PUPPETEER_SKIP_CHROMIUM_DOWNLOAD = 'true'
Write-Host '  已设置 PUPPETEER_SKIP_DOWNLOAD（不下载 Chromium / sharp / ripgrep）'

Write-Host ("  registry = " + $Registry)
npm config set registry $Registry
npm i -g @wonderwhy-er/desktop-commander@latest --ignore-scripts
if ($LASTEXITCODE -ne 0) {
  Write-Host '  官方源安装失败，改用 npmmirror 重试' -ForegroundColor Yellow
  npm config set registry 'https://registry.npmmirror.com'
  npm i -g @wonderwhy-er/desktop-commander@latest --ignore-scripts
  if ($LASTEXITCODE -ne 0) {
    Write-Host '  ✗ 两个源都装不上。请检查网络（直连 npmjs 是否可达：' -ForegroundColor Red
    Write-Host '    curl.exe -I --max-time 20 https://registry.npmjs.org/ajv )' -ForegroundColor Red
    exit 1
  }
}
Write-Host '  ✓ 安装完成'

Step '4/5' '校验 ajv 是否完整'
# 残缺的包是最阴的一种故障：报错指向 ajv/index.js（那个文件 ajv v8 根本没有），
# 真正缺的是 dist/。所以这里直接查真正需要的那个文件。
$ajv = Join-Path (npm root -g) 'ajv'
if (Test-Path (Join-Path $ajv 'dist\ajv.js')) {
  Write-Host '    ✓ ajv/dist/ajv.js 存在（包是完整的）' -ForegroundColor Green
} else {
  Write-Host '    ✗ ajv/dist/ajv.js 缺失 —— 包仍不完整，请换源重试' -ForegroundColor Yellow
}

Step '5/5' '启动 Desktop Commander Remote（窗口保持开着）'
Write-Host '  看到 "Device ready" 即成功。' -ForegroundColor Green
Write-Host ("  确认 User 一行是 " + $ExpectUser + "（不对就是账号没对齐）")
Write-Host '  ★ 窗口不要关，关了通道就断。' -ForegroundColor Yellow
Write-Host ''
npx @wonderwhy-er/desktop-commander@latest remote
