'use strict';

/**
 * 订单明细弹窗「太长」的回归：首屏只铺关键信息，其余默认折叠，但信息一字不丢。
 *
 * 锁四件事：
 *   1. 订单信息首屏是字段网格（订单号 / 店铺 / 下单 / 更新 / 地区 / 付款时间），
 *      其余字段与物流轨迹收进折叠区；
 *   2. 费用拆分、其余平台费用、买家付款明细、平台结构化 JSON 默认全部收起
 *      （不再有 `<details open>` 一打开就铺满整屏）；
 *   3. 折叠区里的原始字段名、金额、运单轨迹、JSON 仍完整存在于 DOM 中；
 *   4. 空留言 / 空调整压缩成单行提示。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildOrderDetail } = require('../src/order-detail');

const root = path.join(__dirname, '..');
const uiSource = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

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
    querySelectorAll() { return []; }, disabled: false,
  };
}

const ORDER = {
  shop_id: 1520133690, order_sn: '261219COMPACT1', order_status: 'READY_TO_SHIP',
  create_time: 1797040000, update_time: 1797045000,
  currency: 'IDR', total_amount: '239800',
  raw_json: {
    currency: 'IDR', region: 'ID', cod: false,
    ship_by_date: 1797267599, days_to_ship: 2, booking_sn: 'BK20261219',
    message_to_seller: '', is_modifying: true,
  },
};

const DB_ITEMS = [{
  item_id: 1, model_id: 2, item_sku: 'SKU-1', model_sku: 'M-1',
  quantity: 1, original_price: 300, unit_price: 62.37, raw_json: {},
}];

const ESCROW = {
  order_sn: '261219COMPACT1',
  buyer_user_name: 'compact buyer',
  order_income: {
    buyer_total_amount: 239800, escrow_amount: 220000, commission_fee: 3254,
    buyer_payment_method: 'Online Banking',
    original_cost_of_goods_sold: 150000,
    shopee_shipping_rebate: 5000,
    custom_platform_fee: 7,
    custom_struct: { foo: 'bar' },
    invoice_data: { invoice_number: 'INV-COMPACT' },
    items: [{
      item_id: 1, model_id: 2, item_name: 'Netac MicroSDXC', model_sku: 'M-1',
      item_sku: 'SKU-1', quantity_purchased: 1, original_price: 300,
      selling_price: 70, discounted_price: 62.37,
    }],
  },
  buyer_payment_info: { buyer_payment_methods_list: ['QRIS', 'Credit Card'] },
};

const DETAIL = {
  payment_method: 'Credit Card',
  pay_time: 1797050000, pickup_done_time: 1797060000,
  fulfillment_flag: 'fulfill_by_shopee',
  estimated_shipping_fee: 0, actual_shipping_fee: 12000,
  actual_shipping_fee_confirmed: true,
  goods_to_declare: { description_of_goods: 'Memory Card' },
  split_up: false, dropshipper: 'DS-001', buyer_user_id: 88990011,
  buyer_username: 'compact buyer', note: '请加固包装',
  cancel_reason: '', cancel_by: '', buyer_cancel_reason: '',
  shipping_carrier: 'SPX',
  package_list: [{
    shipping_carrier: 'SPX', service_code: 'SPX-ID', tracking_number: 'SPX123456',
    ship_out_date: '2026-12-13', arrive_by_date: '2026-12-18',
    package_status: 'LOGISTICS_REQUEST_CREATED', package_number: 'PKG-9',
    logistics_info: [{
      shipping_status: 'ORDER_CREATED', logistics_description: '已下单',
      update_time: 1797061000, operator_name: 'SPX-ID',
    }],
  }],
};

function buildDetail(overrides = {}) {
  return buildOrderDetail({
    order: { ...ORDER, ...(overrides.order || {}) },
    dbItems: DB_ITEMS,
    escrow: overrides.escrow === undefined ? ESCROW : overrides.escrow,
    detail: overrides.detail === undefined ? DETAIL : overrides.detail,
    fetchedAt: '2026-12-19T01:30:00.000Z',
  });
}

async function renderDetail(detail) {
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
  const sandbox = {
    window, document, console, URLSearchParams,
    fetch: async () => ({ ok: true, status: 200, json: async () => detail }),
  };
  vm.createContext(sandbox);
  vm.runInContext(uiSource, sandbox, { filename: 'shop-orders-ui-v1.js' });
  await window.ShopeeOrders.openOrderDetail(1520133690, ORDER.order_sn, 'Netac Indonesia Official');
  return nodes['#orderDetailBody'].innerHTML;
}

test('订单信息首屏是字段网格，次要字段与物流轨迹收进折叠区', async () => {
  const html = await renderDetail(buildDetail());
  assert.match(html, /order-detail-facts-grid/);
  for (const label of ['订单号', '店铺', '下单时间', '更新时间', '地区', '付款时间']) {
    assert.match(html, new RegExp(`order-detail-fact-label">${label}<`), `首屏字段网格缺 ${label}`);
  }
  assert.match(html, /261219COMPACT1/, '订单号要显示在摘要网格里');
  assert.match(html, /Netac Indonesia Official/, '店铺名要显示在摘要网格里');
  assert.match(html, /<details class="order-detail-more order-detail-info-more">/);
  assert.match(html, /<details class="order-detail-more order-detail-logistics-fold">/);
  assert.match(html, /更多订单字段/, '次要订单字段要有折叠摘要');
  assert.match(html, /物流信息<span class="order-detail-more-meta">SPX · 1 个包裹/, '物流摘要要露出承运商与包裹数');
});

test('费用、买家付款与平台 JSON 默认全部收起，不再一打开就铺满屏幕', async () => {
  const html = await renderDetail(buildDetail());
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/, '任何区块都不应默认展开');
  assert.match(html, /<details class="order-detail-more order-detail-fee-fold">/);
  assert.match(html, /<details class="order-detail-more order-detail-fee-extra">/);
  assert.match(html, /<details class="order-detail-more order-detail-buyer-fold">/);
  assert.match(html, /<details class="order-detail-more order-detail-json-fold">/);
  assert.match(html, /费用拆分（平台原始字段）/, '费用拆分的标题保留在折叠摘要');
  assert.match(html, /预计订单收入/, '预计订单收入要在折叠摘要上可见');
  assert.match(html, /买家付款明细/, '买家付款折叠摘要');
  assert.match(html, /其余平台费用字段（\d+ 项/, '其余费用字段摘要保留项数');
});

test('折叠区里的原始字段名、金额、物流轨迹与 JSON 仍然完整', async () => {
  const html = await renderDetail(buildDetail());
  for (const text of [
    '收货地址', '未采集 —— 系统不采集买家个人地址',
    '预约单号', 'BK20261219', '出货时限', '备货 2 天',
    '包裹号 PKG-9', '运单号 SPX123456', 'operator_name=SPX-ID',
    'commission_fee', '平台佣金',
    'custom_platform_fee', 'original_cost_of_goods_sold',
    '买家付款合计',
    'invoice_data', 'INV-COMPACT', 'custom_struct', '&quot;foo&quot;: &quot;bar&quot;',
    '请加固包装',
  ]) {
    assert.ok(html.includes(text), `弹窗缺内容：${text}`);
  }
});

test('无留言 / 无调整记录时压缩成单行，不占整张大卡片', async () => {
  const detail = buildDetail({
    order: { ...ORDER, raw_json: { ...ORDER.raw_json, message_to_seller: '' } },
    detail: { ...DETAIL, note: '' },
  });
  const html = await renderDetail(detail);
  assert.match(html, /order-detail-inline-card/, '空留言要压成单行');
  assert.match(html, /买家没有留言/);
  assert.match(html, /平台订单详情接口返回空值/);
  assert.match(html, /order-detail-empty-card/, '空调整记录要压成紧凑卡片');
  assert.match(html, /平台没有返回调整记录。/);
});

test('买家留言明确区分「平台返回空值」与「平台未同步字段」', async () => {
  const detail = buildDetail();
  assert.equal(detail.buyerNoteStatus, 'provided');
  assert.equal(detail.buyerNoteSource, 'detail');

  const emptyDetail = buildDetail({
    detail: { ...DETAIL, note: '' },
    order: { ...ORDER, raw_json: { ...ORDER.raw_json, message_to_seller: '' } },
  });
  assert.equal(emptyDetail.buyerNoteStatus, 'empty');
  assert.equal(emptyDetail.buyerNoteSource, 'detail');
  const emptyHtml = await renderDetail(emptyDetail);
  assert.match(emptyHtml, /买家没有留言/);
  assert.match(emptyHtml, /平台订单详情接口返回空值/);
  assert.doesNotMatch(emptyHtml, /无法确认是否留言/);

  const noNoteDetail = { ...DETAIL };
  delete noNoteDetail.note;
  const noListNoteRaw = { ...ORDER.raw_json };
  delete noListNoteRaw.message_to_seller;
  const missingDetail = buildDetail({ detail: noNoteDetail, order: { ...ORDER, raw_json: noListNoteRaw } });
  assert.equal(missingDetail.buyerNoteStatus, 'missing');
  assert.equal(missingDetail.buyerNoteSource, 'detail-fields-missing');
  const missingHtml = await renderDetail(missingDetail);
  assert.match(missingHtml, /平台已返回订单详情，但未返回留言字段/);
  assert.match(missingHtml, /无法确认是否留言/);

  const noApiDetail = buildDetail({ detail: null, order: { ...ORDER, raw_json: noListNoteRaw } });
  assert.equal(noApiDetail.buyerNoteStatus, 'missing');
  assert.equal(noApiDetail.buyerNoteSource, 'detail-unavailable');
  const noApiHtml = await renderDetail(noApiDetail);
  assert.match(noApiHtml, /平台未返回订单详情，也没有订单列表留言存档/);
  assert.match(noApiHtml, /无法确认是否留言/);
});

test('精简布局样式存在', () => {
  assert.match(css, /\.order-detail-facts-grid\{display:grid/);
  assert.match(css, /\.order-detail-fact-label\{/);
  assert.match(css, /\.order-detail-more>summary\{display:flex;align-items:center/);
  assert.match(css, /\.order-detail-more>summary:hover\{/);
  assert.match(css, /\.order-detail-more>summary::before\{content:"▸"/);
  assert.match(css, /\.order-detail-more\[open\]>summary::before\{content:"▾"/);
  assert.match(css, /\.order-detail-more>summary::after\{content:"展开"/);
  assert.match(css, /\.order-detail-more\[open\]>summary::after\{content:"收起"/);
  assert.match(css, /\.order-detail-more-meta\{/);
  assert.match(css, /\.order-detail-inline-card\{display:flex/);
  assert.match(css, /\.order-detail-inline-meta\{/);
});
