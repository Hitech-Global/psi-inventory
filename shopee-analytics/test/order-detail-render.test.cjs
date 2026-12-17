'use strict';

/**
 * 把真实的 shop-orders-ui-v1.js 放进沙箱跑一遍。
 *
 * 锁三件事：
 *   1. 订单号变成能点的按钮（原来只是一段纯文本）；
 *   2. 弹窗把平台原始费用字段连同英文 key 一起摆出来；
 *   3. 抓不到费用时只写原因，页面上不出现任何凑出来的金额。
 * 第 3 条是数据真实性铁律在前端的落点。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildOrderDetail } = require('../src/order-detail');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');

function makeNode() {
  const classes = new Set(['hidden']);
  return {
    innerHTML: '', textContent: '', className: '', dataset: {}, style: {},
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value),
    },
    addEventListener() {}, appendChild() {}, remove() {}, click() {},
    closest() { return null; }, setAttribute() {}, removeAttribute() {},
    querySelectorAll() { return []; },
    disabled: false,
  };
}

function createSandbox(fetchImpl) {
  const nodes = {};
  const document = {
    querySelector(selector) {
      if (!nodes[selector]) nodes[selector] = makeNode();
      return nodes[selector];
    },
    addEventListener() {}, createElement() { return makeNode(); }, body: makeNode(),
  };
  const window = { addEventListener() {} };
  window.window = window;
  const sandbox = { window, document, console, URLSearchParams, fetch: fetchImpl };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'shop-orders-ui-v1.js' });
  assert.ok(window.ShopeeOrders, 'ShopeeOrders 没有暴露出来');
  return { nodes, api: window.ShopeeOrders };
}

const ORDER = {
  shop_id: '1520133690', order_sn: '2612077X6S57YQ', order_status: 'READY_TO_SHIP',
  create_time: 1764977700, update_time: 1764977700,
  currency: 'IDR', total_amount: '283535',
  raw_json: { currency: 'IDR', region: 'ID', cod: false },
};
const DB_ITEMS = [{
  item_id: 1, model_id: 2, item_sku: 'SKU-1', model_sku: 'M-1',
  quantity: 1, original_price: 300, unit_price: 62.37, raw_json: {},
}];
const INCOME = {
  buyer_total_amount: 283535,
  escrow_amount: 270000,
  commission_fee: 32.15,
  service_fee: 0,
  seller_transaction_fee: 7.08,
  order_ams_commission_fee: 5.3,
  buyer_payment_method: 'Online Banking',
  items: [{
    item_id: 1, model_id: 2, item_name: 'Redragon M612', model_sku: 'M-1',
    quantity_purchased: 1, original_price: 300, selling_price: 63,
    discounted_price: 62.37, ams_commission_fee: 1.61,
  }],
};

function okResponse(data) {
  return { ok: true, status: 200, json: async () => data };
}

function detailWithFees() {
  return buildOrderDetail({
    order: ORDER, dbItems: DB_ITEMS,
    escrow: { order_income: INCOME, buyer_payment_info: { buyer_paid_shipping_fee: 11.5 } },
    detail: { payment_method: 'Online Banking' },
    fetchedAt: '2026-12-07T01:36:00.000Z',
  });
}

function detailWithoutFees() {
  return buildOrderDetail({
    order: ORDER, dbItems: DB_ITEMS,
    escrow: null, detail: null,
    fetchedAt: '2026-12-07T01:36:00.000Z',
    feeReason: 'ERP 令牌不可用或已过期（token expired）',
  });
}

test('订单列表里订单号是可点击按钮，带 shop_id 与 order_sn', () => {
  const { nodes, api } = createSandbox(async () => okResponse({}));
  api.render({
    startDate: '2026-12-01', endDate: '2026-12-07',
    rows: [{ orderSn: '2612077X6S57YQ', shopId: 1520133690, shopName: 'Redragon Indonesia OS',
      orderStatus: 'READY_TO_SHIP', createdAt: '2026-12-06T23:15:00Z', totalAmount: 283535,
      currency: 'IDR', itemCount: 1 }],
    total: 1, page: 1, pageSize: 50, shops: [{ shopId: 1520133690 }],
  });
  const html = nodes['#ordersListTable'].innerHTML;
  assert.match(html, /<button[^>]*class="orders-detail-link"/);
  assert.match(html, /data-order-sn="2612077X6S57YQ"/);
  assert.match(html, /data-shop-id="1520133690"/);
  assert.doesNotMatch(html, /<td class="mono">2612077X6S57YQ<\/td>/, '订单号不能还是纯文本');
});

test('点到订单号后弹窗展示真实费用字段，含平台原始 key 与来源说明', async () => {
  const { nodes, api } = createSandbox(async () => okResponse(detailWithFees()));
  await api.openOrderDetail(1520133690, '2612077X6S57YQ', 'Redragon Indonesia OS');
  const html = nodes['#orderDetailBody'].innerHTML;
  const modal = nodes['#orderDetailModal'];

  assert.equal(modal.classList.contains('hidden'), false, '弹窗要打开');
  assert.match(html, /平台佣金/);
  assert.match(html, /commission_fee/, '要保留平台原始字段名，便于核对');
  assert.match(html, /AMS 联盟佣金/);
  assert.match(html, /32\.15 IDR/, '金额照抄平台返回值');
  assert.match(html, /商品明细/);
  assert.match(html, /费用拆分（平台原始字段）/);
  assert.match(html, /系统未做估算、未用费率反推/);
  assert.match(html, /0 IDR/, '平台给的 0 要显示 0，不能显示「—」');
  assert.match(nodes['#orderDetailSource'].textContent, /get_escrow_detail/);
  assert.match(nodes['#orderDetailSource'].textContent, /实时抓取/);
});

test('费用没抓到时：写明原因，且不出现任何费用金额', async () => {
  const { nodes, api } = createSandbox(async () => okResponse(detailWithoutFees()));
  await api.openOrderDetail(1520133690, '2612077X6S57YQ', 'Redragon Indonesia OS');
  const html = nodes['#orderDetailBody'].innerHTML;

  assert.match(html, /费用明细未同步/);
  assert.match(html, /ERP 令牌不可用或已过期/);
  assert.match(html, /不显示任何估算、费率反推/);
  assert.doesNotMatch(html, /费用拆分（平台原始字段）/, '不能渲染一个空的费用表让人以为是 0');
  assert.doesNotMatch(html, /32\.15/, '不能出现平台本次没给的费用金额');
  assert.doesNotMatch(html, /270000/, '不能拿别的数当结算金额');
  assert.match(html, /商品明细/, '已同步的商品真值照常展示');
});

test('接口非 200 时不展示任何数据，只说明取数失败', async () => {
  const { nodes, api } = createSandbox(async () => ({ ok: false, status: 503 }));
  await api.openOrderDetail(1520133690, '2612077X6S57YQ', 'Shop');
  const html = nodes['#orderDetailBody'].innerHTML;
  assert.match(html, /订单明细未取到/);
  assert.match(html, /HTTP 503/);
  assert.doesNotMatch(html, /费用拆分/);
});

test('关闭弹窗会重新加上 hidden', async () => {
  const { nodes, api } = createSandbox(async () => okResponse(detailWithFees()));
  await api.openOrderDetail(1520133690, '2612077X6S57YQ', 'Shop');
  const modal = nodes['#orderDetailModal'];
  assert.equal(modal.classList.contains('hidden'), false, '先确认是打开的');
  api.closeOrderDetail();
  assert.equal(modal.classList.contains('hidden'), true);
});
