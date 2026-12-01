'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const period = require('../assets/rp-sales-period');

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

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const ciFilter = fs.readFileSync(path.join(root, 'assets', 'ci-single-date-filter.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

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
