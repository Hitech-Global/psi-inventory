'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  normalizeProductCampaignHourlyPayload,
  fetchProductCampaignHourlyPerformance,
} = require('../src/sync-product-ads');
const { fetchGmsDeletedItems } = require('../src/sync-gms');
const { serializeHourlyRow } = require('../src/http-router');

const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

// 1) 小时级响应解析：真实接口返回 response.campaign_list[].metrics_list[]，每条带 hour。
const hourlySample = {
  response: {
    shop_id: 1,
    region: 'ID',
    campaign_list: [{
      campaign_id: 2001,
      ad_type: 'manual',
      campaign_placement: 'search',
      ad_name: 'Manual Product',
      metrics_list: [{
        date: '16-12-2026',
        hour: 13,
        impression: 126,
        clicks: 8,
        ctr: 0.0635,
        expense: 4378,
        broad_gmv: 178900,
        broad_order: 1,
        broad_roi: 40.86,
        cr: 0.125,
        cpc: 547.25,
        direct_order: 1,
        direct_gmv: 178900,
        direct_roi: 40.86,
        direct_cr: 0.125,
        cpdc: 547.25,
      }, {
        date: '16-12-2026',
        hour: 24, // 非法小时要丢弃
        impression: 1,
      }],
    }],
  },
};

const hourlyRows = normalizeProductCampaignHourlyPayload(hourlySample);
assert.strictEqual(hourlyRows.length, 1);
assert.strictEqual(hourlyRows[0].campaignId, 2001);
assert.strictEqual(hourlyRows[0].eventDate, '2026-12-16');
assert.strictEqual(hourlyRows[0].hour, 13);
assert.strictEqual(hourlyRows[0].performance.impressions, 126);
assert.strictEqual(hourlyRows[0].performance.clicks, 8);
assert.strictEqual(hourlyRows[0].performance.expense, 4378);
assert.strictEqual(hourlyRows[0].performance.ctr, 0.0635);
assert.strictEqual(hourlyRows[0].performance.broadRoas, 40.86);
assert.strictEqual(hourlyRows[0].performance.directOrders, 1);
assert.strictEqual(hourlyRows[0].performance.directGmv, 178900);

// 2) 拉取：按单天 performance_date 调用，按 100 个 campaign 分块，逐天请求。
(async () => {
  const calls = [];
  const client = {
    async shopRequest(req) {
      calls.push(req);
      return hourlySample;
    },
  };
  const ids = Array.from({ length: 101 }, (_, i) => 3000 + i);
  const result = await fetchProductCampaignHourlyPerformance({
    client,
    shopId: 1,
    accessToken: 'fixture-token',
    campaignIds: ids,
    dates: ['2026-12-16', '2026-12-17'],
  });
  assert.strictEqual(calls.length, 4, '2 days × 2 chunks');
  assert.strictEqual(calls[0].query.performance_date, '16-12-2026');
  assert.strictEqual(calls[2].query.performance_date, '17-12-2026');
  assert.strictEqual(calls[0].query.campaign_id_list.split(',').length, 100);
  assert.strictEqual(calls[1].query.campaign_id_list.split(',').length, 1);
  assert(calls.every(call => call.path.includes('get_product_campaign_hourly_performance')));
  assert.strictEqual(result.rawPages.length, 4);
  assert.strictEqual(result.rows.length, 4, '1 valid row per page');

  // 3) GMS 已删除商品清单：分页并去重。
  const deletedCalls = [];
  const deletedClient = {
    async shopRequest(req) {
      deletedCalls.push(req);
      if (deletedCalls.length === 1) {
        return { response: { campaign_id: 428009157, item_id_list: [11, 22], total: 3, has_next_page: true } };
      }
      return { response: { campaign_id: 428009157, item_id_list: [22, 33], total: 3, has_next_page: false } };
    },
  };
  const deleted = await fetchGmsDeletedItems({ client: deletedClient, shopId: 1, accessToken: 't' });
  assert.strictEqual(deleted.campaignId, 428009157);
  assert.deepStrictEqual(deleted.itemIds, [11, 22, 33]);
  assert.strictEqual(deletedCalls.length, 2);
  assert(deletedCalls[0].path.includes('list_gms_user_deleted_item'));
  assert.strictEqual(deletedCalls[0].method, 'POST');

  // 4) 小时行序列化输出展示所需字段。
  const serialized = serializeHourlyRow({
    event_date: '2026-12-16', hour: 13, impressions: 126, clicks: 8, expense: 4378,
    broad_gmv: 178900, broad_orders: 1, direct_gmv: 178900, direct_orders: 1, direct_roas: '40.86',
    broad_units: 2, direct_units: 1, broad_cvr: '0.125', direct_cvr: '0.125',
    cost_per_conversion: '4378', cost_per_direct_conversion: '4378',
    broad_acos: '0.02447', direct_acos: '0.02447',
  });
  assert.strictEqual(serialized.eventDate, '2026-12-16');
  assert.strictEqual(serialized.hour, 13);
  assert.strictEqual(serialized.ctr, 8 / 126);
  assert.strictEqual(serialized.cpc, 4378 / 8);
  assert.strictEqual(serialized.broadRoas, 178900 / 4378);
  assert.strictEqual(serialized.directRoas, 40.86);
  assert.strictEqual(serialized.broadUnits, 2);
  assert.strictEqual(serialized.directUnits, 1);
  assert.strictEqual(serialized.broadCvr, 0.125);
  assert.strictEqual(serialized.costPerConversion, 4378);
  assert.strictEqual(serialized.costPerDirectConversion, 4378);
  assert(serialized.broadAcos > 0);

  // 5) 前端展示契约：总览展示直接指标/分时/归因证据；详情展示设置、商品、
  //    建议 ROAS、每日/小时表现、设置变更历史、已删除商品；广告组展示备注与质量标记。
  const ui = read('web/product-card-ui-v2.js');
  for (const token of [
    'SUMMARY_DIRECT_METRICS', 'SUMMARY_EXTRA_METRICS', 'HOURLY_OVERVIEW_METRICS',
    'productCardHourlyRowsV2', 'productCardEvidenceV2', 'productCardDailyRowsV2',
    'recommendedRoiCell', 'settingHistoryTable', 'dailyTable', 'hourlyTable',
    'enhancedCpc', 'selectedKeywordCount', 'membershipState', 'deletedItems',
    'remark', 'quality_flags', 'product-ad-settings-grid', 'productCardHourlyCoverageV2',
    'keywordTable', 'discoveryLocationTable', 'campaignDurationText', 'selectedKeywords',
    'discoveryAdLocations', 'broadUnits', 'costPerConversion', 'P${',
  ]) assert(ui.includes(token), `Product Card UI missing ${token}`);
  for (const key of ['summaryDirectOrders', 'summaryDirectGmv', 'summaryDirectRoas', 'summaryCpc', 'summaryVoucherAmount']) {
    assert(ui.includes(`'${key}'`), `direct metric summary card missing ${key}`);
  }
  const dailyBlock = ui.slice(ui.indexOf('function dailyTable'), ui.indexOf('function hourlyTable'));
  for (const key of ['addToCart', 'addToCartRate', 'voucherAmount', 'voucheredSales']) {
    assert(!dailyBlock.includes(`sl('${key}')`), `daily API table must not show unavailable metric ${key}`);
    assert(!dailyBlock.includes(`plainTd(r.${key}`), `daily API table must not render empty cell ${key}`);
  }

  // 6) 后端返回契约：详情接口返回 settingHistory/hourly/recommendedRoi；分析接口返回
  //    daily/hourly/settingHistory/deletedItems；总览返回 hourly。
  const router = read('src/http-router.js');
  for (const token of ['settingHistory', 'hourly', 'recommendedRoi', 'deletedItems', 'serializeHourlyRow']) {
    assert(router.includes(token), `http-router missing ${token}`);
  }
  const v2 = read('src/product-ads-v2-router.js');
  assert(v2.includes('hourlySummary'), 'overview must return hourly summary');
  const schema = read('schema-ad-gms-deleted-items.sql');
  assert(schema.includes('shopee_ad_gms_deleted_items'));
  const hourlySchema = read('schema-ad-campaign-hourly-metrics.sql');
  assert(hourlySchema.includes('broad_units'));
  assert(hourlySchema.includes('cost_per_conversion'));
  const apply = read('scripts/apply-schema.cjs');
  assert(apply.includes('schema-ad-gms-deleted-items.sql'));
  assert(apply.includes('schema-ad-campaign-hourly-metrics.sql'));
  const queryRepo = read('src/query-repository.js');
  assert(queryRepo.includes('selectedKeywords'));
  assert(queryRepo.includes('discoveryAdLocations'));
  assert(queryRepo.includes('campaignDuration'));
  const runner = read('src/shop-sync-runner.js');
  assert(runner.includes('product-ads-hourly-2d'));
  assert(runner.includes('gms-deleted-items'));

  console.log('product ads hourly + deleted items + UI display tests: ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
