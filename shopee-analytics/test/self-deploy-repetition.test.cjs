'use strict';

/**
 * 自部署链路的「血泪闸门」。
 * ============================================================================================
 * 2026-12-08 这一整轮排查踩过的坑，逐条变成会失败的断言。
 *
 * ★ 背景（为什么这些断言值钱）——
 *   线上「19 小时零部署」，根因不是某条命令写错，而是**架构把取代码
 *   押在了生产机那个半残的 git 仓库上**：单分支克隆缺远端跟踪引用 /
 *   origin 指向不明 / dubious ownership / 引用被 fetch --prune 清掉 /
 *   cmd 引号里的 $null 被 PowerShell 展开。
 *   而「修它」本身需要「先取到新代码」——**坏掉的正是取代码那条路**。
 *   → 现在取代码改走 GitHub 归档（zip），git 只负责构建。
 *   → 下面的断言就是防止有人把 git 悄悄塞回取代码这条路。
 *
 * ★ 另外三个「注册/触发」层面的坑：
 *   1. New-ScheduledTaskTrigger 少了 -RepetitionDuration → 重复周期没有长度；
 *      而 [TimeSpan]::MaxValue 又会被任务 XML 判为超范围 → 用 3650 天。
 *   2. Register-ScheduledTask 同名任务存在时，不带 -Force 报的是
 *      「拒绝访问」(ERROR_ACCESS_DENIED)，不是「已存在」—— 看着像权限问题。
 *   3. Start-ScheduledTask **不会重排触发器** → 拿触发前后的 NextRunTime
 *      做对比必然误报「任务不会重复触发」。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^﻿/, '');

//   剥掉块注释和行注释 —— 注释里会引用各种写法来解释坑，
//   那些不是「代码在用」，不能算进禁止项。
const stripComments = (text) => text
  .replace(/^[\s\S]*?#>/, '')
  .split('\n')
  .filter((line) => line.trim() && !line.trim().startsWith('#'))
  .join('\n');

const install = read('deploy/install-self-deploy.ps1');
const bootstrap = read('deploy/bootstrap-self-deploy.ps1');
const hook = read('deploy/deploy-on-push.ps1');
const autoDeploy = read('deploy/auto-deploy.ps1');
const deployScript = read('deploy/deploy-analytics-windows.ps1');

// ---- 1. 触发器必须带 RepetitionDuration，且不能是 MaxValue ----
assert.match(
  install,
  /-RepetitionDuration\s+\(New-TimeSpan\s+-Days\s+3650\)/,
  '重复时长用 3650 天（10 年）—— '
  + '[TimeSpan]::MaxValue 会被任务 XML 判为超范围（P999999999DT23H59M59S），实测过',
);
assert.doesNotMatch(
  stripComments(install),
  /\[TimeSpan\]::MaxValue/,
  '★ 不要再用 [TimeSpan]::MaxValue 当重复时长 —— 实测会被任务 XML 判为超范围而注册失败',
);
const triggerCount = (stripComments(install).match(/New-ScheduledTaskTrigger/g) || []).length;
const durationCount = (stripComments(install).match(/-\s*RepetitionDuration\s+\(/g) || []).length;
assert.ok(triggerCount >= 1, '安装脚本必须构造触发器');
assert.equal(
  durationCount,
  triggerCount,
  `★ 每一个 New-ScheduledTaskTrigger 都必须配 -RepetitionDuration —— `
  + `现在有 ${triggerCount} 个触发器、${durationCount} 个 RepetitionDuration`,
);

// ---- 2. 注册计划任务必须带 -Force ----
assert.match(
  install,
  /Register-ScheduledTask -TaskName \$taskName -Force/,
  '注册计划任务必须带 -Force（同名任务存在时不带 -Force 会报「拒绝访问」）',
);

// ---- 3. 必须验证「真的会重复」，而不是只看注册成功 ----
assert.match(
  install,
  /Export-ScheduledTask[\s\S]{0,400}?<Repetition>/,
  '安装脚本必须导出任务 XML，确认 <Repetition> 真的写进去了',
);
assert.match(
  install,
  /\$triggerXml\s+-notmatch\s+'<Duration>'[\s\S]{0,400}?exit 1/,
  '任务 XML 里没有 <Duration> 时必须直接失败退出 —— 这正是「只触发一次」的现场特征',
);
//   ★ 不能用「触发前后 NextRunTime 对比」：手动触发不重排触发器，必然误报。
assert.doesNotMatch(
  install,
  /NextRunTime\s+-le\s+\$nextBefore/,
  '★ 禁止用「触发前后的 NextRunTime 对比」判断重复触发 —— '
  + 'Start-ScheduledTask 不会重排触发器，那样比必然误报（2026-12-08 真的误报过一次）',
);
assert.match(
  install,
  /NextRunTime\s+-le\s+\(Get-Date\)/,
  '必须检查「下次运行还在未来」—— 这才说明触发器后面还排着槽位',
);
assert.match(
  install,
  /\[switch\]\$DeepVerify/,
  '必须提供 -DeepVerify：等下一个自动槽位过去，确认任务又自己跑了一次',
);
assert.match(
  install,
  /LastRunTime\s+-gt\s+\$infoAfter\.LastRunTime/,
  '端到端验证要比对 LastRunTime 有没有前进（自动槽位过去后任务应该又跑了一次）',
);

// ---- 4. 日志与状态文件：安装器盯的、驱动写的，必须是同一个 ----
assert.match(
  install,
  /\$runtimeDir\s*=\s*Join-Path\s+\$repoRoot\s+'runtime'/,
  'runtime 目录必须挂在仓库根上，两边一致',
);
assert.match(
  install,
  /\$logFile\s*=\s*Join-Path\s+\$runtimeDir\s+'auto-deploy\.log'/,
  '安装脚本必须读驱动写的那个日志（<repoRoot>\\runtime\\auto-deploy.log）',
);
assert.match(
  autoDeploy,
  /\$logFile\s*=\s*Join-Path\s+\$runtimeDir\s+'auto-deploy\.log'/,
  '驱动必须写 <repoRoot>\\runtime\\auto-deploy.log —— 和安装脚本盯的同一个文件',
);
assert.match(
  autoDeploy,
  /\$stateFile\s*=\s*Join-Path\s+\$runtimeDir\s+'\.last-deployed-commit'/,
  '状态文件必须落在同一个 runtime 目录里',
);

// ---- 5. 心跳必须在最前 ----
const heartbeatIdx = autoDeploy.indexOf('▶ 开始');
assert.ok(heartbeatIdx > 0, '驱动必须有一行心跳（▶ 开始）');
const downloadIdx = autoDeploy.indexOf('Invoke-WebRequest');
assert.ok(
  heartbeatIdx < downloadIdx,
  '★ 心跳必须写在下载/干活之前 —— 否则「任务根本没触发」和「触发了但失败」在日志里分不出来',
);

// ---- 6. cmd /c "..." 的引号里不许出现「> + $变量」 ----
//   "git ... 2>$null" 里的 $null 会被 PowerShell 当变量展开成空串 →
//   命令变成 "git ... 2>" → cmd.exe 报「命令语法不正确」，git 根本没跑起来。
//   （2026-12-08 15:59 生产机实测；本机 pwsh 复现：字符串内容 = "git ... 2>"。）
for (const [name, text] of [
  ['deploy-on-push.ps1', hook],
  ['deploy-analytics-windows.ps1', deployScript],
  ['install-self-deploy.ps1', install],
  ['bootstrap-self-deploy.ps1', bootstrap],
  ['auto-deploy.ps1', autoDeploy],
]) {
  const offenders = text
    .split('\n')
    .map((line, index) => ({ line: index + 1, text: line }))
    .filter((row) => /cmd\s+\/c\s+"[^"]*>\s*\$\w/.test(row.text));
  assert.deepEqual(
    offenders.map((row) => row.line),
    [],
    `${name} 里 cmd /c "..." 的引号内不能出现重定向 + PowerShell 变量`
    + '（$null 会被展开成空串，命令变成 "git ... 2>"，cmd 报「命令语法不正确」）：'
    + offenders.map((row) => `${row.line}: ${row.text.trim()}`).join(' | '),
  );
}

// ---- 7. 取 origin 地址必须判空 ----
//   15:59 那次：origin 取不到 → $originUrl.Trim() 抛 NullReference，
//   把一个「远端没有分支」的问题变成了一个看不懂的崩溃。
assert.doesNotMatch(
  hook,
  /\$\(\$originUrl\.Trim\(\)\)/,
  '★ 不要在字符串插值里直接调 $originUrl.Trim() —— origin 可能读不出来（空值）会抛 NullReference',
);

// ---- 8. ★★★ 架构：取代码不再走 git ★★★
assert.match(
  autoDeploy,
  /archive\/refs\/heads\/\$[Bb]ranch\.zip/,
  '自动部署器必须从 GitHub 归档（zip）取代码 —— 不再走 git',
);
assert.match(
  autoDeploy,
  /api\.github\.com\/repos\/\$repo\/commits\/\$[Bb]ranch/,
  '自动部署器要用 GitHub API 取分支当前提交号（拿它当「有没有新版本」的判据）',
);
assert.doesNotMatch(
  stripComments(autoDeploy),
  /git\s+(fetch|pull|clone|reset)/,
  '★ 自动部署器里不许再出现 git 取代码 —— 那条路就是今天所有故障的来源',
);
assert.match(
  autoDeploy,
  /robocopy/,
  '同步源码用 robocopy（不受 git 的「工作区脏」检查限制）',
);
assert.match(
  autoDeploy,
  /'\/XD'[^\n]*'runtime'/,
  '同步源码时必须排除 runtime/ 配置卷（.env、备份、日志都在里面）',
);

// ---- 9. bootstrap 与安装器也不许依赖 git 取代码 ----
assert.match(
  bootstrap,
  /archive\/refs\/heads\/\$[Bb]ranch\.zip/,
  'bootstrap 必须从归档取脚本',
);
assert.doesNotMatch(
  stripComments(bootstrap),
  /git fetch|git reset|git checkout/,
  '★ bootstrap 里不许再用 git 取代码 —— 它是「装自部署」这一步的入口，'
  + '一旦 git 出问题，就连修复工具本身都送不到机器上',
);
assert.match(
  install,
  /\[string\]\$SourceRoot/,
  '安装器要接受归档根目录（SourceRoot），这样取脚本也不必经过 git',
);
assert.match(
  install,
  /Copy-Item -Path \(Join-Path \$srcDeployDir '\*\.ps1'\)[\s\S]{0,160}?\$deployDir -Force/,
  '从归档取脚本时必须覆盖生产目录里的旧脚本',
);

// ---- 10. 计划任务执行的是自动部署器 ----
assert.match(
  install,
  /\$autoDeployScript\s*=\s*Join-Path\s+\$deployDir\s+'auto-deploy\.ps1'/,
  '安装器必须指向 auto-deploy.ps1',
);
assert.match(
  install,
  /-File\s+`"\$autoDeployScript`"/,
  '计划任务的执行动作必须调 auto-deploy.ps1',
);

// ---- 11. ★ 旧钩子必须变成转发器 —— 这样不用管理员权限也能换掉任务逻辑 ----
//   2026-12-07 注册的任务，动作写死的是 deploy-on-push.ps1；
//   **重新注册任务需要管理员权限**（非管理员 shell 报「拒绝访问」）。
//   → 只要把这个文件改成转发器，旧任务立刻就跑新逻辑，无需重注册。
assert.match(
  hook,
  /auto-deploy\.ps1/,
  '★ deploy-on-push.ps1 必须转发到 auto-deploy.ps1 —— '
  + '旧计划任务的动作写死是这个路径，改内容即可换逻辑，不必用管理员权限重注册',
);
assert.doesNotMatch(
  stripComments(hook),
  /git\s+(fetch|pull|reset|checkout)/,
  '转发器里不该再有 git 取代码的逻辑',
);

// ---- 12. 部署脚本支持 -SkipPull（代码已由归档同步） ----
assert.match(
  deployScript,
  /\[switch\]\$SkipPull/,
  '部署脚本要支持 -SkipPull —— 源码已由归档同步过来，不必再 git pull',
);
assert.match(
  autoDeploy,
  /-SkipPull/,
  '自动部署器调用部署脚本时必须带 -SkipPull',
);

// ---- 13. docker 预检 + 转交登录会话（无人值守时的自愈） ----
assert.match(
  autoDeploy,
  /docker info/,
  '驱动必须探测 docker 引擎是否可达（Docker Desktop 是按用户跑的，SYSTEM 下常常是停的）',
);
assert.match(
  autoDeploy,
  /New-ScheduledTaskPrincipal\s+-UserId\s+\$sessionUser\s+-LogonType Interactive/,
  'docker 不可达时必须用交互式用户主体注册一次性任务（这样它跑在登录会话里，docker 才可用）',
);
assert.match(
  autoDeploy,
  /Win32_ComputerSystem[\s\S]{0,200}?UserName/,
  '必须能取到当前登录用户（没人登录时转交无从谈起，要给出明确提示）',
);
assert.match(
  autoDeploy,
  /Start-ScheduledTask\s+-TaskName\s+\$fallbackTask/,
  '注册完一次性任务后必须立刻触发它',
);

// ---- 14. 成功才记账 ----
const successIndex = autoDeploy.indexOf('if ($code -eq 0)');
const recordIndex = autoDeploy.indexOf('Set-Content -Path $stateFile');
const failIndex = autoDeploy.indexOf('部署失败');
assert.ok(successIndex > 0, '驱动必须按部署结果分支');
assert.ok(recordIndex > successIndex, '状态文件必须在成功分支里写');
assert.ok(
  failIndex > recordIndex,
  '★ 失败分支里不能写状态文件 —— 失败时必须保持旧记录，下一轮才会重试',
);

console.log('Self-deploy guards: ok');
