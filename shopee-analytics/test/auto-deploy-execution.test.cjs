'use strict';

// Execute the real driver with mocked network, Docker, task scheduler and copy
// commands. All files are confined to a disposable test workspace.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const candidates = [process.env.PWSH_PATH, '/tmp/pwshx/pwsh', 'pwsh', 'powershell'].filter(Boolean);
const shell = candidates.find(candidate => spawnSync(candidate, ['-NoProfile', '-Command', 'exit 0']).status === 0);
if (!shell) {
  console.log('PowerShell execution regression skipped: install pwsh or set PWSH_PATH.');
  process.exit(0);
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-execution-'));
const driver = path.resolve(__dirname, '../deploy/auto-deploy.ps1');
const sha = 'a'.repeat(40);
const quote = text => "'" + text.replace(/'/g, "''") + "'";
const scenarios = [
  ['success', 0, true],
  ['noop', 0, true],
  ['download-failure', 1, false],
  ['dns-fallback', 0, true],
  ['dns-fallback-failure', 1, false],
  ['copy-failure', 1, false],
  ['deploy-failure', 1, false],
  ['invalid-sha', 1, false],
  ['locked', 0, false],
  ['interactive', 0, true],
];
try {
  for (const [scenario, expectedCode, shouldRecord] of scenarios) {
    const workspace = path.join(temp, scenario);
    const runtime = path.join(workspace, 'shopee-analytics/deploy/desktop/runtime');
    fs.mkdirSync(runtime, { recursive: true });
    if (scenario === 'noop') fs.writeFileSync(path.join(runtime, '.last-deployed-commit'), sha);
    const harness = path.join(workspace, 'harness.ps1');
    fs.writeFileSync(harness, `
$ErrorActionPreference = 'Stop'
$scenario = ${quote(scenario)}
$workspace = ${quote(workspace)}
$runtime = ${quote(runtime)}
$sha = '${sha}'
$script:networkCalls = 0
$script:taskPolls = 0
function Invoke-RestMethod {
    param($Uri, $Headers, $TimeoutSec, $ErrorAction)
    $script:networkCalls++
    if ($scenario -eq 'locked') { throw 'Lock failed to exclude network work' }
    if ($scenario -eq 'invalid-sha') { return @{ sha = 'not-a-sha' } }
    return @{ sha = $sha }
}
function Invoke-WebRequest {
    param($Uri, $OutFile, [switch]$UseBasicParsing, $TimeoutSec, $ErrorAction)
    if ($scenario -eq 'noop') { throw 'No-op must not download an archive' }
    if ($Uri -notlike "*/archive/$sha.zip") { throw "Archive is not pinned: $Uri" }
    if ($scenario -in @('download-failure', 'dns-fallback', 'dns-fallback-failure')) { throw 'Simulated download failure' }
    [IO.File]::WriteAllText($OutFile, 'fixture')
}
function Resolve-DnsName {
    if ($scenario -eq 'download-failure') { throw 'DNS unavailable' }
    return @{ IPAddress = '192.0.2.1' }
}
function curl.exe {
    param([Parameter(ValueFromRemainingArguments=$true)]$NativeArguments)
    if ($NativeArguments -contains '--insecure' -or $NativeArguments -contains '-k') { throw 'TLS verification must remain enabled' }
    if ($NativeArguments -notcontains 'codeload.github.com:443:192.0.2.1' -or $NativeArguments[-1] -ne "https://codeload.github.com/Hitech-Global/psi-inventory/zip/$sha") { throw 'Incorrect archive fallback target' }
    $outputIndex = [array]::IndexOf($NativeArguments, '--output')
    if ($scenario -eq 'dns-fallback-failure') { $global:LASTEXITCODE = 6; return 'DNS fallback failed' }
    [IO.File]::WriteAllText($NativeArguments[$outputIndex + 1], 'fixture')
    $global:LASTEXITCODE = 0
}
function Expand-Archive {
    param($Path, $DestinationPath, [switch]$Force, $ErrorAction)
    $root = Join-Path $DestinationPath 'fixture'
    New-Item -ItemType Directory -Path (Join-Path $root 'shopee-analytics/deploy') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $root 'skills/shopee-gmv-max') -Force | Out-Null
    Set-Content -Path (Join-Path $root 'package.json') -Value '{}'
    Set-Content -Path (Join-Path $root 'package-lock.json') -Value '{}'
    Set-Content -Path (Join-Path $root 'shopee-analytics/deploy/deploy-analytics-windows.ps1') -Value '# fixture'
}
function robocopy {
    param($Source, $Destination, [Parameter(ValueFromRemainingArguments=$true)]$Rest)
    if ($scenario -eq 'copy-failure') { $global:LASTEXITCODE = 8; return 'Simulated copy failure' }
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    if (Test-Path (Join-Path $Source 'deploy')) {
        Copy-Item -Path (Join-Path $Source 'deploy') -Destination $Destination -Recurse -Force
    }
    $global:LASTEXITCODE = 1
}
function docker {
    if ($scenario -eq 'interactive') { $global:LASTEXITCODE = 1; return 'engine unavailable' }
    $global:LASTEXITCODE = 0
}
function powershell {
    param([Parameter(ValueFromRemainingArguments=$true)]$NativeArguments)
    if ($NativeArguments -notcontains '-SkipPull' -or $NativeArguments -notcontains $sha) {
        throw 'Deployment did not receive the immutable source SHA'
    }
    Set-Content -Path (Join-Path $runtime 'child-called') -Value 'yes'
    $global:LASTEXITCODE = if ($scenario -eq 'deploy-failure') { 9 } else { 0 }
    'child progress line'
}
function Get-CimInstance { return @{ UserName = 'fixture-user' } }
function New-ScheduledTaskAction { return @{} }
function New-ScheduledTaskPrincipal { return @{} }
function New-ScheduledTaskSettingsSet { return @{} }
function Register-ScheduledTask { }
function Start-ScheduledTask { }
function Stop-ScheduledTask { }
function Start-Sleep { }
function Get-ScheduledTask {
    if ($script:taskPolls -eq 1) { return @{ State = 'Running' } }
    return @{ State = 'Ready' }
}
function Get-ScheduledTaskInfo {
    $script:taskPolls++
    if ($script:taskPolls -eq 1) {
        # A stale success record must never be accepted while the task runs.
        return @{ LastRunTime = (Get-Date).AddDays(-1); LastTaskResult = 0 }
    }
    Set-Content -Path (Join-Path $runtime 'interactive-verified') -Value $script:taskPolls
    return @{ LastRunTime = Get-Date; LastTaskResult = 0 }
}
$held = $null
if ($scenario -eq 'locked') {
    $held = [IO.File]::Open((Join-Path $runtime 'auto-deploy.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
}
try {
    & ${quote(driver)} -RepoRoot $workspace
    $result = $LASTEXITCODE
} finally {
    if ($held) { $held.Dispose() }
}
exit $result
`, 'utf8');
    const result = spawnSync(shell, ['-NoProfile', '-File', harness], { encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, expectedCode, `${scenario}\n${result.stdout}\n${result.stderr}`);
    const state = path.join(runtime, '.last-deployed-commit');
    assert.equal(fs.existsSync(state), shouldRecord, `${scenario}: success record existence`);
    if (shouldRecord) assert.equal(fs.readFileSync(state, 'utf8'), sha);
    if (scenario === 'success') {
      assert.equal(fs.readFileSync(path.join(workspace, 'package.json'), 'utf8').trim(), '{}');
      assert.ok(fs.existsSync(path.join(workspace, 'skills/shopee-gmv-max')));
      assert.ok(fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8').includes('child progress line'));
    }
    if (scenario === 'interactive') {
      assert.equal(fs.readFileSync(path.join(runtime, 'interactive-verified'), 'utf8').trim(), '2');
      assert.equal(fs.readFileSync(path.join(runtime, '.deployed-source-version'), 'utf8'), sha);
    }
    console.log(`PowerShell driver scenario passed: ${scenario}`);
  }
  // Execute the real Compose resolver with SYSTEM-like missing-plugin behavior.
  const deployment = fs.readFileSync(path.resolve(__dirname, '../deploy/deploy-analytics-windows.ps1'), 'utf8');
  const composeBlock = deployment.slice(deployment.indexOf('# Resolve Compose independently'), deployment.indexOf("Write-Step '1/7 当前版本'"));
  for (const scenario of ['compose-plugin', 'standalone-fallback', 'compose-missing']) {
    const harness = path.join(temp, `compose-${scenario}.ps1`);
    fs.writeFileSync(harness, `
$ErrorActionPreference = 'Stop'
$scenario = '${scenario}'
$dockerCmd = @{ Source = 'fixture-docker' }
function Fail { param($message); Write-Host $message; exit 1 }
function fixture-docker {
    param([Parameter(ValueFromRemainingArguments=$true)]$NativeArguments)
    if ($scenario -ne 'compose-plugin') { $global:LASTEXITCODE = 125; return 'compose plugin unavailable' }
    if ($NativeArguments -notcontains 'compose') { throw 'Compose prefix missing' }
    $global:LASTEXITCODE = 0
    'fixture-compose-output'
}
function Test-Path { return $scenario -eq 'standalone-fallback' }
function Join-Path { return 'fixture-compose' }
function fixture-compose {
    param([Parameter(ValueFromRemainingArguments=$true)]$NativeArguments)
    if ($NativeArguments -contains 'compose') { throw 'Standalone compose must not receive compose prefix' }
    $global:LASTEXITCODE = 0
    'fixture-compose-output'
}
${composeBlock}
$result = Invoke-DockerCompose -Quiet -Arguments @('--env-file', 'runtime/.env', 'ps', '-q', 'postgres')
if ($result -ne 'fixture-compose-output') { throw 'Compose output was replaced by exit code' }
exit 0
`, 'utf8');
    const result = spawnSync(shell, ['-NoProfile', '-File', harness], { encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, scenario === 'compose-missing' ? 1 : 0, `${scenario}\n${result.stdout}\n${result.stderr}`);
    console.log(`Compose resolution scenario passed: ${scenario}`);
  }

  // Execute the actual deployment verification block with deterministic time.
  const deployText = fs.readFileSync(path.resolve(__dirname, '../deploy/deploy-analytics-windows.ps1'), 'utf8');
  const verification = deployText.slice(deployText.indexOf("Write-Step '7/7 验证'"));
  for (const scenario of ['healthy', 'health-failure', 'version-mismatch', 'oauth-failure']) {
    const harness = path.join(temp, `verification-${scenario}.ps1`);
    fs.writeFileSync(harness, `
$SourceCommit = '${sha}'
$scenario = '${scenario}'
$script:clock = [datetime]'2026-12-08T12:00:00'
function Get-Date { $script:clock = $script:clock.AddSeconds(61); return $script:clock }
function Start-Sleep { }
function Write-Step { }
function Fail { param($message); Write-Host $message; exit 1 }
function Invoke-WebRequest {
    param($Uri, [switch]$UseBasicParsing, $TimeoutSec, $ErrorAction)
    if ($scenario -eq 'health-failure') { throw 'health failed' }
    if ($scenario -eq 'oauth-failure' -and $Uri -like '*3091*') { throw 'oauth failed' }
    return @{ StatusCode = 200 }
}
function Invoke-RestMethod {
    if ($scenario -eq 'version-mismatch') { return @{ runningCommit = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } }
    return @{ runningCommit = $SourceCommit }
}
${verification}
`, 'utf8');
    const result = spawnSync(shell, ['-NoProfile', '-File', harness], { encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, scenario === 'healthy' ? 0 : 1, `${scenario}\n${result.stdout}\n${result.stderr}`);
    console.log(`Deployment verification scenario passed: ${scenario}`);
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
