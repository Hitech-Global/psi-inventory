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
    priceMin: 100, priceMax: 100, originalPriceMin: 150, originalPriceMax: 150, stockTotal: 0, outOfStockSkuCount: 1,
    performance: { orderUnits: 0, orderCount: 0, orderSales: 0, orderWindowStart: '2026-12-18', orderWindowEnd: '2026-12-24' },
    ratings: { ratingStar: 4.0, ratingCount: 12 }, ads: { expense: 10, broadGmv: 5, roas: 0.5, days: 7 },
    models: [{ modelId: 11, modelName: '1TB', modelSku: 'SSD-1TB', currentPrice: 100, originalPrice: 150, stock: 0 }],
    ...overrides,
  };
}

test('工作台：SKU 粒度展开、快捷筛选与分页', async () => {
  const repo = new ProductManagementRepository({ pool: { async query() { return { rows: [] }; } } });
  repo.listItems = async () => ({ rows: [fixtureItem()], total: 1 });
  repo.latestCosts = async () => new Map([['1:100:11', { costPrice: 120, currency: 'IDR', updatedAt: new Date().toISOString() }]]);
  repo.latestDiscountsBySku = async (shopIds, itemIds) => {
    assert.deepEqual(shopIds, [1]);
    assert.deepEqual(itemIds, [100]);
    return new Map([['1:100:11', [{ discountId: '9', discountName: 'Flash sale', status: 'ongoing', startTime: 100, endTime: 200, promotionPrice: 80 }]]]);
  };
  const data = await repo.listWorkspace({ shopIds: [1], page: 1, pageSize: 20, startDate: '2026-12-18', endDate: '2026-12-24' });
  assert.equal(data.total, 1);
  assert.equal(data.rows[0].modelSku, 'SSD-1TB');
  assert.equal(data.rows[0].currentPrice, 100);
  assert.equal(data.rows[0].originalPrice, 150);
  assert.equal(data.rows[0].grossMargin, -0.2);
  assert.equal(data.rows[0].promotionPrice, 80);
  assert.equal(data.rows[0].discountStartTime, 100);
  assert.equal(data.rows[0].discountEndTime, 200);
  assert.equal(data.rows[0].discounts[0].discountName, 'Flash sale');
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

test('工作台：按商品链接分页，单页展开时保留该链接全部 SKU', async () => {
  const repo = new ProductManagementRepository({ pool: { async query() { return { rows: [] }; } } });
  repo.listItems = async () => ({ rows: [
    fixtureItem({ models: [
      { modelId: 11, modelName: '1TB', modelSku: 'SSD-1TB', currentPrice: 100, stock: 0 },
      { modelId: 12, modelName: '2TB', modelSku: 'SSD-2TB', currentPrice: 200, stock: 8 },
    ] }),
    fixtureItem({ itemId: 101, itemName: 'Netac SSD Pro', models: [
      { modelId: 21, modelName: '4TB', modelSku: 'SSD-4TB', currentPrice: 300, stock: 3 },
    ] }),
  ], total: 2 });
  repo.latestCosts = async () => new Map();
  repo.latestDiscountsBySku = async () => new Map();
  const first = await repo.listWorkspace({ shopIds: [1], page: 1, pageSize: 1 });
  assert.equal(first.total, 2);
  assert.equal(first.skuTotal, 3);
  assert.equal(first.pageItemCount, 1);
  assert.equal(first.pageSkuCount, 2);
  assert.deepEqual(first.rows.map(row => row.itemId), [100, 100]);
  assert.deepEqual(first.rows.map(row => row.modelId), [11, 12]);
  const second = await repo.listWorkspace({ shopIds: [1], page: 2, pageSize: 1 });
  assert.equal(second.total, 2);
  assert.equal(second.pageSkuCount, 1);
  assert.deepEqual(second.rows.map(row => row.itemId), [101]);
});

test('工作台：默认风险只返回当前页，汇总仍覆盖全部商品', async () => {
  const repo = new ProductManagementRepository({ pool: { async query() { return { rows: [] }; } } });
  repo.listItems = async () => ({ rows: [
    fixtureItem({ itemId: 100 }),
    fixtureItem({ itemId: 101, itemName: 'Netac SSD Pro' }),
  ], total: 2 });
  repo.latestCosts = async () => new Map();
  repo.latestDiscountsBySku = async () => new Map();
  const page = await repo.listWorkspace({ shopIds: [1], page: 1, pageSize: 1, riskMode: 'page' });
  assert.equal(page.riskScope, 'page');
  assert.ok(page.risks.length > 0);
  assert.ok(page.risks.every(row => row.itemId === 100));
  assert.ok(page.riskSummary.total >= 2);
  assert.ok(page.riskSummaryByShop['1'].total >= 2);
  const all = await repo.listWorkspace({ shopIds: [1], page: 1, pageSize: 1, riskMode: 'all' });
  assert.equal(all.riskScope, 'all');
  assert.ok(all.risks.some(row => row.itemId === 101));
});

test('SKU 折扣：按规格保留多活动，并按进行中、未开始、已结束排序', async () => {
  const calls = [];
  const repo = new ProductManagementRepository({ pool: { async query(sql, params) {
    calls.push({ sql, params });
    return { rows: [
      { shop_id: 1, item_id: 100, model_id: 11, discount_id: 3, discount_name: 'Ended', status: 'expired', start_time: 10, end_time: 20, original_price: 100, promotion_price: 90, promotion_stock: 5, purchase_limit: 2 },
      { shop_id: 1, item_id: 100, model_id: 11, discount_id: 2, discount_name: 'Next', status: 'upcoming', start_time: 30, end_time: 40, original_price: 100, promotion_price: 85, promotion_stock: 6, purchase_limit: 1 },
      { shop_id: 1, item_id: 100, model_id: 11, discount_id: 1, discount_name: 'Live', status: 'ongoing', start_time: 15, end_time: 50, original_price: 100, promotion_price: 80, promotion_stock: 7, purchase_limit: 3 },
    ] };
  } } });
  const map = await repo.latestDiscountsBySku([1], [100]);
  assert.deepEqual(map.get('1:100:11').map(row => row.discountId), ['1', '2', '3']);
  assert.equal(map.get('1:100:11')[0].promotionPrice, 80);
  assert.equal(map.get('1:100:11')[0].purchaseLimit, 3);
  assert.deepEqual(calls[0].params, [[1], [100]]);
  assert.match(calls[0].sql, /shopee_discount_items/);
  assert.match(calls[0].sql, /d\.start_time, d\.end_time/);
});

test('SKU 折扣：查询失败不阻断商品列表', async () => {
  const repo = new ProductManagementRepository({ pool: { async query() { throw new Error('missing table'); } } });
  assert.equal((await repo.latestDiscountsBySku([1], [100])).size, 0);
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

test('商品明细：促销价与活动起止时间按 SKU 展示，并支持多活动和旧视图迁移', () => {
  const ui = read('web/product-management-workspace-v1.js');
  const css = read('web/styles.css');
  const router = read('src/http-router.js');
  assert.match(ui, /promotionPrice: '促销价', discountPeriod: '活动起止时间'/);
  // v3 在 v2（促销价/活动起止时间）基础上追加国家/店铺列迁移。
  assert.match(ui, /COLUMN_SCHEMA_VERSION = 3/);
  assert.match(ui, /migration|migrated/);
  assert.match(ui, /discountCell\(\{ \.\.\.row, discounts: skuDiscounts \}, shop, 'price'\)/);
  assert.match(ui, /discountCell\(\{ \.\.\.row, discounts: skuDiscounts \}, shop, 'period'\)/);
  assert.match(ui, /campaignDateTime\(discount\.startTime, shop\.timezone\)/);
  assert.match(ui, /discounts\.filter\(discount => discount\.status === 'ongoing'\)/);
  assert.match(ui, /discounts\.filter\(discount => discount\.status !== 'ongoing'\)/);
  assert.match(ui, /const historyButton = history\.length/);
  assert.match(ui, /data-discount-history=/);
  assert.match(ui, /productsDiscountHistoryModal/);
  assert.match(read('src/product-management-repository.js'), /promotionPrice: primaryDiscount \? primaryDiscount\.promotionPrice : null/);
  assert.match(router, /timezone: shop\.timezone \|\| null/);
  assert.match(css, /\.pm-discount-list\{[^}]*max-height:92px;overflow:auto/);
  assert.match(css, /\.pm-discount-period\{min-width:150px/);
  assert.match(css, /#productsTable\.pm-table\{min-width:2050px/);
  for (const text of ['活动起止时间', 'Campaign start/end', 'Waktu mulai/akhir aktivitas', 'เวลาเริ่ม/สิ้นสุดแคมเปญ', 'Thời gian bắt đầu/kết thúc', 'キャンペーン開始・終了', 'Início/fim da campanha', 'Inicio/fin de la campaña']) {
    const dictionaries = read('web/i18n-v1.js') + read('web/i18n-langs-v1.js') + read('web/i18n-pt-es-v1.js');
    assert.ok(dictionaries.includes(text), `缺少促销列翻译：${text}`);
  }
});

test('商品明细：同一链接聚合为商品行，展开按钮打开全部 SKU 明细弹窗', () => {
  const ui = read('web/product-management-workspace-v1.js');
  const css = read('web/styles.css');
  const repo = read('src/product-management-repository.js');
  assert.match(ui, /function groupItemRows/);
  assert.match(ui, /function renderGroupedItems/);
  assert.match(ui, /function originalPrice\(row\)/);
  assert.match(ui, /return row\.originalPrice \?\? row\.currentPrice/);
  assert.match(ui, /rows\.map\(originalPrice\)/);
  assert.match(ui, /money\(originalPrice\(row\), currency\)/);
  assert.match(ui, /price: '原价'/);
  assert.match(ui, /data-item-row=/);
  assert.match(ui, /class="pm-item-toggle"[^>]*data-product-detail=/, 'SKU 展开按钮应指向商品明细弹窗');
  assert.match(ui, /点击弹窗查看该商品 SKU 明细/);
  assert.match(ui, /data-select-item=/);
  assert.match(ui, /pm-sku-child/);
  assert.match(ui, /expandedItems/);
  assert.match(ui, /pageSkuCount/);
  assert.match(ui, /维护该商品链接下全部 SKU 的成本/);
  assert.match(repo, /const itemGroups = new Map\(\)/);
  assert.match(repo, /rows: pageRows/);
  assert.match(repo, /skuTotal: filtered\.length/);
  assert.match(css, /\.pm-item-toggle\{[^}]*display:inline-flex/);
  assert.match(css, /\.pm-sku-child td\{background:#fafafa/);
});

test('性能：隐藏重型表格按需渲染，折扣规格首屏限量', () => {
  const app = read('web/app.js');
  assert.match(app, /function releaseHiddenHeavyViews/);
  assert.match(app, /ERP_DISCOUNT_PREVIEW_ITEMS = 20/);
  assert.match(app, /group\.items\.slice\(0, ERP_DISCOUNT_PREVIEW_ITEMS\)/);
  assert.match(app, /data-erp-discount-open="1"/);
  assert.match(app, /loadErpCapability\(\{ details: false \}\)/);
  assert.match(app, /if \(state\.view !== 'ads' \|\| state\.adsType !== type\) return;/);
  const productCard = read('web/product-card-ui-v2.js');
  assert.match(productCard, /async function refreshActivePanel\(\) \{\s*if \(\$\('#view-ads'\)\?\.classList\.contains\('hidden'\)\) return;/);
});

test('商品详情：新版工作台复用完整详情渲染器，不再读取错误图片字段', () => {
  const html = read('web/index.html');
  const ui = read('web/product-management-workspace-v1.js');
  const detail = read('web/product-management-ui-v1.js');
  assert.match(html, /product-management-ui-v1\.js/);
  assert.match(ui, /window\.ShopeeProductDetail\.open\(shopId, itemId, initialTab\)/);
  assert.match(ui, /pm-item-toggle'\) \? 'specs' : undefined/, 'SKU 展开按钮直达详情「规格与内容」页签');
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

test('商品明细：动态列类名支持统一行高、吸顶表头与吸左商品列', () => {
  const ui = read('web/product-management-workspace-v1.js');
  const css = read('web/styles.css');
  assert.match(ui, /function renderColumnCells\(cells, cols\)/);
  assert.match(ui, /renderColumnCells\(parentCells, cols\)/);
  assert.match(ui, /renderColumnCells\(cells, cols\)/);
  assert.match(ui, /class="pm-col-\$\{key\}/);
  assert.match(css, /#productsTable\.pm-table\{scrollbar-gutter:stable\}/);
  assert.match(css, /tbody tr\.pm-item-row>td\{height:48px/);
  assert.match(css, /tbody tr\.pm-sku-child>td\{height:40px/);
  assert.match(css, /thead th\.pm-col-product,[\s\S]*?tbody td\.pm-col-product\{position:sticky;left:82px/);
});
