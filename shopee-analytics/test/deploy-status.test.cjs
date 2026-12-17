'use strict';

/**
 * 部署状态接口 —— 从外面一眼看出生产跑的是哪版。
 * ============================================================================================
 * 背景：Desktop Commander 配额耗尽的那一轮，
 *   「生产上到哪了」这件事完全没法回答 ——
 *   只能反复试探静态文件、猜接口、比对 sha256。
 *
 * ★ 所以要有这个接口：部署通道坏了也不影响问状态。
 *
 * ★ 它**只读** ——
 *   刻意不提供「从这里触发部署」：
 *   那种接口一旦挂在公网上，就是一个能被猜到的远程执行入口。
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const router = fs.readFileSync(path.join(ROOT, 'src', 'http-router.js'), 'utf8');
const server = fs.readFileSync(path.join(ROOT, 'src', 'standalone-server.js'), 'utf8');

const { readDeployStatus } = require(path.join(ROOT, 'src', 'deploy-status'));

// ---- 状态文件写了 commit 就能读到 ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-status-'));
const stateFile = path.join(tmp, '.last-deployed-commit');
const logFile = path.join(tmp, 'auto-deploy.log');

fs.writeFileSync(stateFile, '88b7be8978c8ad9734bbcc9679ddeaec55fbb4da\n', 'utf8');
fs.writeFileSync(logFile, [
  '[2026-12-07 18:31:02] ── 检查远端 ──',
  '[2026-12-07 18:31:03] 远端     = 88b7be8978c8ad9734bbcc9679ddeaec55fbb4da',
  '[2026-12-07 18:31:09] ✓ 部署完成，已记录到 state',
  '',
].join('\n'), 'utf8');

const status = readDeployStatus({ stateFile, logFile, logLines: 10 });
assert.equal(status.available, true, '有状态文件就该读得到');
assert.equal(status.lastDeployedCommit, '88b7be8978c8ad9734bbcc9679ddeaec55fbb4da', 'commit 要读对');
assert.equal(status.lastLogAt, '2026-12-07 18:31:09', '要从日志里取出最近时间');
assert.ok(status.logTail.length >= 3, '日志末尾要能带出来');
assert.ok(status.logTail.some(line => line.includes('部署完成')), '日志内容要能让人看出部署成功了没有');

// ---- 什么都没写时要说「不知道」，不能编 ----
const empty = readDeployStatus({
  stateFile: path.join(tmp, 'nope.txt'),
  logFile: path.join(tmp, 'nope.log'),
});
assert.equal(empty.available, false, '没有状态文件就要说没有');
assert.equal(empty.lastDeployedCommit, null, '不能编一个 commit 出来');
assert.deepEqual(empty.logTail, [], '没有日志就没有日志');

// ---- 状态文件缺失但日志里有 commit 时，从日志里找 ----
const onlyLog = path.join(tmp, 'only.log');
fs.writeFileSync(onlyLog, '[2026-12-07 19:00:00] ▶ 发现新提交，开始部署 (88b7be89)\n', 'utf8');
const fromLog = readDeployStatus({
  stateFile: path.join(tmp, 'missing.txt'),
  logFile: onlyLog,
});
assert.equal(fromLog.available, true, '有日志也算有状态');
assert.equal(fromLog.lastDeployedCommit, null, '开始部署日志不能充当成功部署记录');

const runningSha = 'a'.repeat(40);
const running = readDeployStatus({ stateFile: path.join(tmp, 'missing.txt'), logFile: onlyLog, runningCommit: runningSha });
assert.equal(running.runningCommit, runningSha, '运行版本必须取自镜像内置的提交号');
assert.equal(running.lastDeployedCommit, null, '运行版本与最后成功记录分开表示');
fs.writeFileSync(stateFile, 'fatal: repository not found');
assert.equal(readDeployStatus({ stateFile, logFile }).lastDeployedCommit, null, '损坏的状态文件不能作为提交号');

// ---- 接口存在，且不提供「触发部署」 ----
// ★ 路由挂在 standalone-server 而不是 http-router ——
//   因为它必须**在登录墙外面**：
//   它的用途正是「远程通道坏了的时候还能问一句线上到哪了」，
//   放在墙后的话，通道坏了就连它也一起问不到了。
assert.match(
  server,
  /app\.get\('\/api\/shopee-analytics\/deploy\/status'/,
  '要有部署状态接口',
);
assert.match(
  server,
  /readDeployStatus\(\)/,
  '接口要读真实状态',
);
assert.match(
  server,
  /lastDeployedCommit: status\.lastDeployedCommit/,
  '接口要下发 commit',
);
// ★ 它必须挂在登录墙**前面** ——
//   墙后的话，通道坏了就问不到了（那正是它存在的理由）。
const deployRouteAt = server.indexOf("app.get('/api/shopee-analytics/deploy/status'");
const authWallAt = server.indexOf('feishuAuth.requireApiSession');
assert.ok(deployRouteAt > 0, '要能找到部署状态路由');
assert.ok(authWallAt > 0, '要能找到鉴权中间件');
assert.ok(
  deployRouteAt < authWallAt,
  '★ 部署状态路由必须注册在 requireApiSession 之前 —— 挂在墙后就失去了意义',
);
// ★ 墙外的接口不能泄露业务数据 ——
//   它只许返回部署元信息。
assert.doesNotMatch(
  server,
  /app\.get\('\/api\/shopee-analytics\/deploy\/status'[\s\S]{0,600}(listShops|getFunnel|queryRepository)/,
  '部署状态接口不能带业务数据',
);

// ★ 安全：不能有「从公网触发部署」的入口 ——
//   那等于在公网上开远程执行的口子。
assert.doesNotMatch(
  server,
  /app\.(post|put)\('\/api\/shopee-analytics\/deploy\/(run|trigger|apply|deploy)/,
  '★ 不能有「触发部署」的公网接口 —— 只读状态，不执行',
);
assert.doesNotMatch(
  server,
  /app\.post\('\/api\/shopee-analytics\/deploy\/status/,
  '部署状态只能读',
);
assert.doesNotMatch(
  router,
  /router\.(post|put)\('\/deploy\//,
  '★ 业务路由里也不能有部署执行接口',
);

fs.rmSync(tmp, { recursive: true, force: true });

console.log('Deploy status endpoint tests: ok');
