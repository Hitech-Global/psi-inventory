'use strict';

const { ENDPOINTS } = require('./catalog');

/**
 * A shop's score and how well it is being run.
 *
 * These come from the account health endpoint, which only ERP System
 * applications may call — an advertising application is refused. The
 * numbers are the shop's rating, how quickly it ships, how much of its
 * orders are cancelled, and the rest: the things a reader wants to know
 * before trusting a shop's figures.
 *
 * The endpoint answers with a current period and a previous one rather
 * than a day by day series, so each fetch is kept as the day's reading.
 * Over days that becomes a trend, which is more than either number alone.
 */

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * The metrics the endpoint reports, and where each one is kept.
 *
 * The names come from the platform and are not translated here: they are
 * keys, and the ones a reader sees are given their own names where they
 * are shown.
 */
/**
 * What each metric is, and where it is kept.
 *
 * The platform reports a rate as a percentage — a return rate of 0.66
 * means 0.66 per cent, not 66 — while this system's percentages are
 * fractions, because that is how the other sources report them. So a
 * percentage is divided by a hundred on the way in, which keeps the two
 * comparable without either of them being changed.
 *
 * The kind is named rather than read from the platform's own unit field,
 * because the unit field does not distinguish a rate from a score: the
 * shop's rating is reported with the same unit as a rate, and a rating of
 * 4.94 divided by a hundred would be nonsense.
 */
const METRIC_COLUMNS = Object.freeze({
  csat_rate: { column: 'csatRate', kind: 'percent' },
  response_rate: { column: 'responseRate', kind: 'percent' },
  late_shipment_rate: { column: 'lateShipmentRate', kind: 'percent' },
  non_fulfillment_rate: { column: 'nonFulfillmentRate', kind: 'percent' },
  cancellation_rate: { column: 'cancellationRate', kind: 'percent' },
  return_refund_rate: { column: 'returnRefundRate', kind: 'percent' },
  pre_order_listing_rate: { column: 'preOrderListingRate', kind: 'percent' },
  shop_rating: { column: 'shopRating', kind: 'score' },
  preparation_time: { column: 'preparationTime', kind: 'days' },
  the_amount_of_pre_order_listing: { column: 'preOrderListingAmount', kind: 'count' },
  severe_listing_violations: { column: 'severeListingViolations', kind: 'count' },
  other_listing_violations: { column: 'otherListingViolations', kind: 'count' },
  prohibited_listings: { column: 'prohibitedListings', kind: 'count' },
  counterfeit_ip_infringement: { column: 'counterfeitIpInfringement', kind: 'count' },
  spam_listings: { column: 'spamListings', kind: 'count' },
  // 平台同一批返回、以前被丢掉的指标。raw_json 里一直有值，
  // 只是没有映射、没有展示。补上映射后它们才有名字和口径。
  average_chat_response_time: { column: 'averageChatResponseTime', kind: 'hours' },
  same_day_handover_rate: { column: 'sameDayHandoverRate', kind: 'percent' },
  response_time: { column: 'responseTime', kind: 'hours' },
  dummy_parent_chat_response: { column: 'dummyParentChatResponse', kind: 'count' },
  non_responded_chats: { column: 'nonRespondedChats', kind: 'count' },
  pqr_products: { column: 'pqrProducts', kind: 'count' },
  fhr_sls: { column: 'fhrSls', kind: 'percent' },
  fhr_fbs: { column: 'fhrFbs', kind: 'percent' },
  fhr_3pf: { column: 'fhr3pf', kind: 'percent' },
  ontime_pickup_failure_rate: { column: 'ontimePickupFailureRate', kind: 'percent' },
  sdd_listing_rate: { column: 'sddListingRate', kind: 'percent' },
  ontime_pickup_failure_rate_violation: { column: 'ontimePickupFailureRateViolation', kind: 'count' },
});

/**
 * 平台指标的展示顺序与中文名。
 * 前八项是页面表格的“核心指标”，其余是同一接口里以前没呈现的部分。
 */
const METRIC_CATALOG = Object.freeze([
  ['shop_rating', '店铺评分', 'higher', true],
  ['return_refund_rate', '退货退款率', 'lower', true],
  ['cancellation_rate', '取消率', 'lower', true],
  ['late_shipment_rate', '迟发率', 'lower', true],
  ['non_fulfillment_rate', '未履约率', 'lower', true],
  ['csat_rate', '客服满意率', 'higher', true],
  ['response_rate', '响应率', 'higher', true],
  ['preparation_time', '发货准备时长', 'lower', true],
  ['average_chat_response_time', '平均聊天响应时长', 'lower', false],
  ['response_time', '响应时间', 'lower', false],
  ['same_day_handover_rate', '同日交接率', 'higher', false],
  ['non_responded_chats', '未回复聊天数', 'lower', false],
  ['dummy_parent_chat_response', '父聊天响应占位', 'lower', false],
  ['pre_order_listing_rate', '预售商品占比', 'lower', false],
  ['the_amount_of_pre_order_listing', '预售商品数量', 'lower', false],
  ['severe_listing_violations', '严重刊登违规', 'lower', false],
  ['other_listing_violations', '其它刊登违规', 'lower', false],
  ['prohibited_listings', '违禁商品', 'lower', false],
  ['counterfeit_ip_infringement', '假货/侵权', 'lower', false],
  ['spam_listings', '垃圾商品', 'lower', false],
  ['pqr_products', '差质量商品', 'lower', false],
  ['fhr_sls', 'SLS 快速交接率', 'higher', false],
  ['fhr_fbs', 'FBS 快速交接率', 'higher', false],
  ['fhr_3pf', '3PF 快速交接率', 'higher', false],
  ['ontime_pickup_failure_rate', '准时揽收失败率', 'lower', false],
  ['ontime_pickup_failure_rate_violation', '准时揽收失败违规值', 'lower', false],
  ['sdd_listing_rate', 'SDD 商品占比', 'higher', false],
].map(([metricName, label, better, primary]) => ({ metricName, label, better, primary })));


/**
 * A metric as this system keeps it.
 */
function toMetricValue(value, kind) {
  const number = numberOrNull(value);
  if (number === null) return null;
  if (kind === 'percent') return number / 100;
  return number;
}

/**
 * The standard the platform sets for each metric.
 *
 * A late shipment rate is meant to be under ten per cent; a score is meant
 * to be at least four point four. Keeping those here means the page can
 * say whether a shop met the standard rather than making one up.
 */
function normalizeTargets(metricList) {
  const targets = {};
  for (const metric of Array.isArray(metricList) ? metricList : []) {
    const spec = METRIC_COLUMNS[metric.metric_name];
    if (!spec || !metric.target) continue;
    // The standard is given in the same unit as the figure was — a late
    // shipment rate of under ten per cent is written as ten — so it has to
    // be brought into the same unit as the figure it is compared with.
    // Compared as they arrive, every standard would look met.
    targets[spec.column] = {
      value: toMetricValue(metric.target.value, spec.kind),
      comparator: metric.target.comparator || null,
    };
  }
  return targets;
}

function kindFromUnit(unit) {
  return ({ 1: 'count', 2: 'percent', 3: 'seconds', 4: 'days', 5: 'hours' })[Number(unit)] || 'count';
}

function metStatus(value, target) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'unknown';
  const line = target && Number.isFinite(Number(target.value)) ? Number(target.value) : null;
  if (line === null) return 'unknown';
  const comparator = target.comparator;
  const met = comparator === '>=' ? Number(value) >= line
    : comparator === '<=' ? Number(value) <= line
      : comparator === '>' ? Number(value) > line
        : comparator === '<' ? Number(value) < line
          : null;
  return met === null ? 'unknown' : met ? 'met' : 'breached';
}

/**
 * 同一份响应里的全部指标——包括以前被丢掉的那十二项和上期值。
 *
 * 这里不新增数据库列：原始响应本来就整份存在 raw_json 里，
 * 读取时按统一口径还原即可，历史行也立刻可见。
 */
function normalizeAllMetrics(payload) {
  const response = unwrap(payload);
  const metrics = Array.isArray(response.metric_list) ? response.metric_list : [];
  const byName = new Map(METRIC_CATALOG.map(spec => [spec.metricName, spec]));
  const result = [];
  for (const metric of metrics) {
    const name = String(metric.metric_name || '');
    const spec = byName.get(name);
    const kind = spec ? METRIC_COLUMNS[name].kind : kindFromUnit(metric.unit);
    const targetRaw = metric.target || null;
    const target = targetRaw && Number.isFinite(Number(targetRaw.value))
      ? {
        value: toMetricValue(targetRaw.value, kind),
        comparator: targetRaw.comparator || null,
      }
      : null;
    const current = toMetricValue(metric.current_period, kind);
    const previous = toMetricValue(metric.last_period, kind);
    result.push({
      key: spec && METRIC_COLUMNS[name] ? METRIC_COLUMNS[name].column : name,
      metricName: name,
      label: spec ? spec.label : name,
      metricId: metric.metric_id === undefined || metric.metric_id === null
        ? null : Number(metric.metric_id),
      parentMetricId: metric.parent_metric_id === undefined || metric.parent_metric_id === null
        ? null : Number(metric.parent_metric_id),
      metricType: metric.metric_type === undefined || metric.metric_type === null
        ? null : Number(metric.metric_type),
      kind,
      unit: metric.unit === undefined || metric.unit === null ? null : Number(metric.unit),
      current,
      previous,
      target,
      status: metStatus(current, target),
      better: spec ? spec.better : null,
      primary: Boolean(spec && spec.primary),
      exemptionEndDate: textOrNull(metric.exemption_end_date),
    });
  }
  return result;
}

function textOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value);
}

function normalizeAccountHealth(payload) {
  const response = unwrap(payload);
  const overall = response.overall_performance || {};
  // Every metric starts as missing. One the platform did not report is
  // missing, not zero — a zero would read as a perfect week.
  const metrics = {};
  const metricIds = {};
  for (const spec of Object.values(METRIC_COLUMNS)) metrics[spec.column] = null;
  for (const metric of Array.isArray(response.metric_list) ? response.metric_list : []) {
    const spec = METRIC_COLUMNS[metric.metric_name];
    if (!spec) continue;
    metrics[spec.column] = toMetricValue(metric.current_period, spec.kind);
    // The detail behind a figure is asked for by the figure's own number,
    // so it is kept here rather than looked up again later.
    if (metric.metric_id !== undefined && metric.metric_id !== null) {
      metricIds[spec.column] = Number(metric.metric_id);
    }
  }
  // The score is reported twice: once to a decimal place among the metrics
  // and once rounded down in the summary. The metric is the better of the
  // two, so it wins when it is there.
  if (metrics.shopRating === null) metrics.shopRating = numberOrNull(overall.rating);
  return {
    ...metrics,
    metricIds,
    targets: normalizeTargets(response.metric_list),
    fulfillmentFailed: numberOrNull(overall.fulfillment_failed),
    listingFailed: numberOrNull(overall.listing_failed),
    customServiceFailed: numberOrNull(overall.custom_service_failed),
    raw: response,
  };
}

async function fetchShopHealth({ client, shopId, accessToken }) {
  const endpoint = ENDPOINTS.accountHealth;
  const payload = await client.shopRequest({
    path: endpoint.path,
    shopId,
    accessToken,
    method: endpoint.method,
    query: {},
  });
  return { health: normalizeAccountHealth(payload), payload };
}

module.exports = {
  unwrap,
  normalizeAccountHealth,
  normalizeTargets,
  fetchShopHealth,
  toMetricValue,
  METRIC_COLUMNS,
  METRIC_CATALOG,
  normalizeAllMetrics,
};
