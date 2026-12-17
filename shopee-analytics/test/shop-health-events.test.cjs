'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  normalizeMetricSource,
  normalizePenaltyPoints,
  normalizePunishments,
  normalizeListingsWithIssues,
  normalizeLateOrders,
} = require('../src/sync-account-health-events');

test('the detail behind a figure names the orders and the reason', () => {
  const { events, totalCount } = normalizeMetricSource({
    metrics_id: 42,
    cancellation_order_list: [
      { order_sn: '261028S3QC79RJ', cancellation_type: 1, detailed_reason: 10010 },
    ],
    total_count: 1,
  }, 'cancellationRate');
  assert.equal(totalCount, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'metric_source');
  assert.equal(events[0].metricKey, 'cancellationRate');
  assert.equal(events[0].orderSn, '261028S3QC79RJ');
  assert.equal(events[0].reasonCode, '10010');
});

test('each list is read by the figure it belongs to', () => {
  const { events } = normalizeMetricSource({
    nfr_order_list: [{ order_sn: 'A1', detailed_reason: 10020 }],
    return_refund_order_list: [{ order_sn: 'A2', detailed_reason: 10020 }],
    total_count: 2,
  }, 'x');
  const byMetric = Object.fromEntries(events.map(event => [event.metricKey, event.orderSn]));
  assert.equal(byMetric.nonFulfillmentRate, 'A1');
  assert.equal(byMetric.returnRefundRate, 'A2');
});

test('the points deducted are read from the fields the platform sends', () => {
  // ★ 字段名是实测出来的（2026-12-13 用生产 ERP 令牌调真接口）：
  //   issue_time / reference_id / violation_type / latest_point_num / original_point_num。
  //   之前按 penalty_id / penalty_name / penalty_amount 去取，
  //   **一个都取不到** —— 每条罚分都成了没有内容的空壳，
  //   而当时的测试正是按那套错的字段写的，所以没人发现。
  const events = normalizePenaltyPoints({
    penalty_point_list: [{
      issue_time: 1796617550,
      reference_id: '6526867949187243000',
      violation_type: 6,
      latest_point_num: 1,
      original_point_num: 1,
    }],
    total_count: 1,
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'penalty_point');
  assert.equal(events[0].eventId, '6526867949187243000', 'the record must be identifiable');
  assert.equal(events[0].reasonCode, '6', 'the violation type must be kept');
  assert.equal(events[0].title, '未履约率过高', 'the type must be said in words');
  assert.ok(events[0].detail.includes('扣 1 分'), 'the points deducted must be said');
});

test('a type the table does not know is shown as the raw code', () => {
  // ★ 平台会给表里没有的码（实测见过 4135）。
  //   猜一个意思比不猜更糟 —— 不知道就说不知道。
  const events = normalizePenaltyPoints({
    penalty_point_list: [{
      issue_time: 1791168280,
      reference_id: '3613492163201197600',
      violation_type: 4135,
      latest_point_num: 1,
      original_point_num: 1,
    }],
    total_count: 1,
  });
  assert.equal(events[0].title, '违规类型 4135');
});

test('a point that was adjusted after an appeal says so', () => {
  const events = normalizePenaltyPoints({
    penalty_point_list: [{
      issue_time: 1794788572,
      reference_id: '1460402071220343600',
      violation_type: 6,
      latest_point_num: 2,
      original_point_num: 1,
    }],
    total_count: 1,
  });
  assert.ok(events[0].detail.includes('申诉调整前 1 分'), 'the original points must be kept');
});

test('the punishments in force and the ones that ended are both kept', () => {
  const events = normalizePunishments({
    punishment_list: [{
      issue_time: 1796617550,
      reference_id: '6152959081783166000',
      reason: 1,
      punishment_type: 107,
      start_time: 1796617550,
      end_time: 1799036750,
      listing_limit: 0,
      order_limit: '',
    }],
    total_count: 1,
  }, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'punishment');
  assert.equal(events[0].eventId, '6152959081783166000');
  assert.ok(events[0].title.includes('进行中'), 'a punishment in force must say so');
  assert.ok(events[0].detail.includes('至 '), 'the period must be given');
});

test('the items with problems are kept with the item they belong to', () => {
  const events = normalizeListingsWithIssues({
    listing_list: [{ item_id: 88, item_name: 'A product', reason: 'banned', issue_type: 'prohibited' }],
    total_count: 1,
  });
  assert.equal(events[0].kind, 'listing_issue');
  assert.equal(events[0].itemId, 88);
  assert.equal(events[0].title, 'A product');
  assert.equal(events[0].reasonCode, 'prohibited');
});

test('the late orders are kept with the times they were meant for', () => {
  const events = normalizeLateOrders({
    late_order_list: [{ order_sn: 'L1', arrange_pick_up_time: 1791180000, actual_pick_up_time: 1791191464 }],
    total_count: 1,
  });
  assert.equal(events[0].kind, 'late_order');
  assert.equal(events[0].orderSn, 'L1');
  assert.ok(events[0].detail.includes('计划'), 'the detail must say what was planned');
});
