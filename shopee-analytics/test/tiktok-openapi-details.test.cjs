'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  DATASET_CATALOG,
  TikTokOpenApiDetailsService,
  catalogSummary,
  classifyError,
  windowsOf,
} = require('../src/tiktok-openapi-details-service');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

test('目录覆盖 21 个只读端点，状态分类与汇总一致', () => {
  assert.equal(DATASET_CATALOG.length, 21);
  const summary = catalogSummary();
  assert.equal(summary.total, 21);
  assert.equal(summary.live + summary.scope + summary.region, 21);
  assert.equal(summary.scope, 6, '订单 3 项 + 达人 3 项需补 scope');
  assert.equal(summary.region, 2, 'SPS 概览与指标仅美国站开放');
  assert.equal(summary.live, 13);
  // 精确分布由目录本身决定，避免后续新增端点时断言失效
  assert.equal(DATASET_CATALOG.filter(x => x.availability === 'scope').length, summary.scope);
  assert.equal(DATASET_CATALOG.filter(x => x.availability === 'region').length, summary.region);
  const datasets = new Set(DATASET_CATALOG.map(x => x.dataset));
  assert.equal(datasets.size, 21, 'dataset 必须唯一');
});

test('错误分类区分 scope 缺失、区域限制与网络不可达', () => {
  assert.equal(classifyError({ code: '105005', message: 'Access denied. This app has not been granted any access scope required by this endpoint.' }).code, 'SCOPE_REQUIRED');
  assert.equal(classifyError({ code: '38011502', message: 'shop performance is not supported in this region' }).code, 'REGION_NOT_SUPPORTED');
  assert.equal(classifyError({ message: 'fetch failed' }).code, 'NETWORK_UNREACHABLE');
  assert.equal(classifyError({ code: '36009004', message: 'param invalid' }).code, '36009004');
});

test('时间窗按 30 天上限拆分且 end_date_lt 为次日', () => {
  const windows = windowsOf('2026-11-01', '2026-12-26');
  assert.equal(windows.length, 2);
  assert.equal(windows[0].startDate, '2026-11-01');
  assert.equal(windows[0].endDate, '2026-11-30');
  assert.equal(windows[0].endDateLt, '2026-12-01');
  assert.equal(windows[1].endDateLt, '2026-12-27');
});

test('syncShop 按实测参数调用端点并把结果落明细表与原始快照', async () => {
  const queries = [];
  const calls = [];
  const pool = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM tiktok_products')) return { rows: [{ product_id: '1734579213432095801' }] };
      if (sql.includes('FROM tiktok_orders')) return { rows: [{ order_id: '587116914562795460', order_date: '2026-12-20' }] };
      if (sql.includes('count(*)::int')) return { rows: [{ total: 1 }] };
      return { rows: [] };
    },
  };
  const client = {
    request: async opts => {
      calls.push(opts);
      if (opts.path.includes('/inventory/search')) return { inventory: [{ product_id: '1734579213432095801', skus: [{ sku_id: 's1', available_stock: 12 }] }] };
      if (opts.path.includes('/promotion/202309/activities/search')) return { activities: [{ id: 'a1', title: '折扣' }], total_count: 1 };
      if (opts.path.includes('/analytics/202509/shop_skus/performance')) return { skus: [{ id: 'sku1', gmv: '100' }], total_count: 1 };
      if (opts.path.includes('/finance/202501/orders/')) return { order_id: '587116914562795460', settlement_amount: '10' };
      if (opts.path.includes('/fulfillment/202309/orders/') && opts.path.includes('/tracking')) return { order_id: '587116914562795460', tracking: [{ description: 'Delivered', action_code: 50101, update_time_millis: 1767000000000 }] };
      if (opts.path.includes('/product/202309/products/')) return { id: '1734579213432095801', title: '键盘' };
      throw new Error(`unexpected path ${opts.path}`);
    },
  };
  const tokenManager = {
    getAccessToken: async () => ({ accessToken: 'tok', shopCipher: 'ROW_cipher' }),
  };
  const service = new TikTokOpenApiDetailsService({ pool, client, tokenManager, appKey: 'k', regionGroup: 'ROW' });
  const result = await service.syncShop({
    shopId: '7494467895408886841',
    datasets: ['inventorySearch', 'promotionActivities', 'shopSkuPerformance', 'statementTransactions', 'orderTracking', 'productDetail'],
    startDate: '2026-12-01',
    endDate: '2026-12-25',
    limit: 10,
  });
  assert.equal(result.ok, true, JSON.stringify(result.steps));
  assert.equal(result.syncedCount, 7, '6 个数据集 + 促销活动同步后自动补拉活动商品明细');
  assert.ok(result.steps.some(s => s.dataset === 'promotionActivityDetail'), '同步促销活动后应自动追加 promotionActivityDetail step');
  assert.ok(queries.some(q => q.sql.includes('CREATE TABLE IF NOT EXISTS tiktok_openapi_details')));
  assert.ok(queries.some(q => q.sql.includes('INSERT INTO tiktok_openapi_details')));
  assert.ok(queries.some(q => q.sql.includes('INSERT INTO tiktok_raw_api_snapshots')));

  const inventory = calls.find(c => c.path.includes('/inventory/search'));
  assert.deepEqual(inventory.body.product_ids, ['1734579213432095801'], 'inventory product_ids 必须是字符串数组');
  const promotion = calls.find(c => c.path.includes('/promotion/202309/activities/search'));
  assert.equal(typeof promotion.body.page_size, 'number', '促销活动的 page_size 必须是 int32，放在 body');
  const sku = calls.find(c => c.path.includes('/analytics/202509/shop_skus/performance'));
  assert.equal(sku.query.start_date_ge, '2026-12-01');
  assert.equal(sku.query.end_date_lt, '2026-12-26');
  const tracking = calls.find(c => c.path.includes('/fulfillment/202309/orders/') && c.path.includes('/tracking'));
  assert.ok(tracking, '物流轨迹必须按订单调用 tracking 接口');
});

test('shopSkuPerformance 未提供日期时自动补平台必填时间窗', async () => {
  const calls = [];
  const pool = { query: async sql => (sql.includes('count(*)::int') ? { rows: [{ total: 1 }] } : { rows: [] }) };
  const client = {
    request: async opts => {
      calls.push(opts);
      return { skus: [{ id: 'sku1', gmv: '12' }], total_count: 1 };
    },
  };
  const service = new TikTokOpenApiDetailsService({
    pool, client,
    tokenManager: { getAccessToken: async () => ({ accessToken: 'tok', shopCipher: 'c' }) },
    appKey: 'k', regionGroup: 'ROW',
  });
  const res = await service.syncShop({ shopId: '7494467895408886841', datasets: ['shopSkuPerformance'], limit: 10 });
  assert.equal(res.ok, true, JSON.stringify(res.steps));
  assert.match(calls[0].query.start_date_ge, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(calls[0].query.end_date_lt, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(calls[0].query.end_date_lt > calls[0].query.start_date_ge);
});

test('受限端点由 105005 明确归类为 SCOPE_REQUIRED 并写入同步状态', async () => {
  const queries = [];
  const pool = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      return { rows: [] };
    },
  };
  const client = {
    request: async () => { throw { code: '105005', message: 'Access denied. This app has not been granted any access scope required by this endpoint.' }; },
  };
  const service = new TikTokOpenApiDetailsService({
    pool, client,
    tokenManager: { getAccessToken: async () => ({ accessToken: 'tok', shopCipher: 'c' }) },
    appKey: 'k', regionGroup: 'ROW',
  });
  const result = await service.syncShop({ shopId: '7494467895408886841', datasets: ['orderDetail'], force: true });
  assert.equal(result.ok, false);
  assert.equal(result.steps[0].code, 'SCOPE_REQUIRED');
  assert.ok(queries.some(q => q.sql.includes('INSERT INTO tiktok_openapi_sync_state') && q.params.includes('SCOPE_REQUIRED')));
});

test('后端路由与前端契约全部就位', () => {
  const router = read('src/http-router.js');
  const app = read('web/app.js');
  const html = read('web/index.html');
  const ui = read('web/tiktok-openapi-ui-v1.js');
  const schema = read('schema.sql');

  for (const route of [
    "router.get('/tiktok/openapi/catalog'",
    "router.get('/tiktok/shops/:shopId/openapi/meta'",
    "router.get('/tiktok/shops/:shopId/openapi/details'",
    "router.post('/tiktok/shops/:shopId/openapi/sync', express.json({ limit: '16kb' })",
  ]) assert.ok(router.includes(route), `缺少路由 ${route}`);

  assert.ok(schema.includes('CREATE TABLE IF NOT EXISTS tiktok_openapi_details'));
  assert.ok(schema.includes('CREATE TABLE IF NOT EXISTS tiktok_openapi_sync_state'));
  assert.ok(html.includes('data-view="tiktok-openapi"'));
  assert.ok(html.includes('id="view-tiktok-openapi"'));
  assert.ok(app.includes("'tiktok-openapi'"));
  assert.ok(app.includes("'tiktok-openapi': ['/tiktok-openapi-ui-v1.js']"));
  assert.ok(app.includes('loadTikTokOpenApi'));
  assert.ok(app.includes("'tiktokOpenApiSelect'"));
  assert.ok(ui.includes('/tiktok/account/insights') && ui.includes('/tiktok/account/videos'), '页面应展示 Accounts API 的洞察与视频');
  assert.ok(ui.includes('exportCsv'), '页面应支持 CSV 导出');
});
