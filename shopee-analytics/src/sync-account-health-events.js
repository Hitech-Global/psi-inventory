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
  // ★ 官方 get_metric_source_detail 对 metric_id=1 返回的是 lsr_order_list。
  //   以前写成 late_order_list，迟发明细一条都取不到。
  { key: 'lsr_order_list', metricKey: 'lateShipmentRate', label: '迟发' },
  { key: 'late_order_list', metricKey: 'lateShipmentRate', label: '逾期订单' },
  { key: 'apt_order_list', metricKey: 'preparationTime', label: '备货时长' },
  { key: 'pre_order_listing_list', metricKey: 'preOrderListingRate', label: '预售商品' },
  { key: 'fhr_order_list', metricKey: 'sameDayHandoverRate', label: '快速交接' },
  { key: 'violation_listing_list', metricKey: 'severeListingViolations', label: '违规商品' },
  { key: 'sdd_listing_list', metricKey: 'sddListingRate', label: 'SDD 商品' },
  { key: 'hd_listing_list', metricKey: 'hdListingRate', label: 'HD 商品' },
  { key: 'spx_listing_list', metricKey: 'spxListingRate', label: 'SPX 商品' },
  { key: 'saturday_shipment_list', metricKey: 'saturdayShipmentRate', label: '周六发货' },
  { key: 'otdr_sl_order_list', metricKey: 'onTimeDeliverySellerLogistic', label: 'OTDR 自配送' },
  { key: 'otdr_dd_order_list', metricKey: 'onTimeDeliveryDirectDelivery', label: 'OTDR 直送' },
]);

// 只有这些 metric_id 在官方文档里明确支持来源明细；
// 其余指标仍保留数值与上期值，不为它们做无谓的接口调用。
const DETAIL_METRIC_IDS = Object.freeze(new Set([
  1, 3, 4, 12, 15, 25, 28, 42, 43, 52, 53,
  85, 88, 91, 92, 96, 97, 2001, 2002, 2003, 2011,
  2030, 2031, 2032, 2033, 2034, 2035, 2036, 2037,
]));

const DETAIL_PAGE_SIZE = 100;
const DETAIL_MAX_PAGES = 10;

/**
 * ★ 平台给不同指标（甚至同一指标的不同渠道）返回的字段名并不统一：
 *   SPX 快速交接 fhr_order_list 用 confirm_time / arrange_pick_up_time /
 *   handover_deadline / first_mile_tracking_no 等，而旧版用 actual_pick_up_time。
 *   以前只认固定几个字段，一个都没命中就 JSON.stringify(row).slice(0, 500)，
 *   于是「原因」列出现几百字符的裸 JSON。这里把已知字段都写成中文短语，
 *   对未知字段也只输出有限摘要，绝不再把原始 JSON 直接展示给读者。
 */
const METRIC_TIME_FIELDS = [
  ['paid_time', '支付'], ['order_create_time', '下单'], ['confirm_time', '确认'],
  ['shipping_deadline', '应发'], ['actual_shipping_time', '实发'],
  ['arrange_pick_up_time', '计划揽收'], ['actual_pick_up_time', '揽收'],
  ['handover_time', '交接'], ['handover_deadline', '交接截止'],
  ['fast_handover_due_date', '快速交接截止'], ['last_handover_due_date', '上次交接截止'],
  ['estimated_delivery_date', '预计送达'], ['real_delivery_time', '送达'],
];

const METRIC_TEXT_FIELDS = [
  ['diagnosis_scenario', '诊断场景'], ['last_fail_pick_up_reason', '揽收失败原因'],
  ['shipping_channel', '渠道'], ['first_mile_tracking_no', '首程运单'],
  ['first_mile_type', '首程类型'], ['parcel_display_id', '包裹'],
  ['date', '日期'], ['target', '目标'],
  ['live_listing_count', '在售商品'], ['pre_order_listing_count', '预售商品'],
  ['pre_order_listing_rate', '预售占比'],
  ['non_fulfillment_type', '类型'], ['cancellation_type', '类型'],
  ['current_status', '状态'], ['current_spx_status', 'SPX 状态'],
  ['detailed_reason', '原因'], ['detailed_reason_code', '原因码'],
  ['issue_type', '问题类型'], ['severity', '严重程度'],
  ['item_id', '商品'],
];

// 订单号有专用列；包裹内部 ID 与商品名不帮助定位原因，避免重复占用原因列。
const METRIC_IGNORED_FIELDS = new Set(['order_sn', 'parcel_id', 'item_name', 'name']);
const METRIC_FALLBACK_LABELS = { item_id: '商品', parcel_display_id: '包裹' };
const METRIC_DETAIL_MAX = 260;

function describeMetricRow(row) {
  if (!row || typeof row !== 'object') return null;
  const bits = [];
  if (row.late_by_days !== undefined && row.late_by_days !== null) bits.push(`迟发 ${row.late_by_days} 天`);
  if (row.preparation_days !== undefined && row.preparation_days !== null) bits.push(`备货 ${Number(row.preparation_days).toFixed(2)} 天`);
  for (const [field, label] of METRIC_TIME_FIELDS) {
    const at = formatTimestamp(row[field]);
    if (at) bits.push(`${label} ${at}`);
  }
  for (const [field, label] of METRIC_TEXT_FIELDS) {
    const value = text(row[field]);
    if (value) bits.push(`${label} ${value}`);
  }
  const known = new Set([
    ...METRIC_TIME_FIELDS.map(([field]) => field),
    ...METRIC_TEXT_FIELDS.map(([field]) => field),
    ...METRIC_IGNORED_FIELDS,
    'late_by_days', 'preparation_days',
  ]);
  let extra = 0;
  for (const [field, value] of Object.entries(row)) {
    if (known.has(field) || extra >= 4) continue;
    if (value === null || value === undefined || typeof value === 'object') continue;
    const shown = text(value);
    if (!shown) continue;
    bits.push(`${METRIC_FALLBACK_LABELS[field] || field.replace(/_/g, ' ')} ${shown}`);
    extra += 1;
  }
  if (!bits.length) return null;
  const joined = bits.join(' · ');
  return joined.length > METRIC_DETAIL_MAX ? `${joined.slice(0, METRIC_DETAIL_MAX - 1)}…` : joined;
}

/**
 * The events behind a metric's figure.
 */
function normalizeMetricSource(payload, metricKey, offset = 0) {
  const response = unwrap(payload);
  const events = [];
  const handled = new Set();
  const pushRows = (key, rows, mappedMetricKey, label) => {
    handled.add(key);
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index] || {};
      const orderSn = text(row.order_sn) || null;
      const itemId = row.item_id === undefined || row.item_id === null ? null : Number(row.item_id);
      const eventId = orderSn || (itemId ? `item:${itemId}` : `${key}:${offset + index}`);
      events.push({
        kind: 'metric_source',
        eventId,
        metricKey: mappedMetricKey,
        label,
        reasonCode: text(row.detailed_reason ?? row.detailed_reason_code ?? row.issue_type ?? null),
        orderSn,
        itemId,
        title: text(row.item_name ?? row.name ?? null)
          || (row.shipping_channel ? `${row.shipping_channel}` : null),
        detail: describeMetricRow(row),
        severity: text(row.severity ?? null),
        raw: row,
      });
    }
  };
  for (const spec of SOURCE_LISTS) {
    const rows = Array.isArray(response[spec.key]) ? response[spec.key] : [];
    if (rows.length) pushRows(spec.key, rows, spec.metricKey, spec.label);
  }
  // 平台以后新增的列表字段也不能悄悄丢掉：按原始字段呈现，
  // 标题写清楚是哪一个列表，明细保留原行，等以后有稳定口径再命名。
  for (const [key, value] of Object.entries(response)) {
    if (handled.has(key) || !Array.isArray(value) || !key.endsWith('_list')) continue;
    const rows = value.filter(row => row && typeof row === 'object').slice(0, DETAIL_PAGE_SIZE);
    // 用列表字段自己的名字当 key，避免把未知列表混到调用方的指标名下。
    if (rows.length) pushRows(key, rows, key.replace(/_list$/, ''), key);
  }
  const total = Number(response.total_count);
  return { events, totalCount: Number.isFinite(total) ? total : events.length };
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
  const rows = Array.isArray(response.listing_list) ? response.listing_list
    : Array.isArray(response.listing_issue_list) ? response.listing_issue_list
      : Array.isArray(response.issue_list) ? response.issue_list : [];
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
  const rows = Array.isArray(response.late_order_list) ? response.late_order_list
    : Array.isArray(response.late_shipment_list) ? response.late_shipment_list : [];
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

  // 来源明细要翻页：官方默认每页 10 条，不翻页就只留下第一页。
  for (const metricKey of metricKeys) {
    let collected = 0;
    let total = null;
    for (let page = 1; page <= DETAIL_MAX_PAGES; page += 1) {
      try {
        const { response } = await fetchJson({
          client, shopId, accessToken, endpointKey: 'metricSourceDetail',
          query: {
            metric_id: String(metricKey),
            page_no: page,
            page_size: DETAIL_PAGE_SIZE,
          },
        });
        const normalized = normalizeMetricSource(response, metricKey, (page - 1) * DETAIL_PAGE_SIZE);
        events.push(...normalized.events);
        collected += normalized.events.length;
        total = normalized.totalCount;
        if (!normalized.events.length) break;
        if (Number.isFinite(total) && collected >= total) break;
        if (normalized.events.length < DETAIL_PAGE_SIZE) break;
      } catch (error) {
        errors.push({ endpointKey: 'metricSourceDetail', metricKey, message: String(error.message).slice(0, 160) });
        break;
      }
    }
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
  describeMetricRow,
  formatTimestamp,
  SOURCE_LISTS,
  DETAIL_METRIC_IDS,
  DETAIL_PAGE_SIZE,
};
