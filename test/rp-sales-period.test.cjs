'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const period = require('../assets/rp-sales-period');
const dailyMetrics = require('../rp-projection').buildDailySalesMetrics;

assert.deepEqual(period.previousEqualRange('2026-11-24', '2026-11-30'), {
  start: '2026-11-17',
  end: '2026-11-23',
  days: 7
});
assert.deepEqual(period.previousEqualRange('2026-03-01', '2026-03-01'), {
  start: '2026-02-28',
  end: '2026-02-28',
  days: 1
});
assert.equal(period.previousEqualRange('2026-02-30', '2026-03-01'), null);
assert.equal(period.previousEqualRange('2026-12-02', '2026-12-01'), null);

// Selected-period daily average: inclusive days, including zero-sales days.
const sevenDays = { from: '2026-11-29', to: '2026-12-05' };
assert.equal(period.dailyAverage(175, sevenDays), 25);
assert.equal(period.dailyAverage(1182, sevenDays).toFixed(1), '168.9');
assert.equal(period.dailyAverage(0, sevenDays), 0);
assert.equal(period.dailyAverage(7, { from: '2026-12-05', to: '2026-12-05' }), 7);
assert.equal(period.dailyAverage(30, { from: '2026-11-01', to: '2026-11-30' }), 1);
assert.equal(period.dailyAverage(10, { from: '2026-12-05', to: '2026-12-01' }), null);
assert.match(period.dailyAverageHtml(175, sevenDays, 'zh'), /25\.0\/天/);
assert.match(period.dailyAverageHtml(175, sevenDays, 'en'), /25\.0\/day/);
assert.match(period.dailyAverageHtml(175, sevenDays, 'id'), /25\.0\/hari/);
assert.equal(period.dailyAverageHtml(10, null, 'zh'), '');

const rows = [
  { sku_code: 'A', country: 'ID' },
  { sku_code: 'A', country: 'ID', target_warehouse: 'Medan' },
  { sku_code: 'B', country: 'ID' },
  { sku_code: 'C', country: 'ID' },
  { sku_code: 'D', country: 'ID' }
];
const metrics = period.buildMetrics(rows, {
  'A|ID': { current_qty: 100, previous_qty: 200 },
  'B|ID': { current_qty: 60, previous_qty: 100 },
  'C|ID': { current_qty: 80, previous_qty: 100 },
  'D|ID': { current_qty: 140, previous_qty: 100 }
});
assert.equal(metrics.uniqueCount, 4, 'duplicate SKU-country rows must count once');
assert.equal(metrics.decreaseTotal, 160);
assert.equal(metrics.increaseTotal, 40);
assert.equal(metrics.byKey['A|ID'].direction, 'down');
assert.equal(metrics.byKey['A|ID'].contribution, 62.5);
assert.equal(metrics.byKey['A|ID'].sortValue, -62.5);
assert.equal(metrics.byKey['B|ID'].contribution, 25);
assert.equal(metrics.byKey['C|ID'].contribution, 12.5);
assert.equal(metrics.byKey['D|ID'].direction, 'up');
assert.equal(metrics.byKey['D|ID'].contribution, 100);
assert.equal(metrics.byKey['D|ID'].sortValue, 100);
assert.equal(metrics.summary.current, 380);
assert.equal(metrics.summary.previous, 500);

assert.deepEqual(period.comparison(6, 0), { kind: 'new', percent: null });
assert.deepEqual(period.comparison(0, 4), { kind: 'down', percent: -100 });
assert.deepEqual(period.comparison(4, 4), { kind: 'flat', percent: 0 });


// Rolling 7/14/30-day KPIs must stay anchored to today even when the daily table
// displays a historical or future custom range.
const dailyMap = {};
for (let day = 10; day <= 25; day++) {
  dailyMap[`2026-11-${String(day).padStart(2, '0')}`] = 2;
}
for (let day = 26; day <= 30; day++) {
  dailyMap[`2026-11-${day}`] = 5;
}
dailyMap['2026-12-01'] = 5;
dailyMap['2026-12-02'] = 5;
[10, 20, 30, 40, 50, 60, 70].forEach((qty, index) => {
  dailyMap[`2026-12-${String(index + 3).padStart(2, '0')}`] = qty;
});
dailyMap['2026-12-10'] = 9999; // Future display dates must not leak into rolling KPIs.
const anchoredMetrics = dailyMetrics(dailyMap, '2026-12-09');
assert.equal(anchoredMetrics.last_7_days, 280, 'last 7 days must be Dec 3–9, not the last 7 selected display dates');
assert.equal(anchoredMetrics.last_14_days, 315, 'last 14 days must be Nov 26–Dec 9');
assert.equal(anchoredMetrics.last_30_days, 347, 'last 30 days must be Nov 10–Dec 9');
assert.equal(anchoredMetrics.previous_7_days, 35);
assert.equal(anchoredMetrics.previous_14_days, 28);
assert.equal(anchoredMetrics.previous_30_days, 0);
assert.equal(anchoredMetrics.avg_daily_sales, 11.57, 'daily average must use the full rolling 30-day window');
assert.equal(anchoredMetrics.trend, 'up');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const ciFilter = fs.readFileSync(path.join(root, 'assets', 'ci-single-date-filter.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

assert.ok(server.includes("const periodMetrics = buildDailySalesMetrics(dailyMap, todayDate);"), 'daily forecast rolling KPIs must use today as their anchor');
assert.ok(server.includes("const endDate = displayEndDate > todayDate ? displayEndDate : todayDate;"), 'daily sales query must include today even when the selected display range ends in the past');
assert.ok(server.includes("const startDate = comparisonStartDate && displayStartDate < comparisonStartDate ? displayStartDate : (comparisonStartDate || displayStartDate);"), 'daily sales query must include both the selected display range and the 60-day comparison window');
assert.ok(server.includes("const daily = dates.map(d => dailyMap[d] || 0);"), 'daily date columns must continue to follow the selected display range');
assert.ok(!server.includes("const last7 = daily.slice(-7)"), 'rolling KPIs must not be calculated from the selected display-date array');
assert.ok(server.includes("/api/replenishment-suggestions/sales-period"), 'period sales API route must exist');
assert.ok(server.includes("buildSalesDataScopeFilter(req, 'sr')"), 'period sales API must enforce sales data scope');
assert.ok(server.includes('sr.is_valid_order = 1'), 'period sales API must exclude invalid orders');
assert.ok(server.includes("shop_platform LIKE '%线上%'"), 'online period sales must use the online channel filter');
assert.ok(server.includes("shop_platform LIKE '%线下%'"), 'offline period sales must use the offline channel filter');
assert.ok(app.includes("key:'sales_period'"), 'monthly forecast must define the selected-period sales column');
assert.ok(app.includes("key:'sales_contribution'"), 'monthly forecast must define the sales contribution column');
assert.ok(app.includes('rpSalesPeriodRange'), 'monthly forecast cache key must include the selected period');
assert.ok(app.includes('buildQuickRanges(new Date())'), 'sales-period header should display the selected quick-range label when dates match a preset');
assert.ok(ciFilter.includes('mountCIDateRangePicker'), 'forecast date picker must reuse the CI range-picker implementation');
assert.ok(html.indexOf('assets/rp-sales-period.js') < html.indexOf('app.js'), 'sales period helper must load before app.js');
assert.ok(app.includes('rpSalesPeriodExportCellText'), 'forecast Excel export must include period sales analysis');

console.log('rp-sales-period: PASS');
