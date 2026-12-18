'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { normalizeAllMetrics, normalizeAccountHealth, METRIC_CATALOG } = require('../src/sync-account-health');
const { normalizeMetricSource, DETAIL_METRIC_IDS, DETAIL_PAGE_SIZE } = require('../src/sync-account-health-events');

const root = path.join(__dirname, '..');

function samplePayload() {
  return {
    response: {
      overall_performance: { rating: 4, fulfillment_failed: 0, listing_failed: 0, custom_service_failed: 0 },
      metric_list: [
        {
          metric_name: 'late_shipment_rate', metric_id: 1, metric_type: 1, parent_metric_id: 0,
          unit: 2, current_period: 5, last_period: 8, target: { value: 10, comparator: '<' },
        },
        {
          metric_name: 'same_day_handover_rate', metric_id: 25, metric_type: 1, parent_metric_id: 0,
          unit: 2, current_period: 99.15, last_period: 99.12, target: { value: 85, comparator: '>=' },
        },
        {
          metric_name: 'average_chat_response_time', metric_id: 29, metric_type: 3, parent_metric_id: 0,
          unit: 5, current_period: 0.05, last_period: 0.04, target: { value: 1, comparator: '<' },
        },
        {
          metric_name: 'a_brand_new_metric', metric_id: 9999, metric_type: 1, parent_metric_id: 0,
          unit: 1, current_period: 3, last_period: 4, target: { value: 5, comparator: '<=' },
        },
      ],
    },
  };
}

function run() {
  const payload = samplePayload();
  const metrics = normalizeAllMetrics(payload);
  assert.equal(metrics.length, 4, 'every metric in the response stays');
  const byName = Object.fromEntries(metrics.map(metric => [metric.metricName, metric]));

  assert.equal(byName.late_shipment_rate.current, 0.05, 'percent values are stored as fractions');
  assert.equal(byName.late_shipment_rate.previous, 0.08, 'last_period is kept');
  assert.equal(byName.late_shipment_rate.target.value, 0.1, 'target uses the same unit');
  assert.equal(byName.late_shipment_rate.status, 'met');
  assert.equal(byName.same_day_handover_rate.label, '同日交接率');
  assert.equal(byName.same_day_handover_rate.primary, false, 'new metrics are not forced into the core table');
  assert.equal(byName.average_chat_response_time.kind, 'hours');
  assert.equal(byName.average_chat_response_time.current, 0.05);
  assert.equal(byName.a_brand_new_metric.label, 'a_brand_new_metric', 'unknown future metrics are still shown');
  assert.ok(METRIC_CATALOG.length >= 27, 'the catalog covers the platform metrics');

  const health = normalizeAccountHealth(payload);
  assert.equal(health.sameDayHandoverRate, 0.9915, 'new metrics get structured columns too');
  assert.equal(health.averageChatResponseTime, 0.05);
  assert.equal(health.metricIds.sameDayHandoverRate, 25, 'detail IDs are kept for supported metrics');

  const detail = normalizeMetricSource({
    lsr_order_list: [{ order_sn: 'L1', late_by_days: 3, detailed_reason: 1002 }],
    violation_listing_list: [{ item_id: 88, item_name: 'Bad item', issue_type: 'prohibited' }],
    brand_new_list: [{ item_id: 99, name: 'Unknown list' }],
    total_count: 3,
  }, 'lateShipmentRate', 100);
  const byKey = Object.fromEntries(detail.events.map(event => [event.metricKey, event]));
  assert.equal(detail.events.length, 3, 'late, violation and unknown lists are all kept');
  assert.equal(byKey.lateShipmentRate.orderSn, 'L1', 'official lsr_order_list is parsed');
  assert.ok(byKey.lateShipmentRate.detail.includes('迟发 3 天'));
  assert.equal(byKey.severeListingViolations.itemId, 88);
  assert.equal(byKey.brand_new.itemId, 99, 'future list fields are not silently dropped');
  assert.ok(detail.events[0].eventId.includes('L1') || detail.events[0].eventId.startsWith('lsr_order_list:100'));

  assert.ok(DETAIL_METRIC_IDS.has(1) && DETAIL_METRIC_IDS.has(52) && DETAIL_METRIC_IDS.has(2001));
  assert.equal(DETAIL_PAGE_SIZE, 100, 'detail collection requests full pages');

  const ui = fs.readFileSync(path.join(root, 'web', 'shop-health-ui-v1.js'), 'utf8');
  for (const token of [
    'health-all-btn', 'renderAllMetricsTable',
    '上期', '平台达标线', 'health-metric-detail-btn', 'metricId',
  ]) {
    assert.ok(ui.includes(token), `UI must render ${token}`);
  }
  const css = fs.readFileSync(path.join(root, 'web', 'styles.css'), 'utf8');
  assert.ok(css.includes('.health-all-btn'), 'all-metrics button has styles');
  const router = fs.readFileSync(path.join(root, 'src', 'http-router.js'), 'utf8');
  assert.ok(router.includes('allMetrics: reading.allMetrics'), 'API exposes all metrics');
  // ★ 绩效事件明细改成不设上限（limit: null）—— 5000 条是旧上限，现在全量返回。
  assert.ok(
    router.includes('limit: 5000') || router.includes('limit: null'),
    'API returns enough detail rows',
  );
  assert.ok(router.includes('detailSummary'), 'API reports which detail kinds were collected');
  assert.ok(ui.includes('health-detail-summary'), 'UI shows the detail collection summary');

  console.log('shop-health-full-coverage: ok');
}

if (require.main === module) run();
module.exports = run;
