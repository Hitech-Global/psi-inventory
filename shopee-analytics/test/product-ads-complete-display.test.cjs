'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ShopeeProductAdsShopRepository } = require('../src/product-ads-shop-repository');
const { ShopeeQueryRepository } = require('../src/query-repository');

async function testDataStatus() {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('snapshot_count')) {
        return { rows: [{ endpoint_key: 'adsAllCpcDailyPerformance', snapshot_count: 2, last_synced_at: '2026-12-19T06:44:11Z', latest_data_date: '2026-12-19' }] };
      }
      if (sql.includes("endpoint_key='adsAllCpcDailyPerformance'")) {
        return { rows: [{ endpoint_key: 'adsAllCpcDailyPerformance', request_json: { start_date: '01-12-2026' }, response_json: { request_id: 'req-1', warning: 'partial' }, synced_at: '2026-12-19T06:44:11Z', event_date_from: '2026-12-01', event_date_to: '2026-12-19' }] };
      }
      return { rows: [{ shop_daily_rows: 19, campaign_daily_rows: 100, campaign_hourly_rows: 240, item_daily_rows: 500, setting_snapshots: 20 }] };
    },
  };
  const repository = new ShopeeProductAdsShopRepository({ pool });
  const status = await repository.dataStatus({ shopId: 1, startDate: '2026-12-01', endDate: '2026-12-19' });
  assert.equal(status.snapshots[0].endpointKey, 'adsAllCpcDailyPerformance');
  assert.equal(status.latestSnapshot.requestId, 'req-1');
  assert.equal(status.latestSnapshot.warning, 'partial');
  assert.equal(status.tables.item_daily_rows, 500);
  assert.equal(calls.length, 3);
}

async function testItemPerformance() {
  const base = {
    item_id: 99,
    impressions: 100,
    clicks: 10,
    expense: 100,
    broad_gmv: 1000,
    broad_orders: 2,
    broad_units: 3,
    direct_gmv: null,
    direct_orders: 1,
    direct_units: 1,
    synced_at: '2026-12-19T06:44:11Z',
    item_name: 'Product',
    item_sku: 'SKU',
    image_urls: ['https://example.com/a.jpg'],
    shop_region: 'ID',
  };
  const rows = [
    { ...base, event_date: '2026-12-18', direct_roas: 2, raw_json: { report: { cpc: 1000000, cpdc: 2000000, broad_roi: 10, direct_roi: 2, cr: 0.2, direct_cr: 0.1, broad_cir: 0.1, direct_cir: 0.5 } } },
    { ...base, event_date: '2026-12-19', expense: 300, broad_gmv: 3000, broad_orders: 6, broad_units: 9, direct_orders: 3, direct_units: 3, direct_roas: 4, raw_json: { report: { cpc: 3000000, cpdc: 6000000, broad_roi: 10, direct_roi: 4, cr: 0.6, direct_cr: 0.3, broad_cir: 0.1, direct_cir: 0.25 } } },
  ];
  const pool = { async query() { return { rows }; } };
  const repository = new ShopeeQueryRepository({ pool });
  const result = await repository.listCampaignItemPerformance({ shopId: 1, campaignId: 2, startDate: '2026-12-01', endDate: '2026-12-19' });
  assert.equal(result.length, 1);
  assert.equal(result[0].days, 2);
  assert.equal(result[0].expense, 400);
  assert.equal(result[0].directGmv, null);
  assert.equal(result[0].directRoas, 3.5);
  assert.ok(Math.abs(result[0].directAcos - 1 / 3.5) < 1e-9);
  assert.equal(result[0].daily[0].costPerConversion, 10);
  assert.equal(result[0].daily[0].costPerDirectConversion, 20);
  assert.equal(result[0].daily[0].cpc, 10);
  assert.equal(result[0].directRoasAggregation, 'EXPENSE_WEIGHTED_SOURCE_ROAS');
}

function testFrontendContract() {
  const root = path.join(__dirname, '..', 'web');
  const shopPlus = fs.readFileSync(path.join(root, 'ad-channel-ui-v3.js'), 'utf8');
  const productCard = fs.readFileSync(path.join(root, 'product-card-ui-v2.js'), 'utf8');
  for (const key of ['broadOrders', 'broadUnits', 'directUnits', 'broadCvr', 'directCvr', 'broadGmv', 'cpc', 'costPerConversion', 'costPerDirectConversion', 'broadRoas', 'broadAcos', 'directAcos']) {
    assert.ok(shopPlus.includes(`'${key}'`), `Shop+ Ads missing ${key}`);
  }
  assert.ok(shopPlus.includes('数据覆盖与同步状态'));
  assert.ok(shopPlus.includes('分时表现'));
  assert.ok(productCard.includes('商品级广告表现'));
  assert.ok(productCard.includes('设置接口完整 JSON'));
  assert.ok(productCard.includes('接口原始字段'));
}

(async () => {
  await testDataStatus();
  await testItemPerformance();
  testFrontendContract();
  console.log('Product Ads complete display contract: ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
