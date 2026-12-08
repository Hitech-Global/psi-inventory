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
//   剥掉块注释和行注释 —— 注释里会引用各种写法来解释坑，
//   那些不是「代码在用」，不能算进禁止项。
const stripComments = (text) => text
  .replace(/^[\s\S]*?#>/, '')
  .split('\n')
  .filter((line) => line.trim() && !line.trim().startsWith('#'))
  .join('\n');

// ---- 1. 触发器必须带 RepetitionDuration ----
assert.match(
  install,
  /-RepetitionInterval[\s\S]{0,200}?-RepetitionDuration/,
  '★ install-self-deploy.ps1 必须同时给 -RepetitionInterval 和 -RepetitionDuration —— '
  + '只给 interval 的话，计划任务只触发一次，部署就此停摆（2026-12-08 线上翻车根因）',
);
assert.match(
  install,
  /-RepetitionDuration\s+\(New-TimeSpan\s+-Days\s+3650\)/,
  '重复时长用 3650 天（10 年）—— '
  + '[TimeSpan]::MaxValue 会被任务 XML 拒绝（序列化成 P999999999DT23H59M59S，超出范围），实测过',
);
assert.doesNotMatch(
  stripComments(install),
  /\[TimeSpan\]::MaxValue/,
  '★ 不要再用 [TimeSpan]::MaxValue 当重复时长 —— 实测会被任务 XML 判为超范围而注册失败',
);

// ---- 1b. 注册计划任务必须带 -Force ----
//   任务已存在时，不带 -Force 的 Register-ScheduledTask 报的是
//   「拒绝访问」(ERROR_ACCESS_DENIED)，而不是「已存在」——
//   看起来像权限问题，实际是"没覆盖"。
//   （2026-12-08 15:52 生产机实测：前面 Unregister 静默失败 → Register 报拒绝访问。）
assert.match(
  install,
  /Register-ScheduledTask -TaskName \$taskName -Force/,
  '注册计划任务必须带 -Force（同名任务存在时不带 -Force 会报「拒绝访问」）',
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
const statusIdx = hook.indexOf('git -c safe.directory=* status --porcelain');
const resetIdx = hook.indexOf('git -c safe.directory=* reset --hard origin/$Branch');
assert.ok(
  statusIdx > 0 && resetIdx > statusIdx,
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

// ---- 8. 远端提交号必须用 ls-remote 取，不能依赖本地远端跟踪引用 ----
//   ★ 2026-12-08 15:06 生产机实测踩到的坑：
//     那台机器上的仓库是**单分支克隆**（只跟踪 main），
//     本地从来没有 origin/fix/shopee-brand-portal-modern-oauth-20261027 这个引用，
//     `git rev-parse origin/<分支>` 返回空 →
//     「不能对 Null 值表达式调用方法」→ 钩子第一件事就退出，部署根本没开始。
//     （当时还误判成 docker 的问题，方向就跑偏了。）
//   ls-remote 是直接问远端，本地克隆成什么样都不影响。
const deployScript = read('deploy/deploy-analytics-windows.ps1');
//   只看真正的代码行 —— 注释里会引用这个写法来解释坑，不能算。
for (const [name, text] of [
  ['deploy-on-push.ps1', hook],
  ['deploy-analytics-windows.ps1', deployScript],
]) {
  assert.doesNotMatch(
    stripComments(text),
    /rev-parse\s+origin\//,
    `★ ${name} 不允许用 "git rev-parse origin/<分支>" 取远端提交 —— `
    + '单分支克隆 / 浅克隆 / 被 prune 的仓库上它会返回空，然后 Null.Trim() 直接炸',
  );
}
assert.match(
  hook,
  /ls-remote\s+origin\s+refs\/heads\/\$Branch/,
  '钩子必须用 git ls-remote origin refs/heads/<分支> 直接问远端拿提交号',
);

// ---- 9. fetch 必须用显式 refspec，且不能用 pull --ff-only ----
//   生产机那个仓库是单分支克隆 → 本地没有那个远端跟踪引用 → pull 也拿不到；
//   浅克隆上 pull --ff-only 还会直接失败。
assert.match(
  hook,
  /fetch\s+origin\s+\+refs\/heads\/\$Branch`:refs\/remotes\/origin\/\$Branch/,
  '钩子必须用显式 refspec fetch，把要跟踪的分支的远端跟踪引用建出来',
);
assert.match(
  deployScript,
  /fetch',\s*'origin',\s*"\+refs\/heads\/\$Branch`:refs\/remotes\/origin\/\$Branch"/,
  '部署脚本也必须用显式 refspec fetch',
);
assert.doesNotMatch(
  deployScript,
  /'pull',\s*'--ff-only'/,
  '★ 部署脚本不许用 pull --ff-only —— 浅克隆上它会失败，'
  + '而这里要的只是「工作区精确对齐远端提交」，reset --hard 语义更准',
);
assert.match(
  deployScript,
  /'reset',\s*'--hard',\s*"origin\/\$Branch"/,
  '部署脚本要用 reset --hard 对齐远端提交',
);

// ---- 11. 三个脚本都不许用 `fetch origin --prune` ----
//   它不会把要跟踪的分支的远端跟踪引用建出来（单分支克隆上那个引用本来就没有）。
const bootstrap = read('deploy/bootstrap-self-deploy.ps1');
for (const [name, text] of [
  ['deploy-on-push.ps1', hook],
  ['deploy-analytics-windows.ps1', deployScript],
  ['install-self-deploy.ps1', install],
  ['bootstrap-self-deploy.ps1', bootstrap],
]) {
  assert.doesNotMatch(
    stripComments(text),
    /fetch\s+origin\s+--prune|git fetch origin --prune/,
    `★ ${name} 不允许用 "git fetch origin --prune" —— `
    + '它不会建出要跟踪的分支的远端跟踪引用，单分支克隆上后面 rev-parse 就会拿到空',
  );
}

// ---- 12. 安装脚本必须**每次**都取最新代码 ----
//   之前只在「脚本不在本机」时才拉 → 重跑安装时用的是**旧版脚本**，
//   于是「改了代码却没生效」，排查方向整个跑偏（2026-12-08 实测）。
//   ★ 新架构（2026-12-08）：首选从**归档**取（SourceRoot），
//     没有归档时才退化到 git —— 两条路都必须是「每次都取」。
assert.match(
  install,
  /if \(\$SourceRoot\)/,
  '安装脚本要优先走归档（SourceRoot）取脚本',
);
assert.match(
  install,
  /Copy-Item -Path \(Join-Path \$srcDeployDir '\*\.ps1'\)[\s\S]{0,120}?\$deployDir -Force/,
  '从归档取脚本时必须覆盖生产目录里的旧脚本',
);
assert.match(
  install,
  /else\s*\{[\s\S]{0,400}?git fetch origin \+refs\/heads\/\$Branch/,
  '没有归档时退化到 git 拉取 —— 但也要每次都拉，不能只在脚本缺失时拉',
);

// ---- 13. 切分支必须用 checkout -B <分支> origin/<分支> ----
//   单分支克隆的机器上，裸 `git checkout <分支>` 会报
//   "pathspec did not match any file(s) known to git"（本地已复现）；
//   而且如果先 reset --hard 再切分支，会把**当前分支**（可能是 main）指到别的分支上。
//   单分支克隆的机器上，裸 `git checkout <分支>` 会报
//   "pathspec did not match any file(s) known to git"（本地已复现）；
//   而且如果先 reset --hard 再切分支，会把**当前分支**（可能是 main）指到别的分支上。
for (const [name, text] of [
  ['deploy-on-push.ps1', hook],
  ['deploy-analytics-windows.ps1', deployScript],
]) {
  const code = stripComments(text);
  assert.doesNotMatch(
    code,
    /checkout\s+'?\$Branch'?\s*(?:2>&1|')/,
    `★ ${name} 不允许用裸的 "git checkout <分支>" —— `
    + '单分支克隆上它会失败（pathspec did not match），必须用 checkout -B <分支> origin/<分支>',
  );
}
assert.match(
  hook,
  /checkout -B \$Branch origin\/\$Branch/,
  '钩子必须用 checkout -B <分支> origin/<分支> 切分支',
);
assert.match(
  deployScript,
  /'checkout',\s*'-B',\s*\$Branch,\s*"origin\/\$Branch"/,
  '部署脚本也必须用 checkout -B <分支> origin/<分支>',
);
// ---- 14. `cmd /c "..."` 的引号里不许出现 PowerShell 变量 ----
//   ★ 2026-12-08 15:59 生产机实测踩到的坑：
//     cmd /c "git -c safe.directory=* remote get-url origin 2>$null"
//     里的 $null 被 PowerShell 当**变量**展开成空串 →
//     整条命令变成 "git ... 2>" → cmd.exe 报「命令语法不正确」，
//     git 根本没跑起来；后面又因为取到的 origin 为空而二次崩在 Null.Trim()。
//   本机 pwsh 复现：字符串实际内容 = "git ... 2>"。
//   规则：重定向写在引号**外面**（cmd /c "git ..." 2>$null）。
for (const [name, text] of [
  ['deploy-on-push.ps1', hook],
  ['deploy-analytics-windows.ps1', deployScript],
  ['install-self-deploy.ps1', install],
  ['bootstrap-self-deploy.ps1', bootstrap],
]) {
  const offenders = text
    .split('\n')
    .map((line, index) => ({ line: index + 1, text: line }))
    //   只盯「重定向符后面跟着 $ 变量」的情况 ——
    //   `2>$null` 里的 $null 会被展开成空串；`2>&1` 里的 &1 不是变量，没问题。
    //   其它正常的变量插值（$Branch、$expectedOrigin）不在此列。
    .filter((row) => /cmd\s+\/c\s+"[^"]*>\s*\$\w/.test(row.text));
  assert.deepEqual(
    offenders.map((row) => row.line),
    [],
    `${name} 里 cmd /c "..." 的引号内不能出现 PowerShell 变量（$null 会被展开成空串，`
    + '命令变成 "git ... 2>"，cmd 报「命令语法不正确」）：'
    + offenders.map((row) => `${row.line}: ${row.text.trim()}`).join(' | '),
  );
}

// ---- 15. 取 origin 地址时必须防住空值 ----
//   15:59 那次就是因为 origin 取不到，$originUrl.Trim() 抛了 NullReference，
//   把一个「远端没有分支」的问题变成了一个看不懂的崩溃。
assert.doesNotMatch(
  hook,
  /\$\(\$originUrl\.Trim\(\)\)/,
  '★ 不要在字符串插值里直接调 $originUrl.Trim() —— origin 可能读不出来（空值）会抛 NullReference',
);
assert.match(
  hook,
  /\$originText\s*=\s*if\s*\(\$originUrl\)/,
  '取 origin 地址必须先判空再 Trim',
);

// ---- 17. ★★★ 架构：取代码不再走 git ★★★
//   2026-12-08 一整天的故障全部出在「生产机那个 git 仓库」这一层：
//     单分支克隆缺远端跟踪引用 / origin 不明 / dubious ownership /
//     引用被 prune / cmd 引号里的 $null 被展开。
//   而「修它」本身就需要「先取到新代码」—— 出问题的正是取代码那条路，死锁。
//   → 改用 GitHub 的归档 zip：匿名、免凭据、不依赖任何本地仓库状态。
//   → 机器上的 git 从此只负责「构建」。
const autoDeploy = read('deploy/auto-deploy.ps1');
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
  /'--XD'|'runtime'/,
  '同步源码时必须排除 runtime/ 配置卷（.env、备份、日志都在里面）',
);
assert.match(
  autoDeploy,
  /robocopy/,
  '同步源码用 robocopy（不受 git 的「工作区脏」检查限制）',
);

// ---- 18. 计划任务执行的是自动部署器 ----
//   ★ 内容每次被归档刷新 → 部署逻辑永远是最新的，
//     修一次就长期生效，不需要任何人再回来跑安装脚本。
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
assert.match(
  install,
  /Copy-Item[\s\S]{0,200}?auto-deploy|\*\.ps1'[\s\S]{0,120}?Destination\s+\$deployDir/,
  '安装器必须把归档里的最新脚本（含 auto-deploy.ps1）复制到生产目录',
);
assert.match(
  install,
  /\[string\]\$SourceRoot/,
  '安装器要接受归档根目录（SourceRoot），这样取脚本也不必经过 git',
);

// ---- 19. bootstrap 也走归档 ----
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

// ---- 20. 部署脚本支持 -SkipPull（代码已由归档同步） ----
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

// ---- 16. 钩子只有在部署成功后才能记状态 ----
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
