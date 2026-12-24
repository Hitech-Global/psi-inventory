'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('退货退款入口只在订单页，ERP 页的重复页签与面板已删除', () => {
  const html = read('web/index.html');
  assert.doesNotMatch(html, /data-orders-tab="returns"/, '退货退款页签应已删除');
  assert.doesNotMatch(html, /id="ordersReturnsPanel"|data-orders-panel="returns"/, '退货退款面板应已删除');
  assert.doesNotMatch(html, /id="ordersReturnRows"|id="ordersReturnCount"/, '订单页退货表节点应已删除');
  const tabs = [...html.matchAll(/data-orders-tab="([a-z]+)"/g)].map(match => match[1]);
  assert.deepEqual(tabs, ['stats', 'regions', 'manage'], '订单页只剩三个页签');
  assert.match(html, /id="ordersReturnsOnlyBtn"[^>]*>只看退货退款</, '订单页保留只看退货退款筛选');

  const erp = html.slice(html.indexOf('id="view-erp"'), html.indexOf('id="view-health"'));
  assert.doesNotMatch(erp, /data-erp-tab="returns"|id="erpPaneReturns"|id="erpReturnsPanel"/, 'ERP 页退货退款页签与面板应已删除');
  assert.doesNotMatch(erp, /id="erpReturnRows"|id="erpReturnSearch"/, 'ERP 页不再保留退货明细控件');
  assert.match(erp, /id="erpVouchersPanel"/);
  assert.match(erp, /id="erpVoucherRows"/);
  assert.match(erp, /id="erpVoucherCount"/);
  const manage = read('web/orders-manage-ui-v1.js');
  assert.match(manage, /openReturnsModal\(returnButton\.dataset\.returnOrderSn/, '订单卡片退货入口应弹窗展示退货明细');
  assert.doesNotMatch(manage, /data-orders-tab="returns"/, '不应再点已删除的退货页签');
});

test('订单统计刷新不再触发已删除的退货退款页签取数', () => {
  const insights = read('web/orders-insights-ui-v1.js');
  assert.doesNotMatch(insights, /window\.OrderReturns\?\.load/, '不应再为已删除页签发请求');
  const html = read('web/index.html');
  assert.doesNotMatch(html, /order-returns-ui-v1\.js/, '已删除页签脚本不再加载');
  assert.match(html, /styles\.css(?:\?v=[^"']+)?/);
});

test('订单退货接口包含权限、日期、状态、搜索与分页', () => {
  const router = read('src/http-router.js');
  const start = router.indexOf("router.get('/order-returns'");
  const body = router.slice(start, router.indexOf("router.get('/erp-capability'", start));
  assert.match(body, /req\.auth\.shopIds/);
  assert.match(body, /localDateRangeEpoch\(startDate, endDate, effectiveShopTimezone\(shop\)\)/);
  assert.match(body, /INVALID_RETURN_DATE/);
  assert.match(body, /listDetailsPage\(/);
  assert.match(body, /pagination: \{ page, pageSize, total:/);
  assert.match(body, /convertToCny\(row\.refundAmount/);
});

test('退货分页仓储复用筛选条件计数，并映射商品行', async () => {
  const { ShopeeReturnRepository } = require('../src/return-repository');
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (calls.length === 1) return { rows: [{ total: 37 }] };
      return { rows: [{ shop_id: '1520133690', return_sn: 'R1', order_sn: 'O1', status: 'ACCEPT', reason: 'OTHER', currency: 'IDR', refund_amount: '1000', create_time: '1788275475', update_time: null, items: [{ itemId: 1, modelId: 0, quantity: 2, name: 'Light', variationSku: 'SKU1' }] }] };
    },
    async connect() {},
  };
  const repo = new ShopeeReturnRepository({ pool });
  const result = await repo.listDetailsPage({ shopIds: [1520133690], dateRanges: [{ shopId: 1520133690, start: 100, end: 200 }], status: 'ACCEPT', search: 'O1', limit: 20, offset: 20 });
  assert.equal(result.total, 37);
  assert.equal(result.rows[0].shopId, 1520133690);
  assert.equal(result.rows[0].refundAmount, 1000);
  assert.equal(result.rows[0].items[0].variationSku, 'SKU1');
  assert.match(calls[0].sql, /count\(\*\)/);
  assert.match(calls[0].sql, /r\.create_time BETWEEN/);
  assert.match(calls[0].sql, /r\.status =/);
  assert.match(calls[0].sql, /ILIKE/);
  assert.deepEqual(calls[0].params.slice(0, 5), [[1520133690], 1520133690, 100, 200, 'ACCEPT']);
  assert.match(calls[1].sql, /LIMIT \$7 OFFSET \$8/);
  assert.deepEqual(calls[1].params.slice(-2), [20, 20]);
});

test('多店日期范围用 OR 组合，避免查询恒为空', async () => {
  const { ShopeeReturnRepository } = require('../src/return-repository');
  let where = '';
  const pool = {
    async query(sql) {
      if (sql.includes('count(*)')) { where = sql.slice(sql.indexOf('WHERE')); return { rows: [{ total: 0 }] }; }
      return { rows: [] };
    },
    async connect() {},
  };
  await new ShopeeReturnRepository({ pool }).listDetailsPage({ shopIds: [1, 2], dateRanges: [{ shopId: 1, start: 10, end: 20 }, { shopId: 2, start: 30, end: 40 }] });
  assert.match(where, /\) OR \(r\.shop_id = \$5/);
  assert.doesNotMatch(where, /AND \(r\.shop_id = \$5/);
});

test('CSV 导出防公式注入并正确转义引号', () => {
  const source = read('web/order-returns-ui-v1.js');
  const context = { window: { addEventListener() {} }, document: {}, URL, Blob, setTimeout, console };
  vm.runInNewContext(source, context);
  assert.equal(context.window.OrderReturns.csvCell('=SUM(A1)'), '"\'=SUM(A1)"');
  assert.equal(context.window.OrderReturns.csvCell('a"b'), '"a""b"');
  assert.equal(context.window.OrderReturns.csvCell(null), '""');
});

test('订单明细表不再单设「退货」列，退货以「状态」列的状态标签展示', () => {
  const html = read('web/index.html');
  const shopUi = read('web/shop-orders-ui-v1.js');
  const css = read('web/styles.css');
  // 表头只剩 9 列，没有单独的「退货」列；空态也用 9 列。
  assert.doesNotMatch(html, /<th scope="col">退货<\/th>/);
  assert.match(html, /<tbody id="ordersListTable"><tr><td class="empty" colspan="9">/);
  // 有退货的订单在状态格里多挂一个退货状态标签（带订单号，点击看明细）。
  assert.match(shopUi, /<td class="orders-status-cell"><span class="pill \$\{statusTone\(row\.orderStatus\)\}">/);
  assert.match(shopUi, /class="pill bad orders-return-pill" data-return-order-sn="\$\{esc\(row\.orderSn\)\}"/);
  assert.match(shopUi, /closest\('\.orders-return-pill'\)/);
  assert.match(shopUi, /colspan="9">这个区间没有订单。/);
  // 旧的独立列样式应当退场，新标签样式存在。
  assert.doesNotMatch(css, /\.orders-return-link\{/);
  assert.match(css, /\.orders-return-pill\{/);
});

test('订单明细提供「只看退货退款」筛选，状态标签明确写「退货退款」', () => {
  const html = read('web/index.html');
  const shopUi = read('web/shop-orders-ui-v1.js');
  const router = read('src/http-router.js');
  const repo = read('src/query-repository.js');
  // 明细表头有开关按钮。
  assert.match(html, /id="ordersReturnsOnlyBtn"[^>]*>只看退货退款</);
  // 前端：开关状态写进每次请求，标签文案是「退货退款 N 笔」。
  assert.match(shopUi, /let returnsOnly = false;/);
  assert.match(shopUi, /if \(returnsOnly\) params\.set\('returns', 'only'\);/);
  assert.match(shopUi, /toggleReturnsOnly/);
  assert.match(shopUi, /退货退款 \$\{esc\(formatNumber\(returnCount\)\)\} 笔/);
  assert.match(shopUi, /这个区间没有退货退款订单。/);
  // 后端：/orders/list 读取 returns=only 并传给 listOrders；SQL 用 EXISTS 子查询过滤。
  assert.match(router, /req\.query\.returns/);
  assert.match(router, /returnsOnly/);
  assert.match(repo, /returnsOnly = false/);
  assert.match(repo, /AND EXISTS \(SELECT 1 FROM shopee_returns r/);
});

test('listOrders 仅在 returnsOnly 时追加退货 EXISTS 过滤', async () => {
  const { ShopeeQueryRepository } = require('../src/query-repository.js');
  const calls = [];
  const pool = {
    query: async (sql, params) => { calls.push({ sql, params }); return { rows: [], total: 0 }; },
  };
  const repo = new ShopeeQueryRepository({ pool });
  const base = { shopIds: [1], startDate: '2026-12-11', endDate: '2026-12-17', timezone: 'Asia/Jakarta', limit: 50, offset: 0 };

  await repo.listOrders(base);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[0].sql, /EXISTS \(SELECT 1 FROM shopee_returns/);
  assert.doesNotMatch(calls[1].sql, /EXISTS \(SELECT 1 FROM shopee_returns/);

  calls.length = 0;
  await repo.listOrders({ ...base, returnsOnly: true });
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /AND EXISTS \(SELECT 1 FROM shopee_returns r/);
  assert.match(calls[1].sql, /AND EXISTS \(SELECT 1 FROM shopee_returns r/);
  // 过滤不带新占位符：总数查询仍然只取前 4 个参数。
  assert.equal(calls[0].params.length, 6);
  assert.equal(calls[1].params.length, 4);
});
