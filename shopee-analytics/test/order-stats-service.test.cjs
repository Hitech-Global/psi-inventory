'use strict';

/**
 * 订单统计服务的口径测试。
 *
 * ★ 有效销量只数营收订单的件数；取消单不算营业额；
 * ★ 金额按币种分开；退款类状态单独计。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  aggregateOrderStats,
  loadOrderStats,
} = require('../src/order-stats-service');

function row(date, status, currency, amount, qty) {
  return {
    date, order_status: status, currency, total_amount: amount,
    raw_json: { item_list: [{ model_quantity_purchased: qty }] },
  };
}

test('有效销量 / 有效订单只算营收状态，取消单不算营业额', () => {
  const result = aggregateOrderStats([
    row('2026-12-01', 'COMPLETED', 'IDR', 100000, 2),
    row('2026-12-01', 'CANCELLED', 'IDR', 50000, 1),
    row('2026-12-02', 'SHIPPED', 'IDR', 80000, 3),
  ]);
  assert.equal(result.summary.orders, 3);
  assert.equal(result.summary.revenueOrders, 2);
  assert.equal(result.summary.revenueUnits, 5, '2 + 3，取消单的 1 件不算有效销量');
  assert.equal(result.summary.units, 6, '全部销量含取消单');
  assert.deepEqual(result.summary.gmvByCurrency, { IDR: 180000 });
  assert.equal(result.summary.cancelOrders, 1);
  assert.equal(result.summary.cancelRate, 33.33);
  assert.equal(result.byDay.length, 2);
  assert.equal(result.byDay[0].date, '2026-12-01');
  assert.equal(result.byDay[0].aovByCurrency.IDR, 100000);
});

test('退款类状态单独计，不混进取消', () => {
  const result = aggregateOrderStats([
    row('2026-12-01', 'TO_RETURN', 'IDR', 1000, 1),
    row('2026-12-01', 'CANCELLED', 'IDR', 2000, 1),
  ]);
  assert.equal(result.summary.refundOrders, 1);
  assert.equal(result.summary.cancelOrders, 1);
  assert.equal(result.summary.revenueOrders, 0, '退款 / 取消都不算营收');
});

test('币种不同不相加，客单价按币种各自算', () => {
  const result = aggregateOrderStats([
    row('2026-12-01', 'COMPLETED', 'IDR', 100000, 1),
    row('2026-12-01', 'COMPLETED', 'MYR', 50, 2),
  ]);
  assert.deepEqual(result.summary.gmvByCurrency, { IDR: 100000, MYR: 50 });
  assert.deepEqual(result.summary.aovByCurrency, { IDR: 50000, MYR: 25 });
});

test('loadOrderStats 参数校验与空店铺', async () => {
  await assert.rejects(
    () => loadOrderStats({ pool: null, startDate: '2026-01-01', endDate: '2026-01-02' }),
    /pool is required/,
  );
  const result = await loadOrderStats({
    pool: { query() {} }, shopIds: [], startDate: '2026-01-01', endDate: '2026-01-02',
  });
  assert.deepEqual(result.byDay, []);
  assert.equal(result.summary.orders, 0);
});
