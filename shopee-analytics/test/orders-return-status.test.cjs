'use strict';

/**
 * 订单统计「按状态」补齐退货退款状态行，「按天」表日期移到首列并新增「退货退款」列。
 *
 * 口径：
 *   · 有退货退款记录的订单（shopee_returns）单独归为 RETURN_REFUND「退货退款」，
 *     从原状态桶里拆出，组内合计不重复计数；
 *   · 按天表首列为日期，列顺序：日期 / 国家 / 币种 / 订单数 / 已付款 / 已取消 / 退货退款 / 营业额 / 量；
 *   · 退货退款不计入已付款与营业额；
 *   · 点按状态里的「退货退款」行，复用 returns=only 过滤订单明细。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const uiSrc = read('web/shop-orders-ui-v1.js');
const html = read('web/index.html');
const router = read('src/http-router.js');
const repo = read('src/query-repository.js');

function makeClassList() {
  const set = new Set();
  return {
    add(...names) { names.forEach(n => set.add(n)); },
    remove(...names) { names.forEach(n => set.delete(n)); },
    toggle(name, force) {
      if (force === undefined) { if (set.has(name)) { set.delete(name); return false; } set.add(name); return true; }
      if (force) { set.add(name); return true; }
      set.delete(name); return false;
    },
    contains(name) { return set.has(name); },
  };
}
function makeNode() {
  const listeners = {};
  return {
    innerHTML: '', textContent: '', value: '', dataset: {},
    classList: makeClassList(),
    _listeners: listeners,
    addEventListener(type, fn) { listeners[type] = fn; },
    setAttribute() {}, querySelectorAll() { return []; }, querySelector() { return null; },
  };
}
function loadUi() {
  const nodes = new Map();
  const document = {
    querySelector(sel) {
      if (!nodes.has(sel)) nodes.set(sel, makeNode());
      return nodes.get(sel);
    },
    querySelectorAll(sel) {
      if (sel === '#ordersStatusTable .orders-status-item') return [];
      return [];
    },
  };
  const requests = [];
  const window = { addEventListener() {} };
  const sandbox = {
    window, document, URLSearchParams, console,
    fetch: async (url) => {
      requests.push(String(url));
      return { ok: true, json: async () => ({ total: 0, page: 1, pageSize: 50, rows: [] }) };
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(uiSrc, sandbox, { filename: 'shop-orders-ui-v1.js' });
  return { api: window.ShopeeOrders, nodes, requests, document };
}

test('后端：getOrderSummary 关联退货记录并按订单去重统计', () => {
  assert.match(repo, /LEFT JOIN \(\s*SELECT DISTINCT shop_id, order_sn FROM shopee_returns\s*\) r ON r\.shop_id = o\.shop_id AND r\.order_sn = o\.order_sn/,
    '应去重 LEFT JOIN shopee_returns 计算退货订单');
  assert.match(repo, /AS return_orders/, '应输出 return_orders');
  assert.match(repo, /AS return_amount/, '应输出退货订单金额 return_amount');
});

test('后端：/orders/summary 把退货订单拆成 RETURN_REFUND 状态，并从已付款/营业额/已取消中剔除', () => {
  assert.match(router, /const RETURN_REFUND_STATUS = 'RETURN_REFUND'/);
  assert.match(router, /addStatus\(row\.order_status, baseCount, baseAmount\)/);
  assert.match(router, /addStatus\(RETURN_REFUND_STATUS, returnCount, returnAmount\)/);
  assert.match(router, /returnOrders: 0/);
  assert.match(router, /day\.returnOrders \+= returnCount/);
  assert.match(router, /const isBaseRevenue = baseCount > 0 && REVENUE_ORDER_STATUSES\.has\(row\.order_status\)/);
});

test('前端：状态字典包含退货退款，按状态点击退货退款走 returns=only', () => {
  assert.match(uiSrc, /RETURN_REFUND: '退货退款'/);
  assert.match(uiSrc, /if \(status === 'RETURN_REFUND'\) \{\s*returnsOnly = !returnsOnly;\s*statusFilter = '';/);
  assert.match(uiSrc, /button\.dataset\.status === 'RETURN_REFUND'/);
});

test('前端：按天表头日期首列 + 退货退款列，顺序与空态列数一致', () => {
  assert.match(html, /<th scope="col">日期<\/th>\s*<th scope="col">国家<\/th>\s*<th scope="col">币种<\/th>\s*<th scope="col">订单数<\/th>\s*<th scope="col">已付款<\/th>\s*<th scope="col">已取消<\/th>\s*<th scope="col">退货退款<\/th>\s*<th scope="col">营业额<\/th>\s*<th scope="col">量<\/th>/,
    '按天表头应为 日期 / 国家 / 币种 / 订单数 / 已付款 / 已取消 / 退货退款 / 营业额 / 量');
  assert.match(uiSrc, /colspan="9"/, '按天空态 colspan 应为 9');
});

test('前端 vm：按状态出现退货退款行，按天日期在首列且展示退货退款数量', () => {
  const { api, nodes } = loadUi();
  api.render({
    startDate: '2026-12-01', endDate: '2026-12-07',
    shops: [{ shopId: 1, currency: 'IDR', countryCode: 'ID' }],
    summary: { orders: 10, paidOrders: 6, cancelledOrders: 1, cancelRate: 10, ordersWithAmount: 10, ordersWithoutAmount: 0 },
    byCurrency: [{ currency: 'IDR', amount: 1000, amountCny: 1, orders: 10, paidOrders: 6 }],
    byStatus: [
      { status: 'COMPLETED', currency: 'IDR', orders: 6, amount: 600, amountCny: 0.6 },
      { status: 'RETURN_REFUND', currency: 'IDR', orders: 2, amount: 200, amountCny: 0.2 },
    ],
    byDay: [
      { date: '2026-12-01', currency: 'IDR', orders: 10, paidOrders: 6, cancelledOrders: 1, returnOrders: 2, gmv: 500, gmvCny: 0.5 },
    ],
    rows: [], total: 0, page: 1, pageSize: 50,
  });
  const statusHtml = nodes.get('#ordersStatusTable').innerHTML;
  assert.match(statusHtml, /data-status="RETURN_REFUND"[^>]*>退货退款</, '按状态表应有可点击的退货退款行');
  assert.match(statusHtml, /<td class="num">2<\/td>/, '退货退款行应显示 2 单');

  const dayHtml = nodes.get('#ordersDayTable').innerHTML;
  const cells = [...dayHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
  assert.equal(cells[0], '2026-12-01', '按天首列应为日期');
  assert.match(cells[1], /印度尼西亚/, '按天第二列应为国家');
  assert.equal(cells[3], '10', '订单数');
  assert.equal(cells[4], '6', '已付款');
  assert.equal(cells[5], '1', '已取消');
  assert.equal(cells[6], '2', '退货退款');
});

test('前端 vm：点按状态「退货退款」行切换 returns=only 请求', async () => {
  const { api, nodes, requests, document } = loadUi();
  const buttons = [
    Object.assign(makeNode(), { dataset: { status: 'RETURN_REFUND' } }),
    Object.assign(makeNode(), { dataset: { status: 'COMPLETED' } }),
  ];
  const host = document.querySelector('#ordersStatusTable');
  host.querySelectorAll = () => buttons;
  api.render({
    startDate: '2026-12-01', endDate: '2026-12-07',
    shops: [{ shopId: 1, currency: 'IDR', countryCode: 'ID' }],
    summary: { orders: 10, paidOrders: 6, cancelledOrders: 1 },
    byCurrency: [], byStatus: [
      { status: 'COMPLETED', currency: 'IDR', orders: 8, amount: 800, amountCny: 0.8 },
      { status: 'RETURN_REFUND', currency: 'IDR', orders: 2, amount: 200, amountCny: 0.2 },
    ],
    byDay: [], rows: [], total: 0, page: 1, pageSize: 50,
  });
  await buttons[0]._listeners.click();
  const url = requests[requests.length - 1];
  assert.match(url, /returns=only/, '点退货退款状态后明细请求应带 returns=only');
  assert.ok(!url.includes('status=RETURN_REFUND'), '不应把合成状态当 order_status 查询');
});
