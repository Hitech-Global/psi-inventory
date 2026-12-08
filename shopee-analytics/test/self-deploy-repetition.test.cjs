'use strict';

/**
 * 自部署链路的「血泪闸门」。
 * ============================================================================================
 * ★ 背景：2026-12-08 线上真实翻车 ——
 *   计划任务注册成功、SYSTEM 也能访问仓库、首次部署还成功了，
 *   但任务**只触发了一次**，之后 19 小时再没部署过任何东西。
 *
 * ★ 根因：`New-ScheduledTaskTrigger` 只给了 `-RepetitionInterval`，
 *   没给 `-RepetitionDuration`。
 *   MS 文档（New-ScheduledTaskTrigger）原文：
 *     RepetitionInterval —— "This cycle continues for the time that you
 *                          specify for the RepetitionDuration parameter."
 *     RepetitionDuration —— 默认值 None。
 *   → 不给 Duration = 重复周期没有长度 = **只触发一次**。
 *
 * ★ 为什么肉眼完全看不出来：
 *   注册完之后去核对，「下次运行」显示的就是第一次触发时间 —— 永远是对的。
 *   任务状态 Ready、账户 SYSTEM、权限 Highest —— 全都对。
 *   → 唯一可靠的证据有两个：
 *     ① 任务 XML 里的 <Repetition><Duration> 存在；
 *     ② 跑完一轮之后 NextRunTime 往后推了。
 *   这两条现在都写进了安装脚本，本测试守住它们不被改回去。
 *
 * ★ 另外两条同源教训：
 *   1) 安装脚本盯的日志文件必须和钩子写的是**同一个** ——
 *      之前两边路径不同，SYSTEM 的输出永远读不到，被误判成「任务没跑」。
 *   2) 钩子必须先写**心跳**再干活 ——
 *      「任务没触发」和「触发了但失败」在日志里长得一样，没法排查。
 *   3) 钩子要在跑 docker 之前先把代码切到最新 ——
 *      否则 docker 一挂，修复补丁永远上不了线（死锁）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^﻿/, '');

const install = read('deploy/install-self-deploy.ps1');
const hook = read('deploy/deploy-on-push.ps1');

// ---- 1. 触发器必须带 RepetitionDuration ----
assert.match(
  install,
  /-RepetitionInterval[\s\S]{0,200}?-RepetitionDuration/,
  '★ install-self-deploy.ps1 必须同时给 -RepetitionInterval 和 -RepetitionDuration —— '
  + '只给 interval 的话，计划任务只触发一次，部署就此停摆（2026-12-08 线上翻车根因）',
);
assert.match(
  install,
  /-RepetitionDuration\s+\(\[TimeSpan\]::MaxValue\)/,
  '重复周期应当是无限期（MaxValue），而不是一个固定的短时长',
);

// ★ 更强的一条：**每一个** New-ScheduledTaskTrigger 都必须带 RepetitionDuration。
//   只校验一处是不够的 —— 脚本里有两处构造触发器（主路径 + 降级路径），
//   漏掉任何一处都会留下「只触发一次」的坑。
//   （注释里也会提到这两个词，所以统计前要把注释剥掉。）
const installCode = install
  .replace(/^[\s\S]*?#>/, '')
  .split('\n')
  .filter((line) => line.trim() && !line.trim().startsWith('#'))
  .join('\n');
const triggerCount = (installCode.match(/New-ScheduledTaskTrigger\s+-Once/g) || []).length;
//   只数「作为参数出现」的 RepetitionDuration（后面跟左括号）——
//   提示语里也会提到这个词（"…-RepetitionDuration 不能省"），那不是参数。
const durationCount = (installCode.match(/-\s*RepetitionDuration\s+\(/g) || []).length;
assert.ok(triggerCount >= 1, '安装脚本必须构造触发器');
assert.equal(
  durationCount,
  triggerCount,
  `★ 每一个 New-ScheduledTaskTrigger 都必须配 -RepetitionDuration —— `
  + `现在有 ${triggerCount} 个触发器、${durationCount} 个 RepetitionDuration`,
);

// ---- 2. 必须验证「真的会重复」，而不是只看注册成功 ----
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
// ★★★ 这里踩过一次真坑（2026-12-08 实测）★★★
//   我原来写的是「手动触发一轮之后，NextRunTime 必须往后推」——
//   逻辑是错的：**Start-ScheduledTask 不会重排触发器**，
//   NextRunTime 永远是「按计划的下一次」，手动跑一轮不会把它挪动。
//   于是安装脚本在任务明明注册对了（XML 里 <Duration>P3650D</Duration> 明明白白在）、
//   SYSTEM 也确实跑起来了的情况下，报出「任务不会重复触发」并退出 1 ——
//   一次货真价实的误报。
//   正确的判据：NextRunTime 必须**还在未来**（后面还有排好的槽位）；
//   端到端证据交给 -DeepVerify（等下一个自动槽位过去，看 LastRunTime 有没有前进）。
assert.match(
  install,
  /NextRunTime\s+-le\s+\(Get-Date\)/,
  '必须检查「下次运行还在未来」—— 这才说明触发器后面还排着槽位',
);
assert.doesNotMatch(
  install,
  /NextRunTime\s+-le\s+\$nextBefore/,
  '★ 禁止用「触发前后的 NextRunTime 对比」判断重复触发 —— '
  + '手动触发不会重排触发器，那样比必然误报（2026-12-08 真的误报过一次）',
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

// ---- 3. 安装脚本与钩子必须盯/写同一个日志文件 ----
//   两边最终都要落在 <repoRoot>\runtime\auto-deploy.log。
assert.match(
  install,
  /\$runtimeDir\s*=\s*Join-Path\s+\$repoRoot\s+'runtime'/,
  'runtime 目录必须挂在仓库根上，两边一致',
);
assert.match(
  install,
  /\$logFile\s*=\s*Join-Path\s+\$runtimeDir\s+'auto-deploy\.log'/,
  '安装脚本必须读钩子写的那个日志（<repoRoot>\\runtime\\auto-deploy.log）',
);
assert.match(
  hook,
  /\$logFile\s*=\s*Join-Path\s+\$repoRoot\s+'runtime\\auto-deploy\.log'/,
  '钩子的日志必须落在 repoRoot\\runtime\\auto-deploy.log —— 和安装脚本盯的同一个文件',
);
assert.match(
  hook,
  /\$stateFile\s*=\s*Join-Path\s+\$repoRoot\s+'runtime\\\.last-deployed-commit'/,
  '钩子的状态文件必须落在同一个 runtime 目录里',
);

// ---- 4. 钩子必须先写心跳，再干活 ----
const heartbeatIndex = hook.indexOf('轮询开始');
const fetchIndex = hook.search(/git\s+-c\s+safe\.directory=\*\s+fetch/);
assert.ok(heartbeatIndex >= 0, '钩子必须有一行心跳（轮询开始）');
assert.ok(fetchIndex >= 0, '钩子必须用 git -c safe.directory=* fetch');
assert.ok(
  heartbeatIndex < fetchIndex,
  '★ 心跳必须写在 fetch 之前 —— 否则「任务根本没触发」和「触发了但失败」在日志里分不出来',
);

// ---- 5. 钩子的每次 git 调用都要带 safe.directory 豁免 ----
//   只看**真正在执行 git 的位置**：块注释里的说明、日志文案都不算。
const withoutHeaderComment = hook.replace(/^[\s\S]*?#>/, '');
const codeLines = withoutHeaderComment
  .split('\n')
  .map((line) => line.replace(/\s+$/, ''))
  .filter((line) => line.trim() && !line.trim().startsWith('#'));
const bareGit = codeLines.filter((line) => /(?:^|[&(]\s*)git\s+(?!-c\s+safe\.directory)/.test(line));
assert.deepEqual(
  bareGit,
  [],
  `钩子里不允许出现不带 -c safe.directory=* 的 git 调用（SYSTEM 账户下会报 dubious ownership）：${bareGit.join(' | ')}`,
);
assert.match(
  hook,
  /git -c safe\.directory=\* status --porcelain[\s\S]{0,600}?git -c safe\.directory=\* reset --hard origin\/\$Branch/,
  '钩子必须在跑 docker 之前先把工作区切到 origin/$Branch —— '
  + '否则 docker 一挂，修复补丁永远上不了线',
);

// ---- 6. 钩子必须预检 docker 引擎，并给出可执行的下一步 ----
assert.match(
  hook,
  /docker info/,
  '钩子必须探测 docker 引擎是否可达（Docker Desktop 是按用户跑的，SYSTEM 下常常是停的）',
);
assert.match(
  hook,
  /Docker Desktop/,
  'docker 不可达时必须点名 Docker Desktop 这个真实原因',
);

// ---- 6b. SYSTEM 下 docker 不可达时，要能自己转交给登录用户的会话 ----
//   Docker Desktop 的引擎跑在登录用户的会话里；SYSTEM 连不上时，
//   唯一能自动救场的办法就是把部署转交给那个会话执行。
assert.match(
  hook,
  /New-ScheduledTaskPrincipal\s+-UserId\s+\$sessionUser\s+-LogonType Interactive/,
  'docker 不可达时必须用交互式用户主体注册一次性任务（这样它跑在登录会话里，docker 才可用）',
);
assert.match(
  hook,
  /Win32_ComputerSystem[\s\S]{0,200}?UserName/,
  '必须能取到当前登录用户（没人登录时转交无从谈起，要给出明确提示）',
);
assert.match(
  hook,
  /Start-ScheduledTask\s+-TaskName\s+\$fallbackTask/,
  '注册完一次性任务后必须立刻触发它',
);

// ---- 7. 钩子只有在部署成功后才能记状态 ----
const successIndex = hook.indexOf('if ($code -eq 0)');
const recordIndex = hook.indexOf('Set-Content -Path $stateFile');
const failIndex = hook.indexOf('部署失败');
assert.ok(successIndex > 0, '钩子必须按部署退出码分支');
assert.ok(recordIndex > successIndex, '状态文件必须在成功分支里写');
assert.ok(
  failIndex > recordIndex,
  '★ 失败分支里不能写状态文件 —— 失败时必须保持旧记录，下一轮才会重试',
);

console.log('Self-deploy repetition guards: ok');
