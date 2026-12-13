'use strict';

const { ENDPOINTS } = require('./catalog');
const { recordSnapshot } = require('./raw-snapshot');
const {
  violationLabel,
  punishmentLabel,
  punishmentReasonLabel,
} = require('./shop-health-violation-types');

/**
 * What is behind a shop's figures.
 *
 * The performance endpoint says a shop's cancellation rate is this and its
 * return rate is that. It does not say which orders, or why. The endpoints
 * here do: they name the orders behind each figure, the reason code, the
 * items with problems and the points deducted.
 *
 * A number tells a reader that something is wrong; the detail tells them
 * what to do about it, and the diagnosis cannot be built on the number
 * alone.
 */

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function text(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

/**
 * 平台给的是 unix 秒 —— 写成人能读的日期（按 UTC）。
 */
function formatTimestamp(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const iso = new Date(seconds * 1000).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

/**
 * The orders behind a figure, with the reason each was counted.
 *
 * The endpoint names the list after the figure it belongs to, so each list
 * is read by its own name rather than by position.
 */
const SOURCE_LISTS = Object.freeze([
  { key: 'nfr_order_list', metricKey: 'nonFulfillmentRate', label: '未履约' },
  { key: 'cancellation_order_list', metricKey: 'cancellationRate', label: '取消' },
  { key: 'return_refund_order_list', metricKey: 'returnRefundRate', label: '退货退款' },
  { key: 'late_order_list', metricKey: 'lateShipmentRate', label: '迟发' },
  { key: 'apt_order_list', metricKey: 'preparationTime', label: '备货时长' },
]);

/**
 * The events behind a metric's figure.
 */
function normalizeMetricSource(payload, metricKey) {
  const response = unwrap(payload);
  const events = [];
  for (const spec of SOURCE_LISTS) {
    const rows = Array.isArray(response[spec.key]) ? response[spec.key] : [];
    for (const row of rows) {
      const orderSn = text(row.order_sn) || null;
      const eventId = orderSn || `${spec.key}:${events.length}`;
      events.push({
        kind: 'metric_source',
        eventId,
        metricKey: spec.metricKey,
        label: spec.label,
        reasonCode: text(row.detailed_reason ?? row.detailed_reason_code ?? null),
        orderSn,
        title: row.shipping_channel ? `${row.shipping_channel}` : null,
        detail: row.preparation_days !== undefined && row.preparation_days !== null
          ? `备货 ${Number(row.preparation_days).toFixed(2)} 天`
          : row.non_fulfillment_type !== undefined && row.non_fulfillment_type !== null
            ? `类型 ${row.non_fulfillment_type}`
            : row.cancellation_type !== undefined && row.cancellation_type !== null
              ? `类型 ${row.cancellation_type}`
              : null,
        severity: null,
        raw: row,
      });
    }
  }
  return { events, totalCount: Number(response.total_count || events.length) };
}

/**
 * The points deducted from a shop this quarter.
 *
 * ★ 字段名是实测出来的（2026-12-13 用生产 ERP 令牌调真接口）：
 *   issue_time / reference_id / violation_type / latest_point_num / original_point_num
 *   —— 之前的实现按 penalty_id / penalty_name / penalty_amount 去取，
 *   **一个都取不到**，于是每条记录都成了空壳（title/detail 全是 null）。
 *
 * ★ reference_id 是平台给的记录编号，用它当 event_id：
 *   同一笔扣分每天同步一次，靠它才能认出「还是那一笔」。
 * ★ latest_point_num 与 original_point_num 不同 = 卖家申诉后平台调整过分。
 */
function normalizePenaltyPoints(payload) {
  const response = unwrap(payload);
  const rows = Array.isArray(response.penalty_point_list) ? response.penalty_point_list : [];
  return rows.map((row, index) => {
    const points = row.latest_point_num === undefined || row.latest_point_num === null
      ? null
      : Number(row.latest_point_num);
    const original = row.original_point_num === undefined || row.original_point_num === null
      ? null
      : Number(row.original_point_num);
    const adjusted = points !== null && original !== null && points !== original;
    const bits = [];
    if (points !== null) bits.push(`扣 ${points} 分`);
    if (adjusted) bits.push(`申诉调整前 ${original} 分`);
    if (row.issue_time) bits.push(`记于 ${formatTimestamp(row.issue_time)}`);
    return {
      kind: 'penalty_point',
      eventId: text(row.reference_id ?? null) || `penalty:${index}`,
      metricKey: null,
      label: '绩效罚分',
      reasonCode: text(row.violation_type ?? null),
      orderSn: null,
      title: violationLabel(row.violation_type),
      detail: bits.join(' · ') || null,
      severity: points !== null && points >= 3 ? 'high' : null,
      raw: row,
    };
  });
}

/**
 * The punishments in force, and the ones that have ended.
 *
 * ★ 这个端点必须带 punishment_status（数字）：1 = 进行中，2 = 已结束。
 *   不带就报 "'punishment_status' is a required property"。
 */
function normalizePunishments(payload, status) {
  const response = unwrap(payload);
  const rows = Array.isArray(response.punishment_list) ? response.punishment_list : [];
  const stateText = Number(status) === 1 ? '进行中' : '已结束';
  return rows.map((row, index) => {
    const bits = [];
    if (row.start_time) bits.push(`自 ${formatTimestamp(row.start_time)}`);
    if (row.end_time) bits.push(`至 ${formatTimestamp(row.end_time)}`);
    if (row.listing_limit) bits.push(`商品上限 ${row.listing_limit}`);
    if (row.order_limit) bits.push(`订单上限 ${row.order_limit}`);
    const reason = punishmentReasonLabel(row.reason);
    if (reason) bits.push(reason);
    return {
      kind: 'punishment',
      eventId: text(row.reference_id ?? null) || `punishment:${index}`,
      metricKey: null,
      label: '店铺处罚',
      reasonCode: text(row.reason ?? null),
      orderSn: null,
      // ★ 标题先说「什么处罚、现在是什么状态」——
      //   读者在明细里第一眼要看到的就是这个。
      title: `${punishmentLabel(row.punishment_type)}（${stateText}）`,
      detail: bits.join(' · ') || null,
      severity: Number(status) === 1 ? 'high' : null,
      raw: row,
    };
  });
}

/**
 * The items the platform has flagged.
 */
function normalizeListingsWithIssues(payload) {
  const response = unwrap(payload);
  const rows = Array.isArray(response.listing_list) ? response.listing_list : [];
  return rows.map((row, index) => ({
    kind: 'listing_issue',
    eventId: text(row.item_id ?? row.id ?? null) || `listing:${index}`,
    metricKey: null,
    label: '有问题的商品',
    reasonCode: text(row.issue_type ?? row.type ?? null),
    orderSn: null,
    itemId: row.item_id !== undefined && row.item_id !== null ? Number(row.item_id) : null,
    title: text(row.item_name ?? row.name ?? null),
    detail: text(row.reason ?? row.issue_description ?? null),
    severity: text(row.severity ?? null),
    raw: row,
  }));
}

/**
 * The orders that shipped late.
 */
function normalizeLateOrders(payload) {
  const response = unwrap(payload);
  const rows = Array.isArray(response.late_order_list) ? response.late_order_list : [];
  return rows.map((row, index) => ({
    kind: 'late_order',
    eventId: text(row.order_sn ?? null) || `late:${index}`,
    metricKey: 'lateShipmentRate',
    label: '迟发订单',
    reasonCode: text(row.detailed_reason ?? null),
    orderSn: text(row.order_sn ?? null),
    title: null,
    detail: row.arrange_pick_up_time && row.actual_pick_up_time
      ? `计划 ${new Date(Number(row.arrange_pick_up_time) * 1000).toISOString().slice(0, 16).replace('T', ' ')}`
        + ` / 实际 ${new Date(Number(row.actual_pick_up_time) * 1000).toISOString().slice(0, 16).replace('T', ' ')}`
      : null,
    severity: null,
    raw: row,
  }));
}

async function fetchJson({ client, shopId, accessToken, endpointKey, query = {} }) {
  const endpoint = ENDPOINTS[endpointKey];
  if (!endpoint) throw new Error(`Unknown endpoint ${endpointKey}`);
  const payload = await client.shopRequest({
    path: endpoint.path,
    shopId,
    accessToken,
    method: endpoint.method,
    query,
  });
  return { response: unwrap(payload), payload };
}

/**
 * Everything behind the figures, in one pass.
 *
 * A source that refuses is passed over rather than failing the whole
 * fetch: the figures are still worth having even if the detail behind one
 * of them is not available today.
 */
async function fetchHealthEvents({ client, shopId, accessToken, metricKeys = [] }) {
  const events = [];
  const errors = [];

  const collect = async (endpointKey, normalizer, query, onResponse) => {
    try {
      const { response, payload } = await fetchJson({ client, shopId, accessToken, endpointKey, query });
      events.push(...normalizer(response));
      if (typeof onResponse === 'function') onResponse(response, payload, query);
    } catch (error) {
      errors.push({ endpointKey, message: String(error.message).slice(0, 160) });
    }
  };

  // ★ 违规与处罚这两块是页面上「违规」那一列的真值来源。
  //   平台的 get_shop_performance 里那几个违规计数（severe_listing_violations 等）
  //   实测对所有店都返回 null —— 拿它们算总数永远算不出来。
  //   真正有数据的是这两个端点，所以去那儿取。
  const violation = {
    penaltyPointCount: null,
    punishmentCount: null,
    activePunishmentCount: null,
    snapshots: [],
  };

  await collect('penaltyPointHistory', normalizePenaltyPoints, {}, (response, payload) => {
    const count = Number(response.total_count);
    violation.penaltyPointCount = Number.isFinite(count) ? count : 0;
    violation.snapshots.push({ endpointKey: 'penaltyPointHistory', requestJson: {}, responseJson: payload });
  });

  // punishment_status 是数字：1 = 进行中，2 = 已结束。
  let endedCount = null;
  await collect('punishmentHistory', response => normalizePunishments(response, 1), { punishment_status: 1 }, (response, payload) => {
    const count = Number(response.total_count);
    violation.activePunishmentCount = Number.isFinite(count) ? count : 0;
    violation.snapshots.push({ endpointKey: 'punishmentHistory', requestJson: { punishment_status: 1 }, responseJson: payload });
  });
  await collect('punishmentHistory', response => normalizePunishments(response, 2), { punishment_status: 2 }, (response, payload) => {
    const count = Number(response.total_count);
    endedCount = Number.isFinite(count) ? count : 0;
    violation.snapshots.push({ endpointKey: 'punishmentHistory', requestJson: { punishment_status: 2 }, responseJson: payload });
  });
  if (violation.activePunishmentCount !== null || endedCount !== null) {
    violation.punishmentCount = (violation.activePunishmentCount || 0) + (endedCount || 0);
  }

  await collect('listingsWithIssues', normalizeListingsWithIssues, {});
  await collect('lateOrders', normalizeLateOrders, {});

  for (const metricKey of metricKeys) {
    await collect('metricSourceDetail', response => normalizeMetricSource(response, metricKey).events, {
      metric_id: String(metricKey),
    });
  }

  return { events, errors, violation };
}

/**
 * 把违规与处罚的原始响应存档。
 *
 * ★ 页面「违规」那一列的真值就在这里 ——
 *   平台最近一次说的「本季度扣了 N 条、处罚 M 条」。
 * ★ 两条采集路径（日常同步与手工补采）都要走它，
 *   否则手工补采出来的数据，页面上反而看不到。
 */
async function recordViolationSnapshots({ repository, shopId, violation }) {
  for (const snapshot of (violation && violation.snapshots) || []) {
    await recordSnapshot({
      repository,
      appRole: 'ERP',
      endpointKey: snapshot.endpointKey,
      shopId,
      requestJson: snapshot.requestJson || {},
      responseJson: snapshot.responseJson || {},
    });
  }
}

module.exports = {
  unwrap,
  fetchJson,
  fetchHealthEvents,
  recordViolationSnapshots,
  normalizeMetricSource,
  normalizePenaltyPoints,
  normalizePunishments,
  normalizeListingsWithIssues,
  normalizeLateOrders,
  formatTimestamp,
  SOURCE_LISTS,
};
