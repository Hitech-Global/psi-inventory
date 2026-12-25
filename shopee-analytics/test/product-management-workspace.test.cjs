'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ProductManagementRepository } = require('../src/product-management-repository');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

function fixtureItem(overrides = {}) {
  return {
    shopId: 1, itemId: 100, itemName: 'Netac SSD', itemSku: 'SSD-1', itemStatus: 'NORMAL',
    categoryId: 10, categoryName: 'SSD', imageUrls: [], syncedAt: new Date().toISOString(),
    priceMin: 100, priceMax: 100, stockTotal: 0, outOfStockSkuCount: 1,
    performance: { orderUnits: 0, orderCount: 0, orderSales: 0, orderWindowStart: '2026-12-18', orderWindowEnd: '2026-12-24' },
    ratings: { ratingStar: 4.0, ratingCount: 12 }, ads: { expense: 10, broadGmv: 5, roas: 0.5, days: 7 },
    models: [{ modelId: 11, modelName: '1TB', modelSku: 'SSD-1TB', currentPrice: 100, stock: 0 }],
    ...overrides,
  };
}

test('工作台：SKU 粒度展开、快捷筛选与分页', async () => {
  const repo = new ProductManagementRepository({ pool: { async query() { return { rows: [] }; } } });
  repo.listItems = async () => ({ rows: [fixtureItem()], total: 1 });
  repo.latestCosts = async () => new Map([['1:100:11', { costPrice: 120, currency: 'IDR', updatedAt: new Date().toISOString() }]]);
  const data = await repo.listWorkspace({ shopIds: [1], page: 1, pageSize: 20, startDate: '2026-12-18', endDate: '2026-12-24' });
  assert.equal(data.total, 1);
  assert.equal(data.rows[0].modelSku, 'SSD-1TB');
  assert.equal(data.rows[0].grossMargin, -0.2);
  assert.equal(data.summary.itemCount, 1);
  assert.equal(data.summary.skuCount, 1);
  assert.equal(data.summary.outOfStockSkuCount, 1);
  assert.equal(data.thresholds.stagnantDays, 14);
  assert.ok(data.risks.some(row => row.code === 'OUT_OF_STOCK' && row.severity === 'P0'));
  assert.ok(data.risks.some(row => row.code === 'NEGATIVE_MARGIN' && row.severity === 'P0'));
  assert.ok(data.risks.some(row => row.code === 'LOW_RATING' && row.severity === 'P1'));
  assert.ok(data.risks.some(row => row.code === 'LOW_ROAS' && row.severity === 'P1'));
  const out = await repo.listWorkspace({ shopIds: [1], quick: 'out_of_stock' });
  assert.equal(out.total, 1);
  const advertised = await repo.listWorkspace({ shopIds: [1], quick: 'advertised' });
  assert.equal(advertised.total, 1);
});

test('工作台：规格价差按商品去重，阈值可配置', async () => {
  const repo = new ProductManagementRepository({ pool: { async query() { return { rows: [] }; } } });
  repo.listItems = async () => ({ rows: [fixtureItem({ priceMin: 10, priceMax: 60, stockTotal: 20, models: [
    { modelId: 11, modelName: 'A', modelSku: 'A', currentPrice: 10, stock: 10 },
    { modelId: 12, modelName: 'B', modelSku: 'B', currentPrice: 60, stock: 10 },
  ] })], total: 1 });
  repo.latestCosts = async () => new Map();
  const data = await repo.listWorkspace({ shopIds: [1], thresholds: { priceRatio: 5 } });
  assert.equal(data.risks.filter(row => row.code === 'PRICE_OUTLIER').length, 1);
  assert.equal(data.risks.find(row => row.code === 'PRICE_OUTLIER').severity, 'P0');
});

test('工作台：日期窗口传入订单与广告查询，销售额不跨口径编造', async () => {
  const calls = [];
  const pool = { async query(sql, params) { calls.push({ sql, params }); return { rows: [] }; } };
  const repo = new ProductManagementRepository({ pool });
  await repo.latestPerformance([1], [100], { startDate: '2026-12-01', endDate: '2026-12-07' });
  await repo.latestAds([1], [100], { startDate: '2026-12-01', endDate: '2026-12-07' });
  assert.match(calls[0].sql, /order_sales/);
  assert.match(calls[0].sql, /EXTRACT\(EPOCH FROM \$3::date\)/);
  assert.equal(calls[0].params[2], '2026-12-01');
  assert.equal(calls[0].params[3], '2026-12-07');
  assert.match(calls[1].sql, /event_date >= \$3::date AND event_date <= \$4::date/);
});

test('风险窗口：滞销与无广告按独立天数统计', async () => {
  const calls = [];
  const pool = { async query(sql, params) { calls.push({ sql, params }); return { rows: [{ shop_id: 1, item_id: 100, stagnant_units: 0, no_ads_expense: 0, has_ads_data: true }] }; } };
  const repo = new ProductManagementRepository({ pool });
  const data = await repo.latestRiskMetrics([1], [100], { stagnantDays: 14, noAdsDays: 7, endDate: '2026-12-24' });
  assert.equal(data.get('1:100').stagnantOrderUnits, 0);
  assert.equal(data.get('1:100').noAdsExpense, 0);
  assert.equal(data.get('1:100').hasNoAdsData, true);
  assert.match(calls[0].sql, /stagnant AS/);
  assert.match(calls[0].sql, /no_ads AS/);
  assert.equal(calls[0].params[3], '2026-12-11');
  assert.equal(calls[0].params[5], '2026-12-18');
});

test('折扣：活动期订单与广告指标按活动时间求交', () => {
  const source = read('src/product-management-repository.js');
  assert.match(source, /discountOrderMetrics/);
  assert.match(source, /discountAdMetrics/);
  assert.match(source, /o\.create_time >= d\.start_time/);
  assert.match(source, /a\.event_date BETWEEN/);
  assert.match(source, /negativeMargin:/);
  assert.match(source, /periodUnits:/);
});

test('路由与页面：工作台、成本、四 Tab、批量操作和阈值配置已接入', () => {
  const router = read('src/http-router.js');
  const html = read('web/index.html');
  const ui = read('web/product-management-workspace-v1.js');
  assert.match(router, /'\/product-management\/workspace'/);
  assert.match(router, /'\/product-management\/costs'/);
  assert.match(router, /stagnantDays: req\.query\.stagnant_days/);
  assert.match(html, /pmThresholdStagnantDays/);
  assert.match(html, /value="expiring">7 天内到期/);
  assert.match(html, /data-products-tab="items"/);
  assert.match(html, /data-products-tab="shops"/);
  assert.match(html, /data-products-tab="discounts"/);
  assert.match(html, /data-products-tab="risks"/);
  assert.match(html, /productsBulkAction/);
  assert.match(html, /productsThresholdModal/);
  assert.match(ui, /data-card-filter=/);
  assert.match(ui, /data-preview=/);
  assert.match(ui, /localStorage/);
  assert.match(ui, /productsSummary'\)\.classList\.remove\('hidden'\)/);
  assert.match(ui, /productsRiskSummary'\)\.classList\.remove\('hidden'\)/);
});

test('商品详情：新版工作台复用完整详情渲染器，不再读取错误图片字段', () => {
  const html = read('web/index.html');
  const ui = read('web/product-management-workspace-v1.js');
  const detail = read('web/product-management-ui-v1.js');
  assert.match(html, /product-management-ui-v1\.js/);
  assert.match(ui, /window\.ShopeeProductDetail\.open\(shopId, itemId\)/);
  assert.doesNotMatch(ui, /item\.imageUrls/, '详情接口字段是 images，不是 imageUrls');
  assert.match(detail, /window\.ShopeeProductDetail = \{ open: openProductDetail/);
  assert.match(detail, /Array\.isArray\(item\.images\)/);
  assert.match(detail, /data-detail-tab=/);
  assert.match(detail, /data-comment-page=/);
  assert.match(detail, /商品描述/);
  assert.match(detail, /商品属性/);
  assert.match(detail, /经营表现/);
  assert.match(detail, /广告表现/);
  assert.match(detail, /联盟成交明细/);
});
