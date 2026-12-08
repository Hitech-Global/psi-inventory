<#
.SYNOPSIS
    自部署钩子（入口薄封装）—— 真正的逻辑在 auto-deploy.ps1 里。

.DESCRIPTION
    ★ 为什么留这个文件 ——
      2026-12-07 注册的那个计划任务，动作写死的是这个路径：
        powershell -File <repo>\shopee-analytics\deploy\deploy-on-push.ps1
      而**重新注册任务需要管理员权限**（非管理员 shell 会报「拒绝访问」）。
      → 所以这里不删它，而是把它变成转发器：
        任务不用重注册，只要这个文件的内容刷新了，任务就跑的是新逻辑 ✅
      （安装脚本每次都会用归档里的最新脚本覆盖生产目录里的 deploy\*.ps1 ✅）

    ★ 真正的实现：auto-deploy.ps1
      —— 取代码走 GitHub 归档（不依赖 git）、docker 不可达时转交登录会话、
         成功才记账。细节见那个文件。

.PARAMETER Branch
    跟踪哪个分支。

.PARAMETER Force
    不管有没有新提交都部署一次。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File deploy-on-push.ps1
    powershell -ExecutionPolicy Bypass -File deploy-on-push.ps1 -Force
#>
[CmdletBinding()]
param(
    [string]$Branch = 'fix/shopee-brand-portal-modern-oauth-20261027',
    [switch]$Force
)

$ErrorActionPreference = 'Continue'

$autoDeploy = Join-Path $PSScriptRoot 'auto-deploy.ps1'
if (-not (Test-Path $autoDeploy)) {
    Write-Output "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] ✗ 找不到 $autoDeploy —— 退出"
    exit 1
}

Write-Output "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] 转发到 auto-deploy.ps1（取代码已改走 GitHub 归档，不再依赖 git）"
if ($Force) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $autoDeploy -Branch $Branch -Force
}
else {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $autoDeploy -Branch $Branch
}
exit $LASTEXITCODE
