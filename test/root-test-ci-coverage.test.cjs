'use strict';
/*
 * root-test-ci-coverage.test.cjs — 根目录 test/ 纳入 CI 的守护测试
 *
 * 这个文件锁住 2026-12-10 那次接入的几个关键决定，防止将来悄悄退化：
 *
 *   1. 根 test/ 下的测试必须真的进 CI（root-tests job 存在且跑的是对的 runner）。
 *   2. CI 的 paths 触发器必须包含 test/** 与根目录的被测源文件 ——
 *      否则改了 server.js / app.js 根本不触发 CI，守卫等于不存在。
 *   3. app-perf.test.cjs 必须被排除在 CI 之外，且排除是有据可查的决策，
 *      不是"忘了跑"。
 *   4. runner 判成败的依据必须是退出码，不能是各家自定义的输出字样。
 *
 * 这些都属于"配置性"事实 —— 没法靠跑一遍代码证明，所以用静态断言锁住。
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const WORKFLOW = path.join(REPO, '.github/workflows/shopee-analytics-ci.yml');
const RUNNER = path.join(__dirname, 'run-root-tests.cjs');
const APP_PERF = path.join(__dirname, 'app-perf.test.cjs');

const workflow = fs.readFileSync(WORKFLOW, 'utf8');

/**
 * 按 job 名切出该 job 的 YAML 片段。
 * ★ 不用 indexOf(name) 切 —— workflow 的注释里也会提到 job 名
 *   （例如 "★ 根目录 test/ 下的 48 个测试（排除 app-perf，见 test/run-root-tests.cjs）"），
 *   那样切出来的是注释，不是 job 定义。
 */
function jobBlock(name) {
  const lines = workflow.split('\n');
  const start = lines.findIndex(l => l === `  ${name}:`);
  assert.ok(start >= 0, `workflow 里找不到 job: ${name}`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}

const runner = fs.readFileSync(RUNNER, 'utf8');

// ---------------------------------------------------------------------------
// 1. root-tests job 必须存在
// ---------------------------------------------------------------------------

test('CI 里有 root-tests job', () => {
  assert.match(workflow, /^  root-tests:$/m, 'CI 必须有 root-tests job');
});

test('root-tests job 跑的是根目录的 runner，不是 shopee-analytics 那个', () => {
  const job = jobBlock('root-tests');
  assert.match(job, /node test\/run-root-tests\.cjs/,
    'root-tests job 必须跑 test/run-root-tests.cjs');
  assert.ok(!/node shopee-analytics\/test\/run-all\.cjs/.test(job),
    'root-tests job 不该跑 shopee-analytics 的 runner');
});

test('root-tests job 挂了 postgres service —— 否则 PG 守卫会自己 SKIP，等于没跑', () => {
  const job = jobBlock('root-tests');
  assert.match(job, /services:\s*\n\s+postgres:/, 'root-tests job 必须有 postgres service');
  assert.match(job, /ROOT_TEST_PG_DSN/, '必须把 DSN 注入 runner');
});

test('root-tests job 重建 better-sqlite3 原生绑定', () => {
  const job = jobBlock('root-tests');
  assert.match(job, /npm rebuild better-sqlite3/,
    '--ignore-scripts 装依赖不会编译原生模块，必须单独 rebuild');
});

// ---------------------------------------------------------------------------
// 2. paths 触发器必须覆盖根目录的被测对象
// ---------------------------------------------------------------------------

test('CI 触发器包含 test/** —— 否则改测试不会触发 CI', () => {
  assert.match(workflow, /- "test\/\*\*"/, 'paths 必须包含 test/**');
});

test('CI 触发器包含根目录的被测源文件', () => {
  for (const file of ['server.js', 'app.js', 'db.js', 'db-pg.js', 'db-sqlite.js']) {
    assert.ok(workflow.includes(`- "${file}"`),
      `paths 必须包含 ${file} —— 根 test/ 的守卫守的就是它们，不列进去改了也不会触发 CI`);
  }
});

test('CI 触发器包含 scripts/ —— 部署与运维脚本', () => {
  // 根目录 scripts/ 是部署驱动（deploy-now.py 等）、备份与诊断脚本。
  // ★ 不列进 paths 会造成一个隐蔽的部署卡死：
  //   auto-deploy 的 CI 门槛查的是「该 head_sha 是否有成功的 CI 运行」，
  //   若这次 push 只改了 scripts/ 而 CI 没被触发，
  //   门槛永远过不去 → 部署一直 defer → 生产永远不更新这次改动。
  assert.match(workflow, /- "scripts\/\*\*"/, 'paths 必须包含 scripts/**');
  const occurrences = workflow.match(/- "scripts\/\*\*"/g) || [];
  assert.ok(occurrences.length >= 2,
    `scripts/** 应在 pull_request 与 push 两处都出现，实际 ${occurrences.length} 处`);
});

test('CI 触发器包含 db-migrations/ —— 守卫函数的单一出处', () => {
  // db-migrations/wac-trigger-guard.cjs 是 WAC 锁保护 fail-secure 守卫的单一出处。
  // 不列进 paths，改了它 CI 根本不跑 —— 守卫回归无人拦截。
  assert.match(workflow, /- "db-migrations\/\*\*"/, 'paths 必须包含 db-migrations/**');
  assert.match(workflow, /- "migrations\/\*\*"/, 'paths 必须包含 migrations/**');
  const occurrences = workflow.match(/- "db-migrations\/\*\*"/g) || [];
  assert.ok(occurrences.length >= 2,
    `db-migrations/** 应在 pull_request 与 push 两处都出现，实际 ${occurrences.length} 处`);
});

test('push 与 pull_request 两个触发器都覆盖了根目录', () => {
  // paths 出现两次（pull_request + push），两处都要有。
  const occurrences = workflow.match(/- "test\/\*\*"/g) || [];
  assert.ok(occurrences.length >= 2,
    `test/** 应在 pull_request 与 push 两处都出现，实际 ${occurrences.length} 处`);
  const serverOccurrences = workflow.match(/- "server\.js"/g) || [];
  assert.ok(serverOccurrences.length >= 2,
    `server.js 应在 pull_request 与 push 两处都出现，实际 ${serverOccurrences.length} 处`);
});

// ---------------------------------------------------------------------------
// 3. app-perf 的排除是有据可查的决策
// ---------------------------------------------------------------------------

test('runner 排除了 app-perf.test.cjs', () => {
  assert.match(runner, /'app-perf\.test\.cjs'\s*:/,
    'app-perf.test.cjs 必须被排除（它 require 的是另一台机器上的绝对路径）');
});

test('排除项必须写明原因 —— 排除是决定，不是疏忽', () => {
  const m = runner.match(/'app-perf\.test\.cjs'\s*:\s*([\s\S]*?),\n\s*\};/);
  assert.ok(m, '找不到 app-perf 的排除说明');
  const reason = m[1];
  assert.match(reason, /inventory-app/, '说明里要点明它属于哪个项目');
  assert.match(reason, /MODULE_NOT_FOUND|\/Users\//, '说明里要点明失败原因');
});

test('app-perf 文件头注明了为什么不在 CI 范围内', () => {
  const src = fs.readFileSync(APP_PERF, 'utf8');
  assert.match(src, /不在 CI 范围内/, '文件头要说明它被排除');
  assert.match(src, /inventory-app/, '文件头要说明它守的是哪个项目');
});

test('app-perf 文件保留在仓库里 —— 排除不等于删除', () => {
  assert.ok(fs.existsSync(APP_PERF), 'app-perf.test.cjs 必须保留在仓库里');
});

// ---------------------------------------------------------------------------
// 4. runner 的判据与安全边界
// ---------------------------------------------------------------------------

test('runner 按退出码 + 输出结论判成败，不靠各家自定义的输出字样', () => {
  // 判据有两层：进程退出码（code），和从输出里读到的结论（looksFullyPassed）。
  assert.match(runner, /code === 0/, '退出码 0 算通过');
  assert.match(runner, /looksFullyPassed\(output\)/, '必须用 looksFullyPassed 读输出结论');
  // 只看代码，不看注释（注释里提到那些字样是为了解释原因）。
  const code = runner.split('\n').filter(l => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
  assert.ok(!/43 passed|passed, 0 failed/.test(code),
    '不要把自定义输出字样当判据 —— 那些格式各家不同，只有退出码是统一契约');
});

test('runner 用进程组 + SIGKILL 收尾挂住的测试', () => {
  // 这些测试 require server.js，DB worker 线程关不掉，进程不会自己退出。
  // 只杀主进程的话 worker 会变孤儿继续持有 PG 连接。
  assert.match(runner, /detached: true/, '必须让子进程独立成组');
  assert.match(runner, /process\.kill\(-child\.pid, 'SIGKILL'\)/, '必须杀整个进程组');
});

test('runner 靠「输出静默」判断跑完，而不是靠顶层 ok 行', () => {
  // 顶层 `ok N - <suite>` 行会先于它内部的子用例结束出现，
  // 在那个时点强杀会把还在跑的子用例标成 cancelledByParent —— 实测炸了 4 个。
  assert.match(runner, /quietTimer/, '必须有静默检测');
  assert.ok(!/const sawTopResult = \/\^ok/.test(runner),
    '不要在顶层 ok 行出现时立刻收尾');
  assert.match(runner, /ROOT_TEST_QUIET_MS/, '静默时长应可配置');
});

test('runner 给 DSN 补 sslmode=disable', () => {
  // 有 5 个测试硬写 ssl: { rejectUnauthorized: false }，会强制走 TLS；
  // CI 的 postgres service 不开 SSL，会报 "does not support SSL connections"。
  assert.match(runner, /sslmode=disable/, '必须给 DSN 补 sslmode=disable');
  assert.match(runner, /sslmode=/i, '已经带 sslmode 的 DSN 要原样保留');
});

test('runner 用绝对路径调用测试 —— 相对路径会被 Node 当模块名解析', () => {
  assert.match(runner, /path\.join\(testDir, file\)/,
    'spawnSync 必须传绝对路径，否则报 Cannot find module');
});

test('runner 把 DSN 注入所有 PG_*_DSN 变量 —— 各测试用的变量名不同', () => {
  for (const v of ['BULK1_PG_DSN', 'W1_PG_DSN', 'W2A_PG_DSN', 'W2B_PG_DSN', 'PG_TEST_DSN']) {
    assert.ok(runner.includes(`'${v}'`), `runner 必须注入 ${v}`);
  }
});

test('runner 在没给 DSN 时主动清掉 PG 变量，避免误连生产库', () => {
  assert.match(runner, /delete env\[key\]/,
    '没有显式 DSN 时必须清掉 PG_*_DSN，不能继承本机的连接串');
});

test('runner 有单测试超时保护 —— 挂住的一个测试不能拖垮整个 job', () => {
  assert.match(runner, /timeoutSec \* 1000/, '必须给子进程设超时');
  assert.match(runner, /ROOT_TEST_TIMEOUT/, '超时时长应可配置');
  assert.match(runner, /timedOut\.push\(file\)/, '超时的测试必须被记为失败，不能悄悄放过');
});
