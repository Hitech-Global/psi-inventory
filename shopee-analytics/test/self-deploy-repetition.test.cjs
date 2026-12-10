'use strict';

// Contract checks complement the executable PowerShell regression test.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, 'deploy', name), 'utf8');
const install = read('install-self-deploy.ps1');
const driver = read('auto-deploy.ps1');
const deploy = read('deploy-analytics-windows.ps1');
const bootstrap = read('bootstrap-self-deploy.ps1');

assert.match(install, /-RepetitionDuration\s+\(New-TimeSpan -Days 3650\)/);
assert.match(install, /Register-ScheduledTask -TaskName \$taskName -Force/);
assert.doesNotMatch(install, /Unregister-ScheduledTask -TaskName \$taskName/);
assert.match(install, /IsInRole/);
assert.match(install, /if \(\$NoTask\)/);
assert.match(install, /-Branch \$Branch/);
assert.doesNotMatch(install, /NextRunTime\s+-le\s+\$nextBefore/);
assert.match(install, /Join-Path \$deployDir 'desktop\/runtime'/);
assert.match(driver, /Join-Path \$workDir 'deploy\/desktop\/runtime'/);
assert.match(driver, /archive\/\$remoteCommit\.zip/);
assert.ok(driver.indexOf('Invoke-RestMethod') < driver.indexOf('Invoke-WebRequest'));
assert.match(driver, /FileShare\]::None/);
assert.match(driver, /package-lock\.json/);
assert.match(driver, /skills\/shopee-gmv-max/);
assert.match(driver, /LastRunTime -ge \$startedAfter/);
assert.doesNotMatch(driver, /New-ScheduledTaskTrigger/);
assert.match(driver, /ForEach-Object \{ Write-Log \(\[string\]\$_\) \}/);
assert.match(deploy, /\$status\.runningCommit -eq \$SourceCommit/);
// Build/schema guard failures before cutover must preserve the live containers.
// After cutover, restore exact image IDs and verify both health endpoints.
assert.match(deploy, /function Restore-RunningServices/);
{
  const catchStart = deploy.indexOf('if (-not $cutoverStarted)');
  const restoreStart = deploy.indexOf('Restore-RunningServices -Reason $reason', catchStart);
  assert.ok(catchStart >= 0 && restoreStart > catchStart);
  const earlyFailure = deploy.slice(catchStart, restoreStart);
  assert.match(earlyFailure, /docker tag/);
  assert.match(earlyFailure, /exit 1/);
  assert.doesNotMatch(earlyFailure, /force-recreate|Invoke-DockerCompose/);
  const rollback = deploy.slice(deploy.indexOf('function Restore-RunningServices'), deploy.indexOf('# 引擎不可达时'));
  assert.match(rollback, /'up', '-d', '--no-build'/);
  assert.match(rollback, /docker tag/);
  assert.match(rollback, /\$imagesMatch/);
  assert.doesNotMatch(rollback, /'build'/);
}
// 引擎不可达时不能盲动（此时服务多半还在正常跑）。
assert.match(deploy, /if \(-not \$engine\.Ok\)[\s\S]{0,400}?exit 1/);
assert.match(deploy, /'ad-group-import-worker'/);
assert.match(deploy, /'--build-arg', "SHOPEE_SOURCE_COMMIT=\$SourceCommit"/);
assert.match(deploy, /'--no-build'/);
// ★ 2026-12-08 20:50 生产实测：引擎内部损坏时 docker info 退出码为 0，
//   输出却是 `request returned 500 Internal Server Error ...`。
//   只看退出码会打印「OK engine」—— 假阳性，后面每一步都必然失败。
{
  const recover = read('recover-analytics.ps1');
  assert.match(recover, /looksLikeVersion/, '引擎探测必须校验输出像不像版本号');
  assert.match(recover, /hasApiError/, '引擎探测必须识别 API 500 这种「活着但坏了」的状态');
  assert.match(recover, /\$apiBroken/, 'API 500 必须单独归类，并给出对应处置');
  assert.match(recover, /wsl --shutdown/, 'API 500 的处置里要包含 WSL 后端重置');
  assert.match(recover, /'up', '-d', '--no-build'|up -d --no-build/, '恢复只允许用已有镜像，不得构建');
}
assert.match(bootstrap, /IsInRole/);
assert.match(read('deploy-on-push.ps1'), /auto-deploy\.ps1/);
console.log('Deployment contract guards: ok');
