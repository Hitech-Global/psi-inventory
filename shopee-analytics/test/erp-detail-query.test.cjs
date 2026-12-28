'use strict';

/**
 * 回归测试：ERP 明细分页 / 全量聚合 / 批量令牌状态。
 *
 * 覆盖：
 *   1. erp-detail-query 公共参数规整（日期、搜索转义、排序白名单、limit/offset 上限、400 错误）；
 *   2. 退货 / 绩效事件 / 优惠券 / 折扣仓储：筛选与分页落 SQL、汇总走全量聚合；
 *   3. ShopeeTokenRepository.states 一次查清一批店铺（不再逐店 await）；
 *   4. GET /erp-capability/details 的 400 校验与正常分支；
 *   5. 页面侧：四张明细走分页接口、时区日期、CSV 导出、可访问性属性；
 *   6. 三份仓库副本都带上新文件与明细接口。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const express = require('express');

const root = path.join(__dirname, '..');
const copies = [
  { name: 'psi-inventory', root },
  { name: 'psi-inventory-system-audit', root: path.join(__dirname, '..', '..', '..', 'psi-inventory-system-audit', 'shopee-analytics') },
  { name: 'psi-inventory-tiktok-marketing', root: path.join(__dirname, '..', '..', '..', 'psi-inventory-tiktok-marketing', 'shopee-analytics') },
];

const {
  erpDateOnly, erpLikePattern, erpSortClause, erpLimit, erpOffset, erpBadRequest,
} = require('../src/erp-detail-query');
const { ShopeeReturnRepository } = require('../src/return-repository');
const { ShopeeShopHealthRepository } = require('../src/shop-health-repository');
const { ShopeeTokenRepository } = require('../src/token-repository');
const {
  listVouchersForErp, countVouchersForErp, summariseVouchersForErp,
  listDiscountsForErp, countDiscountsForErp, summariseDiscountsForErp,
} = require('../src/promotion-repository');

/** 记账用的假 pool：记录每次 SQL 与参数，并按预设返回行。 */
function fakePool(responses = []) {
  const calls = [];
  return {
    calls,
    // 仓储构造只校验有 query/connect 两个方法（只有写事务才真用 connect）。
    async connect() { throw new Error('connect 不应在只读测试里被调用'); },
    async query(sql, params) {
      calls.push({ sql, params });
      // 每个响应只用一次；取完了就当空结果（避免测试夹具把上一次的行再喂给下一次）。
      return responses.shift() || { rows: [] };
    },
  };
}

// ── 1. 公共参数规整 ────────────────────────────────────────────

test('erpDateOnly 只认 YYYY-MM-DD', () => {
  assert.equal(erpDateOnly('2026-12-01'), '2026-12-01');
  assert.equal(erpDateOnly(' 2026-12-01 '), '2026-12-01');
  assert.equal(erpDateOnly('2026-12-01T00:00:00Z'), null);
  assert.equal(erpDateOnly('2026/12/01'), null);
  assert.equal(erpDateOnly('2026-13-40'), '2026-13-40'); // 格式对就放行，语义交给数据库
  assert.equal(erpDateOnly(''), null);
  assert.equal(erpDateOnly(null), null);
  assert.equal(erpDateOnly(undefined), null);
});

test('erpLikePattern 转义通配符，空串当没传', () => {
  assert.equal(erpLikePattern('退款'), '%退款%');
  assert.equal(erpLikePattern('100%'), '%100\\%%');
  assert.equal(erpLikePattern('a_b'), '%a\\_b%');
  assert.equal(erpLikePattern('c\\d'), '%c\\\\d%');
  assert.equal(erpLikePattern('  '), null);
  assert.equal(erpLikePattern(''), null);
  assert.equal(erpLikePattern(null), null);
});

test('erpSortClause 只认白名单列与 asc/desc', () => {
  const allowed = { endTime: 'v.end_time', shopId: 'v.shop_id' };
  assert.equal(erpSortClause('shopId', 'asc', allowed, 'endTime'), 'v.shop_id ASC');
  assert.equal(erpSortClause('endTime', 'DESC', allowed, 'endTime'), 'v.end_time DESC');
  assert.equal(erpSortClause('evil; DROP TABLE', 'asc', allowed, 'endTime'), 'v.end_time ASC');
  assert.equal(erpSortClause(undefined, 'sideways', allowed, 'endTime'), 'v.end_time DESC');
  assert.equal(erpSortClause('__proto__', 'asc', allowed, 'endTime'), 'v.end_time ASC');
});

test('erpLimit / erpOffset 夹在合法区间，erpBadRequest 带 400', () => {
  assert.equal(erpLimit('10'), 10);
  assert.equal(erpLimit('0', 20), 20);
  assert.equal(erpLimit('abc', 20), 20);
  assert.equal(erpLimit('9999'), 500);
  assert.equal(erpLimit(undefined, 30), 30);
  assert.equal(erpOffset('0'), 0);
  assert.equal(erpOffset('-5'), 0);
  assert.equal(erpOffset('40'), 40);
  assert.equal(erpOffset('x'), 0);
  const error = erpBadRequest('ERP_DATE_INVALID', 'bad date');
  assert.equal(error.status, 400);
  assert.equal(error.code, 'ERP_DATE_INVALID');
  assert.equal(error.message, 'bad date');
});

// ── 2. 仓储：筛选 / 分页 / 全量聚合 ─────────────────────────────

test('退货 listDetails 把筛选、搜索、排序、分页落进 SQL', async () => {
  const pool = fakePool([{ rows: [] }, { rows: [{ total: 7 }] }, { rows: [{ shop_id: 1, currency: 'IDR', return_count: 3, refund_total: 100 }] }]);
  const repo = new ShopeeReturnRepository({ pool });
  await repo.listDetails({
    shopIds: [1], shopId: null, startDate: '2026-12-01', endDate: '2026-12-07',
    q: '100%', sort: 'refundAmount', order: 'asc', limit: 50, offset: 100,
  });
  const sql = pool.calls[0].sql;
  assert.match(sql, /LIMIT \$6 OFFSET \$7/);
  assert.match(sql, /ILIKE \$5/);
  assert.match(sql, /AT TIME ZONE COALESCE\(NULLIF\(p\.timezone, ''\), 'UTC'\)/);
  assert.match(sql, /ORDER BY r\.refund_amount ASC/);
  assert.deepEqual(pool.calls[0].params, [[1], null, '2026-12-01', '2026-12-07', '%100\\%%', 50, 100]);

  const total = await repo.countDetails({
    shopIds: [1], startDate: '2026-12-01', endDate: '2026-12-07', q: '100%',
  });
  assert.equal(total, 7);
  assert.match(pool.calls[1].sql, /count\(\*\)::int AS total/);
  assert.doesNotMatch(pool.calls[1].sql, /LIMIT/);

  const summary = await repo.summariseByCurrency({ shopIds: [1], startDate: '2026-12-01' });
  assert.deepEqual(summary, [{ shopId: 1, currency: 'IDR', returnCount: 3, refundTotal: 100 }]);
  assert.match(pool.calls[2].sql, /GROUP BY r\.shop_id, COALESCE\(NULLIF\(r\.currency, ''\), ''\)/);
  assert.match(pool.calls[2].sql, /sum\(r\.refund_amount\)/);
});

test('绩效事件 listEventsPage 走去重 CTE，参数与汇总同口径', async () => {
  const pool = fakePool([
    { rows: [{ shop_id: 2, event_date: '2026-12-02', event_kind: 'penalty_point', event_id: 'E1', metric_key: null, reason_code: '6', order_sn: null, item_id: null, title: '扣分', detail: null, severity: null }] },
    { rows: [{ total: 12 }] },
    { rows: [{ shop_id: 2, event_kind: 'penalty_point', count: 4, last_date: '2026-12-02' }] },
    { rows: [] },
  ]);
  const repo = new ShopeeShopHealthRepository({ pool });
  const rows = await repo.listEventsPage({
    shopIds: [2], startDate: '2026-12-01', endDate: '2026-12-07',
    kind: 'penalty_point', q: '扣分', sort: 'kind', order: 'asc', limit: 10, offset: 20,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'penalty_point');
  const sql = pool.calls[0].sql;
  assert.match(sql, /DISTINCT ON \(e\.shop_id, e\.event_kind, e\.event_id\)/);
  assert.match(sql, /LIMIT \$7 OFFSET \$8/);
  assert.match(sql, /ORDER BY event_kind ASC/);
  assert.deepEqual(pool.calls[0].params, [[2], null, '2026-12-01', '2026-12-07', 'penalty_point', '%扣分%', 10, 20]);

  assert.equal(await repo.countEvents({ shopIds: [2], kind: 'penalty_point', q: '扣分' }), 12);
  const summary = await repo.summariseEvents({ shopIds: [2], kind: 'penalty_point' });
  assert.deepEqual(summary, [{ shopId: 2, kind: 'penalty_point', count: 4, lastDate: '2026-12-02' }]);
  // 不认识的类型当没传 —— 不能把任意字符串当成过滤值。
  const outOfWhitelist = await repo.summariseEvents({ shopIds: [2], kind: 'evil' });
  assert.equal(pool.calls[3].params[4], null);
  assert.deepEqual(outOfWhitelist, []);
});

test('券 / 折扣：state 过滤、分页、计数与全量汇总', async () => {
  const pool = fakePool([
    { rows: [{ shop_id: 1, voucher_id: 'V1', voucher_name: '券', voucher_state: 'ongoing', item_count: 2, synced_at: null }] },
    { rows: [{ total: 3 }] },
    { rows: [
      { shop_id: null, voucher_state: null, count: 5, used: 9, last_synced_at: '2026-12-07T00:00:00Z' },
      { shop_id: 1, voucher_state: 'ongoing', count: 3, used: 9, last_synced_at: '2026-12-07T00:00:00Z' },
    ] },
  ]);
  const vouchers = await listVouchersForErp(pool, {
    shopIds: [1], startDate: '2026-12-01', endDate: '2026-12-07',
    state: 'ongoing', q: '券', sort: 'discountAmount', order: 'asc', limit: 25, offset: 50,
  });
  assert.equal(vouchers[0].state, 'ongoing');
  assert.match(pool.calls[0].sql, /LIMIT \$7 OFFSET \$8/);
  assert.match(pool.calls[0].sql, /ORDER BY v\.discount_amount ASC/);
  assert.equal(pool.calls[0].params[5], 'ongoing');
  assert.equal(pool.calls[0].params[6], 25);
  assert.equal(pool.calls[0].params[7], 50);

  assert.equal(await countVouchersForErp(pool, { shopIds: [1], state: 'ongoing', q: '券' }), 3);
  assert.match(pool.calls[1].sql, /count\(\*\)::int AS total/);

  const summary = await summariseVouchersForErp(pool, { shopIds: [1], startDate: '2026-12-01' });
  assert.equal(summary.total, 5);
  assert.equal(summary.used, 9);
  assert.deepEqual(summary.byState, { ongoing: 3, upcoming: 0, ended: 0 });
  assert.deepEqual(summary.byShop.get(1), { count: 3, used: 9 });
  assert.match(pool.calls[2].sql, /GROUPING SETS/);

  // 折扣活动：status 白名单 + 排序白名单
  const discountPool = fakePool([
    { rows: [{ shop_id: 1, discount_id: 'D1', discount_name: '活动', status: 'ongoing', item_count: 4, sku_count: 2, sample: [], synced_at: null }] },
    { rows: [{ total: 1 }] },
    { rows: [
      { shop_id: null, status: null, count: 2, last_synced_at: null },
      { shop_id: 1, status: 'ongoing', count: 2, last_synced_at: null },
    ] },
  ]);
  const discounts = await listDiscountsForErp(discountPool, {
    shopIds: [1], status: 'ongoing', q: '活动', sort: 'itemCount', order: 'asc', limit: 30, offset: 60,
  });
  assert.equal(discounts[0].status, 'ongoing');
  assert.match(discountPool.calls[0].sql, /LIMIT \$7 OFFSET \$8/);
  assert.match(discountPool.calls[0].sql, /ORDER BY s\.item_count ASC/);
  assert.match(discountPool.calls[0].sql, /count\(DISTINCT x\.item_id\)::int AS item_count/,
    'item_count 必须是去重商品数，对应表头「活动商品」');
  assert.match(discountPool.calls[0].sql, /count\(\*\)::int AS sku_count/,
    'sku_count 必须是明细规格行数，对应表头「规格数」');
  assert.equal(discountPool.calls[0].params[5], 'ongoing');

  assert.equal(await countDiscountsForErp(discountPool, { shopIds: [1], status: 'ongoing' }), 1);
  const discountSummary = await summariseDiscountsForErp(discountPool, { shopIds: [1] });
  assert.equal(discountSummary.total, 2);
  assert.deepEqual(discountSummary.byStatus, { ongoing: 2, expired: 0, upcoming: 0 });
  assert.deepEqual(discountSummary.byShop.get(1), { count: 2, ongoing: 2 });
});

// ── 3. 令牌状态批量查询 ─────────────────────────────────────────

test('ShopeeTokenRepository.states 一次查清一批店铺', async () => {
  const pool = fakePool([{ rows: [
    { shop_id: 1, expires_at: new Date(Date.now() + 3600_000) },
    { shop_id: 2, expires_at: new Date(Date.now() - 3600_000) },
  ] }]);
  const repo = new ShopeeTokenRepository({ pool, masterKey: Buffer.alloc(32, 1) });
  const states = await repo.states({ appRole: 'ERP', shopIds: [1, 2, 3] });
  assert.ok(states instanceof Map);
  assert.equal(pool.calls.length, 1);
  assert.match(pool.calls[0].sql, /shop_id = ANY\(\$2::bigint\[\]\)/);
  assert.deepEqual(pool.calls[0].params, ['ERP', [1, 2, 3]]);
  assert.equal(states.get(1).state, 'valid');
  assert.equal(states.get(2).state, 'expired');
  assert.equal(states.has(3), false); // 没有记录的店铺不在 Map 里（= none）

  const emptyPool = fakePool([{ rows: [] }]);
  const emptyRepo = new ShopeeTokenRepository({ pool: emptyPool, masterKey: Buffer.alloc(32, 1) });
  const empty = await emptyRepo.states({ appRole: 'ERP', shopIds: [] });
  assert.equal(empty.size, 0);
  assert.equal(emptyPool.calls.length, 0); // 没有店就不发 SQL
});

// ── 4. 明细接口：参数校验与正常分页 ─────────────────────────────

function buildApp({ returnRepository, shopHealthRepository, db } = {}) {
  const { createShopeeAnalyticsRouter } = require('../src/http-router');
  const pool = db || {
    async query() { return { rows: [] }; },
  };
  const shops = [{
    shopId: 1, displayName: 'Fixture Shop', countryName: 'Indonesia',
    countryCode: 'ID', brandName: 'Fixture', brandCode: 'FX',
    currency: 'IDR', timezone: 'Asia/Jakarta', active: true,
  }];
  const queryRepository = new Proxy({
    async listShops() { return shops; },
    async getShopConnectionCoverage() { return []; },
    async getShopBiCoverage() { return []; },
  }, {
    get(target, name) {
      if (name in target) return target[name];
      if (typeof name !== 'string') return undefined;
      return async () => [];
    },
  });
  const router = createShopeeAnalyticsRouter({
    pool,
    repository: {},
    strategyRepository: {},
    queryRepository,
    returnRepository: returnRepository || new Proxy({}, { get: () => async () => ({}) }),
    shopHealthRepository: shopHealthRepository || new Proxy({}, { get: () => async () => ({}) }),
  });
  const app = express();
  app.use('/api/shopee-analytics', router);
  // 路由用 next(error) 交错误；测试里把 status 直接映射成 HTTP 状态。
  app.use((error, req, res, next) => {
    res.status(error.status || 500).json({ code: error.code || 'ERROR', message: error.message });
  });
  return app;
}

async function requestJson(app, urlPath) {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}${urlPath}`);
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('GET /erp-capability/details 校验 section 与日期，正常分支分页返回', async () => {
  const seen = {};
  const returnRepository = {
    async listDetails(args) {
      seen.list = args;
      return [{ shopId: 1, returnSn: 'R1', orderSn: 'O1', currency: 'IDR', refundAmount: 1000, createTime: 1764547200, items: [] }];
    },
    async countDetails() { return 41; },
  };
  const app = buildApp({ returnRepository });

  const invalid = await requestJson(app, '/api/shopee-analytics/erp-capability/details?section=unknown');
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.code, 'ERP_DETAIL_SECTION_INVALID');

  const badDate = await requestJson(app, '/api/shopee-analytics/erp-capability/details?section=returns&start_date=2026/12/01');
  assert.equal(badDate.status, 400);
  assert.equal(badDate.body.code, 'ERP_DATE_INVALID');

  const reversed = await requestJson(app, '/api/shopee-analytics/erp-capability/details?section=returns&start_date=2026-12-07&end_date=2026-12-01');
  assert.equal(reversed.status, 400);
  assert.equal(reversed.body.code, 'ERP_DATE_RANGE_INVALID');

  const ok = await requestJson(app,
    '/api/shopee-analytics/erp-capability/details?section=returns&start_date=2026-12-01&end_date=2026-12-07&limit=9999&offset=40&q=%E9%80%80%E6%AC%BE&sort=refundAmount&order=asc');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.section, 'returns');
  assert.equal(ok.body.total, 41);
  assert.equal(ok.body.limit, 500); // 上限夹到 500
  assert.equal(ok.body.offset, 40);
  assert.equal(ok.body.rows.length, 1);
  assert.ok('refundCny' in ok.body.rows[0]);
  assert.equal(ok.body.appliedFilters.startDate, '2026-12-01');
  assert.equal(seen.list.startDate, '2026-12-01');
  assert.equal(seen.list.endDate, '2026-12-07');
  assert.equal(seen.list.q, '退款');
  assert.equal(seen.list.sort, 'refundAmount');
  assert.equal(seen.list.order, 'asc');
  assert.equal(seen.list.limit, 500);
  assert.equal(seen.list.offset, 40);
});

test('GET /erp-capability/details 事件分支走分页查询与计数', async () => {
  let pageArgs = null;
  const shopHealthRepository = {
    async listEventsPage(args) {
      pageArgs = args;
      return [{ shopId: 1, eventDate: '2026-12-02', kind: 'late_order', eventId: 'E9', title: '迟发', severity: 'warn' }];
    },
    async countEvents() { return 88; },
  };
  const app = buildApp({ shopHealthRepository });
  const res = await requestJson(app,
    '/api/shopee-analytics/erp-capability/details?section=events&kind=late_order&limit=10&offset=20&q=E9');
  assert.equal(res.status, 200);
  assert.equal(res.body.section, 'events');
  assert.equal(res.body.total, 88);
  assert.equal(res.body.limit, 10);
  assert.equal(res.body.offset, 20);
  assert.equal(res.body.rows.length, 1);
  assert.equal(pageArgs.kind, 'late_order');
  assert.equal(pageArgs.q, 'E9');
  assert.deepEqual(pageArgs.shopIds, [1]);
});

// ── 5. 页面侧源码契约 ───────────────────────────────────────────

test('ERP 页：分页接口、时区日期、导出、可访问性', () => {
  const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

  assert.match(app, /erp-capability\/details\?/);
  for (const section of ['vouchers', 'discounts']) {
    assert.ok(html.includes(`data-erp-section="${section}"`), `缺少 ERP 明细表的分页控件 ${section}`);
  }
  assert.match(app, /function erpDate\(seconds, timeZone\)/);
  assert.match(app, /new Intl\.DateTimeFormat\('en-CA', \{\s*timeZone/);
  assert.match(app, /function erpDownloadCsv/);
  assert.match(app, /function erpFetchAllForExport/);
  assert.match(app, /aria-expanded/);
  assert.match(app, /aria-sort/);
  assert.match(app, /data-erp-goto/);
  // 未接入 ERP 的店不能显示成 0 元 —— 用破折号并说明原因。
  assert.match(app, /这家店未接入 ERP 应用/);
  assert.match(css, /\.erp-panel-flash/);
});

// ── 6. 三副本同步 ───────────────────────────────────────────────

test('三份副本都带 erp-detail-query 与明细分页接口', () => {
  for (const copy of copies) {
    const helper = path.join(copy.root, 'src/erp-detail-query.js');
    assert.ok(fs.existsSync(helper), `${copy.name}: 缺少 erp-detail-query.js`);
    const router = fs.readFileSync(path.join(copy.root, 'src/http-router.js'), 'utf8');
    assert.match(router, /router\.get\('\/erp-capability\/details'/, `${copy.name}: 缺少明细接口`);
    assert.match(router, /typeof shopeeTokenRepository\.states === 'function'/, `${copy.name}: 未用批量令牌状态`);
    const app = fs.readFileSync(path.join(copy.root, 'web/app.js'), 'utf8');
    assert.match(app, /erp-capability\/details\?/, `${copy.name}: 页面未走明细接口`);
    const html = fs.readFileSync(path.join(copy.root, 'web/index.html'), 'utf8');
    assert.ok(html.includes('id="erpVoucherRows"'), `${copy.name}: 缺少优惠券明细表`);
  }
});
