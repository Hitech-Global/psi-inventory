'use strict';

/**
 * 订单费用明细的「每日抓取存储」。
 *
 * 用户问：订单的详情数据能每日抓取存储吗？
 *   能 —— 而且本来就该：费用是整个系统里唯一「每次点开都要现调 API」的
 *   昂贵数据，而它**不是**下单那一刻定的（待发货 → 待收货 → 已完成，
 *   佣金与服务费会随平台结算变化）。
 *
 * 这里锁四件事：
 *   1. 抓到的**平台原值**照抄进库，不做任何计算；
 *   2. 抓不到就**不写那一行**，只记原因 —— 宁可空着也不凑数；
 *   3. 候选规则：没抓过的抓；抓过但订单还没到终态的再抓；终态的不再抓；
 *   4. 点开订单时**先读库**，读不到才现抓一次（并顺手存下）。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  ShopeeOrderFeeService, coreAmounts, TERMINAL_ORDER_STATUSES,
} = require('../src/order-fee-service');
const { ShopeeOrderDetailService } = require('../src/order-detail-service');

const ESCROW_PAYLOAD = {
  response: {
    order_income: {
      buyer_total_amount: '64399',
      escrow_amount: '88446',
      commission_fee: '3254',
      service_fee: '0',
      seller_transaction_fee: '0',
      order_ams_commission_fee: '0',
      actual_shipping_fee: '3500',
      items: [{ item_id: 1, model_id: 2, item_name: 'Netac Flashdisk', model_sku: 'N1301B5K' }],
    },
    buyer_payment_info: { buyer_paid_shipping_fee: '3500' },
  },
};

function makeClient(payload = ESCROW_PAYLOAD) {
  const calls = [];
  return {
    calls,
    getAccessToken: async () => 'token',
    client: {
      async shopRequest(input) {
        calls.push(input);
        if (String(input.path).includes('get_escrow_detail')) {
          if (payload instanceof Error) throw payload;
          return payload;
        }
        return { response: { order_list: [{ payment_method: 'Cash on Delivery' }] } };
      },
    },
  };
}

function makeService({ payload = ESCROW_PAYLOAD, candidates = [] } = {}) {
  const client = makeClient(payload);
  const written = [];
  const feeRepository = {
    async listCandidates() { return candidates; },
    async upsertFee(row) { written.push(row); return 1; },
    async getFee() { return null; },
    async coverage() { return { rows: written.length }; },
  };
  const service = new ShopeeOrderFeeService({
    pool: { async query() { return { rows: [] }; } },
    tokenRepository: {},
    feeRepository,
    createClient: () => client,
    tokenManagerFactory: () => ({}),
    wait: async () => {},
  });
  return { service, client, written };
}

test('★ 常用金额是照抄平台原值，一个都不算', () => {
  const core = coreAmounts(
    { buyer_total_amount: '64399', escrow_amount: '88446', commission_fee: '3254' },
    { buyer_paid_shipping_fee: '3500' },
  );
  assert.equal(core.buyerTotalAmount, 64399);
  assert.equal(core.escrowAmount, 88446);
  assert.equal(core.commissionFee, 3254);
  assert.equal(core.buyerPaidShippingFee, 3500);
  // 平台没给的 → null（不写 0）
  assert.equal(core.serviceFee, null);
  assert.equal(core.actualShippingFee, null);
});

test('抓到的费用照抄进库：原始响应 + 分组行 + 常用金额', async () => {
  const { service, written } = makeService({
    candidates: [{ orderSn: '26120679JYVFWE', orderStatus: 'READY_TO_SHIP' }],
  });
  const summary = await service.syncOrderFees({ shopId: 1520133690, lookbackDays: 30 });

  assert.equal(summary.scanned, 1);
  assert.equal(summary.written, 1);
  assert.equal(summary.failed, 0);
  assert.equal(written.length, 1);
  assert.equal(written[0].orderSn, '26120679JYVFWE');
  assert.equal(written[0].rawJson, ESCROW_PAYLOAD.response);
  assert.equal(written[0].core.commissionFee, 3254);
  assert.ok(Array.isArray(written[0].feeGroups));
  assert.ok(written[0].feeGroups.length > 0, '要存分组后的费用行');
  assert.equal(written[0].orderStatusAtFetch, 'READY_TO_SHIP');
});

test('★ 抓不到就不写那一行，只记原因', async () => {
  const { service, written } = makeService({
    payload: new Error('This app type has no permission to this API'),
    candidates: [{ orderSn: 'X1', orderStatus: 'READY_TO_SHIP' }],
  });
  const summary = await service.syncOrderFees({ shopId: 1520133690 });

  assert.equal(summary.written, 0);
  assert.equal(summary.failed, 1);
  assert.equal(written.length, 0, '抓不到不能写任何行');
  const reasons = Object.keys(summary.reasons || {});
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /权限|无该接口权限/);
});

test('终态订单不再重复抓（费用已定稿，抓太勤只是白耗配额）', () => {
  assert.ok(TERMINAL_ORDER_STATUSES.includes('COMPLETED'));
  assert.ok(TERMINAL_ORDER_STATUSES.includes('CANCELLED'));
  assert.ok(!TERMINAL_ORDER_STATUSES.includes('READY_TO_SHIP'));
  assert.ok(!TERMINAL_ORDER_STATUSES.includes('SHIPPED'));
  assert.ok(!TERMINAL_ORDER_STATUSES.includes('TO_CONFIRM_RECEIVE'));
});

test('候选查询带上终态清单与回溯天数', async () => {
  const captured = [];
  const feeRepository = {
    async listCandidates(input) { captured.push(input); return []; },
    async upsertFee() { return 1; },
  };
  const service = new ShopeeOrderFeeService({
    pool: { async query() { return { rows: [] }; } },
    tokenRepository: {},
    feeRepository,
    createClient: () => makeClient(),
    tokenManagerFactory: () => ({}),
    wait: async () => {},
  });
  await service.syncOrderFees({ shopId: 1, lookbackDays: 30, limit: 400 });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].lookbackDays, 30);
  assert.equal(captured[0].limit, 400);
  assert.deepEqual(captured[0].terminalStatuses, TERMINAL_ORDER_STATUSES);
});

test('★ 点开订单：库里有钱就直接读，不再调 API', async () => {
  const client = makeClient();
  const pool = {
    async query(sql) {
      if (/FROM shopee_orders/.test(sql)) {
        return { rows: [{
          shop_id: 1520133690, order_sn: '26120679JYVFWE', order_status: 'READY_TO_SHIP',
          create_time: 1764930000, update_time: 1764930000, currency: 'IDR',
          total_amount: '64399', raw_json: { currency: 'IDR' }, synced_at: new Date(),
        }] };
      }
      if (/FROM shopee_order_items/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
  const service = new ShopeeOrderDetailService({
    pool,
    tokenRepository: {},
    feeRepository: {
      async getFee() {
        return {
          rawJson: ESCROW_PAYLOAD.response,
          fetchedAt: new Date('2026-12-07T03:05:00.000Z'),
        };
      },
      async upsertFee() { throw new Error('不该走到这里'); },
    },
    createClient: () => client,
    tokenManagerFactory: () => ({}),
  });
  const detail = await service.loadOrder({ shopId: 1520133690, orderSn: '26120679JYVFWE' });
  assert.equal(detail.feeStatus.ok, true);
  assert.equal(detail.feeStatus.fromCache, true, '★ 要标明这是库里存的那份');
  assert.ok(
    !client.calls.some(call => String(call.path).includes('get_escrow_detail')),
    '★ 命中库就不该再抓费用接口',
  );
  assert.equal(client.calls.length, 1, '只允许取一次订单详情扩展字段');
  assert.match(String(client.calls[0].path), /get_order_detail/);
});

test('库里没有：现抓一次，并顺手存进库', async () => {
  const client = makeClient();
  const saved = [];
  const pool = {
    async query(sql) {
      if (/FROM shopee_orders/.test(sql)) {
        return { rows: [{
          shop_id: 1520133690, order_sn: '26120679JYVFWE', order_status: 'READY_TO_SHIP',
          create_time: 1764930000, update_time: 1764930000, currency: 'IDR',
          total_amount: '64399', raw_json: { currency: 'IDR' }, synced_at: new Date(),
        }] };
      }
      if (/FROM shopee_order_items/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
  const service = new ShopeeOrderDetailService({
    pool,
    tokenRepository: {},
    feeRepository: {
      async getFee() { return null; },
      async upsertFee(row) { saved.push(row); return 1; },
    },
    createClient: () => client,
    tokenManagerFactory: () => ({}),
  });
  const detail = await service.loadOrder({ shopId: 1520133690, orderSn: '26120679JYVFWE' });
  assert.equal(detail.feeStatus.ok, true);
  assert.equal(detail.feeStatus.fromCache, false, '这是现抓的');
  assert.ok(client.calls.length >= 1, '应该调了一次 escrow');
  assert.equal(saved.length, 1, '★ 顺手存进库，下次就是直接读');
  assert.equal(saved[0].orderSn, '26120679JYVFWE');
});
