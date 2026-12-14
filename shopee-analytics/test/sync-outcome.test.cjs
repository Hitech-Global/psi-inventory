'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  PARTIAL_FAILURE_EXIT,
  summariseOutcome,
} = require('../src/sync-outcome');

// ── 退出码的语义 ──
//
// ★ 一家店失败不该把整轮判成失败。
//   其余店的数据已经写进库里了 —— 整轮判死只会让人误以为白跑了一轮，
//   而运维看到的只是一句 "exited with code 1"，
//   既不知道是哪家店，也不知道是哪些步骤。
assert.notStrictEqual(PARTIAL_FAILURE_EXIT, 0, '部分失败不能与成功同码');
assert.notStrictEqual(PARTIAL_FAILURE_EXIT, 1, '部分失败不能占用整体失败的码');

// ── 结果归类 ──
assert.deepStrictEqual(summariseOutcome([]), {
  shopCount: 0, okShopCount: 0, failedShopCount: 0, partialFailure: false,
});

assert.deepStrictEqual(summariseOutcome([{ ok: true }, { ok: true }]), {
  shopCount: 2, okShopCount: 2, failedShopCount: 0, partialFailure: false,
});

// 一家失败、其余成功 → 部分失败
assert.deepStrictEqual(summariseOutcome([{ ok: true }, { ok: false }, { ok: true }]), {
  shopCount: 3, okShopCount: 2, failedShopCount: 1, partialFailure: true,
});

// 全部失败 → 不是部分失败，是整体失败
assert.deepStrictEqual(summariseOutcome([{ ok: false }, { ok: false }]), {
  shopCount: 2, okShopCount: 0, failedShopCount: 2, partialFailure: false,
});

// ── 用它的地方必须真的用它 ──
//
// 契约：sync-all-shops 用共享的退出码，不能自己写个 1 了事；
// 调度器必须认这个码，并把部分失败单独报出来（告警不能丢）。
const root = path.join(__dirname, '..');
const allShops = fs.readFileSync(path.join(root, 'scripts', 'sync-all-shops.cjs'), 'utf8');
assert.ok(
  /PARTIAL_FAILURE_EXIT/.test(allShops),
  'sync-all-shops must use the shared partial-failure exit code',
);
assert.ok(
  /require\('\.\.\/src\/sync-outcome'\)/.test(allShops),
  'sync-all-shops must take the exit code from the shared module',
);
assert.ok(
  /partialFailure/.test(allShops),
  'sync-all-shops must report which shops failed',
);

const scheduler = fs.readFileSync(path.join(root, 'scripts', 'sync-scheduler.cjs'), 'utf8');
assert.ok(
  /PARTIAL_FAILURE_EXIT/.test(scheduler),
  'the scheduler must recognise the partial-failure exit code',
);
assert.ok(
  /sync-partial-failure/.test(scheduler),
  'a partial failure must still be reported — the alert may not be lost',
);
assert.ok(
  !/if \(failed\.length\) process\.exitCode = 1;/.test(allShops),
  'one failing shop must not mark the whole round as failed',
);

console.log('shopee sync outcome tests: ok');
