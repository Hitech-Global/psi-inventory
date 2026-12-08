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
assert.match(deploy, /if \(-not \$verified\) \{ Fail/);
assert.match(deploy, /'ad-group-import-worker'/);
assert.match(deploy, /'--build-arg', "SHOPEE_SOURCE_COMMIT=\$SourceCommit"/);
assert.match(deploy, /'--no-build'/);
assert.match(bootstrap, /IsInRole/);
assert.match(read('deploy-on-push.ps1'), /auto-deploy\.ps1/);
console.log('Deployment contract guards: ok');
