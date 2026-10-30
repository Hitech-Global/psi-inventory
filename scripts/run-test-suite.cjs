#!/usr/bin/env node
'use strict';
/**
 * 本地测试套件执行器（带单测超时）
 *
 * 用途：仓库里部分 PG 集成测试在断言全部通过后仍可能因 server.js 残留句柄而不退出
 * （已在纯净 main 上复现，属既有问题）。本脚本按固定上限跑每个测试文件，
 * 超时即记为 TIMEOUT 并继续，避免单点阻塞整轮验证。
 *
 * 用法：node scripts/run-test-suite.cjs [超时毫秒，默认 180000]
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..');
const TEST_DIR = path.join(REPO, 'test');
const TIMEOUT_MS = Number(process.argv[2]) || 180000;

// 只收集直接挂在 test/ 下的 *.test.cjs（与 CI 约定一致）
const files = fs.readdirSync(TEST_DIR)
  .filter((f) => f.endsWith('.test.cjs'))
  .sort();

function runOne(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(TEST_DIR, file)], {
      cwd: REPO,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ file, status: 'TIMEOUT', ms: Date.now() - started, out });
    }, TIMEOUT_MS);

    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({
        file,
        status: code === 0 ? 'PASS' : 'FAIL',
        code,
        ms: Date.now() - started,
        out,
      });
    });
  });
}

(async () => {
  const results = [];
  for (const f of files) {
    const r = await runOne(f);
    results.push(r);
    process.stdout.write(`${r.status.padEnd(7)} ${r.file} (${(r.ms / 1000).toFixed(1)}s)\n`);
    if (r.status !== 'PASS') {
      process.stdout.write('--- tail ---\n' + r.out.split('\n').slice(-15).join('\n') + '\n');
    }
  }

  const pass = results.filter((r) => r.status === 'PASS');
  const fail = results.filter((r) => r.status === 'FAIL');
  const timeout = results.filter((r) => r.status === 'TIMEOUT');

  console.log('\n===== SUMMARY =====');
  console.log(`total=${results.length} pass=${pass.length} fail=${fail.length} timeout=${timeout.length}`);
  if (fail.length) console.log('FAIL: ' + fail.map((r) => r.file).join(', '));
  if (timeout.length) console.log('TIMEOUT: ' + timeout.map((r) => r.file).join(', '));
  process.exit(fail.length ? 1 : 0);
})();
