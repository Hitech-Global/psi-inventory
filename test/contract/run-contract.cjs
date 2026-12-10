'use strict';

/**
 * 交易（transaction）契约测试的 runner。
 * ============================================================================================
 * test/contract/ 下这批测试是「代码形态守卫」：它们用 acorn 静态分析 server.js /
 * app.js，断言 transaction wrapper 没被同步化改造误删、事务 callback 都是 sync、
 * 没有嵌套事务、没有 async+transit 之类的坏形态。
 *
 * ★ 为什么需要单独一个 runner
 *   这批测试在**仓库根**的 test/contract/ 下，而 CI 原来只跑
 *   shopee-analytics/test/run-all.cjs —— 根 test/ 下的测试从来没进过 CI。
 *   于是它们写于旧版 server.js 的硬编码快照（transaction 总数 == 70），
 *   在代码演进到 74 之后就一直红着，只是没人看见。
 *
 * ★ 断言的口径
 *   「总数 == 70」是一次性快照，不是契约 —— 真正的契约是「wrapper 不得被删」，
 *   所以用下界（>= 70）。零容忍指标（async / nested / transit / asyncCallee /
 *   indirectNested / indirectTransit）仍然是严格等于 0，一项都不放松。
 *
 * 用法：node test/contract/run-contract.cjs
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const contractDir = __dirname;
const testFiles = fs.readdirSync(contractDir)
  .filter(name => name.endsWith('.test.cjs'))
  .sort();

if (!testFiles.length) {
  console.error('No contract test files found — the runner has nothing to do.');
  process.exitCode = 1;
} else {
  let failed = 0;
  let passedFiles = 0;
  for (const file of testFiles) {
    const full = path.join(contractDir, file);
    process.stdout.write(`\n── ${file} ${'─'.repeat(Math.max(0, 50 - file.length))}\n`);
    const result = spawnSync(process.execPath, [full], { stdio: 'inherit' });
    if (result.status === 0) passedFiles += 1;
    else failed += 1;
  }

  if (failed) {
    console.error(`\nContract checks failed: ${failed} of ${testFiles.length} test files`);
    process.exitCode = 1;
  } else {
    console.log(`\nContract checks passed: ${passedFiles} test files`);
  }
}
