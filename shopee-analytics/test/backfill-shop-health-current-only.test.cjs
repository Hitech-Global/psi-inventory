'use strict';

/**
 * 回填不能把「当期读数」写进历史日期。
 *
 * 这里把 ShopeeSyncService 换成探针，只问一件事：回填到底把哪一天
 * 传给了 syncShopHealth。真调接口没必要，也不该在单元测试里发生。
 */

const assert = require('node:assert/strict');
const test = require('node:test');

const servicePath = require.resolve('../src/sync-service');
const originalService = require(servicePath);
const calls = [];

class ProbeSyncService {
  constructor(args) { this.args = args; }
  async syncShopHealth(options) {
    calls.push(options);
    return { shopRating: 4.9 };
  }
  async syncProducts() { return { count: 0 }; }
}

require.cache[servicePath].exports = {
  ...originalService,
  ShopeeSyncService: ProbeSyncService,
};
const runnerPath = require.resolve('../src/backfill-runner');
delete require.cache[runnerPath];
const { runBackfillShop } = require(runnerPath);
require.cache[servicePath].exports = originalService;

function runtime() {
  return {
    roleClients: {},
    rawRepository: {},
    queryRepository: {
      async getBackfillCoverage() {
        return { campaignDayRows: 0, shopBiDays: 0, campaignCount: 0 };
      },
    },
  };
}

const shop = {
  shopId: 1520133690,
  timezone: 'Asia/Jakarta',
  displayName: 'Redragon Indonesia OS',
};
// 02:00Z = 09:00 雅加达，店铺自己的「今天」是 2026-12-07
const now = new Date('2026-12-07T02:00:00Z');

test('historical backfill writes only today, never the requested end date', async () => {
  calls.length = 0;
  const summary = await runBackfillShop({
    runtime: runtime(),
    shop,
    startDate: '2026-11-29',
    endDate: '2026-12-01',
    sources: ['shop-health'],
    now,
  });

  assert.equal(calls.length, 1, 'only one shop-health write');
  assert.equal(calls[0].eventDate, '2026-12-07', 'the write is dated today');
  assert.notEqual(calls[0].eventDate, '2026-12-01', 'no current reading is backdated');
  assert.ok(summary.warnings.some(warning =>
    warning.code === 'SHOP_HEALTH_HISTORY_NOT_BACKFILLABLE'));
  const skipped = summary.steps.find(step => step.name === 'shop-health-history');
  assert.ok(skipped);
  assert.equal(skipped.skipped, 'ENDPOINT_HAS_NO_HISTORY');
  assert.equal(skipped.requestedStartDate, '2026-11-29');
  assert.equal(skipped.requestedEndDate, '2026-12-01');
  assert.equal(summary.ok, true, 'an unbackfillable source is not a failed backfill');
});

test('a window ending today still writes today and raises no history warning', async () => {
  calls.length = 0;
  const summary = await runBackfillShop({
    runtime: runtime(),
    shop,
    startDate: '2026-12-05',
    endDate: '2026-12-07',
    sources: ['shop-health'],
    now,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].eventDate, '2026-12-07');
  assert.ok(!summary.warnings.some(warning =>
    warning.code === 'SHOP_HEALTH_HISTORY_NOT_BACKFILLABLE'));
  assert.ok(!summary.steps.some(step => step.name === 'shop-health-history'));
});

test('other sources are unaffected by the shop-health guard', async () => {
  calls.length = 0;
  const summary = await runBackfillShop({
    runtime: runtime(),
    shop,
    startDate: '2026-11-29',
    endDate: '2026-12-01',
    sources: ['shop-health', 'products'],
    now,
    refreshCurrentMetadata: false,
  });
  assert.equal(calls.length, 1);
  assert.ok(summary.warnings.some(warning => warning.code === 'PRODUCT_MASTER_IS_CURRENT_STATE'));
});
