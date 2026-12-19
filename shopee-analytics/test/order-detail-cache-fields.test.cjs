'use strict';

/**
 * 订单明细页「扩展字段」回归测试。
 *
 * 用户反馈：订单明细页的付款时间 / 履约方式 / 实际运费 / 预估运费 /
 *   物流信息 / 买家留言 / 取消信息全变成「— / 未同步」。
 * 根因：order-detail-service 里 accessToken 只声明在「现抓费用」的 if 块内，
 *   后面的 get_order_detail 调用在块外引用它 → ReferenceError 被 catch 吞掉
 *   → detail 永远为 null（无论费用是命中库缓存还是现抓）。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const { ShopeeOrderDetailService } = require('../src/order-detail-service');

const ESCROW_RESPONSE = {
  order_income: {
    buyer_total_amount: '239800',
    escrow_amount: '220000',
    commission_fee: '3000',
    items: [{ item_id: 1, model_id: 2, item_name: 'Netac MicroSDXC', model_sku: 'N1664B5K' }],
  },
  buyer_payment_info: { buyer_paid_shipping_fee: '0' },
};

const ORDER_DETAIL_ROW = {
  order_sn: '261212NY113753',
  payment_method: 'Credit Card',
  pay_time: 1797050000,
  fulfillment_flag: 'fulfill_by_shopee',
  estimated_shipping_fee: '0',
  actual_shipping_fee: '12000',
  shipping_carrier: 'SPX',
  buyer_username: 'kurniacent ertech',
  note: '请加固包装',
  note_update_time: 1797050100,
  pickup_done_time: 1797060000,
  package_list: [{
    shipping_carrier: 'SPX',
    service_code: 'SPX-ID',
    tracking_number: 'SPX123456',
    ship_out_date: '2026-12-13',
    package_status: 'LOGISTICS_REQUEST_CREATED',
    logistics_info: [{ shipping_status: 'ORDER_CREATED', logistics_description: '已下单', update_time: 1797061000 }],
  }],
};

function makePool() {
  return {
    async query(sql) {
      if (/FROM shopee_orders/.test(sql)) {
        return {
          rows: [{
            shop_id: 1520133690, order_sn: '261212NY113753', order_status: 'READY_TO_SHIP',
            create_time: 1797040000, update_time: 1797045000, currency: 'IDR',
            total_amount: '239800', raw_json: { currency: 'IDR', region: 'ID' }, synced_at: new Date(),
          }],
        };
      }
      if (/FROM shopee_order_items/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
}

function makeClient() {
  const calls = [];
  return {
    calls,
    getAccessToken: async () => 'erp-token-123',
    client: {
      async shopRequest(input) {
        calls.push(input);
        if (String(input.path).includes('get_escrow_detail')) {
          return { response: ESCROW_RESPONSE };
        }
        if (String(input.path).includes('get_order_detail')) {
          return { response: { order_list: [ORDER_DETAIL_ROW] } };
        }
        return { response: {} };
      },
    },
  };
}

for (const mode of ['cached', 'live']) {
  test(`★ 费用(${mode})命中后，订单详情扩展字段仍要取到并返回`, async () => {
    const client = makeClient();
    const service = new ShopeeOrderDetailService({
      pool: makePool(),
      tokenRepository: {},
      feeRepository: {
        async getFee() {
          if (mode !== 'cached') return null;
          return { rawJson: ESCROW_RESPONSE, fetchedAt: new Date('2026-12-16T02:41:00.000Z') };
        },
        async upsertFee() { return 1; },
      },
      createClient: () => client,
      tokenManagerFactory: () => ({}),
      now: () => new Date('2026-12-19T01:30:00.000Z'),
    });
    const detail = await service.loadOrder({ shopId: 1520133690, orderSn: '261212NY113753' });

    const detailCall = client.calls.find(call => String(call.path).includes('get_order_detail'));
    assert.ok(detailCall, '必须调用 get_order_detail');
    assert.equal(detailCall.accessToken, 'erp-token-123', 'token 必须带进请求');
    assert.match(detailCall.query.response_optional_fields, /pay_time/);
    assert.match(detailCall.query.response_optional_fields, /fulfillment_flag/);
    assert.match(detailCall.query.response_optional_fields, /package_list/);

    assert.equal(detail.payTime, 1797050000, '付款时间');
    assert.equal(detail.fulfillmentFlag, 'fulfill_by_shopee', '履约方式');
    assert.equal(detail.estimatedShippingFee, '0', '预估运费含 0 真值');
    assert.equal(detail.actualShippingFee, '12000', '实际运费');
    assert.equal(detail.buyerNote, '请加固包装', '买家留言');
    assert.equal(detail.buyerUserName, 'kurniacent ertech', '买家名');
    assert.equal(detail.pickupDoneTime, 1797060000, '取件完成时间');
    assert.equal(detail.logistics.carrier, 'SPX', '承运商');
    assert.equal(detail.logistics.packages.length, 1, '包裹列表');
    assert.equal(detail.logistics.packages[0].trackingNumber, 'SPX123456');
    assert.equal(detail.logistics.packages[0].tracks.length, 1);
  });
}

test('★ 取不到订单详情时不影响费用与商品，字段回退为 null（页面显示「—」）', async () => {
  const client = makeClient();
  const original = client.client.shopRequest;
  client.client.shopRequest = async input => {
    if (String(input.path).includes('get_order_detail')) throw new Error('boom');
    return original(input);
  };
  const service = new ShopeeOrderDetailService({
    pool: makePool(),
    tokenRepository: {},
    feeRepository: { async getFee() { return null; }, async upsertFee() { return 1; } },
    createClient: () => client,
    tokenManagerFactory: () => ({}),
  });
  const detail = await service.loadOrder({ shopId: 1520133690, orderSn: '261212NY113753' });
  assert.equal(detail.feeStatus.ok, true);
  assert.equal(detail.payTime, null);
  assert.equal(detail.actualShippingFee, null);
  assert.equal(detail.logistics.carrier, '');
});
