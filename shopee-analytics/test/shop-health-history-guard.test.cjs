'use strict';

/**
 * ★ 11-30 / 12-02 那批假历史是怎么来的：
 *   ERP 的店铺健康端点只给「本期 / 上期」滚动读数，却把读数按
 *   endDate（一个历史日期）写进日表。光修 backfill 不够 —— 写入口
 *   还要有一道闸，任何把当期快照写进过去日期的调用都必须被拒绝。
 *
 * 这里不连库、不调平台，只用探针记录 SQL。
 */

const assert = require('node:assert/strict');
const test = require('node:test');

const { ShopeeShopHealthRepository } = require('../src/shop-health-repository');
const { localIsoDate } = require('../src/sync-cycle-utils');

function probePool(profileRow) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql: String(sql), params: params || [] });
      if (/FROM shopee_shop_profiles/.test(String(sql))) {
        return { rows: [profileRow] };
      }
      return { rows: [{ id: 1 }] };
    },
  };
}

const PROFILE = { timezone: null, country_code: 'ID', marketplace_region: 'GMT+7' };
const HEALTH = {
  shopId: 1520133690,
  shopRating: 4.93,
  csatRate: 0.7,
  responseRate: 0.99,
  lateShipmentRate: 0,
  nonFulfillmentRate: 0.01,
  preparationTime: 0.65,
  cancellationRate: 0.008,
  returnRefundRate: 0.005,
  preOrderListingRate: null,
  preOrderListingAmount: null,
  severeListingViolations: null,
  otherListingViolations: null,
  prohibitedListings: null,
  counterfeitIpInfringement: null,
  spamListings: null,
  fulfillmentFailed: null,
  listingFailed: null,
  customServiceFailed: null,
  targetsJson: {},
  rawJson: {},
};

test('a current-period reading cannot be filed under a past date', async () => {
  const pool = probePool(PROFILE);
  const repo = new ShopeeShopHealthRepository({ pool });
  await assert.rejects(
    () => repo.upsertDaily({ eventDate: '2026-11-30', health: HEALTH }),
    error => {
      assert.match(error.message, /SHOP_HEALTH_HISTORY_NOT_BACKFILLABLE/);
      assert.match(error.message, /Asia\/Jakarta/);
      assert.match(error.message, /country_code/);
      return true;
    },
  );
  assert.equal(pool.calls.length, 1, 'no INSERT may happen after the guard refuses');
  assert.doesNotMatch(pool.calls[0].sql, /INSERT INTO/i);
});

test('writing today in the shop local zone is allowed', async () => {
  const pool = probePool(PROFILE);
  const today = localIsoDate(new Date(), 'Asia/Jakarta');
  await new ShopeeShopHealthRepository({ pool }).upsertDaily({ eventDate: today, health: HEALTH });
  assert.equal(pool.calls.length, 2);
  assert.match(pool.calls[1].sql, /INSERT INTO shopee_shop_health_daily/i);
});

test('events written by the same fetch are guarded too', async () => {
  const pool = probePool(PROFILE);
  const events = [{
    shopId: 1520133690, kind: 'metric_source', eventId: 'ABC',
    metricKey: 'late_shipment_rate', raw: {},
  }];
  await assert.rejects(
    () => new ShopeeShopHealthRepository({ pool })
      .upsertEvents({ eventDate: '2026-12-02', events }),
    /SHOP_HEALTH_HISTORY_NOT_BACKFILLABLE/,
  );
  assert.equal(pool.calls.length, 1);
});

test('allowHistorical is an explicit, narrow escape hatch for sourced imports', async () => {
  const pool = probePool(PROFILE);
  await new ShopeeShopHealthRepository({ pool }).upsertDaily({
    eventDate: '2026-11-30', health: HEALTH, allowHistorical: true,
  });
  assert.equal(pool.calls.length, 1);
  assert.match(pool.calls[0].sql, /INSERT INTO shopee_shop_health_daily/i);
});

test('an unknown country falls back to UTC but still refuses a past date', async () => {
  const pool = probePool({ timezone: null, country_code: null, marketplace_region: 'GMT+7' });
  await assert.rejects(
    () => new ShopeeShopHealthRepository({ pool })
      .upsertDaily({ eventDate: '2020-01-01', health: HEALTH }),
    error => {
      assert.match(error.message, /UTC/);
      assert.match(error.message, /unresolved/);
      return true;
    },
  );
});
