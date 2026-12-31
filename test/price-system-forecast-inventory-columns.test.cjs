'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildForecastMetricMap, findProjectedWacCostField, isOfflinePriceSystemChannel, buildPriceSystemForecastAverageColumn, buildPriceSystemSalesChannelFilter } = require('../price-system-api');

test('total forecast metrics aggregate live available stock and keep the monthly average per SKU', () => {
  const metrics = buildForecastMetricMap([
    { sku_code: 'SKU-A', avg_sales_period: 20, total_avg_sales_period: 32, available_qty: 10 },
    { sku_code: 'SKU-A', avg_sales_period: 20, total_avg_sales_period: 32, available_qty: 20 },
    { sku_code: 'SKU-B', avg_sales_period: 0, total_avg_sales_period: 0, available_qty: 7 }
  ]);

  assert.deepEqual(metrics.get('SKU-A'), {
    avg_sales_period: 20,
    total_avg_sales_period: 32,
    available_qty: 30,
    available_turnover: 1.5
  });
  assert.deepEqual(metrics.get('SKU-B'), {
    avg_sales_period: 0,
    total_avg_sales_period: 0,
    available_qty: 7,
    available_turnover: null
  });
});

test('price system data reads forecast average sales and latest inventory inbound age', () => {
  const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');
  assert.match(api, /MAX\(last_inbound_date\) AS last_inbound_date/);
  assert.match(api, /FROM replenishment_suggestions rs LEFT JOIN inventory i ON/);
  assert.ok(api.includes("'SELECT rs.sku_code, ' + buildPriceSystemForecastAverageColumn() + ' AS avg_sales_period"));
  assert.match(api, /days_since_last_inbound/);
  assert.match(api, /forecast_stats_days/);
});

test('price system places forecast average before stock and available turnover after stock', () => {
  const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');
  const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(ui, /tr\('category'\).*tr\('sku'\).*psSalesPeriodHeaderHtml\(\).*tr\('salesContribution'\).*forecastAverageLabel\(\).*tr\('stock'\).*tr\('availableTurnover'\).*tr\('projectedWac'\)/s);
  assert.match(ui, /data-ps-sales-period/);
  assert.match(ui, /data-ps-sales-contribution/);
  assert.match(ui, /mountCIDateRangePicker/);
  assert.match(ui, /psApplySalesPeriodRange/);
  assert.match(ui, /PS_SALES_PERIOD_STORAGE_KEY='ps_sales_period_range'/);
  assert.doesNotMatch(ui, /_rpSalesPeriodRange/);
  assert.match(ui, /__sales_period/);
  assert.match(ui, /__sales_contribution/);
  assert.match(ui, /class="ps-stock-meta"/);
  assert.match(ui, /r\.forecast_avg_sales/);
  assert.match(ui, /r\.available_turnover/);
  assert.match(ui, /r\.days_since_last_inbound/);
  assert.match(ui, /r\.projected_wac/);
  assert.match(ui, /__projected_wac/);
  assert.match(ui, /function projectedWacPopoverHtml/);
  assert.match(ui, /function psBindProjectedWacPopover/);
  assert.match(ui, /el\.innerHTML=html;psBindProjectedWacPopover\(\);psBindCalculationPopover\(\);const viewNode=/);
  assert.match(ui, /data-ps-projected-wac="1"/);
  assert.match(ui, /ps-wac-result-highlight/);
  assert.doesNotMatch(ui, /projectedWacTitle/);
  assert.match(api, /projectedInboundBatchesBySku/);
  assert.match(api, /buildWeekdaySalesWeights/);
  assert.match(api, /projected_wac_meta/);
  assert.match(api, /rs\.avg_sales_period AS total_avg_sales_period/);
  assert.match(api, /dep === 'projected_wac' && vars\[dep\] == null/);
  assert.match(api, /dependency === 'projected_wac' && variables\[dependency\] == null/);
  assert.match(api, /quantity_unknown/);
  assert.match(api, /incomplete_inbound_batch_data/);
  assert.match(api, /unassigned transit/);
  assert.match(api, /unbatchedRows/);
  assert.match(api, /domesticRows/);
  assert.match(api, /ci_logistics_status/);
  assert.match(api, /overAllocatedBatchIds/);
  assert.match(api, /projection\.inbound_batches/);
  assert.match(api, /projection\.inbound_batch_count/);
  assert.match(ui, /tr\('daysSinceInboundUnknown'\)/);
});

test('Excel export includes the new forecast and stock-age columns', () => {
  const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');
  const exportStart = ui.indexOf('window.psExportExcel=async function(){');
  const exportEnd = ui.indexOf('window.psDeactivateScheme', exportStart);
  const exportCode = ui.slice(exportStart, exportEnd);
  assert.match(exportCode, /case '__sales_period'[\s\S]*case '__sales_contribution'[\s\S]*case '__forecast_avg_sales'[\s\S]*case '__stock_qty'[\s\S]*daysSinceLastInbound|days_since_last_inbound/);
  assert.match(exportCode, /case '__projected_wac'/);
  assert.match(exportCode, /const columnIndex=systemExportColumns\.length\+index/);
});


test('price system sales period is scoped to the selected scheme and compares equal-length periods', () => {
  const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(api.includes("app.get('/api/price-system/schemes/:id/sales-period'"));
  assert.ok(api.includes('priceSalesPreviousEqualRange(start, end)'));
  assert.ok(api.includes("buildSalesDataScopeFilter(req, 'sr')"));
  assert.ok(api.includes('sr.is_valid_order = 1'));
  assert.ok(api.includes("COALESCE(sr.country, '') = ?"));
  const route = api.split("app.get('/api/price-system/schemes/:id/sales-period'")[1].split("app.post(")[0];
  assert.doesNotMatch(route, /shopFilter|shop_platform|shop_name|channelFilter|sr\.remark/);
  assert.match(route, /salesScopeFilter\.sql/);
  assert.match(route, /salesScopeFilter\.params/);
  assert.match(route, /scheme\.brand/);
  assert.ok(server.includes('buildSalesDataScopeFilter, salesOrderDateExpr'));
});

test('price schemes use Total Forecast across all channels while retaining channel classification', () => {
  for (const channel of ['Shopee', 'TikTok Shop', 'Tokopedia', 'Online', '线上渠道']) {
    const filter = buildPriceSystemSalesChannelFilter(channel);
    assert.equal(filter.sql, '');
    assert.ok(!filter.sql.includes('sr.remark'));
    assert.deepEqual(filter.params, []);
    assert.equal(buildPriceSystemForecastAverageColumn(channel), 'COALESCE(rs.online_avg_sales_period, 0) + COALESCE(rs.offline_avg_sales_period, 0)');
    assert.equal(isOfflinePriceSystemChannel(channel), false);
  }

  for (const channel of ['Offline', 'Offline Dealer', '线下经销', 'Distributor']) {
    const filter = buildPriceSystemSalesChannelFilter(channel);
    assert.equal(filter.sql, '');
    assert.deepEqual(filter.params, []);
    assert.equal(buildPriceSystemForecastAverageColumn(channel), 'COALESCE(rs.online_avg_sales_period, 0) + COALESCE(rs.offline_avg_sales_period, 0)');
    assert.equal(isOfflinePriceSystemChannel(channel), true);
  }
});


test('sales period arrows keep red and green colors in monthly forecast and price system tables', () => {
  const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.includes('.rp-monthly-table .rp-daily-change-up{color:#16834a!important}'));
  assert.ok(html.includes('.rp-monthly-table .rp-daily-change-down{color:#e5484d!important}'));
  assert.ok(html.includes('<script src="app.js"></script>'));
  assert.ok(html.includes('price-system.js?v=20261205-calc-breakdown-7'));
  assert.ok(ui.includes('#ps-root .ps-sales-period-change.up,#ps-root .ps-sales-contribution.up{color:#16834a!important}'));
  assert.ok(ui.includes('#ps-root .ps-sales-period-change.down,#ps-root .ps-sales-contribution.down{color:#e5484d!important}'));
});

test('new Landing Cost is detected without confusing the current WAC sync field', () => {
  const field = findProjectedWacCostField([
    { field_key: 'landing_cost', field_name: 'Landing Cost', field_type: 'amount', sync_wac: 1 },
    { field_key: 'landing_cost_vs_wac', field_name: 'Landing Cost vs WAC %', field_type: 'formula', sync_wac: 0 },
    { field_key: 'new_landing_cost', field_name: 'New Landing Cost IDR', field_type: 'formula', sync_wac: 0 }
  ]);
  assert.equal(field.field_key, 'new_landing_cost');
});

test('ambiguous incoming Landing Cost fields fail closed', () => {
  const field = findProjectedWacCostField([
    { field_key: 'new_landing_cost_idr', field_name: 'New Landing Cost IDR', field_type: 'amount', sync_wac: 0 },
    { field_key: 'new_landing_cost_usd', field_name: 'New Landing Cost USD', field_type: 'amount', sync_wac: 0 }
  ]);
  assert.equal(field, null);
});

test('combined average keeps decimals without multiplying demand across warehouses', () => {
  const result = buildForecastMetricMap([45, 0].map(available_qty => ({
    sku_code: 'RDM612RGB', available_qty, avg_sales_period: 156 + 15.33, total_avg_sales_period: 171.33
  }))).get('RDM612RGB');
  assert.equal(result.avg_sales_period, 171.33);
  assert.equal(result.available_turnover, 0.3);
});
