'use strict';

/**
 * 订单明细「搬运层」的契约。
 *
 * ★ 最重要的是最后一组断言：这一层不许算数。
 *   平台给了 0 就是 0，没给就是「—」，
 *   绝不能出现一个由别的字段推出来的"费用"。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  classifyValue,
  buildFeeGroups,
  buildItemRows,
  buildOrderDetail,
} = require('../src/order-detail');

// 取自生产真实返回的字段片段（数值照抄），不是编造的样例形状。
const INCOME = {
  buyer_total_amount: 159.29,
  escrow_amount: 120.6,
  escrow_amount_after_adjustment: 120.6,
  commission_fee: 32.15,
  service_fee: 0,
  seller_transaction_fee: 7.08,
  order_ams_commission_fee: 5.3,
  buyer_payment_method: 'Online Banking',
  estimated_shipping_fee: 25.5,
  actual_shipping_fee: 25.5,
  items: [{
    item_id: 50157527763, model_id: 297471650712,
    item_name: 'Redragon M612 Predator RGB Gaming Mouse',
    model_name: 'M612-RGB(Wired)', model_sku: 'RDM612RGB',
    quantity_purchased: 1, original_price: 300, selling_price: 63,
    discounted_price: 62.37, updated_discounted_price: 62.37,
    seller_discount: 237.63, shopee_discount: 0,
    discount_from_voucher_seller: 3.36, discount_from_voucher_shopee: 9.44,
    ams_commission_fee: 1.61, activity_type: 'bundle_deal',
  }],
  some_platform_field_not_in_our_groups: 1.23,
};
const BUYER_INFO = {
  buyer_total_amount: 159.29,
  buyer_paid_shipping_fee: 11.5,
  is_paid_by_credit_card: false,
};

test('classifyValue：0 是真值，缺失是「—」，文本不被当成金额', () => {
  assert.deepEqual(classifyValue(0, 'service_fee'), { kind: 'money', value: 0 });
  assert.deepEqual(classifyValue(null, 'commission_fee'), { kind: 'missing', value: null });
  assert.deepEqual(classifyValue('', 'x'), { kind: 'missing', value: null });
  assert.deepEqual(classifyValue('12.5', 'x'), { kind: 'money', value: 12.5 });
  assert.deepEqual(classifyValue('Online Banking', 'buyer_payment_method'),
    { kind: 'text', value: 'Online Banking' });
  assert.deepEqual(classifyValue('N/A', 'instalment_plan'), { kind: 'text', value: 'N/A' });
  assert.deepEqual(classifyValue('123456', 'tax_registration_code'),
    { kind: 'text', value: '123456' }, '编号类字段即使长得像数字也按文本展示');
});

test('分组：0 值照样列出、空字段不列出、结构化字段不进金额表', () => {
  const groups = buildFeeGroups(INCOME, BUYER_INFO);
  const flat = groups.flatMap(group => group.rows);
  const byKey = Object.fromEntries(flat.map(row => [row.key, row]));

  assert.ok(byKey.service_fee, '平台明确给了 0，不能因为值是 0 就把它藏了');
  assert.equal(byKey.service_fee.value, 0);
  assert.equal(byKey.commission_fee.value, 32.15);
  assert.equal(byKey.commission_fee.label, '平台佣金');
  assert.equal(byKey.buyer_payment_method.kind, 'text');
  assert.ok(!byKey.items, 'items 是数组，不能塞进金额表');
  assert.ok(!byKey.voucher_from_seller, '平台没给的字段不补一行');
});

test('分组：没翻译的字段也不丢，买家支付明细单独成组', () => {
  const groups = buildFeeGroups(INCOME, BUYER_INFO);
  const others = groups.find(group => group.key === 'others');
  const buyer = groups.find(group => group.key === 'buyer');
  assert.ok(others, '未登记字段要进「其他平台字段」');
  assert.ok(others.rows.some(row => row.key === 'some_platform_field_not_in_our_groups'));
  assert.equal(others.rows.find(row => row.key === 'some_platform_field_not_in_our_groups').label,
    'some_platform_field_not_in_our_groups', '没把握的字段保留英文原名，不编中文名');
  assert.ok(buyer, 'buyer_payment_info 要单独成组');
  assert.ok(buyer.rows.some(row => row.key === 'buyer_paid_shipping_fee'));
});

test('商品行：按 item_id+model_id 对齐两边 API 数据，不对上就各自留一行', () => {
  const dbItems = [{
    item_id: 50157527763, model_id: 297471650712,
    item_sku: 'M612RGB/RGB PRO', model_sku: 'RDM612RGB',
    quantity: 1, original_price: 300, unit_price: 62.37,
    promotion_type: 'bundle_deal', raw_json: { item_name: '库里的商品名' },
  }];
  const rows = buildItemRows(dbItems, INCOME.items);
  assert.equal(rows.length, 1, '同一件商品不能变成两行');
  assert.equal(rows[0].hasIncome, true);
  assert.equal(rows[0].amsCommission, 1.61, '商品级 AMS 佣金来自结算接口');
  assert.equal(rows[0].voucherShopee, 9.44);
  assert.equal(rows[0].quantity, 1);

  const unmatched = buildItemRows(dbItems, [{
    item_id: 999, model_id: 1, item_name: '结算接口多出来的商品', quantity_purchased: 2,
  }]);
  assert.equal(unmatched.length, 2, '对不上时不硬凑，两边各留一行');
  assert.equal(unmatched[0].hasIncome, false);
  assert.equal(unmatched[0].amsCommission, null, '没有结算数据就不能凭空给佣金');
  assert.equal(unmatched[1].hasIncome, true);
});

test('抓到费用时：只搬运原始字段，结果里每个金额都能在平台返回里找到', () => {
  const detail = buildOrderDetail({
    order: {
      shop_id: '1326456001', order_sn: '2612054FJWPX1S', order_status: 'COMPLETED',
      create_time: 1764900000, update_time: 1764900000,
      currency: 'MYR', total_amount: '159.290000',
      raw_json: { currency: 'MYR', region: 'MY', cod: false },
    },
    dbItems: [],
    escrow: { order_income: INCOME, buyer_payment_info: BUYER_INFO, buyer_user_name: 'buyer01' },
    detail: { payment_method: 'Online Banking' },
    fetchedAt: '2026-12-07T01:30:00.000Z',
  });

  assert.equal(detail.feeStatus.ok, true);
  assert.equal(detail.feeStatus.source, '/api/v2/payment/get_escrow_detail');
  assert.equal(detail.currency, 'MYR');
  assert.equal(detail.totalAmount, 159.29);
  assert.ok(detail.feeGroups.length > 0);

  // ★ 真实性：结果里出现的每一个金额，必须能在平台的原始返回里逐字找到，
  //   不允许出现任何"算出来"的新数字。
  const originalValues = [
    ...Object.values(INCOME).filter(value => typeof value === 'number'),
    ...Object.values(BUYER_INFO).filter(value => typeof value === 'number'),
  ];
  const shown = detail.feeGroups.flatMap(group => group.rows)
    .filter(row => row.kind === 'money')
    .map(row => row.value);
  assert.ok(shown.length >= 5);
  for (const value of shown) {
    assert.ok(originalValues.includes(value), `出现了平台没给的金额 ${value}`);
  }
  const serialized = JSON.stringify(detail);
  for (const forbidden of ['netProfit', 'estimatedCommission', 'calculatedFee', 'derived']) {
    assert.ok(!serialized.includes(forbidden), `结果里出现了派生字段 ${forbidden}`);
  }
});

test('抓不到费用时：费用区为空并写明原因，商品明细仍是已同步的真值', () => {
  const dbItems = [{
    item_id: 1, model_id: 2, item_sku: 'SKU-1', model_sku: 'M-1',
    quantity: 3, original_price: 100, unit_price: 80, raw_json: {},
  }];
  const detail = buildOrderDetail({
    order: {
      shop_id: '1520133690', order_sn: '2612077X6S57YQ', order_status: 'READY_TO_SHIP',
      create_time: 1764977700, update_time: 1764977700,
      currency: 'IDR', total_amount: '283535',
      raw_json: { currency: 'IDR', region: 'ID' },
    },
    dbItems,
    escrow: null,
    detail: null,
    fetchedAt: '2026-12-07T01:36:00.000Z',
    feeReason: 'ERP 令牌不可用或已过期',
  });

  assert.equal(detail.feeStatus.ok, false);
  assert.equal(detail.feeStatus.reason, 'ERP 令牌不可用或已过期');
  assert.deepEqual(detail.feeGroups, [], '抓不到就一行费用都不给，不能用订单总额倒推');
  assert.equal(detail.items.length, 1);
  assert.equal(detail.items[0].quantity, 3);
  assert.equal(detail.items[0].discountedPrice, 80, '库里已同步的折后单价照常展示');
  assert.equal(detail.items[0].amsCommission, null);
  assert.equal(detail.totalAmount, 283535, '订单总额是平台早已给过的真值，可以展示');
});
