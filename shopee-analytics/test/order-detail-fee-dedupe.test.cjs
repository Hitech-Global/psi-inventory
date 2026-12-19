'use strict';

/**
 * 回归测试：订单明细「费用与付款」板块不再重复列同一平台字段（2026-12-19）。
 *
 * 问题：
 *   · 费用拆分与买家付款明细原来各自列一遍，7 个 key 重复
 *     （order_discounted_price / buyer_paid_shipping_fee / voucher_from_seller /
 *      voucher_from_shopee / seller_discount / buyer_transaction_fee /
 *      credit_card_transaction_fee）；
 *   · 订单调整的 total_adjustment_amount / seller_return_refund /
 *     drc_adjustable_refund 又出现在「其余平台费用字段」；
 *   · 支付方式与 buyer_payment_method 重复；
 *   · 后端分组里 fbs_fee、buyer_paid_shipping_fee 跨组重复。
 *
 * 约束：每个平台原始 key 在费用板块只出现一次；字段不丢；支付方式值不同时保留两处来源。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildOrderDetail, buildFeeGroups } = require('../src/order-detail');

const root = path.join(__dirname, '..');
const uiSource = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');

function makeNode() {
  const classes = new Set(['hidden']);
  return {
    innerHTML: '', textContent: '', className: '', dataset: {}, style: {}, hidden: false,
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value),
    },
    addEventListener() {}, appendChild() {}, remove() {}, click() {}, focus() {},
    closest() { return null; }, setAttribute() {}, removeAttribute() {},
    querySelectorAll() { return []; }, disabled: false,
  };
}

const ORDER = {
  shop_id: 1520133690, order_sn: '261219DEDUPE1', order_status: 'READY_TO_SHIP',
  create_time: 1797040000, update_time: 1797045000,
  currency: 'IDR', total_amount: '239800',
  raw_json: { currency: 'IDR', region: 'ID', cod: false },
};

// 尽量把「以前会重复」的字段全塞进来：
// 商品金额/折扣/券、运费、平台费用、买家手续费、调整字段、跨组重复字段、支付方式。
const INCOME = {
  order_original_price: 300,
  order_selling_price: 70,
  order_discounted_price: 62.37,
  seller_discount: 7.63,
  order_seller_discount: 1.2,
  shopee_discount: 0,
  voucher_from_seller: 3,
  voucher_from_shopee: 4,
  voucher_from_external_party: 1,
  buyer_paid_shipping_fee: 11.5,
  estimated_shipping_fee: 12,
  actual_shipping_fee: 12,
  commission_fee: 3.5,
  service_fee: 0.5,
  seller_transaction_fee: 0.8,
  buyer_transaction_fee: 0.4,
  credit_card_transaction_fee: 0.3,
  seller_order_processing_fee: 1.2,
  order_ams_commission_fee: 0.6,
  final_product_protection: 0.2,
  escrow_tax: 0.1,
  cross_border_tax: 0.1,
  buyer_service_fee: 0.25,
  payment_promotion: 0.5,
  credit_card_promotion: 0.5,
  pix_discount: 0.2,
  coins: 0.7,
  buyer_total_amount: 200,
  escrow_amount: 150,
  escrow_amount_after_adjustment: 150,
  buyer_payment_method: 'Online Banking',
  total_adjustment_amount: -72.91,
  seller_return_refund: -72.91,
  drc_adjustable_refund: 0,
  fbs_fee: 1.5,
  custom_platform_fee: 7,
  items: [],
};

const ESCROW = {
  order_sn: ORDER.order_sn,
  buyer_user_name: 'dedupe buyer',
  order_income: INCOME,
  buyer_payment_info: {
    buyer_payment_methods_list: ['QRIS', 'Credit Card'],
    buyer_paid_shipping_fee: 11.5,
    buyer_instant_fee: 10,
  },
  order_adjustment: [{
    date: 1795587604, amount: -72.91, currency: 'MYR',
    adjustment_reason: 'Refund Amount',
  }],
};

function renderFeesPane({ paymentMethod }) {
  const detail = buildOrderDetail({
    order: ORDER, dbItems: [],
    escrow: ESCROW,
    detail: { payment_method: paymentMethod, package_list: [] },
    fetchedAt: '2026-12-19T01:30:00.000Z',
  });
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
  return window.ShopeeOrders.openOrderDetail(1520133690, ORDER.order_sn, 'Dedupe Shop').then(() => {
    const html = nodes['#orderDetailBody'].innerHTML;
    const start = html.indexOf('data-od-section="fees"');
    assert.ok(start !== -1, '找不到费用与付款板块');
    const end = html.indexOf('data-od-section="raw"', start);
    const pane = end === -1 ? html.slice(start) : html.slice(start, end);
    return { html, pane, detail };
  });
}

test('后端 buildFeeGroups：同一平台 key 跨分组只保留一行（保留更靠后的来源）', () => {
  const groups = buildFeeGroups(
    { buyer_total_amount: 1000, buyer_paid_shipping_fee: 100, fbs_fee: 5, total_adjustment_amount: -50, commission_fee: 20 },
    { buyer_paid_shipping_fee: 120, buyer_instant_fee: 10, buyer_payment_methods_list: ['QRIS'] },
  );
  const flat = groups.flatMap(group => group.rows);
  const counts = {};
  for (const row of flat) counts[row.key] = (counts[row.key] || 0) + 1;
  for (const [key, count] of Object.entries(counts)) {
    assert.equal(count, 1, `${key} 不应跨分组重复出现（实际 ${count} 次）`);
  }
  const shipping = flat.find(row => row.key === 'buyer_paid_shipping_fee');
  assert.equal(shipping.value, 120, '同 key 取更靠后的买家支付来源值');
  const buyerGroup = groups.find(group => group.key === 'buyer');
  assert.ok(buyerGroup, '买家支付明细分组保留');
  assert.ok(buyerGroup.rows.some(row => row.key === 'buyer_instant_fee'), '买家独有字段不丢');
});

test('费用与付款板块：每个平台原始 key 只出现一次，不重复也不丢字段', async () => {
  const { pane, detail } = await renderFeesPane({ paymentMethod: 'Online Banking' });
  const feeKeys = [...pane.matchAll(/<span class="order-fee-key">([^<]+)<\/span>/g)].map(m => m[1]);
  const counts = {};
  for (const key of feeKeys) counts[key] = (counts[key] || 0) + 1;

  // 原本跨板块重复的 key：现在各只出现一次。
  for (const key of [
    'order_discounted_price', 'buyer_paid_shipping_fee', 'voucher_from_seller',
    'voucher_from_shopee', 'seller_discount', 'buyer_transaction_fee',
    'credit_card_transaction_fee', 'total_adjustment_amount', 'seller_return_refund',
    'drc_adjustable_refund', 'fbs_fee', 'buyer_payment_method',
  ]) {
    assert.equal(counts[key], 1, `${key} 在费用板块应只出现 1 次（实际 ${counts[key] || 0}）`);
  }
  // 任何带 key 的行都不重复（order_adjustment 只有一条调整记录）。
  for (const [key, count] of Object.entries(counts)) {
    assert.equal(count, 1, `费用板块字段 ${key} 重复出现 ${count} 次`);
  }

  // feeGroups 里的每个非摘要字段都能在板块里找到且唯一。
  const flatKeys = new Set((detail.feeGroups || []).flatMap(group => group.rows.map(row => row.key)));
  for (const key of flatKeys) {
    if (key === 'escrow_amount' || key === 'escrow_amount_after_adjustment' || key === 'buyer_total_amount') continue;
    assert.equal(counts[key], 1, `平台字段 ${key} 应展示且只展示一次（实际 ${counts[key] || 0}）`);
  }
  // 摘要字段仍在：预计订单收入 / 买家付款合计。
  assert.match(pane, /预计订单收入/);
  assert.match(pane, /买家付款合计/);
  // 支付方式同值只显示一次。
  assert.equal(pane.split('Online Banking').length - 1, 1, '支付方式同值不应显示两次');
  // 原始 key 不因去重丢失。
  for (const key of ['order_original_price', 'commission_fee', 'custom_platform_fee', 'buyer_instant_fee']) {
    assert.ok(counts[key] >= 1, `字段 ${key} 不应被去重误删`);
  }
});

test('支付方式两个来源值不同时两处都保留，key 仍只出现一次', async () => {
  const { pane } = await renderFeesPane({ paymentMethod: 'Credit Card' });
  assert.equal(pane.split('Credit Card').length - 1 >= 1, true, '订单详情支付方式要显示');
  assert.equal(pane.split('Online Banking').length - 1, 1, '结算支付方式 buyer_payment_method 值不同要保留');
  const keyCount = (pane.match(/<span class="order-fee-key">buyer_payment_method<\/span>/g) || []).length;
  assert.equal(keyCount, 1, 'buyer_payment_method key 只出现一次');
});
