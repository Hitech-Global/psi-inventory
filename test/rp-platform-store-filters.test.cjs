'use strict';
// Regression guard for platform/store sales import and forecast filtering.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const bigSellerAdapter = require('../assets/bigseller-sales-import.js');

const app = fs.readFileSync('app.js', 'utf8');
const server = fs.readFileSync('server.js', 'utf8');
const salesImport = fs.readFileSync('sales-import-service.js', 'utf8');
const bigSeller = fs.readFileSync('assets/bigseller-sales-import.js', 'utf8');
const sqlite = fs.readFileSync('db-sqlite.js', 'utf8');
const postgres = fs.readFileSync('db-pg.js', 'utf8');
const productionDb = fs.readFileSync('db.js', 'utf8');

function routeBody(path) {
  const start = server.indexOf("app.get('" + path + "'");
  assert.notEqual(start, -1, 'route exists: ' + path);
  const next = server.indexOf("\napp.", start + 8);
  return server.slice(start, next < 0 ? server.length : next);
}

test('forecast page exposes cascading Platform and Platform Store filters and includes them in view identity', () => {
  assert.match(app, /id="rp-platform"/);
  assert.match(app, /id="rp-platform-store"/);
  assert.match(app, /async function loadRpSalesFilterOptions/);
  assert.match(app, /async function onRpPlatformChange/);
  assert.match(app, /platform_store=.*encodeURIComponent\(ps\)/);
  assert.match(app, /'ps='\+e\(document\.getElementById\('rp-platform-store'\)/);
  assert.match(app, /platform_store:document\.getElementById\('rp-platform-store'\)/);
});

test('sales imports preserve source Platform and Platform Store separately from online/offline channel', () => {
  assert.match(salesImport, /platform: String\(item && item\.platform/);
  assert.match(salesImport, /platform_store: String\(item && item\.platform_store/);
  assert.match(salesImport, /platform_store: row\.platform_store/);
  assert.match(bigSeller, /platform: platform,/);
  assert.match(bigSeller, /platform_store: store,/);
  assert.match(sqlite, /ADD COLUMN platform TEXT/);
  assert.match(sqlite, /ADD COLUMN platform_store TEXT/);
  assert.match(postgres, /ADD COLUMN IF NOT EXISTS platform TEXT/);
  assert.match(postgres, /ADD COLUMN IF NOT EXISTS platform_store TEXT/);
});

test('daily, monthly, period-comparison and historical sales APIs all apply platform/store filters', () => {
  assert.match(server, /sales-filter-options/);
  assert.match(routeBody('/api/replenishment-suggestions/daily-sales'), /platformStoreFilter\.sql/);
  assert.match(routeBody('/api/replenishment-suggestions/monthly-sales'), /platformStoreFilter\.sql/);
  assert.match(routeBody('/api/replenishment-suggestions/sales-period'), /platformStoreFilter\.sql/);
  assert.match(routeBody('/api/replenishment-suggestions/historical-sales'), /platformStoreFilter\.sql/);
});


test('platform/store filters only narrow online sales; total and offline keep all offline sales', () => {
  const start = server.indexOf('function buildSalesPlatformStoreFilter(req, alias) {');
  const end = server.indexOf('\n\n// 订单预测页平台/店铺筛选选项', start);
  assert.ok(start >= 0 && end > start, 'platform/store filter helper exists');
  const context = {};
  vm.runInNewContext(server.slice(start, end) + '\nthis.buildSalesPlatformStoreFilter = buildSalesPlatformStoreFilter;', context);

  const total = context.buildSalesPlatformStoreFilter({
    query: { platform: 'Shopee', platform_store: 'Redragon Official Store' }
  }, 'sr');
  assert.match(total.sql, /shop_platform LIKE '%线下%'/);
  assert.match(total.sql, /shop_platform LIKE '%线上%'/);
  assert.match(total.sql, /LOWER\(TRIM\(COALESCE\(sr\.platform, ''\)\)\)/);
  assert.match(total.sql, /LOWER\(TRIM\(COALESCE\(sr\.platform_store, ''\)\)\)/);
  assert.deepEqual(Array.from(total.params), ['Shopee', 'Redragon Official Store']);

  const online = context.buildSalesPlatformStoreFilter({
    query: { tab: 'online', platform: 'TikTok' }
  }, 'sr');
  assert.doesNotMatch(online.sql, /线下/);
  assert.match(online.sql, /sr\.platform/);
  assert.deepEqual(Array.from(online.params), ['TikTok']);

  const offline = context.buildSalesPlatformStoreFilter({
    query: { tab: 'offline', platform: 'Shopee', platform_store: 'Redragon Official Store' }
  }, 'sr');
  assert.equal(offline.sql, '');
  assert.deepEqual(Array.from(offline.params), []);

  const unfiltered = context.buildSalesPlatformStoreFilter({ query: {} }, 'sr');
  assert.equal(unfiltered.sql, '');
  assert.deepEqual(Array.from(unfiltered.params), []);
});

test('platform and store dropdown options are sourced only from online sales', () => {
  const body = routeBody('/api/replenishment-suggestions/sales-filter-options');
  assert.match(body, /shop_platform LIKE '%线上%'/);
  assert.doesNotMatch(body, /shop_platform LIKE '%线下%'/);
  assert.match(body, /LOWER\(TRIM\(COALESCE\(platform/);
  assert.match(body, /LOWER\(TRIM\(\?\)\)/);
  assert.match(body, /GROUP BY LOWER\(TRIM\(platform\)\)/);
  assert.match(body, /GROUP BY LOWER\(TRIM\(platform_store\)\)/);
});

test('BigSeller import recognizes English and Chinese platform/store header variants', () => {
  function parse(headers) {
    const rows = [
      headers,
      ['2026-12-08 10:00', 'ORDER-1', '', '已完成', 'SKU-1', 1, 10, 10, 10, 'Shopee', 'Redragon Official Store (Indonesia)']
    ];
    return bigSellerAdapter.parseBigSellerWorkbook(
      { SheetNames: ['Orders'], Sheets: { Orders: {} } },
      'sales.xlsx',
      { utils: { sheet_to_json: () => rows } }
    );
  }

  const english = parse([
    'Order Time', 'Order No', 'Order Tag', 'Order Status', 'SKU', 'Quantity',
    'Product Cost', 'Unit Price', 'Product Total', 'Platform Name', 'Store Name'
  ]);
  assert.ok(english);
  assert.equal(english.records[0].platform, 'Shopee');
  assert.equal(english.records[0].platform_store, 'Redragon Official Store (Indonesia)');
  assert.equal(english.records[0].shop_platform, '线上渠道');
  assert.equal(english.records[0].country, '印度尼西亚');

  const chinese = parse([
    '下单时间', '订单号', '订单标记', '订单状态', '商品SKU', '数量',
    '商品成本', '单价', '商品总价', '平台名称', '店铺名称'
  ]);
  assert.ok(chinese);
  assert.equal(chinese.records[0].platform, 'Shopee');
  assert.equal(chinese.records[0].platform_store, 'Redragon Official Store (Indonesia)');
});

test('production PostgreSQL startup migration adds sales platform/store columns and backfills explicit legacy remarks', () => {
  assert.match(productionDb, /ALTER TABLE sales_records ADD COLUMN IF NOT EXISTS platform TEXT/);
  assert.match(productionDb, /ALTER TABLE sales_records ADD COLUMN IF NOT EXISTS platform_store TEXT/);
  assert.match(productionDb, /UPDATE sales_records SET platform = CASE/);
  assert.match(productionDb, /migration_sales_platform_store_backfill_v1/,'legacy platform/store backfill must be guarded by a one-time migration marker');
  const backfillStart = productionDb.indexOf('DO $sales_platform_store_backfill  assert.match(productionDb, /substring\(remark from '平台=/);
  assert.match(productionDb, /substring\(remark from '店铺=/);
  assert.match(productionDb, /idx_sales_records_platform_store ON sales_records\(country, platform, platform_store\)/);
});

test('platform/store filters do not enter the core inventory and purchase forecast query', () => {
  const forecast = routeBody('/api/replenishment-suggestions');
  assert.doesNotMatch(forecast, /buildSalesPlatformStoreFilter|platform_store/);
});


test('monthly-sales query separates online, offline and total while applying platform/store only to online rows', () => {
  const body = routeBody('/api/replenishment-suggestions/monthly-sales');
  assert.match(body, /const tab = \['online', 'offline'\]/);
  assert.match(body, /if \(tab === 'online'\)/);
  assert.match(body, /if \(tab === 'offline'\)/);
  assert.match(body, /salesSkuSql \+= channelFilter \+ platformStoreFilter\.sql/);
  assert.match(body, /is_valid_order = 1\$\{channelFilter\}\$\{platformStoreFilter\.sql\}/);
  assert.match(body, /salesOnlySql \+= channelFilter \+ platformStoreFilter\.sql/);
});

test('monthly forecast binds channel month columns to filtered monthly-sales response and keeps offline independent', () => {
  assert.match(app, /function rpMonthlySalesUrl\(tab\)/);
  assert.match(app, /'&tab='\+encodeURIComponent\(targetTab\)/);
  assert.match(app, /function rpHasPlatformStoreFilter\(\)/);
  assert.match(app, /snapshot\.monthlySalesRequestId!==requestId/);
  assert.match(app, /async function rpRefreshMonthlySalesForFilters\(tab\)/);
  assert.match(app, /rpRefreshMonthlySalesForFilters\(channel\)/);
  assert.match(app, /rpFilteredMonthlySalesQty\(monthlySales,salesMapKey,monthKeys\[3\]/);
  assert.match(app, /rpFilteredMonthlySalesQty\(monthlySales,salesMapKey,monthKeys\[0\]/);
  assert.match(app, /monthlySalesFilterKey===rpMonthlySalesFilterKey\(channel\)/);
});

test('filtered rolling averages update sales analysis while inventory allocation and purchase suggestions retain baseline values', () => {
  assert.match(app, /rpFetchSalesStatsData\('online'\)/);
  assert.match(app, /if\(isOnline&&rpHasPlatformStoreFilter\(\)\)/);
  assert.match(app, /c\.ofaPeriod=r\.offline_avg_sales_period\|\|0/);
  assert.match(app, /var rawAvgSalesPeriod=isOnline\?/);
  assert.match(app, /var pctPeriod=totalAvgPeriod>0\?\(rawAvgSalesPeriod\/totalAvgPeriod\*100\):0/);
  assert.match(app, /c\.avgSalesPeriodAllocation=rawAvgSalesPeriod/);
  assert.match(app, /avgSalesPeriodAllocation\/t\.totalAvgPeriod/);
  assert.match(app, /c\.suggestedQty = isOnline \? \(r\.online_suggested_qty\|\|0\) : \(r\.offline_suggested_qty\|\|0\)/);
});

test('filtered monthly sales helpers treat a missing month as zero, and failed API data as fallback', () => {
  const start = app.indexOf('function rpFilteredMonthlySalesQty(');
  const end = app.indexOf('\nasync function rpApplySalesPeriodRange(range)', start);
  assert.ok(start >= 0 && end > start, 'filtered sales helpers exist');
  const context = {};
  vm.runInNewContext(
    app.slice(start, end) +
    '\nthis.rpFilteredMonthlySalesQty=rpFilteredMonthlySalesQty;' +
    '\nthis.rpFilteredMonthlyAverage=rpFilteredMonthlyAverage;',
    context
  );
  const monthly = {'SKU-1|印度尼西亚': {'2026-12': 12}};
  assert.equal(context.rpFilteredMonthlySalesQty(monthly, 'SKU-1|印度尼西亚', '2026-12', 99, true), 12);
  assert.equal(context.rpFilteredMonthlySalesQty(monthly, 'SKU-1|印度尼西亚', '2026-11', 99, true), 0);
  assert.equal(context.rpFilteredMonthlySalesQty(monthly, 'SKU-1|印度尼西亚', '2026-11', 99, false), 99);
  const stats = {'SKU-1|印度尼西亚': {current_qty: 900}};
  assert.equal(context.rpFilteredMonthlyAverage(stats, 'SKU-1|印度尼西亚', 90, 50), 300);
  assert.equal(context.rpFilteredMonthlyAverage({}, 'SKU-1|印度尼西亚', 90, 50), 0);
  assert.equal(context.rpFilteredMonthlyAverage(null, 'SKU-1|印度尼西亚', 90, 50), 50);
});


test('forecast filter changes show localized loading, completion and failure feedback without replacing the table', () => {
  assert.match(app, /id="rp-filter-status" class="rp-filter-status"/);
  assert.match(app, /html\.renderReplenishment may resolve to a translated template/);
  assert.match(app, /rpStatusTable\.insertAdjacentHTML\('beforebegin'/);
  assert.match(app, /role="status" aria-live="polite"/);
  assert.match(app, /正在根据筛选条件更新数据/);
  assert.match(app, /筛选已更新/);
  assert.match(app, /筛选更新失败，请重试/);
  assert.match(app, /@keyframes rpFilterSpin/);
  assert.match(app, /function rpFilterLoadingStart\(\)/);
  assert.match(app, /function rpFilterLoadingFinish\(success\)/);
  assert.match(app, /async function rpRunFilterAction\(action\)/);
  assert.match(app, /setTimeout\(function\(\)[\s\S]*?\},1800\)/);
  assert.match(app, /async function onRpPlatformChange\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function onRpCountryChange\(skipDataReload\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function onRpBrandChange\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function onRpFilterChange\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function resetRpFilters\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function rpApplyFilterChangeCore\(\)[\s\S]*?await rpShowCachedViewOrLoad\(\)/);
});


test('previously filtered forecast views render from cache before any monthly-sales request', () => {
  const start = app.indexOf('async function rpApplyFilterChangeCore(){');
  const end = app.indexOf('\nasync function onRpPlatformChange(){', start);
  assert.ok(start >= 0 && end > start, 'central filter action exists');
  const core = app.slice(start, end);
  const cacheLookup = core.indexOf('var cached=rpGetViewNode(viewKey)');
  const cachedShow = core.indexOf('rpShowCachedViewOrLoad();');
  const firstNetworkWait = core.indexOf('await rpRefreshMonthlySalesForFilters');
  assert.ok(cacheLookup >= 0 && cachedShow > cacheLookup, 'cached view is looked up and shown');
  assert.ok(firstNetworkWait > cachedShow, 'cache-hit path displays before the network-wait path');
  assert.match(core, /if\(cached\)[\s\S]*?rpShowCachedViewOrLoad\(\);[\s\S]*?saveRpPreferences\(\);[\s\S]*?return true/);
});

test('cached forecast views restore the monthly-sales context that belongs to their filter key', () => {
  assert.match(app, /function rpStoreViewNode\(viewKey,container\)[\s\S]*?monthlySales:monthlyKey\?snapshot\.monthlySales:null/);
  const start = app.indexOf('async function rpShowCachedViewOrLoad(){');
  const end = app.indexOf('\n// ==================== RP WARM-RETURN-P1', start);
  const show = app.slice(start, end);
  assert.match(show, /cached\.monthlySalesFilterKey===monthlyKey&&cached\.monthlySales/);
  assert.ok(show.indexOf('snapshot.monthlySales=cached.monthlySales') < show.indexOf('rpShowView(viewKey)'));
});

test('platform and store filter option lists are cached per country/platform and invalidated on real data changes', () => {
  assert.match(app, /window\._rpSalesFilterOptionsCache/);
  assert.match(app, /optionCache\.get\(country\)/);
  assert.match(app, /entry\.storesByPlatform\[platformKey\]/);
  assert.match(app, /if\(window\._rpSalesFilterOptionsCache\)window\._rpSalesFilterOptionsCache\.clear\(\)/);
});

test('fast filter cache hits do not flash the loading strip; slow actions still show it', () => {
  assert.match(app, /var loadingTimer=setTimeout\(function\(\)[\s\S]*?loadingShown=true;\s*rpFilterLoadingStart\(\);\s*\},120\)/);
  assert.match(app, /if\(loadingShown\)rpFilterLoadingFinish\(success\)/);
});

test('resetting filters preserves previously cached filter views and response data', () => {
  const start = app.indexOf('async function resetRpFilters(){');
  const end = app.indexOf('\nfunction rpQuery(){', start);
  assert.ok(start >= 0 && end > start, 'reset filter handler exists');
  const reset = app.slice(start, end);
  assert.doesNotMatch(reset, /rpClearDataCache\(\)|rpClearAllViews\(\)/);
  assert.match(reset, /return rpApplyFilterChangeCore\(\)/);
});


test('cached forecast views restore the full calculation context before showing the table', async () => {
  const match = /async function rpShowCachedViewOrLoad\(\)\{[\s\S]*?\n\}/.exec(app);
  assert.ok(match, 'cached view restore function exists');
  const functionSource = match[0];
  const cached = {
    node: {},
    monthlySales: { 'SKU-1|ID': { '2026-12': 7 } },
    monthlySalesFilterKey: 'online|filter-key',
    channelData: { 'row-1': { id: 'row-1', _channelC: { online: { avgSalesPeriod: 7 } } } },
    rowData: null,
    historicalSales: { success: true, rows: [{ sku_code: 'SKU-1' }] }
  };
  const win = {
    _rpSnapshot: { status: 'ready', monthlySales: { stale: true }, monthlySalesFilterKey: 'stale' },
    _rpChannelData: {},
    _rpHistoricalSales: { stale: true }
  };
  let visibleAtShow = null;
  const sandbox = {
    window: win,
    RP_PERF: false,
    rpTab: 'online',
    rpMode: 'monthly',
    rpCurrentViewKey: () => 'online-monthly-filter-key',
    rpGetViewNode: () => cached,
    rpMonthlySalesFilterKey: () => 'online|filter-key',
    rpShowView: () => {
      visibleAtShow = {
        monthlySales: win._rpSnapshot.monthlySales,
        monthlySalesFilterKey: win._rpSnapshot.monthlySalesFilterKey,
        channelData: win._rpChannelData.online,
        historicalSales: win._rpHistoricalSales
      };
    },
    rpRestoreScroll: () => {},
    rpTouchView: () => {},
    rpReconcileEffectiveValues: () => {},
    updateRpFieldConfigBtn: () => {},
    loadRpWithHistorical: () => { throw new Error('cache hit must not load'); }
  };
  vm.createContext(sandbox);
  vm.runInContext(functionSource + '\nthis.run=rpShowCachedViewOrLoad;', sandbox);
  await sandbox.run();
  assert.deepEqual(visibleAtShow.monthlySales, cached.monthlySales);
  assert.equal(visibleAtShow.monthlySalesFilterKey, cached.monthlySalesFilterKey);
  assert.equal(visibleAtShow.channelData, cached.channelData);
  assert.equal(visibleAtShow.historicalSales, cached.historicalSales);
});

test('total forecast cached views restore their isolated row model', async () => {
  const match = /async function rpShowCachedViewOrLoad\(\)\{[\s\S]*?\n\}/.exec(app);
  assert.ok(match, 'cached view restore function exists');
  const functionSource = match[0];
  const rowData = { 'row-1': { totalAvg: 12, pool: 48 } };
  const win = { _rpSnapshot: { status: 'ready', monthlySales: {}, monthlySalesFilterKey: null }, _rpRowData: { stale: true } };
  const cached = { node: {}, monthlySales: null, monthlySalesFilterKey: null, rowData, channelData: null, historicalSales: null };
  const sandbox = {
    window: win, RP_PERF: false, rpTab: 'total', rpMode: 'monthly',
    rpCurrentViewKey: () => 'total-monthly-filter-key',
    rpGetViewNode: () => cached,
    rpMonthlySalesFilterKey: () => 'total|filter-key',
    rpShowView: () => {},
    rpRestoreScroll: () => {}, rpTouchView: () => {},
    rpReconcileEffectiveValues: () => {}, updateRpFieldConfigBtn: () => {},
    loadRpWithHistorical: () => { throw new Error('cache hit must not load'); }
  };
  vm.createContext(sandbox);
  vm.runInContext(functionSource + '\nthis.run=rpShowCachedViewOrLoad;', sandbox);
  await sandbox.run();
  assert.equal(win._rpRowData, rowData);
});

test('each cached monthly view stores its own row/channel model and historical sales result', () => {
  assert.match(app, /rowData:isMonthly&&rpTab==='total'\?\(window\._rpRowData\|\|null\):null/);
  assert.match(app, /channelData:isMonthly&&\(rpTab==='online'\|\|rpTab==='offline'\)/);
  assert.match(app, /historicalSales:window\._rpHistoricalSales\|\|null/);
  assert.match(app, /if\(!modelOnly\)window\._rpRowData=\{\};/);
});

test('historical filter results are cached per exact filter key instead of clearing every view in the tab', () => {
  const start = app.indexOf('async function fetchHistoricalSales(){');
  const end = app.indexOf('\nfunction loadRpWithHistorical(){', start);
  assert.ok(start >= 0 && end > start, 'historical sales loader exists');
  const loader = app.slice(start, end);
  assert.match(loader, /var requestedViewKey=rpCurrentViewKey\(\)/);
  assert.match(loader, /await rpFetchCached\(url\)/);
  assert.match(loader, /if\(rpCurrentViewKey\(\)!==requestedViewKey\)return/);
  assert.match(loader, /rpRemoveView\(requestedViewKey\)/);
  assert.doesNotMatch(loader, /rpClearViewForTab\(/);
  const clearStart = app.indexOf('function clearHistoricalSales(){');
  const clearEnd = app.indexOf('\nfunction historicalSalesPanelHtml(){', clearStart);
  const clear = app.slice(clearStart, clearEnd);
  assert.match(clear, /rpShowCachedViewOrLoad\(\)/);
  assert.doesNotMatch(clear, /rpClearViewForTab\(/);
});

test('forecast DOM cache retains two filter profiles across all tabs and modes', () => {
  assert.match(app, /var RP_MAX_DOM_VIEWS=12;/);
});

test('cold filter misses do not wait for preference persistence before rendering', () => {
  const start = app.indexOf('async function rpApplyFilterChangeCore(){');
  const end = app.indexOf('\nasync function onRpPlatformChange(){', start);
  const core = app.slice(start, end);
  assert.ok(core.indexOf('await rpShowCachedViewOrLoad()') < core.lastIndexOf('saveRpPreferences()'));
  assert.doesNotMatch(core, /await saveRpPreferences\(\)/);
});


test('clearing a forecast tab invalidates all filter variants for that tab only', () => {
  const start = app.indexOf('function rpClearViewForTab(tab){');
  const end = app.indexOf('\nfunction rpClearDataCache(){', start);
  assert.ok(start >= 0 && end > start, 'tab cache clearer exists');
  const removed = [];
  const views = {
    'total-monthly-filter-a': {},
    'total-daily-filter-a': {},
    'total-monthly-filter-b': {},
    'online-monthly-filter-a': {},
    'offline-monthly-filter-a': {}
  };
  const sandbox = {
    window: { _rpCache: { views } },
    rpRemoveView: (key) => { removed.push(key); delete views[key]; }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + '\nthis.run=rpClearViewForTab;', sandbox);
  sandbox.run('total');
  assert.deepEqual(removed.sort(), [
    'total-daily-filter-a',
    'total-monthly-filter-a',
    'total-monthly-filter-b'
  ]);
  assert.deepEqual(Object.keys(views).sort(), [
    'offline-monthly-filter-a',
    'online-monthly-filter-a'
  ]);
});
);
  const backfillEnd = productionDb.indexOf('END $sales_platform_store_backfill  assert.match(productionDb, /substring\(remark from '平台=/);
  assert.match(productionDb, /substring\(remark from '店铺=/);
  assert.match(productionDb, /idx_sales_records_platform_store ON sales_records\(country, platform, platform_store\)/);
});

test('platform/store filters do not enter the core inventory and purchase forecast query', () => {
  const forecast = routeBody('/api/replenishment-suggestions');
  assert.doesNotMatch(forecast, /buildSalesPlatformStoreFilter|platform_store/);
});


test('monthly-sales query separates online, offline and total while applying platform/store only to online rows', () => {
  const body = routeBody('/api/replenishment-suggestions/monthly-sales');
  assert.match(body, /const tab = \['online', 'offline'\]/);
  assert.match(body, /if \(tab === 'online'\)/);
  assert.match(body, /if \(tab === 'offline'\)/);
  assert.match(body, /salesSkuSql \+= channelFilter \+ platformStoreFilter\.sql/);
  assert.match(body, /is_valid_order = 1\$\{channelFilter\}\$\{platformStoreFilter\.sql\}/);
  assert.match(body, /salesOnlySql \+= channelFilter \+ platformStoreFilter\.sql/);
});

test('monthly forecast binds channel month columns to filtered monthly-sales response and keeps offline independent', () => {
  assert.match(app, /function rpMonthlySalesUrl\(tab\)/);
  assert.match(app, /'&tab='\+encodeURIComponent\(targetTab\)/);
  assert.match(app, /function rpHasPlatformStoreFilter\(\)/);
  assert.match(app, /snapshot\.monthlySalesRequestId!==requestId/);
  assert.match(app, /async function rpRefreshMonthlySalesForFilters\(tab\)/);
  assert.match(app, /rpRefreshMonthlySalesForFilters\(channel\)/);
  assert.match(app, /rpFilteredMonthlySalesQty\(monthlySales,salesMapKey,monthKeys\[3\]/);
  assert.match(app, /rpFilteredMonthlySalesQty\(monthlySales,salesMapKey,monthKeys\[0\]/);
  assert.match(app, /monthlySalesFilterKey===rpMonthlySalesFilterKey\(channel\)/);
});

test('filtered rolling averages update sales analysis while inventory allocation and purchase suggestions retain baseline values', () => {
  assert.match(app, /rpFetchSalesStatsData\('online'\)/);
  assert.match(app, /if\(isOnline&&rpHasPlatformStoreFilter\(\)\)/);
  assert.match(app, /c\.ofaPeriod=r\.offline_avg_sales_period\|\|0/);
  assert.match(app, /var rawAvgSalesPeriod=isOnline\?/);
  assert.match(app, /var pctPeriod=totalAvgPeriod>0\?\(rawAvgSalesPeriod\/totalAvgPeriod\*100\):0/);
  assert.match(app, /c\.avgSalesPeriodAllocation=rawAvgSalesPeriod/);
  assert.match(app, /avgSalesPeriodAllocation\/t\.totalAvgPeriod/);
  assert.match(app, /c\.suggestedQty = isOnline \? \(r\.online_suggested_qty\|\|0\) : \(r\.offline_suggested_qty\|\|0\)/);
});

test('filtered monthly sales helpers treat a missing month as zero, and failed API data as fallback', () => {
  const start = app.indexOf('function rpFilteredMonthlySalesQty(');
  const end = app.indexOf('\nasync function rpApplySalesPeriodRange(range)', start);
  assert.ok(start >= 0 && end > start, 'filtered sales helpers exist');
  const context = {};
  vm.runInNewContext(
    app.slice(start, end) +
    '\nthis.rpFilteredMonthlySalesQty=rpFilteredMonthlySalesQty;' +
    '\nthis.rpFilteredMonthlyAverage=rpFilteredMonthlyAverage;',
    context
  );
  const monthly = {'SKU-1|印度尼西亚': {'2026-12': 12}};
  assert.equal(context.rpFilteredMonthlySalesQty(monthly, 'SKU-1|印度尼西亚', '2026-12', 99, true), 12);
  assert.equal(context.rpFilteredMonthlySalesQty(monthly, 'SKU-1|印度尼西亚', '2026-11', 99, true), 0);
  assert.equal(context.rpFilteredMonthlySalesQty(monthly, 'SKU-1|印度尼西亚', '2026-11', 99, false), 99);
  const stats = {'SKU-1|印度尼西亚': {current_qty: 900}};
  assert.equal(context.rpFilteredMonthlyAverage(stats, 'SKU-1|印度尼西亚', 90, 50), 300);
  assert.equal(context.rpFilteredMonthlyAverage({}, 'SKU-1|印度尼西亚', 90, 50), 0);
  assert.equal(context.rpFilteredMonthlyAverage(null, 'SKU-1|印度尼西亚', 90, 50), 50);
});


test('forecast filter changes show localized loading, completion and failure feedback without replacing the table', () => {
  assert.match(app, /id="rp-filter-status" class="rp-filter-status"/);
  assert.match(app, /html\.renderReplenishment may resolve to a translated template/);
  assert.match(app, /rpStatusTable\.insertAdjacentHTML\('beforebegin'/);
  assert.match(app, /role="status" aria-live="polite"/);
  assert.match(app, /正在根据筛选条件更新数据/);
  assert.match(app, /筛选已更新/);
  assert.match(app, /筛选更新失败，请重试/);
  assert.match(app, /@keyframes rpFilterSpin/);
  assert.match(app, /function rpFilterLoadingStart\(\)/);
  assert.match(app, /function rpFilterLoadingFinish\(success\)/);
  assert.match(app, /async function rpRunFilterAction\(action\)/);
  assert.match(app, /setTimeout\(function\(\)[\s\S]*?\},1800\)/);
  assert.match(app, /async function onRpPlatformChange\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function onRpCountryChange\(skipDataReload\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function onRpBrandChange\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function onRpFilterChange\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function resetRpFilters\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function rpApplyFilterChangeCore\(\)[\s\S]*?await rpShowCachedViewOrLoad\(\)/);
});


test('previously filtered forecast views render from cache before any monthly-sales request', () => {
  const start = app.indexOf('async function rpApplyFilterChangeCore(){');
  const end = app.indexOf('\nasync function onRpPlatformChange(){', start);
  assert.ok(start >= 0 && end > start, 'central filter action exists');
  const core = app.slice(start, end);
  const cacheLookup = core.indexOf('var cached=rpGetViewNode(viewKey)');
  const cachedShow = core.indexOf('rpShowCachedViewOrLoad();');
  const firstNetworkWait = core.indexOf('await rpRefreshMonthlySalesForFilters');
  assert.ok(cacheLookup >= 0 && cachedShow > cacheLookup, 'cached view is looked up and shown');
  assert.ok(firstNetworkWait > cachedShow, 'cache-hit path displays before the network-wait path');
  assert.match(core, /if\(cached\)[\s\S]*?rpShowCachedViewOrLoad\(\);[\s\S]*?saveRpPreferences\(\);[\s\S]*?return true/);
});

test('cached forecast views restore the monthly-sales context that belongs to their filter key', () => {
  assert.match(app, /function rpStoreViewNode\(viewKey,container\)[\s\S]*?monthlySales:monthlyKey\?snapshot\.monthlySales:null/);
  const start = app.indexOf('async function rpShowCachedViewOrLoad(){');
  const end = app.indexOf('\n// ==================== RP WARM-RETURN-P1', start);
  const show = app.slice(start, end);
  assert.match(show, /cached\.monthlySalesFilterKey===monthlyKey&&cached\.monthlySales/);
  assert.ok(show.indexOf('snapshot.monthlySales=cached.monthlySales') < show.indexOf('rpShowView(viewKey)'));
});

test('platform and store filter option lists are cached per country/platform and invalidated on real data changes', () => {
  assert.match(app, /window\._rpSalesFilterOptionsCache/);
  assert.match(app, /optionCache\.get\(country\)/);
  assert.match(app, /entry\.storesByPlatform\[platformKey\]/);
  assert.match(app, /if\(window\._rpSalesFilterOptionsCache\)window\._rpSalesFilterOptionsCache\.clear\(\)/);
});

test('fast filter cache hits do not flash the loading strip; slow actions still show it', () => {
  assert.match(app, /var loadingTimer=setTimeout\(function\(\)[\s\S]*?loadingShown=true;\s*rpFilterLoadingStart\(\);\s*\},120\)/);
  assert.match(app, /if\(loadingShown\)rpFilterLoadingFinish\(success\)/);
});

test('resetting filters preserves previously cached filter views and response data', () => {
  const start = app.indexOf('async function resetRpFilters(){');
  const end = app.indexOf('\nfunction rpQuery(){', start);
  assert.ok(start >= 0 && end > start, 'reset filter handler exists');
  const reset = app.slice(start, end);
  assert.doesNotMatch(reset, /rpClearDataCache\(\)|rpClearAllViews\(\)/);
  assert.match(reset, /return rpApplyFilterChangeCore\(\)/);
});


test('cached forecast views restore the full calculation context before showing the table', async () => {
  const match = /async function rpShowCachedViewOrLoad\(\)\{[\s\S]*?\n\}/.exec(app);
  assert.ok(match, 'cached view restore function exists');
  const functionSource = match[0];
  const cached = {
    node: {},
    monthlySales: { 'SKU-1|ID': { '2026-12': 7 } },
    monthlySalesFilterKey: 'online|filter-key',
    channelData: { 'row-1': { id: 'row-1', _channelC: { online: { avgSalesPeriod: 7 } } } },
    rowData: null,
    historicalSales: { success: true, rows: [{ sku_code: 'SKU-1' }] }
  };
  const win = {
    _rpSnapshot: { status: 'ready', monthlySales: { stale: true }, monthlySalesFilterKey: 'stale' },
    _rpChannelData: {},
    _rpHistoricalSales: { stale: true }
  };
  let visibleAtShow = null;
  const sandbox = {
    window: win,
    RP_PERF: false,
    rpTab: 'online',
    rpMode: 'monthly',
    rpCurrentViewKey: () => 'online-monthly-filter-key',
    rpGetViewNode: () => cached,
    rpMonthlySalesFilterKey: () => 'online|filter-key',
    rpShowView: () => {
      visibleAtShow = {
        monthlySales: win._rpSnapshot.monthlySales,
        monthlySalesFilterKey: win._rpSnapshot.monthlySalesFilterKey,
        channelData: win._rpChannelData.online,
        historicalSales: win._rpHistoricalSales
      };
    },
    rpRestoreScroll: () => {},
    rpTouchView: () => {},
    rpReconcileEffectiveValues: () => {},
    updateRpFieldConfigBtn: () => {},
    loadRpWithHistorical: () => { throw new Error('cache hit must not load'); }
  };
  vm.createContext(sandbox);
  vm.runInContext(functionSource + '\nthis.run=rpShowCachedViewOrLoad;', sandbox);
  await sandbox.run();
  assert.deepEqual(visibleAtShow.monthlySales, cached.monthlySales);
  assert.equal(visibleAtShow.monthlySalesFilterKey, cached.monthlySalesFilterKey);
  assert.equal(visibleAtShow.channelData, cached.channelData);
  assert.equal(visibleAtShow.historicalSales, cached.historicalSales);
});

test('total forecast cached views restore their isolated row model', async () => {
  const match = /async function rpShowCachedViewOrLoad\(\)\{[\s\S]*?\n\}/.exec(app);
  assert.ok(match, 'cached view restore function exists');
  const functionSource = match[0];
  const rowData = { 'row-1': { totalAvg: 12, pool: 48 } };
  const win = { _rpSnapshot: { status: 'ready', monthlySales: {}, monthlySalesFilterKey: null }, _rpRowData: { stale: true } };
  const cached = { node: {}, monthlySales: null, monthlySalesFilterKey: null, rowData, channelData: null, historicalSales: null };
  const sandbox = {
    window: win, RP_PERF: false, rpTab: 'total', rpMode: 'monthly',
    rpCurrentViewKey: () => 'total-monthly-filter-key',
    rpGetViewNode: () => cached,
    rpMonthlySalesFilterKey: () => 'total|filter-key',
    rpShowView: () => {},
    rpRestoreScroll: () => {}, rpTouchView: () => {},
    rpReconcileEffectiveValues: () => {}, updateRpFieldConfigBtn: () => {},
    loadRpWithHistorical: () => { throw new Error('cache hit must not load'); }
  };
  vm.createContext(sandbox);
  vm.runInContext(functionSource + '\nthis.run=rpShowCachedViewOrLoad;', sandbox);
  await sandbox.run();
  assert.equal(win._rpRowData, rowData);
});

test('each cached monthly view stores its own row/channel model and historical sales result', () => {
  assert.match(app, /rowData:isMonthly&&rpTab==='total'\?\(window\._rpRowData\|\|null\):null/);
  assert.match(app, /channelData:isMonthly&&\(rpTab==='online'\|\|rpTab==='offline'\)/);
  assert.match(app, /historicalSales:window\._rpHistoricalSales\|\|null/);
  assert.match(app, /if\(!modelOnly\)window\._rpRowData=\{\};/);
});

test('historical filter results are cached per exact filter key instead of clearing every view in the tab', () => {
  const start = app.indexOf('async function fetchHistoricalSales(){');
  const end = app.indexOf('\nfunction loadRpWithHistorical(){', start);
  assert.ok(start >= 0 && end > start, 'historical sales loader exists');
  const loader = app.slice(start, end);
  assert.match(loader, /var requestedViewKey=rpCurrentViewKey\(\)/);
  assert.match(loader, /await rpFetchCached\(url\)/);
  assert.match(loader, /if\(rpCurrentViewKey\(\)!==requestedViewKey\)return/);
  assert.match(loader, /rpRemoveView\(requestedViewKey\)/);
  assert.doesNotMatch(loader, /rpClearViewForTab\(/);
  const clearStart = app.indexOf('function clearHistoricalSales(){');
  const clearEnd = app.indexOf('\nfunction historicalSalesPanelHtml(){', clearStart);
  const clear = app.slice(clearStart, clearEnd);
  assert.match(clear, /rpShowCachedViewOrLoad\(\)/);
  assert.doesNotMatch(clear, /rpClearViewForTab\(/);
});

test('forecast DOM cache retains two filter profiles across all tabs and modes', () => {
  assert.match(app, /var RP_MAX_DOM_VIEWS=12;/);
});

test('cold filter misses do not wait for preference persistence before rendering', () => {
  const start = app.indexOf('async function rpApplyFilterChangeCore(){');
  const end = app.indexOf('\nasync function onRpPlatformChange(){', start);
  const core = app.slice(start, end);
  assert.ok(core.indexOf('await rpShowCachedViewOrLoad()') < core.lastIndexOf('saveRpPreferences()'));
  assert.doesNotMatch(core, /await saveRpPreferences\(\)/);
});


test('clearing a forecast tab invalidates all filter variants for that tab only', () => {
  const start = app.indexOf('function rpClearViewForTab(tab){');
  const end = app.indexOf('\nfunction rpClearDataCache(){', start);
  assert.ok(start >= 0 && end > start, 'tab cache clearer exists');
  const removed = [];
  const views = {
    'total-monthly-filter-a': {},
    'total-daily-filter-a': {},
    'total-monthly-filter-b': {},
    'online-monthly-filter-a': {},
    'offline-monthly-filter-a': {}
  };
  const sandbox = {
    window: { _rpCache: { views } },
    rpRemoveView: (key) => { removed.push(key); delete views[key]; }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + '\nthis.run=rpClearViewForTab;', sandbox);
  sandbox.run('total');
  assert.deepEqual(removed.sort(), [
    'total-daily-filter-a',
    'total-monthly-filter-a',
    'total-monthly-filter-b'
  ]);
  assert.deepEqual(Object.keys(views).sort(), [
    'offline-monthly-filter-a',
    'online-monthly-filter-a'
  ]);
});
, backfillStart);
  assert.ok(backfillStart >= 0 && backfillEnd > backfillStart, 'backfill and completion marker must execute in one guarded PostgreSQL statement');
  const backfillBlock = productionDb.slice(backfillStart, backfillEnd);
  assert.ok(backfillBlock.indexOf('UPDATE sales_records SET platform = CASE') < backfillBlock.indexOf('INSERT INTO system_config'), 'completion marker must be written only after the backfill');
  assert.match(productionDb, /substring\(remark from '平台=/);
  assert.match(productionDb, /substring\(remark from '店铺=/);
  assert.match(productionDb, /idx_sales_records_platform_store ON sales_records\(country, platform, platform_store\)/);
});

test('platform/store filters do not enter the core inventory and purchase forecast query', () => {
  const forecast = routeBody('/api/replenishment-suggestions');
  assert.doesNotMatch(forecast, /buildSalesPlatformStoreFilter|platform_store/);
});


test('monthly-sales query separates online, offline and total while applying platform/store only to online rows', () => {
  const body = routeBody('/api/replenishment-suggestions/monthly-sales');
  assert.match(body, /const tab = \['online', 'offline'\]/);
  assert.match(body, /if \(tab === 'online'\)/);
  assert.match(body, /if \(tab === 'offline'\)/);
  assert.match(body, /salesSkuSql \+= channelFilter \+ platformStoreFilter\.sql/);
  assert.match(body, /is_valid_order = 1\$\{channelFilter\}\$\{platformStoreFilter\.sql\}/);
  assert.match(body, /salesOnlySql \+= channelFilter \+ platformStoreFilter\.sql/);
});

test('monthly forecast binds channel month columns to filtered monthly-sales response and keeps offline independent', () => {
  assert.match(app, /function rpMonthlySalesUrl\(tab\)/);
  assert.match(app, /'&tab='\+encodeURIComponent\(targetTab\)/);
  assert.match(app, /function rpHasPlatformStoreFilter\(\)/);
  assert.match(app, /snapshot\.monthlySalesRequestId!==requestId/);
  assert.match(app, /async function rpRefreshMonthlySalesForFilters\(tab\)/);
  assert.match(app, /rpRefreshMonthlySalesForFilters\(channel\)/);
  assert.match(app, /rpFilteredMonthlySalesQty\(monthlySales,salesMapKey,monthKeys\[3\]/);
  assert.match(app, /rpFilteredMonthlySalesQty\(monthlySales,salesMapKey,monthKeys\[0\]/);
  assert.match(app, /monthlySalesFilterKey===rpMonthlySalesFilterKey\(channel\)/);
});

test('filtered rolling averages update sales analysis while inventory allocation and purchase suggestions retain baseline values', () => {
  assert.match(app, /rpFetchSalesStatsData\('online'\)/);
  assert.match(app, /if\(isOnline&&rpHasPlatformStoreFilter\(\)\)/);
  assert.match(app, /c\.ofaPeriod=r\.offline_avg_sales_period\|\|0/);
  assert.match(app, /var rawAvgSalesPeriod=isOnline\?/);
  assert.match(app, /var pctPeriod=totalAvgPeriod>0\?\(rawAvgSalesPeriod\/totalAvgPeriod\*100\):0/);
  assert.match(app, /c\.avgSalesPeriodAllocation=rawAvgSalesPeriod/);
  assert.match(app, /avgSalesPeriodAllocation\/t\.totalAvgPeriod/);
  assert.match(app, /c\.suggestedQty = isOnline \? \(r\.online_suggested_qty\|\|0\) : \(r\.offline_suggested_qty\|\|0\)/);
});

test('filtered monthly sales helpers treat a missing month as zero, and failed API data as fallback', () => {
  const start = app.indexOf('function rpFilteredMonthlySalesQty(');
  const end = app.indexOf('\nasync function rpApplySalesPeriodRange(range)', start);
  assert.ok(start >= 0 && end > start, 'filtered sales helpers exist');
  const context = {};
  vm.runInNewContext(
    app.slice(start, end) +
    '\nthis.rpFilteredMonthlySalesQty=rpFilteredMonthlySalesQty;' +
    '\nthis.rpFilteredMonthlyAverage=rpFilteredMonthlyAverage;',
    context
  );
  const monthly = {'SKU-1|印度尼西亚': {'2026-12': 12}};
  assert.equal(context.rpFilteredMonthlySalesQty(monthly, 'SKU-1|印度尼西亚', '2026-12', 99, true), 12);
  assert.equal(context.rpFilteredMonthlySalesQty(monthly, 'SKU-1|印度尼西亚', '2026-11', 99, true), 0);
  assert.equal(context.rpFilteredMonthlySalesQty(monthly, 'SKU-1|印度尼西亚', '2026-11', 99, false), 99);
  const stats = {'SKU-1|印度尼西亚': {current_qty: 900}};
  assert.equal(context.rpFilteredMonthlyAverage(stats, 'SKU-1|印度尼西亚', 90, 50), 300);
  assert.equal(context.rpFilteredMonthlyAverage({}, 'SKU-1|印度尼西亚', 90, 50), 0);
  assert.equal(context.rpFilteredMonthlyAverage(null, 'SKU-1|印度尼西亚', 90, 50), 50);
});


test('forecast filter changes show localized loading, completion and failure feedback without replacing the table', () => {
  assert.match(app, /id="rp-filter-status" class="rp-filter-status"/);
  assert.match(app, /html\.renderReplenishment may resolve to a translated template/);
  assert.match(app, /rpStatusTable\.insertAdjacentHTML\('beforebegin'/);
  assert.match(app, /role="status" aria-live="polite"/);
  assert.match(app, /正在根据筛选条件更新数据/);
  assert.match(app, /筛选已更新/);
  assert.match(app, /筛选更新失败，请重试/);
  assert.match(app, /@keyframes rpFilterSpin/);
  assert.match(app, /function rpFilterLoadingStart\(\)/);
  assert.match(app, /function rpFilterLoadingFinish\(success\)/);
  assert.match(app, /async function rpRunFilterAction\(action\)/);
  assert.match(app, /setTimeout\(function\(\)[\s\S]*?\},1800\)/);
  assert.match(app, /async function onRpPlatformChange\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function onRpCountryChange\(skipDataReload\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function onRpBrandChange\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function onRpFilterChange\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function resetRpFilters\(\)[\s\S]*?return rpRunFilterAction/);
  assert.match(app, /async function rpApplyFilterChangeCore\(\)[\s\S]*?await rpShowCachedViewOrLoad\(\)/);
});


test('previously filtered forecast views render from cache before any monthly-sales request', () => {
  const start = app.indexOf('async function rpApplyFilterChangeCore(){');
  const end = app.indexOf('\nasync function onRpPlatformChange(){', start);
  assert.ok(start >= 0 && end > start, 'central filter action exists');
  const core = app.slice(start, end);
  const cacheLookup = core.indexOf('var cached=rpGetViewNode(viewKey)');
  const cachedShow = core.indexOf('rpShowCachedViewOrLoad();');
  const firstNetworkWait = core.indexOf('await rpRefreshMonthlySalesForFilters');
  assert.ok(cacheLookup >= 0 && cachedShow > cacheLookup, 'cached view is looked up and shown');
  assert.ok(firstNetworkWait > cachedShow, 'cache-hit path displays before the network-wait path');
  assert.match(core, /if\(cached\)[\s\S]*?rpShowCachedViewOrLoad\(\);[\s\S]*?saveRpPreferences\(\);[\s\S]*?return true/);
});

test('cached forecast views restore the monthly-sales context that belongs to their filter key', () => {
  assert.match(app, /function rpStoreViewNode\(viewKey,container\)[\s\S]*?monthlySales:monthlyKey\?snapshot\.monthlySales:null/);
  const start = app.indexOf('async function rpShowCachedViewOrLoad(){');
  const end = app.indexOf('\n// ==================== RP WARM-RETURN-P1', start);
  const show = app.slice(start, end);
  assert.match(show, /cached\.monthlySalesFilterKey===monthlyKey&&cached\.monthlySales/);
  assert.ok(show.indexOf('snapshot.monthlySales=cached.monthlySales') < show.indexOf('rpShowView(viewKey)'));
});

test('platform and store filter option lists are cached per country/platform and invalidated on real data changes', () => {
  assert.match(app, /window\._rpSalesFilterOptionsCache/);
  assert.match(app, /optionCache\.get\(country\)/);
  assert.match(app, /entry\.storesByPlatform\[platformKey\]/);
  assert.match(app, /if\(window\._rpSalesFilterOptionsCache\)window\._rpSalesFilterOptionsCache\.clear\(\)/);
});

test('fast filter cache hits do not flash the loading strip; slow actions still show it', () => {
  assert.match(app, /var loadingTimer=setTimeout\(function\(\)[\s\S]*?loadingShown=true;\s*rpFilterLoadingStart\(\);\s*\},120\)/);
  assert.match(app, /if\(loadingShown\)rpFilterLoadingFinish\(success\)/);
});

test('resetting filters preserves previously cached filter views and response data', () => {
  const start = app.indexOf('async function resetRpFilters(){');
  const end = app.indexOf('\nfunction rpQuery(){', start);
  assert.ok(start >= 0 && end > start, 'reset filter handler exists');
  const reset = app.slice(start, end);
  assert.doesNotMatch(reset, /rpClearDataCache\(\)|rpClearAllViews\(\)/);
  assert.match(reset, /return rpApplyFilterChangeCore\(\)/);
});


test('cached forecast views restore the full calculation context before showing the table', async () => {
  const match = /async function rpShowCachedViewOrLoad\(\)\{[\s\S]*?\n\}/.exec(app);
  assert.ok(match, 'cached view restore function exists');
  const functionSource = match[0];
  const cached = {
    node: {},
    monthlySales: { 'SKU-1|ID': { '2026-12': 7 } },
    monthlySalesFilterKey: 'online|filter-key',
    channelData: { 'row-1': { id: 'row-1', _channelC: { online: { avgSalesPeriod: 7 } } } },
    rowData: null,
    historicalSales: { success: true, rows: [{ sku_code: 'SKU-1' }] }
  };
  const win = {
    _rpSnapshot: { status: 'ready', monthlySales: { stale: true }, monthlySalesFilterKey: 'stale' },
    _rpChannelData: {},
    _rpHistoricalSales: { stale: true }
  };
  let visibleAtShow = null;
  const sandbox = {
    window: win,
    RP_PERF: false,
    rpTab: 'online',
    rpMode: 'monthly',
    rpCurrentViewKey: () => 'online-monthly-filter-key',
    rpGetViewNode: () => cached,
    rpMonthlySalesFilterKey: () => 'online|filter-key',
    rpShowView: () => {
      visibleAtShow = {
        monthlySales: win._rpSnapshot.monthlySales,
        monthlySalesFilterKey: win._rpSnapshot.monthlySalesFilterKey,
        channelData: win._rpChannelData.online,
        historicalSales: win._rpHistoricalSales
      };
    },
    rpRestoreScroll: () => {},
    rpTouchView: () => {},
    rpReconcileEffectiveValues: () => {},
    updateRpFieldConfigBtn: () => {},
    loadRpWithHistorical: () => { throw new Error('cache hit must not load'); }
  };
  vm.createContext(sandbox);
  vm.runInContext(functionSource + '\nthis.run=rpShowCachedViewOrLoad;', sandbox);
  await sandbox.run();
  assert.deepEqual(visibleAtShow.monthlySales, cached.monthlySales);
  assert.equal(visibleAtShow.monthlySalesFilterKey, cached.monthlySalesFilterKey);
  assert.equal(visibleAtShow.channelData, cached.channelData);
  assert.equal(visibleAtShow.historicalSales, cached.historicalSales);
});

test('total forecast cached views restore their isolated row model', async () => {
  const match = /async function rpShowCachedViewOrLoad\(\)\{[\s\S]*?\n\}/.exec(app);
  assert.ok(match, 'cached view restore function exists');
  const functionSource = match[0];
  const rowData = { 'row-1': { totalAvg: 12, pool: 48 } };
  const win = { _rpSnapshot: { status: 'ready', monthlySales: {}, monthlySalesFilterKey: null }, _rpRowData: { stale: true } };
  const cached = { node: {}, monthlySales: null, monthlySalesFilterKey: null, rowData, channelData: null, historicalSales: null };
  const sandbox = {
    window: win, RP_PERF: false, rpTab: 'total', rpMode: 'monthly',
    rpCurrentViewKey: () => 'total-monthly-filter-key',
    rpGetViewNode: () => cached,
    rpMonthlySalesFilterKey: () => 'total|filter-key',
    rpShowView: () => {},
    rpRestoreScroll: () => {}, rpTouchView: () => {},
    rpReconcileEffectiveValues: () => {}, updateRpFieldConfigBtn: () => {},
    loadRpWithHistorical: () => { throw new Error('cache hit must not load'); }
  };
  vm.createContext(sandbox);
  vm.runInContext(functionSource + '\nthis.run=rpShowCachedViewOrLoad;', sandbox);
  await sandbox.run();
  assert.equal(win._rpRowData, rowData);
});

test('each cached monthly view stores its own row/channel model and historical sales result', () => {
  assert.match(app, /rowData:isMonthly&&rpTab==='total'\?\(window\._rpRowData\|\|null\):null/);
  assert.match(app, /channelData:isMonthly&&\(rpTab==='online'\|\|rpTab==='offline'\)/);
  assert.match(app, /historicalSales:window\._rpHistoricalSales\|\|null/);
  assert.match(app, /if\(!modelOnly\)window\._rpRowData=\{\};/);
});

test('historical filter results are cached per exact filter key instead of clearing every view in the tab', () => {
  const start = app.indexOf('async function fetchHistoricalSales(){');
  const end = app.indexOf('\nfunction loadRpWithHistorical(){', start);
  assert.ok(start >= 0 && end > start, 'historical sales loader exists');
  const loader = app.slice(start, end);
  assert.match(loader, /var requestedViewKey=rpCurrentViewKey\(\)/);
  assert.match(loader, /await rpFetchCached\(url\)/);
  assert.match(loader, /if\(rpCurrentViewKey\(\)!==requestedViewKey\)return/);
  assert.match(loader, /rpRemoveView\(requestedViewKey\)/);
  assert.doesNotMatch(loader, /rpClearViewForTab\(/);
  const clearStart = app.indexOf('function clearHistoricalSales(){');
  const clearEnd = app.indexOf('\nfunction historicalSalesPanelHtml(){', clearStart);
  const clear = app.slice(clearStart, clearEnd);
  assert.match(clear, /rpShowCachedViewOrLoad\(\)/);
  assert.doesNotMatch(clear, /rpClearViewForTab\(/);
});

test('forecast DOM cache retains two filter profiles across all tabs and modes', () => {
  assert.match(app, /var RP_MAX_DOM_VIEWS=12;/);
});

test('cold filter misses do not wait for preference persistence before rendering', () => {
  const start = app.indexOf('async function rpApplyFilterChangeCore(){');
  const end = app.indexOf('\nasync function onRpPlatformChange(){', start);
  const core = app.slice(start, end);
  assert.ok(core.indexOf('await rpShowCachedViewOrLoad()') < core.lastIndexOf('saveRpPreferences()'));
  assert.doesNotMatch(core, /await saveRpPreferences\(\)/);
});


test('clearing a forecast tab invalidates all filter variants for that tab only', () => {
  const start = app.indexOf('function rpClearViewForTab(tab){');
  const end = app.indexOf('\nfunction rpClearDataCache(){', start);
  assert.ok(start >= 0 && end > start, 'tab cache clearer exists');
  const removed = [];
  const views = {
    'total-monthly-filter-a': {},
    'total-daily-filter-a': {},
    'total-monthly-filter-b': {},
    'online-monthly-filter-a': {},
    'offline-monthly-filter-a': {}
  };
  const sandbox = {
    window: { _rpCache: { views } },
    rpRemoveView: (key) => { removed.push(key); delete views[key]; }
  };
  vm.createContext(sandbox);
  vm.runInContext(app.slice(start, end) + '\nthis.run=rpClearViewForTab;', sandbox);
  sandbox.run('total');
  assert.deepEqual(removed.sort(), [
    'total-daily-filter-a',
    'total-monthly-filter-a',
    'total-monthly-filter-b'
  ]);
  assert.deepEqual(Object.keys(views).sort(), [
    'offline-monthly-filter-a',
    'online-monthly-filter-a'
  ]);
});
