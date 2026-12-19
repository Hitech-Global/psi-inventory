'use strict';

/**
 * 订单明细「接口能拿到的字段全部展示」回归测试。
 *
 * 覆盖四类以前没显示的数据：
 *   1. 订单列表存档里已有：message_to_seller、ship_by_date/days_to_ship、
 *      return_request_due_date、booking_sn、平台标记；
 *   2. 订单详情可选字段：actual_shipping_fee_confirmed、goods_to_declare、
 *      split_up、dropshipper、buyer_user_id；
 *   3. 结算明细结构化字段：return_order_sn_list、buyer_payment_methods_list、
 *      seller_voucher_code 数组、order_adjustment、tenure_info_list、未知结构；
 *   4. 商品级：已退/退货申请/取消件数、重量、逐项附加费用、促销活动、其他原始字段；
 *      以及物流包裹/轨迹的额外标量字段。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildOrderDetail, buildItemRows } = require('../src/order-detail');
const { attachDetailCny } = require('../src/exchange-rate-service');
const { DETAIL_FIELDS } = require('../src/order-detail-service');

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
    querySelectorAll() { return []; }, disabled: false,
  };
}

function createSandbox() {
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
  const sandbox = { window, document, console, URLSearchParams, fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }) };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'shop-orders-ui-v1.js' });
  return { nodes, api: window.ShopeeOrders };
}

const ORDER = {
  shop_id: 1520133690, order_sn: '261212NY113753', order_status: 'READY_TO_SHIP',
  create_time: 1797040000, update_time: 1797045000,
  currency: 'IDR', total_amount: '239800',
  raw_json: {
    currency: 'IDR', region: 'ID', cod: false, reverse_shipping_fee: 12000,
    message_to_seller: '请加固包装，谢谢',
    ship_by_date: 1797267599, days_to_ship: 2,
    return_request_due_date: 1797800000, booking_sn: 'BK20261219',
    is_modifying: true, can_full_cancel_order: true, can_partial_cancel_order: true,
    item_replacement_enabled: true, hot_listing_order: true, advance_package: true,
  },
};

const DB_ITEMS = [{
  item_id: 1, model_id: 2, item_sku: 'SKU-1', model_sku: 'M-1',
  quantity: 1, original_price: 300, unit_price: 62.37,
  raw_json: {
    returned_qty: 1, return_requested_qty: 2, cancelled_qty: 3, weight: 0.35,
    promotion_list: [{ promotion_id: 11, promotion_type: 'flash_sale' }],
    image_info: { image_url: 'https://cf.shopee.co.id/file/abc_tn' },
    product_location_id: 'LOC-9',
    active_qty: 5,
  },
}];

const ESCROW = {
  order_sn: '261212NY113753',
  buyer_user_name: 'kurniacent ertech',
  return_order_sn_list: ['R26001', 'R26002'],
  order_income: {
    buyer_total_amount: 239800, escrow_amount: 220000, commission_fee: 3254,
    buyer_payment_method: 'Online Banking',
    seller_voucher_code: ['REDR111', 'REDR555'],
    order_adjustment: [{
      date: 1795587604, amount: -72.91, currency: 'MYR',
      adjustment_reason: 'Refund Amount - Return Refund After Order Completed',
    }],
    tenure_info_list: [{ instalment_plan: '3x' }],
    custom_struct: { foo: 'bar' },
    items: [{
      item_id: 1, model_id: 2, item_name: 'Netac MicroSDXC', model_sku: 'M-1',
      item_sku: 'SKU-1', quantity_purchased: 1, original_price: 300,
      selling_price: 70, discounted_price: 62.37, updated_discounted_price: 62.37,
      ams_commission_fee: 1.61, seller_order_processing_fee: 1250,
      discount_from_coin: 100, bcrs_deposit: 0, buyer_paid_extended_warranty: 0,
      installation_fee_paid_by_buyer: 0,
      promotion_list: [{ promotion_id: 88, promotion_type: 'seller_discount' }],
      activity_id: 77, is_b2c_shop_item: false,
    }],
  },
  buyer_payment_info: {
    buyer_payment_methods_list: ['QRIS', 'Credit Card'],
    buyer_instant_fee: 10,
    buyer_paid_shipping_fee: 0,
  },
};

const DETAIL = {
  payment_method: 'Credit Card',
  pay_time: 1797050000, pickup_done_time: 1797060000,
  fulfillment_flag: 'fulfill_by_shopee',
  estimated_shipping_fee: 0, actual_shipping_fee: 12000,
  actual_shipping_fee_confirmed: true,
  goods_to_declare: { description_of_goods: 'Memory Card', declared_value: 12 },
  split_up: false, dropshipper: 'DS-001', buyer_user_id: 88990011,
  buyer_username: 'kurniacent ertech', note: '', note_update_time: 1797050100,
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

function buildDetail() {
  return buildOrderDetail({
    order: ORDER, dbItems: DB_ITEMS, escrow: ESCROW, detail: DETAIL,
    fetchedAt: '2026-12-19T01:30:00.000Z',
  });
}

test('★ 详情接口请求了新的业务可选字段，仍不请求个人 / 支付敏感字段', () => {
  for (const field of ['actual_shipping_fee_confirmed', 'goods_to_declare', 'split_up', 'dropshipper', 'buyer_user_id']) {
    assert.ok(DETAIL_FIELDS.includes(field), `DETAIL_FIELDS 缺 ${field}`);
  }
  for (const field of ['recipient_address', 'credit_card_number', 'dropshipper_phone', 'buyer_cpf_id']) {
    assert.ok(!DETAIL_FIELDS.includes(field), `DETAIL_FIELDS 不应包含敏感字段 ${field}`);
  }
});

test('★ buildOrderDetail 返回全部新字段（含留言兜底与结构化字段）', () => {
  const detail = buildDetail();
  // 订单列表存档字段
  assert.equal(detail.messageToSeller, '请加固包装，谢谢');
  assert.equal(detail.buyerNote, '请加固包装，谢谢', 'note 为空时要用 message_to_seller 兜底');
  assert.equal(detail.shipByDate, 1797267599);
  assert.equal(detail.daysToShip, 2);
  assert.equal(detail.returnRequestDueDate, 1797800000);
  assert.equal(detail.bookingSn, 'BK20261219');
  assert.equal(detail.isModifying, true);
  assert.equal(detail.canFullCancelOrder, true);
  assert.equal(detail.canPartialCancelOrder, true);
  assert.equal(detail.itemReplacementEnabled, true);
  assert.equal(detail.hotListingOrder, true);
  assert.equal(detail.advancePackage, true);
  // 详情可选字段
  assert.equal(detail.actualShippingFeeConfirmed, true);
  assert.deepEqual(detail.goodsToDeclare, DETAIL.goods_to_declare);
  assert.equal(detail.splitUp, false);
  assert.equal(detail.dropshipper, 'DS-001');
  assert.equal(detail.buyerUserId, 88990011);
  // 结算结构化字段
  assert.deepEqual(detail.returnOrderSnList, ['R26001', 'R26002']);
  assert.deepEqual(detail.buyerPaymentMethods, ['QRIS', 'Credit Card']);
  assert.deepEqual(detail.sellerVoucherCodes, ['REDR111', 'REDR555']);
  assert.equal(detail.orderAdjustment.length, 1);
  assert.equal(detail.orderAdjustment[0].amount, -72.91);
  assert.equal(detail.tenureInfoList[0].instalment_plan, '3x');
  const custom = detail.structuredExtras.find(entry => entry.key === 'custom_struct');
  assert.ok(custom, '未知结构化字段不能丢');
  assert.deepEqual(custom.value, { foo: 'bar' });
  // 物流额外字段
  const pkg = detail.logistics.packages[0];
  assert.ok(pkg.extras.some(entry => entry.key === 'package_number' && entry.value === 'PKG-9'));
  assert.ok(pkg.tracks[0].extras.some(entry => entry.key === 'operator_name' && entry.value === 'SPX-ID'));
});

test('★ buildItemRows 返回商品级售后、重量、附加费用、促销活动与其他字段', () => {
  const item = buildItemRows(DB_ITEMS, ESCROW.order_income.items)[0];
  assert.equal(item.returnedQty, 1);
  assert.equal(item.returnRequestedQty, 2);
  assert.equal(item.cancelledQty, 3);
  assert.equal(item.weight, 0.35);
  assert.equal(item.promotionList[0].promotion_type, 'seller_discount');
  assert.equal(item.sellerOrderProcessingFee, 1250);
  assert.equal(item.discountFromCoin, 100);
  assert.equal(item.bcrsDeposit, 0, '平台给的 0 要保留为 0，不是缺省');
  assert.equal(item.lineItemId, null);
  assert.ok(item.otherFields.some(entry => entry.key === 'activity_id' && entry.value === 77));
  assert.ok(item.otherFields.some(entry => entry.key === 'product_location_id' && entry.value === 'LOC-9'));
});

test('★ 新商品费用的 CNY 换算也要挂上', () => {
  const detail = attachDetailCny(buildDetail(), { IDR: 2500 });
  const item = detail.items[0];
  assert.ok(item.sellerOrderProcessingFeeCny !== null, '订单处理费要折人民币');
  assert.ok(item.discountFromCoinCny !== null, '金币抵扣要折人民币');
  assert.ok(item.bcrsDepositCny !== undefined, 'BCRS 押金要参与换算');
});

test('★ 弹窗把新增字段全部渲染出来', async () => {
  const detail = attachDetailCny(buildDetail(), { IDR: 2500 });
  const { nodes, api } = createSandbox();
  const originalFetch = global.fetch;
  try {
    // 直接走内部渲染路径：api.render 需要列表数据，这里用 openOrderDetail 更贴近真实。
    // sandbox 内的 fetch 在 createSandbox 里写死返回 {}，所以改为直接调用 renderOrderDetail 不可行 ——
    // 通过替换 fetch 返回 detail 后再打开弹窗。
    vm.runInContext('', vm.createContext({}));
  } finally {
    global.fetch = originalFetch;
  }
  // 用带 detail 的 fetch 重新建一个沙箱
  const nodes2 = {};
  const document = {
    querySelector(selector) {
      if (!nodes2[selector]) nodes2[selector] = makeNode();
      return nodes2[selector];
    },
    addEventListener() {}, createElement() { return makeNode(); }, body: makeNode(),
  };
  const win = { addEventListener() {} };
  win.window = win;
  const sandbox = {
    window: win, document, console, URLSearchParams,
    fetch: async () => ({ ok: true, status: 200, json: async () => detail }),
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'shop-orders-ui-v1.js' });
  await win.ShopeeOrders.openOrderDetail(1520133690, '261212NY113753', 'Netac Indonesia Official');
  const html = nodes2['#orderDetailBody'].innerHTML;

  for (const label of [
    '预约单号', 'BK20261219', '出货时限', '备货 2 天', '退货申请截止',
    '实际运费确认', '申报商品信息', 'Memory Card', '拆单信息', '代发货信息', 'DS-001',
    '买家用户 ID', '88990011', '关联退货单', 'R26001、R26002', '平台标记', '修改中',
    '请加固包装，谢谢', '支付方式列表', 'QRIS、Credit Card',
  ]) {
    assert.ok(html.includes(label), `弹窗缺少：${label}`);
  }
  assert.match(html, /卖家券码/);
  assert.match(html, /REDR111、REDR555/);
  assert.match(html, /调整记录明细/);
  assert.match(html, /-72\.91 MYR/);
  assert.match(html, /Refund Amount - Return Refund After Order Completed/);
  assert.match(html, /租期 \/ 分期信息/);
  assert.match(html, /分期方案：3 期/, '真分期按可读文本展示');
  assert.ok(!/instalment_plan&quot;: &quot;3x/.test(html), '分期不再渲染成 JSON 大框');
  assert.match(html, /custom_struct/);
  assert.match(html, /&quot;foo&quot;: &quot;bar&quot;/);
  assert.match(html, /商品级售后与附加费用/);
  assert.match(html, /已退/);
  assert.match(html, /订单处理费/);
  assert.match(html, /seller_discount #88/);
  assert.match(html, /product_location_id=LOC-9/);
  assert.match(html, /package_number=PKG-9/);
  assert.match(html, /operator_name=SPX-ID/);
});

test('★ 无意义的分期占位（N/A、1x）不展示分期块', async () => {
  for (const plan of ['1x', 'N/A']) {
    const escrow = {
      ...ESCROW,
      order_income: { ...ESCROW.order_income, tenure_info_list: [{ instalment_plan: plan }] },
    };
    const detail = attachDetailCny(buildOrderDetail({
      order: ORDER, dbItems: DB_ITEMS, escrow, detail: DETAIL,
      fetchedAt: '2026-12-19T01:30:00.000Z',
    }), { IDR: 2500 });
    const nodes = {};
    const document = {
      querySelector(selector) {
        if (!nodes[selector]) nodes[selector] = makeNode();
        return nodes[selector];
      },
      addEventListener() {}, createElement() { return makeNode(); }, body: makeNode(),
    };
    const win = { addEventListener() {} };
    win.window = win;
    const sandbox = {
      window: win, document, console, URLSearchParams,
      fetch: async () => ({ ok: true, status: 200, json: async () => detail }),
    };
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox, { filename: 'shop-orders-ui-v1.js' });
    await win.ShopeeOrders.openOrderDetail(1520133690, '261212NY113753', 'Netac Indonesia Official');
    const html = nodes['#orderDetailBody'].innerHTML;
    assert.ok(!html.includes('租期 / 分期信息'), `${plan} 是占位值，不应展示分期块`);
  }
});
