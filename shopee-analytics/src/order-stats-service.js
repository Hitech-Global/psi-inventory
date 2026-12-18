'use strict';

/**
 * 订单统计页的数据模型。
 *
 * ★ 只做「读 + 聚合」，所有数字都从 shopee_orders 的真实字段算，
 *   不估算、不拿费率反推、不编广告数据。
 * ★ 有效销量 = item_list 里每一行的 model_quantity_purchased 之和；
 *   有效销售额 = 只有营收状态的订单金额，且**按币种分开**；
 *   退款订单量 = 平台给的退款类状态（TO_RETURN / IN_RETURN / REFUNDED）；
 *   取消订单量 = CANCELLED / IN_CANCEL。
 * ★ 截图里的「广告花费 / 广告销售额 / ROAS」是投放数据，
 *   订单表里没有，本服务**不返回**这些字段 —— 页面会如实说明取不到。
 */

const REVENUE_STATUSES = new Set([
  'COMPLETED', 'SHIPPED', 'TO_CONFIRM_RECEIVE',
  'PROCESSED', 'READY_TO_SHIP', 'PAID',
]);
const CANCEL_STATUSES = new Set(['CANCELLED', 'IN_CANCEL']);
const REFUND_STATUSES = new Set(['TO_RETURN', 'IN_RETURN', 'REFUNDED']);

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function orderUnits(raw) {
  const items = raw && Array.isArray(raw.item_list) ? raw.item_list : [];
  let units = 0;
  for (const item of items) {
    const qty = toNumber(item && item.model_quantity_purchased);
    if (qty !== null && qty > 0) units += qty;
  }
  return units;
}

function blankDay() {
  return {
    orders: 0, revenueOrders: 0, cancelOrders: 0, refundOrders: 0,
    units: 0, revenueUnits: 0, gmvByCurrency: {},
  };
}

function addMoney(bucket, currency, amount) {
  const code = currency || 'UNKNOWN';
  const value = toNumber(amount);
  if (value === null) return;
  bucket[code] = Number.isFinite(bucket[code]) ? bucket[code] + value : value;
}

/**
 * 把一批订单聚合成 { byDay, summary }。
 * @param {Array<object>} rows 每行需有 date / order_status / currency / total_amount / raw_json
 */
function aggregateOrderStats(rows = []) {
  const byDay = new Map();
  for (const row of rows) {
    const date = row.date || null;
    if (!date) continue;
    const bucket = byDay.get(date) || blankDay();
    const status = String(row.order_status || '').toUpperCase();
    const isRevenue = REVENUE_STATUSES.has(status);
    const isCancel = CANCEL_STATUSES.has(status);
    const isRefund = REFUND_STATUSES.has(status);
    const units = orderUnits(row.raw_json);

    bucket.orders += 1;
    bucket.units += units;
    if (isRevenue) {
      bucket.revenueOrders += 1;
      bucket.revenueUnits += units;
      addMoney(bucket.gmvByCurrency, row.currency, row.total_amount);
    }
    if (isCancel) bucket.cancelOrders += 1;
    if (isRefund) bucket.refundOrders += 1;
    byDay.set(date, bucket);
  }

  const days = [...byDay.entries()].map(([date, bucket]) => {
    const aov = {};
    for (const [currency, amount] of Object.entries(bucket.gmvByCurrency)) {
      aov[currency] = bucket.revenueOrders ? Number((amount / bucket.revenueOrders).toFixed(2)) : null;
    }
    return {
      date,
      orders: bucket.orders,
      revenueOrders: bucket.revenueOrders,
      cancelOrders: bucket.cancelOrders,
      refundOrders: bucket.refundOrders,
      units: bucket.units,
      revenueUnits: bucket.revenueUnits,
      gmvByCurrency: bucket.gmvByCurrency,
      aovByCurrency: aov,
      cancelRate: bucket.orders ? Number(((bucket.cancelOrders / bucket.orders) * 100).toFixed(2)) : 0,
      refundRate: bucket.orders ? Number(((bucket.refundOrders / bucket.orders) * 100).toFixed(2)) : 0,
    };
  }).sort((a, b) => String(a.date).localeCompare(String(b.date)));

  // 区间汇总
  const total = blankDay();
  for (const day of days) {
    total.orders += day.orders;
    total.revenueOrders += day.revenueOrders;
    total.cancelOrders += day.cancelOrders;
    total.refundOrders += day.refundOrders;
    total.units += day.units;
    total.revenueUnits += day.revenueUnits;
    for (const [currency, amount] of Object.entries(day.gmvByCurrency)) {
      addMoney(total.gmvByCurrency, currency, amount);
    }
  }
  const aov = {};
  for (const [currency, amount] of Object.entries(total.gmvByCurrency)) {
    aov[currency] = total.revenueOrders ? Number((amount / total.revenueOrders).toFixed(2)) : null;
  }

  return {
    byDay: days,
    summary: {
      orders: total.orders,
      revenueOrders: total.revenueOrders,
      cancelOrders: total.cancelOrders,
      refundOrders: total.refundOrders,
      units: total.units,
      revenueUnits: total.revenueUnits,
      gmvByCurrency: total.gmvByCurrency,
      aovByCurrency: aov,
      cancelRate: total.orders ? Number(((total.cancelOrders / total.orders) * 100).toFixed(2)) : 0,
      refundRate: total.orders ? Number(((total.refundOrders / total.orders) * 100).toFixed(2)) : 0,
    },
  };
}

/**
 * 从库里读订单并聚合。
 */
async function loadOrderStats({ pool, shopIds = [], startDate, endDate, timezone = 'UTC' }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  if (!startDate || !endDate) throw new Error('startDate / endDate are required');
  if (!shopIds.length) return { byDay: [], summary: aggregateOrderStats([]).summary };
  const result = await pool.query(
    `SELECT to_char((to_timestamp(create_time) AT TIME ZONE $2)::date, 'YYYY-MM-DD') AS date,
            order_status, currency, total_amount, raw_json
       FROM shopee_orders
      WHERE shop_id = ANY($1::bigint[])
        AND (to_timestamp(create_time) AT TIME ZONE $2)::date BETWEEN $3::date AND $4::date`,
    [shopIds.map(Number), timezone || 'UTC', startDate, endDate],
  );
  return aggregateOrderStats(result.rows);
}

module.exports = {
  aggregateOrderStats,
  loadOrderStats,
  REVENUE_STATUSES,
  CANCEL_STATUSES,
  REFUND_STATUSES,
};
