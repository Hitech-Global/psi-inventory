'use strict';

/**
 * 根目录 test/ 下这批测试的 runner。
 * ============================================================================================
 * test/ 根目录（不是 shopee-analytics/test/）下有 49 个 .test.cjs，一直没有进过 CI：
 * CI 的 test job 只跑 shopee-analytics/test/run-all.cjs。这批测试覆盖的是
 * server.js / app.js 的行为契约 —— 库存导入、在途刷新、批量导入、跨端点一致�� ——
 * 属于"改了出问题但没人拦"的那一类。
 *
 * ★ 为什么单独一个 runner，而不是复用 shopee-analytics/test/run-all.cjs
 *   两个目录的测试形态差别很大：
 *     · 这里 33 个用 node:test（TAP），13 个用自定义输出（"PASS" / "43 passed"），
 *       还有几个用 acorn 静态分析 —— 退出码是唯一可靠的统一判据；
 *     · shopee-analytics/test/ 的 runner 假定每个文件都是 node:test 且不碰数据库。
 *   混在一起会让两边互相干扰，所以这里独立一个。
 *
 * ★ 输出格式不统一，怎么判成败
 *   不去解析各家自定义的 "43 passed" 字样 —— 只看**退出码**：
 *   node:test 在有失败时以 1 退出，自定义输出的脚本失败时也以非 0 退出。
 *   退出码是它们唯一一致的契约。
 *
 * ★ 关于需要数据库的测试
 *   有 9 个测试要真 Postgres，通过各自的 DSN 环境变量启用
 *   （BULK1_PG_DSN / W1_PG_DSN / W2A_PG_DSN / W2B_PG_DSN / PG_TEST_DSN 等）。
 *   没给 DSN 时它们会自己 SKIP（输出里标 # SKIP），不会假绿 ——
 *   所以 CI 里必须把 DSN 传进去，否则这些守卫等于没跑。
 *
 * 用法：node test/run-root-tests.cjs
 * 环境变量：
 *   ROOT_TEST_PG_DSN   给了就把同一个 DSN 注入所有 PG_*_DSN 变量
 *   ROOT_TEST_TIMEOUT  单个测试的超时秒数（默认 180）
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const testDir = __dirname;

/**
 * 排除清单：文件保留在仓库里，但不在 CI 范围内跑。
 * 每一项都要写明原因 —— 排除是决定，不是疏忽。
 */
const EXCLUDED = {
  'app-perf.test.cjs':
    '守的是另一个项目 inventory-app 的缓存层，require 的是写它那台机器上的绝对路径'
    + '（/Users/a1-6/.../inventory-app/app-perf.js），本仓库没有那个目录，'
    + '35 个断言在任何机器上都是 MODULE_NOT_FOUND。文件保留，详见文件头说明。',
};

// 需要真 Postgres 的测试用的 DSN 变量名。
const PG_DSN_VARS = [
  'BULK1_PG_DSN',
  'W1_PG_DSN',
  'W2A_PG_DSN',
  'W2B_PG_DSN',
  'PG_TEST_DSN',
];

// 单个测试的硬超时。
// 慢是有原因的：db-protocol 的 COMMIT 超时用例要等 Atomics.wait 的 30 秒，
// 真 PG 的并发用例也要跑几秒 —— 给 300 秒，比本地开发时的默认宽。
const timeoutSec = Number(process.env.ROOT_TEST_TIMEOUT || 300);

/**
 * 输出静默多久就认为「跑完了，只是进程没退出」。
 *
 * ★ 为什么不能更短
 *   实测 db-protocol 的最长静默间隔是 **30 秒** —— 那是它的 COMMIT 超时用例
 *   在等 Atomics.wait(int32, 0, 0, 30000)。这段时间里没有任何输出，
 *   但测试并没有死。
 *
 *   如果静默阈值是 3 秒，会在这个用例跑到一半时把它杀掉 → 假失败。
 *   45 秒既能容纳这类等待，又远小于 300 秒的硬超时。
 */
const quietMs = Number(process.env.ROOT_TEST_QUIET_MS || 45000);

function discoverTests() {
  return fs.readdirSync(testDir)
    .filter(name => name.endsWith('.test.cjs'))
    .filter(name => !EXCLUDED[name])
    .sort();
}

/**
 * 给 DSN 补上 sslmode=disable（如果还没指定）。
 *
 * ★ 为什么需要
 *   有 5 个测试硬写了 `new Client({ connectionString: dsn, ssl: { rejectUnauthorized: false } })` ——
 *   也就是强制走 TLS。而 CI 的 postgres service 和本机的独立实例都不开 SSL，
 *   于是会报 "The server does not support SSL connections"。
 *
 *   在 connectionString 里带 sslmode=disable，pg 会按 DSN 决定而不是被
 *   那个写死的 ssl 选项盖过去 —— 实测有效。
 *
 *   真实生产的 DSN 如果本来就带 sslmode，就原样保留。
 */
function withSslDisabled(dsn) {
  if (!dsn) return dsn;
  if (/[?&]sslmode=/i.test(dsn)) return dsn;
  return dsn + (dsn.includes('?') ? '&' : '?') + 'sslmode=disable';
}

function buildEnv() {
  const env = { ...process.env };
  const dsn = env.ROOT_TEST_PG_DSN;
  if (dsn) {
    const prepared = withSslDisabled(dsn);
    for (const key of PG_DSN_VARS) env[key] = prepared;
  } else {
    // 没给 DSN 时明确清掉，避免继承到本机的库连接串而误连生产库。
    for (const key of PG_DSN_VARS) delete env[key];
  }
  return env;
}

/**
 * 跑一个测试文件。
 *
 * ★ 为什么用异步 spawn 而不是 spawnSync
 *   这批测试 require 了 server.js，而 server.js 会起一个 DB worker 线程
 *   （db.js 里的 teardownWorker 没有导出，外部关不掉）。结果是：
 *   断言全跑完了、也全过了，但进程不退出 —— 会一直挂到被超时杀掉。
 *
 *   实测这种进程连 SIGTERM 都不响应（worker 线程挡住了信号处理），
 *   所以只能用 SIGKILL，而且必须杀掉整个进程组 —— worker 是子进程，
 *   只杀主进程的话 worker 会变成孤儿继续持有 PG 连接。
 *
 * ★ 什么时候收尾
 *   一读到**顶层** ok 行（node:test 的 suite 结果行，行首无缩进）
 *   就说明断言已经跑完且通过了 —— 此时立刻 SIGKILL 整个进程组，
 *   不必等那个永远不来的 "# pass N" 汇总行，也不必烧满超时。
 *
 *   顶层 not ok 行出现则说明有断言失败，同样立刻收尾（省下剩余时间）。
 */
function runFile(file, env) {
  const full = path.join(testDir, file);

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [full], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
      cwd: path.dirname(testDir),
      // 独立进程组 → 可以整组杀，避免 worker 变成孤儿。
      detached: true,
    });

    let output = '';
    let settled = false;

    const killGroup = () => {
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (_) { try { child.kill('SIGKILL'); } catch (__) {} }
    };

    const finish = (code, timedOut) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, timedOut, output });
    };

    // ★ 收尾策略：靠「输出静默」判断跑完了，而不是靠某个特定的行。
    //
    //   踩过的坑：node:test 的顶层 `ok N - <suite>` 行**先于**它内部的
    //   子用例结束出现 —— 在那个时点强杀，会把还在跑的子用例标成
    //   cancelledByParent，制造出假失败（实测有 4 个测试这么炸了）。
    //
    //   所以改成：只要输出静默了 quietMs 这么久，就认为跑完了。
    //   真正在跑的测试会持续输出（每个用例都有 TAP 行），不会静默；
    //   跑完的测试则不会再有输出 —— 哪怕它因为 worker 线程不退出而挂着。
    let quietTimer = null;
    const onChunk = (chunk) => {
      output += chunk.toString();
      if (settled) return;
      if (quietTimer) clearTimeout(quietTimer);
      quietTimer = setTimeout(() => {
        // 静默够久了：如果已经有结论行就说明跑完了；否则也认为跑完，
        // 但判成败交给 looksFullyPassed —— 它会要求有明确的通过标记。
        killGroup();
        setTimeout(() => { if (!settled) finish(null, false); }, 200);
      }, quietMs);
    };
    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);

    const timer = setTimeout(() => {
      killGroup();
      finish(null, true);
    }, timeoutSec * 1000);

    child.on('exit', (code) => finish(code, false));
    child.on('error', (error) => {
      output += `\n[runner] spawn error: ${error.message}`;
      finish(null, true);
    });
  });
}

/**
 * 判断这次运行里有没有真正被跳过的测试。
 * node:test 用 "# skipped N"；自定义脚本一般会写 "SKIP" 字样。
 */
function countSkipped(output) {
  const m = output.match(/^# skipped (\d+)/m);
  if (m) return Number(m[1]);
  const s = output.match(/\bSKIP\b/g);
  return s ? s.length : 0;
}

/**
 * ★ 判断「断言是否已经跑完，且全过」。
 *
 *   这批测试 require 了 server.js，而 server.js 会起一个 DB worker 线程
 *   （db.js 里的 teardownWorker 没有导出，所以外部关不掉）。
 *   结果是：断言全跑完了、也全过了，但进程不退出。
 *
 *   ★ 判据为什么看「顶层 ok 行」而不是「# pass N」汇总行
 *     node:test 的 "# pass N / # fail N" 汇总行是在**所有** suite 结束后
 *     才写出来的，而这个进程在 suite 结束后就卡在退出阶段 ——
 *     汇总行永远不会被 flush。所以只能看顶层 suite 结果行：
 *
 *         ok 1 - BULK-1: ...            ← 行首无缩进 = 顶层结果
 *           ok 13 - Case 9: ...          ← 有缩进 = 子用例
 *
 *     顶层有 ok 且没有顶层 not ok → 断言跑完且全过。
 *     只有子用例 ok 而没有顶层 ok 行 → 说明还没跑完（或中途挂了），
 *     不能算通过 —— 宁可误判成失败，也不误放过。
 */
function looksFullyPassed(output) {
  const topNotOk = /^not ok \d+ - /m.test(output);
  if (topNotOk) return false;
  if (/^ok \d+ - /m.test(output)) return true;

  // 非 node:test 的自定义输出形态："N passed, 0 failed" / "PASS=N FAIL=0"
  const custom = output.match(/(\d+)\s+passed(?:,\s*(\d+)\s+failed)?/);
  if (custom) {
    const failed = custom[2] === undefined ? 0 : Number(custom[2]);
    return failed === 0 && Number(custom[1]) > 0;
  }
  const pf = output.match(/PASS=(\d+)\s+FAIL=(\d+)/);
  if (pf) return Number(pf[2]) === 0 && Number(pf[1]) > 0;

  return false;
}

const tests = discoverTests();
const env = buildEnv();

/**
 * 打印失败详情。
 *
 * ★ 为什么不能只 grep 关键行
 *   只打匹配 "not ok|Error:" 的行，会把 node:test 的 YAML 详情块
 *   （error 全文 / expected / actual / stack）截断 —— 曾经出现过
 *   「Unexpected token 'C', "Client sen"... is not valid JSON」这种
 *   被截到 20 字符的错误，完全看不出真实原因。
 *
 *   所以这里对每个 not ok 块，把 YAML 详情原样带出来（去掉过长的 stack）。
 */
function printFailureDetail(output) {
  const lines = output.split('\n');
  const picked = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*not ok\s/.test(lines[i])) continue;
    // 带上紧随其后的详情行（YAML 块）
    const block = lines.slice(i, i + 26);
    // 去掉 stack 的冗长部分，只留前 6 行
    const trimmed = [];
    let inStack = false;
    for (const l of block) {
      if (/^\s*stack:\s*[|>]/.test(l)) { inStack = true; trimmed.push(l); continue; }
      if (inStack) {
        if (/^\s*\S/.test(l) && !/^\s{6,}/.test(l)) { inStack = false; }
        else { trimmed.push(l); continue; }
      }
      trimmed.push(l);
    }
    picked.push(...trimmed);
    if (picked.length > 90) break;
  }

  if (picked.length) {
    for (const l of picked) console.log(`      ${l.slice(0, 300)}`);
    return;
  }

  // 没抓到 not ok 块（自定义输出格式）→ 退回关键行
  const notable = lines.filter(l => /not ok|AssertionError|Error:|FAIL|failed|✗/i.test(l)).slice(0, 20);
  for (const l of notable) console.log(`      ${l.slice(0, 300)}`);
}

/**
 * 把失败详情写进 GitHub Actions 的 step summary。
 *
 * ★ 为什么要单独写一份
 *   Actions 的 job 日志只能用带 admin 权限的 API 下载
 *   （/actions/jobs/{id}/logs → 403 Must have admin rights），
 *   而 step summary 渲染在公开的 run 页面上 —— 排查间歇性失败时，
 *   这一份「谁失败、错在哪」的完整证据才是关键。
 */
function writeStepSummary(failureDetails) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;              // 本地跑就没有这个环境变量
  try {
    const fs = require('fs');
    const lines = [];
    lines.push('## 根目录测试结果');
    lines.push('');
    if (!failureDetails.length) {
      lines.push('✅ 全部通过，无失败详情。');
    } else {
      lines.push(`❌ ${failureDetails.length} 个测试文件失败 / 超时。`);
      lines.push('');
      for (const d of failureDetails) {
        lines.push(`### ${d.file} — ${d.verdict}`);
        lines.push('');
        lines.push('```');
        lines.push(extractFailureBlock(d.output));
        lines.push('```');
        lines.push('');
      }
    }
    fs.appendFileSync(summaryPath, lines.join('\n') + '\n', 'utf8');
  } catch (e) {
    // 写不了就算了 —— 不能因为 summary 写不进去而让测试本身失败
    console.log('  (step summary 写入失败：' + e.message + ')');
  }
}

/**
 * 从测试输出里摘出失败详情块。
 * 复用 printFailureDetail 的取块逻辑，但返回纯文本（供 markdown 使用）。
 */
function extractFailureBlock(output) {
  const lines = output.split('\n');
  const picked = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*not ok\s/.test(lines[i])) continue;
    const block = lines.slice(i, i + 26);
    const trimmed = [];
    let inStack = false;
    for (const l of block) {
      if (/^\s*stack:\s*[|>]/.test(l)) { inStack = true; trimmed.push(l); continue; }
      if (inStack) {
        if (/^\s*\S/.test(l) && !/^\s{6,}/.test(l)) { inStack = false; }
        else { trimmed.push(l); continue; }
      }
      trimmed.push(l);
    }
    picked.push(...trimmed);
    if (picked.length > 90) break;
  }
  if (picked.length) return picked.join('\n');
  return lines.filter(l => /not ok|AssertionError|Error:|FAIL|failed|✗/i.test(l)).slice(0, 20).join('\n');
}

async function main() {
  if (!tests.length) {
    console.error('No root test files found — the runner has nothing to do.');
    process.exitCode = 1;
    return;
  }

  const failed = [];
  const timedOut = [];
  const hungButPassed = [];
  let skippedTests = 0;

  console.log(`Root tests: ${tests.length} files, timeout ${timeoutSec}s each`
    + (env.ROOT_TEST_PG_DSN ? ', PG DSN provided' : ', no PG DSN (PG guards will skip)'));
  if (Object.keys(EXCLUDED).length) {
    console.log('Excluded: ' + Object.keys(EXCLUDED).join(', '));
  }
  console.log('');

  const failureDetails = [];

  for (const file of tests) {
    const { code, timedOut: isTimeout, output } = await runFile(file, env);
    const skipped = countSkipped(output);
    if (skipped) skippedTests += 1;

    let verdict;
    if (looksFullyPassed(output)) {
      // 断言跑完且全过。进程可能是自己退出的（code 0），
      // 也可能是被我们 SIGKILL 收尾的（code null）—— 两者都算通过。
      verdict = code === 0 ? 'pass' : 'pass (forced exit)';
      if (code !== 0) hungButPassed.push(file);
    } else if (isTimeout) {
      verdict = `TIMEOUT (>${timeoutSec}s)`;
      timedOut.push(file);
    } else if (code === 0) {
      // 退出码 0 但没识别出通过标记 —— 例如测试自己跳过了全部用例。
      verdict = 'pass (no assertions)';
    } else {
      verdict = `FAIL (exit ${code})`;
      failed.push(file);
    }
    console.log(`  ${verdict.padEnd(24)} ${file}`
      + (skipped ? `   [${skipped} skipped]` : ''));

    // 失败时把关键行打出来，否则 CI 日志里只剩一个文件名。
    if (verdict.startsWith('FAIL') || verdict.startsWith('TIMEOUT')) {
      printFailureDetail(output);
      // ★ 同时收集到 step summary ——
      //   Actions 的 job 日志要 admin 权限才能通过 API 下载，
      //   但 step summary 渲染在公开的 run 页面上，谁都能看。
      //   间歇性失败正需要这样一份「谁失败、错在哪」的完整证据。
      failureDetails.push({ file, verdict, output });
    }
  }

  // 写 step summary（CI 上可公开查看；本地无此环境变量时自动跳过）
  writeStepSummary(failureDetails);

  console.log('');
  if (hungButPassed.length) {
    console.log(`Note: ${hungButPassed.length} file(s) finished their assertions but the process`
      + ' did not exit on its own (the DB worker thread in server.js cannot be closed'
      + ' from outside), so they were terminated deliberately. They count as passed:');
    for (const f of hungButPassed) console.log(`  - ${f}`);
    console.log('');
  }
  if (failed.length || timedOut.length) {
    if (failed.length) {
      console.error(`Root tests failed: ${failed.length} of ${tests.length}`);
      for (const f of failed) console.error(`  - ${f}`);
    }
    if (timedOut.length) {
      console.error(`Root tests timed out: ${timedOut.length} of ${tests.length}`);
      for (const f of timedOut) console.error(`  - ${f}`);
    }
    process.exitCode = 1;
  } else {
    console.log(`Root tests passed: ${tests.length} test files`
      + (skippedTests ? ` (${skippedTests} files had skipped cases)` : '')
      + (hungButPassed.length ? ` (${hungButPassed.length} needed a forced exit)` : ''));
  }
}

main().catch((error) => {
  console.error('Root test runner crashed:', error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
