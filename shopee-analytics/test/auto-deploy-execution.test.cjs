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

// ★ harness 必须带 UTF-8 BOM。
//
//   PS 5.1 读**无 BOM** 的文件时按 ANSI 码页解码（中文 Windows 是 GBK）。
//   harness 里��中文注释（★、（）等），UTF-8 字节流被 GBK 解码时，
//   某些多字节序列的尾字节会把紧随其后的 0x0A（换行）当成自己的后半个字节吃掉，
//   于是「注释行」和下一行真实代码被粘成一行 —— 下一行被注释掉了。
//
//   实际症状：设置 $env:DC_DEPLOY_TRIGGER 的那行被并进注释，
//   驱动脚本读不到放行标记，于是记一句 "Deployment refused" 并退出 0，
//   测试表现为「成功场景没有写成功记录」—— 完全看不出是编码问题。
//
//   ★ 这组测试以前只在 macOS 上跑过（pwsh 按 UTF-8 读无 BOM 文件），
//     CI 上因为没有 pwsh 直接跳过，所以这个坑一直没暴露。
//     现在要拿到 Windows + PS 5.1 上真实执行的结果，就必须写 BOM。
const writeHarness = (file, content) => fs.writeFileSync(file, '\uFEFF' + content, 'utf8');

// ── git 增量取码的真实夹具 ────────────────────────────────────────
// 增量路径不能只靠「脚本里写了 fetch」来证明 —— 这里真的建一个本地
// file:// 远程仓库、真的 clone、真的让部署脚本去 fetch，
// 断言它**不下载归档**也能拿到代码并部署成功。
function git(args, cwd) {
  const result = spawnSync('git', args, { encoding: 'utf8', cwd, timeout: 30000 });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return (result.stdout || '').trim();
}

// ★ 夹具必须用**生产分支名**。
//   驱动脚本默认拉的是 fix/shopee-brand-portal-modern-oauth-20261027；
//   夹具如果建的是 main，fetch 会报「couldn't find remote ref」，
//   然后走降级路径 —— 表面上测试「通过」了（降级也成功），
//   实际根本没验证增量取码这条主路径。
const DEPLOY_BRANCH = 'fix/shopee-brand-portal-modern-oauth-20261027';

function prepareGitFixture(root) {
  const remote = path.join(root, 'remote.git');
  const seed = path.join(root, 'seed');
  fs.mkdirSync(root, { recursive: true });
  git(['init', '--bare', '-b', DEPLOY_BRANCH, remote]);
  git(['init', '-b', DEPLOY_BRANCH, seed]);
  // 仓库里必须有的构建输入（和 auto-deploy.ps1 的校验清单一致）。
  fs.mkdirSync(path.join(seed, 'shopee-analytics/deploy'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'shopee-analytics/deploy/deploy-analytics-windows.ps1'), '# fixture');
  fs.mkdirSync(path.join(seed, 'skills/shopee-gmv-max'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'skills/shopee-gmv-max/SKILL.md'), '# fixture');
  fs.writeFileSync(path.join(seed, 'package.json'), '{}');
  fs.writeFileSync(path.join(seed, 'package-lock.json'), '{}');
  git(['-c', 'user.email=fixture@example.com', '-c', 'user.name=fixture', 'add', '-A'], seed);
  git(['-c', 'user.email=fixture@example.com', '-c', 'user.name=fixture', 'commit', '-m', 'seed'], seed);
  git(['remote', 'add', 'origin', `file://${remote}`], seed);
  git(['push', 'origin', DEPLOY_BRANCH], seed);
  const commit = git(['rev-parse', 'HEAD'], seed);
  return { remote, remoteUrl: `file://${remote}`, commit };
}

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
  // ★ 连续 5 次被拒：闸门每次都要拒绝（退出 0、不部署），
  //   但日志只记第一次 —— 之后的连续拒绝被节流，不淹没真失败。
  ['refused-throttled', 0, false],
  // 增量取码：本地 file:// 远程仓库，真实 fetch，全程不下载归档。
  ['git-success', 0, true],
  // 增量取码失败必须退回归档路径，部署不能停摆。
  ['git-fetch-failure', 0, true],
  // ★ 网络抖动：前两次 API 调用失败，第三次成功 → 必须重试并最终部署成功。
  //   这锁死了「网络异常不得终止部署、必须进入重试」这条契约。
  ['network-flaky', 0, true],
  // ★ 网络持续失败：三轮都拿不到数据 → 明确失败，且错误信息要说明是网络问题
  //   （不能跟「分支解析不出来」混为一谈）。
  ['network-down', 1, false],
];
try {
  // ★ 迭代用的开关：
  //   SA_ONLY_SCENARIO  只跑指定场景 —— 全量跑一轮要好几分钟，定位问题时太慢。
  //   SA_KEEP_TEMP      保留临时工作目录 —— 失败后能进去翻 harness 和日志。
  const onlyScenario = process.env.SA_ONLY_SCENARIO;
  for (const [scenario, expectedCode, shouldRecord] of scenarios) {
    if (onlyScenario && scenario !== onlyScenario) continue;
    const workspace = path.join(temp, scenario);
    const runtime = path.join(workspace, 'shopee-analytics/deploy/desktop/runtime');
    const isGitScenario = scenario.startsWith('git-');
    // git 场景用的是真实提交号；归档场景沿用固定值。
    let scenarioSha = sha;
    if (isGitScenario) {
      const fixture = prepareGitFixture(path.join(temp, `${scenario}-fixture`));
      scenarioSha = fixture.commit;
      git(['clone', fixture.remoteUrl, workspace]);
      if (scenario === 'git-fetch-failure') {
        // 远程仓库消失 → fetch 必然失败 → 必须退回归档路径。
        fs.rmSync(fixture.remote, { recursive: true, force: true });
      }
    } else {
      fs.mkdirSync(runtime, { recursive: true });
    }
    fs.mkdirSync(runtime, { recursive: true });
    fs.writeFileSync(path.join(runtime, '.env'), 'POSTGRES_USER=fixture\nPOSTGRES_DB=fixture\n');
    if (scenario === 'compose-change') fs.writeFileSync(path.join(runtime, '..', 'docker-compose.yml'), 'old-compose');
    if (scenario === 'noop') fs.writeFileSync(path.join(runtime, '.last-deployed-commit'), sha);
    const harness = path.join(workspace, 'harness.ps1');
    writeHarness(harness, `
$ErrorActionPreference = 'Stop'
$scenario = ${quote(scenario)}
$workspace = ${quote(workspace)}
$runtime = ${quote(runtime)}
$sha = '${scenarioSha}'
$script:networkCalls = 0
$script:taskPolls = 0
# ★ GitHub API 的响应载荷（Invoke-RestMethod 与 Invoke-WebRequest 两个桩共用）。
#   驱动脚本现在用 Invoke-WebRequest 拿 ETag，用 Invoke-RestMethod 拿 JSON ——
#   两边必须给同样的数据，否则一边成功一边失败，测试会给出误导性的结论。
function Get-RestPayload([string]$Uri) {
    if ($Uri -like '*/actions/workflows/*') {
        $ciSha = if ($scenario -eq 'ci-wrong-commit') { 'b' * 40 } else { $sha }
        $ciStatus = if ($scenario -eq 'ci-pending') { 'in_progress' } else { 'completed' }
        $ciConclusion = if ($scenario -eq 'ci-failure') { 'failure' } else { 'success' }
        # ★ 用 PSCustomObject 而不是 Hashtable。
        #   真实的 Invoke-RestMethod 返回的是 PSObject，
        #   驱动脚本里既有 $json.sha 这种键/属性访问，
        #   也有 Select-Object -ExpandProperty IPAddress 这种**按属性名展开**的用法 ——
        #   Hashtable 没有「属性」，ExpandProperty 会报「找不到属性」，
        #   于是测试炸在一个跟被测逻辑无关的地方。
        #   ★ 注释里绝对不能出现反引号：整段 harness 是一个 JS 模板字符串，
        #     模板内部的裸反引号会提前闭合模板，把后面的内容变成 JS 代码。
        return [pscustomobject]@{ workflow_runs = @([pscustomobject]@{ head_sha=$ciSha; event='push'; status=$ciStatus; conclusion=$ciConclusion }) }
    }
    if ($scenario -eq 'invalid-sha') { return [pscustomobject]@{ sha = 'not-a-sha' } }
    return [pscustomobject]@{ sha = $sha }
}

function Invoke-RestMethod {
    param($Uri, $Headers, $TimeoutSec, $ErrorAction)
    $script:networkCalls++
    if ($scenario -eq 'locked') { throw 'Lock failed to exclude network work' }
    # ★ 网络抖动场景：前两次调用抛异常，第三次才成功。
    #   驱动脚本必须自己重试并最终完成部署 —— 之前异常会直接冒泡终止，
    #   三轮重试形同虚设。
    if ($scenario -eq 'network-flaky' -and $script:networkCalls -le 2) {
        throw '未能解析此远程名称: api.github.com'
    }
    # ★ 网络持续不可用：每一轮都失败。
    if ($scenario -eq 'network-down') {
        throw '未能解析此远程名称: api.github.com'
    }
    return (Get-RestPayload -Uri $Uri)
}
function Invoke-WebRequest {
    param($Uri, $OutFile, [switch]$UseBasicParsing, $TimeoutSec, $ErrorAction, $Headers)
    # ★ GitHub API 请求（驱动脚本现在用 Invoke-WebRequest 拿 ETag 与状态码）。
    #   这部分必须与 Invoke-RestMethod 桩返回同样的数据，否则驱动会以为网络失败。
    if ($Uri -like 'https://api.github.com/*') {
        $script:networkCalls++
        if ($scenario -eq 'locked') { throw 'Lock failed to exclude network work' }
        if ($scenario -eq 'network-flaky' -and $script:networkCalls -le 2) {
            throw '未能解析此远程名称: api.github.com'
        }
        if ($scenario -eq 'network-down') { throw '未能解析此远程名称: api.github.com' }
        $body = Get-RestPayload -Uri $Uri
        # 模拟一个稳定的 ETag：内容没变时驱动脚本会拿它做 If-None-Match。
        $etag = '"fixture-etag-' + $scenario + '"'
        if ($Headers -and $Headers.ContainsKey('If-None-Match') -and $Headers['If-None-Match'] -eq $etag) {
            # 304 在 PS 5.1 里表现为 WebException。
            $ex = New-Object System.Net.WebException('not modified')
            $ex.Response = New-Object System.Net.HttpWebResponse
            $ex.Response.StatusCode = [System.Net.HttpStatusCode]::NotModified
            throw $ex
        }
        return [pscustomobject]@{
            StatusCode = 200
            Content = ($body | ConvertTo-Json -Depth 8 -Compress)
            Headers = @{ 'ETag' = $etag }
        }
    }
    if ($scenario -in @('noop','ci-pending','ci-failure','ci-wrong-commit')) { throw 'Deferred or no-op must not download an archive' }
    if ($scenario -eq 'git-success') { throw 'Incremental git fetch must not download an archive' }
    if ($Uri -notlike "*/archive/$sha.zip") { throw "Archive is not pinned: $Uri" }
    if ($scenario -in @('download-failure', 'dns-fallback', 'dns-fallback-failure')) { throw 'Simulated download failure' }
    [IO.File]::WriteAllText($OutFile, 'fixture')
}
function Resolve-DnsName {
    if ($scenario -eq 'download-failure') { throw 'DNS unavailable' }
    # ★ PSCustomObject：驱动脚本用 Select-Object -ExpandProperty IPAddress 展开它，
    #   Hashtable 没有「属性」，那样会报「找不到属性 IPAddress」。
    return [pscustomobject]@{ IPAddress = '192.0.2.1' }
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
    # ★ 'refused-throttled' 场景：连续调用 5 次，验证拒绝日志被节流
    #   （第一次完整记，之后不逐条写），但闸门每次都必须真的拒绝。
    if ($scenario -eq 'refused-throttled') {
        Remove-Item Env:\\DC_DEPLOY_TRIGGER -ErrorAction SilentlyContinue
        $script:refusalExits = @()
        for ($i = 1; $i -le 5; $i++) {
            & ${quote(driver)} -RepoRoot $workspace | Out-Null
            $script:refusalExits += $LASTEXITCODE
        }
        $result = $script:refusalExits[-1]
    } else {
        & ${quote(driver)} -RepoRoot $workspace
        $result = $LASTEXITCODE
    }
} finally {
    if ($held) { $held.Dispose() }
}
exit $result
`);
    const result = spawnSync(shell, ['-NoProfile', '-File', harness], { encoding: 'utf8', timeout: 60000 });
    // ★ 断言失败时把驱动日志带出来。
    //   部署失败的原因只写在 runtime/auto-deploy.log 里，
    //   没有日志的话看到的只是一句「success record existence」，无从下手。
    const logPath = path.join(runtime, 'auto-deploy.log');
    const driverLog = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '(no driver log)';
    const context = `${scenario}\n${result.stdout}\n${result.stderr}\n--- auto-deploy.log ---\n${driverLog}`;
    assert.equal(result.status, expectedCode, context);
    const state = path.join(runtime, '.last-deployed-commit');
    assert.equal(fs.existsSync(state), shouldRecord, `${scenario}: success record existence\n${driverLog}`);
    if (shouldRecord) assert.equal(fs.readFileSync(state, 'utf8'), scenarioSha, `${scenario}: recorded commit\n${driverLog}`);
    if (scenario === 'compose-change') assert.equal(fs.readFileSync(path.join(runtime, '..', 'docker-compose.yml'), 'utf8'), 'old-compose');
    // ★ 网络抖动的核心契约：失败要**重试**，而不是终止整个部署。
    if (scenario === 'network-flaky') {
      const log = fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8');
      assert.ok(
        log.includes('Source commit resolution failed (network)'),
        `网络失败必须被识别成可重试的网络问题，而不是终止部署\n${driverLog}`,
      );
      assert.ok(
        log.includes('Direct REST request failed'),
        `网络异常必须被捕获并记录（Invoke-DirectRest 要有 catch）\n${driverLog}`,
      );
      assert.ok(
        log.includes('Deployment verified and committed'),
        `重试成功后必须真的完成部署\n${driverLog}`,
      );
    }
    // ★ 网络持续不可用：三轮都失败 → 失败信息要明确指向网络。
    if (scenario === 'network-down') {
      const log = fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8');
      assert.ok(
        log.includes('Could not reach GitHub'),
        `网络持续失败要给出网络方向的错误信息\n${driverLog}`,
      );
      assert.ok(
        !log.includes('Deployment verified and committed'),
        `网络不通时绝不能记成功\n${driverLog}`,
      );
    }
    if (scenario === 'success') {
      assert.equal(fs.readFileSync(path.join(workspace, 'package.json'), 'utf8').trim(), '{}');
      assert.ok(fs.existsSync(path.join(workspace, 'skills/shopee-gmv-max')));
      assert.ok(fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8').includes('child progress line'));
    }
    if (scenario === 'git-success') {
      const log = fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8');
      assert.ok(
        log.includes('Using the local git worktree'),
        `增量路径必须被真正选中（工作树存在时不该走归档）\n${driverLog}`,
      );
      assert.ok(
        log.includes('Checked out'),
        `增量路径必须真的 checkout 出目标提交\n${driverLog}`,
      );
      assert.ok(
        !log.includes('falling back to archive'),
        `增量取码不该降级到归档 —— 降级说明 fetch 没成功\n${driverLog}`,
      );
      // 工作树里的代码就是远程那一份 —— 证明取码走的是 git 而不是归档。
      assert.equal(
        fs.readFileSync(path.join(workspace, 'shopee-analytics/deploy/deploy-analytics-windows.ps1'), 'utf8').trim(),
        '# fixture',
      );
    }
    if (scenario === 'git-fetch-failure') {
      const log = fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8');
      assert.ok(
        log.includes('Git fetch failed') && log.includes('falling back to archive'),
        `增量取码失败必须退回归档路径并留下日志\n${driverLog}`,
      );
    }
    if (scenario === 'refused') {
      const log = fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8');
      assert.ok(log.includes('Deployment refused'), '拒绝时必须在日志里写明 Deployment refused');
      assert.ok(
        !fs.existsSync(path.join(runtime, 'child-called')),
        '被拒绝的调用不得进入部署流程（child-called 只在真正部署时才写）',
      );
    }
    if (scenario === 'refused-throttled') {
      const log = fs.readFileSync(path.join(runtime, 'auto-deploy.log'), 'utf8');
      const refusedLines = log.split('\n').filter(l => l.includes('Deployment refused'));
      assert.equal(
        refusedLines.length, 1,
        `连续 5 次拒绝只应写 1 条日志（其余被节流），实际 ${refusedLines.length} 条\n${driverLog}`,
      );
      assert.ok(
        refusedLines[0].includes('without DC_DEPLOY_TRIGGER'),
        `第一条拒绝日志要写明原因\n${driverLog}`,
      );
      assert.ok(
        !fs.existsSync(path.join(runtime, 'child-called')),
        '被拒绝的调用不得进入部署流程',
      );
      // 节流计数要落盘，否则下次调用又会从头记一条。
      const throttleFile = path.join(runtime, 'deploy-refusal-throttle.json');
      assert.ok(fs.existsSync(throttleFile), `节流计数必须落盘\n${driverLog}`);
      const throttle = JSON.parse(fs.readFileSync(throttleFile, 'utf8'));
      assert.equal(throttle.count, 5, `节流计数应为 5，实际 ${throttle.count}\n${driverLog}`);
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
    writeHarness(harness, `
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
`);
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
    writeHarness(harness, `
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
`);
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
    writeHarness(harness, `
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
`);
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
  if (process.env.SA_KEEP_TEMP) {
    console.log(`kept temp dir: ${temp}`);
  } else {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
