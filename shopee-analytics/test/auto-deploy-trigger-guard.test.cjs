'use strict';

/**
 * 部署闸门：只有 Desktop Commander 能触发部署。
 *
 * ★ 为什么需要这个测试
 * --------------------
 * 生产机上除 DC 之外还有一个外部触发源，每 5 分钟以 WIN-20260427OUT$ 账户
 * 发起一次部署。它**不在本机的任何计划任务里**（Get-ScheduledTask 查不到
 * 引用 auto-deploy 的任务；TaskScheduler 的 Operational 日志是关闭的，
 * 读不到任何事件；也没有 WMI 永久事件订阅，没有 WinRM 监听），
 * 定位不到来源，就没法从源头关掉它。
 *
 * 于是改为在脚本层面设闸：非 DC 调用一律拒绝。
 * 这个闸门必须满足下面几条，破了就等于收归失败：
 *
 *   1. auto-deploy.ps1 确实认这个标记（DC_DEPLOY_TRIGGER=DesktopCommander）
 *   2. 闸门在**取锁之前** —— 拒绝时完全不参与部署，不干扰正在进行的合法部署
 *   3. 拒绝时退出码是 0 —— 外部管线不会因此报错刷屏
 *   4. dc-deploy.py 确实带上了这个标记 —— 否则 DC 自己也会被挡在门外
 *   5. 脚本带 UTF-8 BOM —— PS 5.1 读不带 BOM 的 UTF-8 会按 ANSI 码页解码，
 *      中文注释变乱码，某些字节组合还会破坏语句结构
 *
 * ★ 为什么用环境变量而不是参数
 *   传新参数会让还没升级的旧脚本报「找不到参数」而整个部署失败；
 *   环境变量对旧脚本是透明的，升级期间新旧两版可以并存。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PS1 = path.join(ROOT, 'deploy', 'auto-deploy.ps1');
const DEPLOY = path.join(ROOT, '..', 'scripts', 'dc-deploy.py');

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function testGuardExists() {
  const ps1 = read(PS1);
  assert.ok(
    ps1.includes("DC_DEPLOY_TRIGGER -ne 'DesktopCommander'"),
    'auto-deploy.ps1 必须认 DC_DEPLOY_TRIGGER=DesktopCommander 这个放行标记',
  );
  assert.ok(
    ps1.includes('DC_DEPLOY_TRIGGER'),
    'auto-deploy.ps1 里应当出现 DC_DEPLOY_TRIGGER',
  );
}

function testGuardIsBeforeLock() {
  const ps1 = read(PS1);
  const guardAt = ps1.indexOf('DC_DEPLOY_TRIGGER -ne');
  const lockAt = ps1.indexOf('auto-deploy.lock');
  assert.ok(guardAt > 0, '找不到闸门');
  assert.ok(lockAt > 0, '找不到取锁逻辑');
  assert.ok(
    guardAt < lockAt,
    '闸门必须在取锁之前 —— 拒绝时不该碰锁，否则会干扰正在进行的合法部署',
  );
}

function testRefusalExitsCleanly() {
  const ps1 = read(PS1);
  const guardAt = ps1.indexOf("if ($env:DC_DEPLOY_TRIGGER -ne 'DesktopCommander') {");
  assert.ok(guardAt > 0, '找不到闸门的 if 语句');
  // ★ 按代码块边界截取，不要用固定字符数 ——
  //   闸门里加了日志节流逻辑后，固定窗口（比如 700 字符）会切在
  //   exit 0 之前，让这条断言假失败。
  const blockEnd = ps1.indexOf('\n}', guardAt);
  assert.ok(blockEnd > guardAt, '找不到闸门代码块的结尾');
  const block = ps1.slice(guardAt, blockEnd);
  assert.ok(
    /exit 0/.test(block),
    '拒绝时必须 exit 0 —— 非零退出码会让外部管线报错刷屏',
  );
  assert.ok(
    /Deployment refused/.test(block),
    '拒绝时必须留下明确日志（Deployment refused），否则日志里看不出发生了什么',
  );
}

function testDeployScriptSetsMarker() {
  const py = read(DEPLOY);
  assert.ok(
    py.includes("$env:DC_DEPLOY_TRIGGER='DesktopCommander'"),
    'dc-deploy.py 必须设置 DC_DEPLOY_TRIGGER —— 否则 DC 自己也会被闸门挡住',
  );
}

function testHasBom() {
  const raw = fs.readFileSync(PS1);
  assert.ok(
    raw.slice(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])),
    'auto-deploy.ps1 必须带 UTF-8 BOM —— PS 5.1 读不带 BOM 的 UTF-8 会按 ANSI 码页解码',
  );
}

testGuardExists();
testGuardIsBeforeLock();
testRefusalExitsCleanly();
testDeployScriptSetsMarker();
testHasBom();

process.stdout.write('auto-deploy trigger guard tests: ok\n');
