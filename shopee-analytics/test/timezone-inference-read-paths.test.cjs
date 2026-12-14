'use strict';

/**
 * ★ 时区按 country_code 推断，必须真的发生在所有读取路径上 ——
 *   不能只改一个纯函数、却让页面/告警/SQL 继续静默回退 UTC。
 *   「文件存在但逻辑没生效」是这里要挡住的事。
 *
 * 全部用假 pool，不连生产库、不写任何东西。
 */

const assert = require('node:assert/strict');
const test = require('node:test');

const { ShopeeQueryRepository } = require('../src/query-repository');
const { ShopeeShopHealthRepository } = require('../src/shop-health-repository');
const { ShopeeShopScopeRepository } = require('../src/shop-scope-repository');
const { ShopeeOperationHistoryRepository } = require('../src/operation-history-repository');
const { buildSystemWarnings } = require('../src/data-quality');

const RAW_ROW = {
  shop_id: 1520133690,
  display_name: 'Redragon Indonesia OS',
  country_code: 'ID',
  country_name: null,
  brand_code: 'RD',
  brand_name: 'Redragon',
  currency: 'IDR',
  timezone: null,
  marketplace_region: 'GMT+7',
  active: true,
  sort_order: 0,
  import_source_shop_name: null,
  operator_label: null,
  displayName: 'Redragon Indonesia OS',
};

function poolThatReturns(row) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql: String(sql), params: params || [] });
      return { rows: [row] };
    },
  };
}

test('listShops: empty timezone + country_code=ID resolves to Asia/Jakarta, with its source', async () => {
  const pool = poolThatReturns(RAW_ROW);
  const rows = await new ShopeeQueryRepository({ pool }).listShops({ activeOnly: true });
  assert.equal(rows[0].timezone, 'Asia/Jakarta');
  assert.equal(rows[0].timezoneSource, 'country_code');
  assert.equal(rows[0].timezoneConfigured, false);
  assert.equal(rows[0].marketplaceRegion, 'GMT+7');
});

test('listShops: a really configured timezone is reported as profile, not inferred', async () => {
  const pool = poolThatReturns({ ...RAW_ROW, timezone: 'Asia/Jakarta' });
  const rows = await new ShopeeQueryRepository({ pool }).listShops({ activeOnly: true });
  assert.equal(rows[0].timezone, 'Asia/Jakarta');
  assert.equal(rows[0].timezoneSource, 'profile');
  assert.equal(rows[0].timezoneConfigured, true);
});

test('getPortfolioOverview: SQL gets the same country map, returns resolved timezone', async () => {
  const pool = poolThatReturns({
    ...RAW_ROW,
    ad_spend_ratio_limit: 0.15,
    sales: 0, orders: 0, units_sold: 0, product_clicks: 0, product_views: 0,
    visitor_days: 0, avg_item_conversion_rate: null, avg_order_conversion_rate: null,
    voucher_sales: 0, voucher_buyers: 0, voucher_cost: 0, bi_days: 0,
    ad_impressions: 0, ad_clicks: 0, ad_expense: 0, broad_gmv: 0, broad_orders: 0,
    direct_gmv: null, direct_metric_complete: false, direct_orders: 0, ad_days: 0,
    return_count: 0, refund_amount: 0,
  });
  const result = await new ShopeeQueryRepository({ pool }).getPortfolioOverview({
    startDate: '2026-12-01', endDate: '2026-12-07',
  });
  assert.equal(result.shops[0].timezone, 'Asia/Jakarta');
  assert.equal(result.shops[0].timezoneSource, 'country_code');
  const sql = pool.calls[0].sql;
  assert.match(sql, /\$6::jsonb/, 'returns must fall back through the country map');
  assert.match(pool.calls[0].params[5], /"ID":"Asia\/Jakarta"/);
});

test('loadCampaignOperations: the operation day uses the resolved timezone, not UTC', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql: String(sql), params: params || [] });
      if (/FROM shopee_shop_profiles/.test(sql)) {
        return { rows: [{ timezone: null, country_code: 'ID', marketplace_region: 'GMT+7' }] };
      }
      return { rows: [] };
    },
  };
  await new ShopeeQueryRepository({ pool }).loadCampaignOperations({
    shopId: 1520133690, campaignId: 1,
    startDate: '2026-12-01', endDate: '2026-12-07',
  });
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /AT TIME ZONE \$5/);
  assert.doesNotMatch(calls[1].sql, /COALESCE\(p\.timezone,'UTC'\)/i);
  assert.equal(calls[1].params[4], 'Asia/Jakarta');
});

test('getSystemStatus: health gap alert uses the shop local day', async () => {
  const pool = {
    async query(sql) {
      if (/p\.marketplace_region/.test(String(sql))) {
        return { rows: [{
          timezone: null, country_code: 'ID', marketplace_region: 'GMT+7',
          event_date: '2026-12-07',
        }] };
      }
      return { rows: [] };
    },
  };
  const status = await new ShopeeQueryRepository({ pool }).getSystemStatus({ shopId: 1520133690 });
  assert.equal(status.healthCoverageRaw.timezone, 'Asia/Jakarta');
  assert.equal(status.healthCoverageRaw.timezoneSource, 'country_code');
  assert.deepEqual(status.healthCoverageRaw.presentDates, ['2026-12-07']);
});

test('health & scope registries also resolve by country', async () => {
  const health = await new ShopeeShopHealthRepository({ pool: poolThatReturns(RAW_ROW) })
    .listWithShops({ shopIds: null });
  assert.equal(health[0].timezone, 'Asia/Jakarta');
  assert.equal(health[0].timezoneSource, 'country_code');

  const scopes = await new ShopeeShopScopeRepository({ pool: poolThatReturns(RAW_ROW) }).list();
  assert.equal(scopes[0].timezone, 'Asia/Jakarta');
  assert.equal(scopes[0].timezoneSource, 'country_code');
});

test('imported operations are timestamped in the local zone', async () => {
  const calls = [];
  const queryable = {
    async query(sql, params) {
      calls.push({ sql: String(sql), params: params || [] });
      if (/FROM shopee_shop_profiles/.test(String(sql))) {
        return { rows: [{ timezone: null, country_code: 'ID', marketplace_region: 'GMT+7' }] };
      }
      return { rows: [{ id: 1 }] };
    },
  };
  const result = await new ShopeeOperationHistoryRepository({ pool: queryable })
    .saveImportedOperations({
      shopId: 1520133690, campaignId: 1,
      operations: [{
        itemId: null, operationType: 'BUDGET', reason: null,
        effectiveFromLocal: '2026-12-07 10:00:00',
        actorType: 'MANUAL', operatorRaw: null, platformRaw: null,
        eventTypeRaw: null, sourceFormat: 'SELLER_CENTRE', sourceFingerprint: null,
      }],
      queryable,
    });
  assert.equal(result.inserted, 1);
  const insert = calls.find(call => /INSERT INTO shopee_operation_history/.test(call.sql));
  assert.ok(insert);
  assert.equal(insert.params[8], 'Asia/Jakarta');
});

test('a shop with neither timezone nor a known country is flagged, not silently UTC', () => {
  const warnings = buildSystemWarnings({
    sources: [], tokens: [],
    healthCoverageRaw: { timezone: 'UTC', timezoneSource: 'unresolved', presentDates: [] },
  });
  assert.ok(warnings.some(w => w.code === 'SHOP_TIMEZONE_UNKNOWN'));
  const inferred = buildSystemWarnings({
    sources: [], tokens: [],
    healthCoverageRaw: { timezone: 'Asia/Jakarta', timezoneSource: 'country_code', presentDates: [] },
  });
  assert.ok(!inferred.some(w => w.code === 'SHOP_TIMEZONE_UNKNOWN'));
});
