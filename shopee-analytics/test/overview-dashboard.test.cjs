'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildOverviewDashboard, addDays, previousPeriod } = require('../src/overview-dashboard-service');

function makePool(rowsByPattern) {
  return {
    async query(sql, params) {
      for (const [pattern, rows] of rowsByPattern) {
        if (pattern.test(sql)) return { rows };
      }
      return { rows: [] };
    },
  };
}

const SHOPS = [{
  shop_id: 101, display_name: 'Demo Shop', country_code: 'ID', country_name: '印度尼西亚',
  brand_code: 'DEMO', brand_name: 'Demo', currency: 'IDR',
}];

test('经营总览驾驶舱：按 CNY 换算、排除取消单、仅统计排行榜区间', async () => {
  const now = new Date('2026-12-28T10:30:00Z'); // Asia/Shanghai = 18:30
  const pool = makePool([
    [/FROM shopee_shop_profiles/, SHOPS],
    [/FROM shopee_orders o/, [
      // 今日两笔有效订单 + 一笔取消单（2700 IDR = 1 CNY）
      { shop_id: 101, order_status: 'COMPLETED', currency: 'IDR', total_amount: 2700, day: '2026-12-28', hour: 10 },
      { shop_id: 101, order_status: 'SHIPPED', currency: 'IDR', total_amount: 5400, day: '2026-12-28', hour: 11 },
      { shop_id: 101, order_status: 'CANCELLED', currency: 'IDR', total_amount: 99999, day: '2026-12-28', hour: 12 },
      // 昨日一笔有效订单
      { shop_id: 101, order_status: 'COMPLETED', currency: 'IDR', total_amount: 8100, day: '2026-12-27', hour: 10 },
      // 排行榜区间外（不应计入 leaderboard）
      { shop_id: 101, order_status: 'COMPLETED', currency: 'IDR', total_amount: 270000, day: '2026-12-10', hour: 10 },
    ]],
    [/FROM shopee_order_items i/, [
      { shop_id: 101, order_status: 'COMPLETED', day: '2026-12-28', units: 3 },
      { shop_id: 101, order_status: 'COMPLETED', day: '2026-12-27', units: 2 },
    ]],
    [/FROM shopee_ad_campaign_hourly/, [
      { shop_id: 101, event_date: '2026-12-28', hour: 10, impressions: 1000, clicks: 50, expense: 2700, broad_gmv: 13500, broad_orders: 2, broad_units: 3 },
    ]],
    [/FROM shopee_returns/, [
      { shop_id: 101, cnt: 1, refund: 2700 },
    ]],
  ]);

  const data = await buildOverviewDashboard({
    pool,
    rateMap: { IDR: 2700 },
    startDate: '2026-12-27',
    endDate: '2026-12-28',
    now,
  });

  assert.equal(data.currency, 'CNY');
  assert.equal(data.realtime.sales, 3); // (2700 + 5400) / 2700，取消单不计
  assert.equal(data.realtime.orders, 2);
  assert.equal(data.realtime.units, 3);
  assert.equal(data.realtime.prevSales, 3);
  assert.equal(data.realtime.prevOrders, 1);
  assert.equal(data.realtime.prevUnits, 2);
  assert.equal(data.composite.periods.today.validSales, 3);
  assert.equal(data.composite.periods.today.change.validSales, 0);
  assert.equal(data.composite.hourly[10].today, 1);
  assert.equal(data.composite.hourly[11].today, 2);
  assert.equal(data.composite.hourly[10].yesterday, 3);
  assert.equal(data.adRealtime.expense, 1);
  assert.equal(data.adRealtime.gmv, 5);
  assert.equal(data.adRealtime.ctr, 5);
  assert.equal(data.adRealtime.roas, 5);
  assert.equal(data.monthly.daysLeft, 3);
  assert.equal(data.todos.find(g => g.group === '订单监控').items[0].count, 1); // 今日取消 1 笔
  assert.equal(data.leaderboard.length, 1);
  assert.equal(data.leaderboard[0].validOrders, 3); // 仅 12-27 ~ 12-28 三笔
  assert.equal(data.leaderboard[0].validSales, 6);
  assert.equal(data.leaderboard[0].validUnits, 5);
  assert.equal(data.leaderboard[0].returnCount, 1);
  assert.equal(data.coverage.missingCurrencies.length, 0);
});

test('日期边界工具', () => {
  assert.equal(addDays('2026-12-01', -1), '2026-11-30');
  assert.deepEqual(previousPeriod('2026-12-22', '2026-12-28'), {
    startDate: '2026-12-15', endDate: '2026-12-21',
  });
});

test('经营总览订单分布地图：高德真实行政区图层 + 无 Key 时回退示意图', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const js = fs.readFileSync(path.join(__dirname, '..', 'web', 'overview-dashboard-v1.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'web', 'overview-dashboard.css'), 'utf8');
  assert.match(js, /AMap\.DistrictLayer/);
  assert.match(js, /odMapHost/);
  assert.match(js, /renderMapFallback/);
  assert.match(js, /fitSeaView/);
  assert.match(css, /\.od-map-box\.is-amap \.od-map-host/);
  assert.match(css, /\.od-map-box\.is-amap \.od-map-fallback/);
});
