'use strict';

/**
 * 订单弹窗「接口能给的数据全部展示」第二轮回归：
 *   · get_order_detail 其余可选字段：计费重量、预计送达、支付信息、发票信息、
 *     联盟可退样订单标识、买家偏好部分取消；
 *   · package_list 真实结构：logistics_status / package_number / item_list 等；
 *   · logistics.get_tracking_number + get_tracking_info：运单号、取件码、物流动轨迹；
 *   · 商品行：order_item_id、数组型 product_location_id；
 *   · 未知字段兜底（detailExtras）不丢；
 *   · 以上全部在弹窗 HTML 里渲染。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildOrderDetail, buildItemRows } = require('../src/order-detail');
const { attachDetailCny } = require('../src/exchange-rate-service');
const { DETAIL_FIELDS, ShopeeOrderDetailService } = require('../src/order-detail-service');

const root = path.join(__dirname, '..');
const uiSource = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');

const ORDER = {
  shop_id: 1326456001, order_sn: '26121882UD7PHV', order_status: 'SHIPPED',
  create_time: 1797570000, update_time: 1797615611, currency: 'IDR',
  total_amount: '200000', raw_json: { currency: 'IDR', region: 'ID' },
};

const DB_ITEMS = [{
  item_id: 26361970562, model_id: 246953857933, item_sku: 'NT03', model_sku: 'NT03-128',
  quantity: 1, original_price: 237000, unit_price: 176500,
  raw_json: {
    item_id: 26361970562, model_id: 246953857933, item_name: 'Netac Flashdisk',
    model_name: '128 GB', item_sku: 'NT03', model_sku: 'NT03-128',
    model_quantity_purchased: 1, model_original_price: 237000, model_discounted_price: 176500,
    order_item_id: 26361970562, line_item_id: 251343690293678, main_item: false,
    product_location_id: ['IDZ'], returned_qty: 0, return_requested_qty: 0, cancelled_qty: 0,
    weight: 0.05, active_qty: 1, wholesale: false, image_info: { image_url: 'https://cf.shopee.co.id/file/x_tn' },
  },
}];

const ESCROW = {
  order_sn: '26121882UD7PHV',
  order_income: {
    buyer_total_amount: 200000, escrow_amount: 180000,
    seller_voucher_code: [], tenure_info_list: [{ instalment_plan: '1x' }],
    items: [],
  },
  buyer_payment_info: { buyer_payment_methods_list: ['SPayLater'] },
};

const PACKAGE = {
  package_number: 'OFG251277945291506',
  logistics_status: 'LOGISTICS_PICKUP_DONE',
  shipping_carrier: 'SPX Hemat',
  item_list: [{
    item_id: 26361970562, model_id: 246953857933, model_quantity: 1,
    order_item_id: 26361970562, promotion_group_id: 0, product_location_id: 'IDZ',
  }],
  parcel_chargeable_weight_gram: 0,
  allow_self_design_awb: true,
  logistics_channel_id: 80029,
  sorting_group: '',
  pickup_code: '53D4',
  tracking_number: 'SPXID06449633460C',
  tracking_hint: 'hint-x',
  group_shipment_id: 998877,
  tracking_info: [{
    update_time: 1797636888,
    description: 'Pesanan diproses di lokasi sortir',
    logistics_status: 'PICKED_UP',
    return_code: 'RC-1',
  }],
  custom_pkg_flag: 'keep-me',
};

const DETAIL_ROW = {
  order_sn: '26121882UD7PHV', order_status: 'SHIPPED',
  pay_time: 1797580000, pickup_done_time: 1797610000, fulfillment_flag: 'fulfill_by_shopee',
  shipping_carrier: 'SPX Hemat', package_list: [PACKAGE],
  buyer_preference_for_partial_cancellation: 1,
  affiliate_sample_type: 1,
  order_chargeable_weight_gram: 50,
  edt_from: 1797800000, edt_to: 1797886400,
  payment_info: { payment_type: 'SPayLater', amount: 200000 },
  invoice_data: { number: 'INV-1' },
  // 未知 / 未来字段 —— 不能丢
  buyer_proof_of_collection: ['https://cf.shopee.co.id/file/proof.jpg'],
};

function buildDetail() {
  return buildOrderDetail({
    order: ORDER, dbItems: DB_ITEMS, escrow: ESCROW, detail: DETAIL_ROW,
    fetchedAt: '2026-12-19T01:50:00.000Z',
  });
}

test('★ DETAIL_FIELDS 补齐其余可选字段，且仍不请求 BR 专属 / 敏感字段', () => {
  for (const field of [
    'order_chargeable_weight_gram', 'edt', 'payment_info', 'invoice_data', 'affiliate_sample_type',
  ]) {
    assert.ok(DETAIL_FIELDS.includes(field), `DETAIL_FIELDS 缺 ${field}`);
  }
  for (const field of [
    'international_label', 'recipient_address', 'buyer_cpf_id', 'dropshipper_phone', 'credit_card_number',
  ]) {
    assert.ok(!DETAIL_FIELDS.includes(field), `DETAIL_FIELDS 不应包含 ${field}`);
  }
});

test('★ buildOrderDetail 输出新字段与未知字段兜底', () => {
  const detail = buildDetail();
  assert.equal(detail.buyerPreferenceForPartialCancellation, 1);
  assert.equal(detail.affiliateSampleType, 1);
  assert.equal(detail.orderChargeableWeightGram, 50);
  assert.equal(detail.edtFrom, 1797800000);
  assert.equal(detail.edtTo, 1797886400);
  assert.deepEqual(detail.paymentInfo, DETAIL_ROW.payment_info);
  assert.deepEqual(detail.invoiceData, DETAIL_ROW.invoice_data);
  const extra = detail.detailExtras.find(entry => entry.key === 'buyer_proof_of_collection');
  assert.ok(extra, '未知字段不能丢');
  assert.deepEqual(extra.value, ['https://cf.shopee.co.id/file/proof.jpg']);
});

test('★ 商品行展示 order_item_id 与数组型 product_location_id，不再丢字段', () => {
  const item = buildItemRows(DB_ITEMS, ESCROW.order_income.items)[0];
  assert.equal(item.orderItemId, 26361970562);
  const extra = item.otherFields.find(entry => entry.key === 'product_location_id');
  assert.ok(extra, '数组型 product_location_id 不能被当对象跳过');
  assert.deepEqual(extra.value, ['IDZ']);
});

test('★ 真实 package_list 结构：状态 / 包裹号 / 包裹商品 / 追踪号 / 轨迹都映射', () => {
  const detail = buildDetail();
  const pkg = detail.logistics.packages[0];
  assert.equal(pkg.packageNumber, 'OFG251277945291506');
  assert.equal(pkg.packageStatus, 'LOGISTICS_PICKUP_DONE');
  assert.equal(pkg.trackingNumber, 'SPXID06449633460C');
  assert.equal(pkg.pickupCode, '53D4');
  assert.equal(pkg.trackingHint, 'hint-x');
  assert.equal(pkg.groupShipmentId, 998877);
  assert.equal(pkg.logisticsChannelId, 80029);
  assert.equal(pkg.allowSelfDesignAwb, true);
  assert.equal(pkg.chargeableWeightGram, 0);
  assert.equal(pkg.items.length, 1);
  assert.equal(pkg.items[0].itemId, 26361970562);
  assert.equal(pkg.items[0].modelId, 246953857933);
  assert.equal(pkg.items[0].quantity, 1);
  assert.equal(pkg.items[0].orderItemId, 26361970562);
  assert.equal(pkg.tracks.length, 1);
  assert.equal(pkg.tracks[0].status, 'PICKED_UP');
  assert.equal(pkg.tracks[0].description, 'Pesanan diproses di lokasi sortir');
  assert.equal(pkg.tracks[0].updateTime, 1797636888);
  assert.equal(pkg.tracks[0].returnCode, 'RC-1');
  assert.ok(pkg.extras.some(entry => entry.key === 'custom_pkg_flag' && entry.value === 'keep-me'));
  // 已专门映射的字段不再重复进「其他」
  assert.ok(!pkg.extras.some(entry => ['package_number', 'logistics_status', 'tracking_number', 'pickup_code', 'item_list'].includes(entry.key)));
});

function makeService({ detailRow = DETAIL_ROW, trackingNumber = { tracking_number: 'SPXID06449633460C', pickup_code: '53D4', pickup_code_ignored: null }, trackingInfo = { logistics_status: 'LOGISTICS_PICKUP_DONE', tracking_info: PACKAGE.tracking_info }, failTracking = false } = {}) {
  const calls = [];
  const pool = {
    async query(sql) {
      if (/FROM shopee_orders/.test(sql)) return { rows: [ORDER] };
      if (/FROM shopee_order_items/.test(sql)) return { rows: DB_ITEMS };
      return { rows: [] };
    },
  };
  const client = {
    getAccessToken: async () => 'erp-token',
    client: {
      async shopRequest(input) {
        calls.push(input);
        const p = String(input.path);
        if (p.includes('get_order_detail')) return { response: { order_list: [detailRow] } };
        if (p.includes('get_tracking_number')) {
          if (failTracking) throw new Error('tracking number boom');
          return { response: trackingNumber };
        }
        if (p.includes('get_tracking_info')) {
          if (failTracking) throw new Error('tracking info boom');
          return { response: trackingInfo };
        }
        return { response: {} };
      },
    },
  };
  const service = new ShopeeOrderDetailService({
    pool,
    tokenRepository: {},
    feeRepository: {
      async getFee() { return { rawJson: ESCROW, fetchedAt: new Date('2026-12-19T01:00:00.000Z') }; },
      async upsertFee() { return 1; },
    },
    createClient: () => client,
    tokenManagerFactory: () => ({}),
  });
  return { service, calls };
}

test('★ 订单详情自动补拉物流追踪（运单号 / 取件码 / 轨迹）', async () => {
  const { service, calls } = makeService();
  const detail = await service.loadOrder({ shopId: 1326456001, orderSn: '26121882UD7PHV' });
  const detailCall = calls.find(call => String(call.path).includes('get_order_detail'));
  assert.ok(detailCall);
  assert.match(detailCall.query.response_optional_fields, /order_chargeable_weight_gram/);
  assert.match(detailCall.query.response_optional_fields, /affiliate_sample_type/);
  const trackNumCall = calls.find(call => String(call.path).includes('get_tracking_number'));
  const trackInfoCall = calls.find(call => String(call.path).includes('get_tracking_info'));
  assert.ok(trackNumCall, '要调用 get_tracking_number');
  assert.ok(trackInfoCall, '要调用 get_tracking_info');
  assert.equal(trackNumCall.query.order_sn, '26121882UD7PHV');
  assert.equal(trackNumCall.query.package_number, 'OFG251277945291506');
  assert.match(trackNumCall.query.response_optional_fields, /pickup_code/);
  assert.equal(detail.logistics.packages[0].trackingNumber, 'SPXID06449633460C');
  assert.equal(detail.logistics.packages[0].pickupCode, '53D4');
  assert.equal(detail.logistics.packages[0].tracks[0].status, 'PICKED_UP');
  assert.equal(detail.orderChargeableWeightGram, 50);
});

test('★ 物流接口失败不影响订单详情与费用展示', async () => {
  const { service } = makeService({ failTracking: true });
  const detail = await service.loadOrder({ shopId: 1326456001, orderSn: '26121882UD7PHV' });
  assert.equal(detail.payTime, 1797580000);
  assert.equal(detail.feeStatus.ok, true);
  assert.equal(detail.logistics.packages[0].packageNumber, 'OFG251277945291506');
  assert.equal(detail.logistics.packages[0].trackingNumber, 'SPXID06449633460C', 'detail 里原有追踪号仍要保留');
});

test('★ 没有 package_number 的包裹不额外调物流接口', async () => {
  const row = { ...DETAIL_ROW, package_list: [{ package_status: 'LOGISTICS_REQUEST_CREATED', logistics_info: [] }] };
  const { service, calls } = makeService({ detailRow: row });
  await service.loadOrder({ shopId: 1326456001, orderSn: '26121882UD7PHV' });
  assert.ok(!calls.some(call => String(call.path).includes('/api/v2/logistics/')));
});

function makeNode() {
  const classes = new Set(['hidden']);
  return {
    innerHTML: '', textContent: '', className: '', dataset: {}, style: {},
    classList: { add: v => classes.add(v), remove: v => classes.delete(v), contains: v => classes.has(v) },
    addEventListener() {}, appendChild() {}, remove() {}, click() {},
    closest() { return null; }, setAttribute() {}, removeAttribute() {},
    querySelectorAll() { return []; }, disabled: false,
  };
}

test('★ 弹窗 HTML 渲染全部新字段 / 物流轨迹 / 包裹商品 / 订单行 ID', async () => {
  const detail = attachDetailCny(buildDetail(), { IDR: 2500 });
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
  vm.runInContext(uiSource, sandbox, { filename: 'shop-orders-ui-v1.js' });
  await win.ShopeeOrders.openOrderDetail(1326456001, '26121882UD7PHV', 'Netac Indonesia Official');
  const html = nodes['#orderDetailBody'].innerHTML;

  for (const label of [
    '计费重量', '50 g', '预计送达',
    '买家偏好部分取消', '联盟可退样订单',
    '包裹 LOGISTICS_PICKUP_DONE', '包裹号 OFG251277945291506',
    '运单号 SPXID06449633460C', '取件码 53D4',
    '包裹商品：商品 26361970562 规格 246953857933 ×1',
    'Pesanan diproses di lokasi sortir', '退货码 RC-1',
    '订单行 ID', '26361970562',
    'product_location_id=IDZ',
    '发票信息（invoice_data）', 'INV-1',
    '支付信息（payment_info）', 'SPayLater',
    'buyer_proof_of_collection', 'proof.jpg',
  ]) {
    assert.ok(html.includes(label), `弹窗缺少：${label}`);
  }
});
