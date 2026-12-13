'use strict';

// Execute the real driver with mocked network, Docker, task scheduler and copy
// commands. All files are confined to a disposable test workspace.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// ★ 探测要验「核心 cmdlet 真的能用」，不能只看进程能不能启动。
//   macOS 会定期清理 /tmp：留下一个能启动、但模块已被删光的 pwsh
//   （连 Write-Output / Join-Path 都不认），只探 `exit 0` 会误判它可用，
//   于是测试跑起来后报一堆看不懂的「cmdlet 不存在」。
//   验一个真实 cmdlet，才能把「没有可用的 pwsh」和「pwsh 坏了」区分开。
function findWorkingShell() {
  const candidates = [process.env.PWSH_PATH, '/tmp/pwshx/pwsh', 'pwsh', 'powershell'].filter(Boolean);
  for (const candidate of candidates) {
    const probe = spawnSync(
      candidate,
      ['-NoProfile', '-Command', '(Get-Command Join-Path -ErrorAction SilentlyContinue) -ne $null'],
      { encoding: 'utf8', timeout: 30000 },
    );
    if (probe.status === 0 && /true/i.test(probe.stdout || '')) return candidate;
  }
  return null;
}
const shell = findWorkingShell();
if (!shell) {
  console.log('PowerShell execution regression skipped: no working pwsh (set PWSH_PATH to a working one).');
  process.exit(0);
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-execution-'));
const driver = path.resolve(__dirname, '../deploy/auto-deploy.ps1');
const sha = 'a'.repeat(40);
const quote = text => "'" + text.replace(/'/g, "''") + "'";
const scenarios = [
  ['success', 0, true],
  ['noop', 0, true],
  ['ci-pending', 0, false],
  ['ci-failure', 0, false],
  ['ci-wrong-commit', 0, false],
  ['compose-change', 0, false],
  ['download-failure', 1, false],
  ['dns-fallback', 0, true],
  ['dns-fallback-failure', 1, false],
  ['copy-failure', 1, false],
  ['deploy-failure', 1, false],
  ['invalid-sha', 1, false],
  ['locked', 0, false],
  ['interactive', 0, true],
  // 无放行标记时必须被拒绝：不部署、退出 0、不写成功记录。
  ['refused', 0, false],
];
try {
  for (const [scenario, expectedCode, shouldRecord] of scenarios) {
    const workspace = path.join(temp, scenario);
    const runtime = path.join(workspace, 'shopee-analytics/deploy/desktop/runtime');
    fs.mkdirSync(runtime, { recursive: true });
    fs.writeFileSync(path.join(runtime, '.env'), 'POSTGRES_USER=fixture\nPOSTGRES_DB=fixture\n');
    if (scenario === 'compose-change') fs.writeFileSync(path.join(runtime, '..', 'docker-compose.yml'), 'old-compose');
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
    if ($Uri -like '*/actions/workflows/*') {
        $ciSha = if ($scenario -eq 'ci-wrong-commit') { 'b' * 40 } else { $sha }
        $ciStatus = if ($scenario -eq 'ci-pending') { 'in_progress' } else { 'completed' }
        $ciConclusion = if ($scenario -eq 'ci-failure') { 'failure' } else { 'success' }
        return @{ workflow_runs = @(@{head_sha=$ciSha; event='push'; status=$ciStatus; conclusion=$ciConclusion}) }
    }
    if ($scenario -eq 'invalid-sha') { return @{ sha = 'not-a-sha' } }
    return @{ sha = $sha }
}
function Invoke-WebRequest {
    param($Uri, $OutFile, [switch]$UseBasicParsing, $TimeoutSec, $ErrorAction)
    if ($scenario -in @('noop','ci-pending','ci-failure','ci-wrong-commit')) { throw 'Deferred or no-op must not download an archive' }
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
    # ★ 部署现在只接受带 DC_DEPLOY_TRIGGER 的调用（见 auto-deploy.ps1 里的闸门）。
    #   这个 harness 模拟的就是 Desktop Commander 那条路径，所以要带上标记。
    #   'refused' 场景故意不带 —— 用来验证闸门确实会挡住非 DC 调用。
    if ($scenario -ne 'refused') { $env:DC_DEPLOY_TRIGGER = 'DesktopCommander' }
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
    if (scenario === 'compose-change') assert.equal(fs.readFileSync(path.join(runtime, '..', 'docker-compose.yml'), 'utf8'), 'old-compose');
    if (scenario === 'success') {
      assert.equal(fs.readFileSync(path.join(workspace, 'package.json'), 'utf8').trim(), '{}');
      assert.ok(fs.existsSync(path.join(workspace, 'skills/shopee-gmv-max')));
      assert.ok(fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8').includes('child progress line'));
    }
    if (scenario === 'refused') {
      const log = fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8');
      assert.ok(log.includes('Deployment refused'), '拒绝时必须在日志里写明 Deployment refused');
      assert.ok(
        !fs.existsSync(path.join(runtime, 'child-called')),
        '被拒绝的调用不得进入部署流程（child-called 只在真正部署时才写）',
      );
    }
    if (scenario === 'interactive') {
      assert.equal(fs.readFileSync(path.join(runtime, 'interactive-verified'), 'utf8').trim(), '2');
      assert.equal(fs.readFileSync(path.join(runtime, '.deployed-source-version'), 'utf8'), sha);
    }
    console.log(`PowerShell driver scenario passed: ${scenario}`);
  }
  // Execute the real Compose resolver with SYSTEM-like missing-plugin behavior.
  const deployment = fs.readFileSync(path.resolve(__dirname, '../deploy/deploy-analytics-windows.ps1'), 'utf8');
  const composeBlock = deployment.slice(deployment.indexOf('$composeExecutable = $dockerCmd.Source'), deployment.indexOf('# 引擎不可达时'));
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
if ($result.Output -ne 'fixture-compose-output') { throw 'Compose output was replaced by exit code' }
if ($result.Code -ne 0) { throw 'Compose exit code was lost' }
exit 0
`, 'utf8');
    const result = spawnSync(shell, ['-NoProfile', '-File', harness], { encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, scenario === 'compose-missing' ? 1 : 0, `${scenario}\n${result.stdout}\n${result.stderr}`);
    console.log(`Compose resolution scenario passed: ${scenario}`);
  }

  // Execute the actual deployment verification block with deterministic time.
  const deployText = fs.readFileSync(path.resolve(__dirname, '../deploy/deploy-analytics-windows.ps1'), 'utf8');
  const verification = deployText.slice(
    deployText.indexOf("Write-Step '7/7 验证'"),
    deployText.indexOf('    if (-not $verified) { throw'),
  );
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
if (-not $verified) { Write-Host "NOT_VERIFIED"; exit 1 }
Write-Host "VERIFIED"
exit 0
`, 'utf8');
    const result = spawnSync(shell, ['-NoProfile', '-File', harness], { encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, scenario === 'healthy' ? 0 : 1, `${scenario}\n${result.stdout}\n${result.stderr}`);
    console.log(`Deployment verification scenario passed: ${scenario}`);
  }

  // Post-cutover failure must restore the exact pre-deployment images.
  // Pre-cutover failure is tested separately: it must not recreate any service.
  const rollbackBlock = deployText.slice(deployText.indexOf('function Restore-RunningServices'), deployText.indexOf('\n# 引擎不可达时'));
  // 回滚场景使用独立工作目录，避免与驱动场景互相污染。
  const rollbackRoot = path.join(temp, 'rollback');
  for (const scenario of ['up-failure', 'version-mismatch', 'wrong-image', 'engine-down']) {
    const markerDir = path.join(rollbackRoot, scenario);
    fs.mkdirSync(markerDir, { recursive: true });
    const harness = path.join(markerDir, 'harness.ps1');
    fs.writeFileSync(harness, `
$ErrorActionPreference = 'Stop'
$scenario = '${scenario}'
$env:TEST_MARKER_DIR = ${quote(markerDir)}
$script:upCalls = 0
$script:buildCalls = 0
$previousImages = @{app='sha256:fixture-old'}
$previousRefs = @{app='shopee-analytics-app:latest'}
function Start-Sleep { }
# Host 输出在 harness 里会被框架接管，恢复函数可能刷屏 —— 替身掉它，只留文件断言。
function Write-Host { param($Object, $ForegroundColor) [Console]::WriteLine([string]$Object) }
# 回滚里的等待循环用真实时钟 —— 用递增时钟让它一轮就判定完，避免测试挂死。
$script:clock = [datetime]'2026-12-08T12:00:00'
function Get-Date { $script:clock = $script:clock.AddSeconds(60); return $script:clock }
function docker {
    param([Parameter(ValueFromRemainingArguments=$true)]$NativeArguments)
    if ($scenario -eq 'engine-down') { $global:LASTEXITCODE = 1; return 'Cannot connect to the Docker daemon' }
    $global:LASTEXITCODE = 0
    if ($NativeArguments[0] -eq 'tag') {
        if ($NativeArguments[1] -ne 'sha256:fixture-old' -or $NativeArguments[2] -ne 'shopee-analytics-app:latest') { throw 'Incorrect rollback tag' }
        Set-Content -Path (Join-Path $env:TEST_MARKER_DIR 'retagged') -Value 'yes'
        return
    }
    if ($NativeArguments[0] -eq 'inspect') {
        if ($scenario -eq 'wrong-image') { return 'sha256:wrong' }
        return 'sha256:fixture-old'
    }
    '27.0.0'
}
function Invoke-WebRequest {
    param($Uri, [switch]$UseBasicParsing, $TimeoutSec, $ErrorAction)
    if ($scenario -eq 'engine-down') { throw 'service down' }
    return [pscustomobject]@{ StatusCode = 200 }
}
function Invoke-DockerCompose {
    param([string[]]$Arguments, [switch]$Quiet, [switch]$AllowFailure)
    $joined = $Arguments -join ' '
    if ($joined -match '(^| )build( |$)') { $script:buildCalls++ }
    if ($joined -match 'up -d') {
        $script:upCalls++
        Set-Content -Path (Join-Path $env:TEST_MARKER_DIR 'up-calls') -Value $script:upCalls
    }
    # 回滚路径绝不能再次触发构建 —— 否则失败的构建会被无限重试。
    if ($script:buildCalls -gt 1) { throw 'Rollback must not rebuild images' }
    $code = 0
    if ($scenario -eq 'build-failure' -and $joined -match '(^| )build( |$)') { $code = 1 }
    if ($scenario -eq 'schema-failure' -and $joined -match '(^| )run( |$)') { $code = 1 }
    return [pscustomobject]@{ Code = $code; Output = @('fixture') }
}
# 该块依赖脚本内定义的 Test-DockerEngine —— 这里按原样提供（测试替身）。
function Test-DockerEngine {
    if ($scenario -eq 'engine-down') { return [pscustomobject]@{ Ok = $false; Detail = 'daemon unreachable' } }
    return [pscustomobject]@{ Ok = $true; Detail = '27.0.0' }
}
${rollbackBlock}
$ok = Restore-RunningServices -Reason 'simulated failure'
Set-Content -Path (Join-Path $env:TEST_MARKER_DIR 'restored') -Value ([string]$ok)
if (-not $ok) { exit 1 }
exit 0
`, 'utf8');
    const result = spawnSync(shell, ['-NoProfile', '-File', harness], { encoding: 'utf8', timeout: 20000 });
    // engine-down 无法恢复 → 必须返回失败，绝不能报成功。
    assert.equal(result.status, ['engine-down', 'wrong-image'].includes(scenario) ? 1 : 0, `${scenario}\n${result.stdout}\n${result.stderr}`);
    const restored = fs.readFileSync(path.join(markerDir, 'restored'), 'utf8').trim();
    assert.equal(restored, ['engine-down', 'wrong-image'].includes(scenario) ? 'False' : 'True', `${scenario}: restore result`);
    if (scenario !== 'engine-down') {
      const upCalls = fs.readFileSync(path.join(markerDir, 'up-calls'), 'utf8').trim();
      assert.equal(fs.readFileSync(path.join(markerDir, 'retagged'), 'utf8').trim(), 'yes');
      assert.ok(Number(upCalls) >= 1, `${scenario}: services must be restarted from existing images`);
    }
    console.log(`Rollback scenario passed: ${scenario}`);
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
