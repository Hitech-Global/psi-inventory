'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { attachSlowQueryLogging } = require('../src/pg');

function makeFakePool() {
  return new EventEmitter();
}

function makeFakeClient({ delayMs }) {
  return {
    query: async (text, ...args) => {
      await new Promise(resolve => setTimeout(resolve, delayMs));
      return { rows: [] };
    },
  };
}

// 捕获 console.warn 输出
function captureWarn(fn) {
  const lines = [];
  const original = console.warn;
  console.warn = (...args) => lines.push(args.join(' '));
  return new Promise((resolve, reject) => {
    fn().then(() => {
      console.warn = original;
      resolve(lines);
    }).catch(err => {
      console.warn = original;
      reject(err);
    });
  });
}

(async () => {
  // ── 1. 慢查询（>= 阈值）会记录 ──────────────────────────────
  await captureWarn(async () => {
    const pool = makeFakePool();
    attachSlowQueryLogging(pool, { SHOPEE_ANALYTICS_SLOW_QUERY_MS: '50' });
    const client = makeFakeClient({ delayMs: 60 });
    pool.emit('connect', client);
    await client.query('SELECT * FROM orders WHERE shop_id = $1', [123]);
  }).then(lines => {
    assert.strictEqual(lines.length, 1, '慢查询应记录一条');
    assert.match(lines[0], /\[SLOW QUERY\]/, '应带 SLOW QUERY 标记');
    assert.match(lines[0], /SELECT \* FROM orders/, '应包含 SQL 摘要');
    assert.doesNotMatch(lines[0], /123/, '不应泄漏参数值');
  });

  // ── 2. 快查询（< 阈值）不记录 ──────────────────────────────
  await captureWarn(async () => {
    const pool = makeFakePool();
    attachSlowQueryLogging(pool, { SHOPEE_ANALYTICS_SLOW_QUERY_MS: '50' });
    const client = makeFakeClient({ delayMs: 5 });
    pool.emit('connect', client);
    await client.query('SELECT 1');
  }).then(lines => {
    assert.strictEqual(lines.length, 0, '快查询不应记录');
  });

  // ── 3. 阈值为 0 关闭监控 ───────────────────────────────────
  await captureWarn(async () => {
    const pool = makeFakePool();
    attachSlowQueryLogging(pool, { SHOPEE_ANALYTICS_SLOW_QUERY_MS: '0' });
    const client = makeFakeClient({ delayMs: 60 });
    pool.emit('connect', client);
    await client.query('SELECT * FROM orders');
  }).then(lines => {
    assert.strictEqual(lines.length, 0, '阈值为 0 时应关闭监控');
  });

  // ── 4. 默认阈值 1000ms：60ms 查询不记录 ────────────────────
  await captureWarn(async () => {
    const pool = makeFakePool();
    attachSlowQueryLogging(pool, {});
    const client = makeFakeClient({ delayMs: 60 });
    pool.emit('connect', client);
    await client.query('SELECT 1');
  }).then(lines => {
    assert.strictEqual(lines.length, 0, '默认阈值下 60ms 不应记录');
  });

  console.log('slow query logging tests: ok');
})().catch(err => { console.error(err); process.exit(1); });
