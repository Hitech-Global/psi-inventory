'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.join(__dirname, '..');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const routeStart = server.indexOf("app.get('/api/replenishment-suggestions/monthly-sales'");
const routeEnd = server.indexOf("app.get('/api/replenishment-suggestions',", routeStart);
assert(routeStart >= 0 && routeEnd > routeStart, 'monthly-sales route must exist');

let routeHandler;
const calls = [];
let poolCalls = 0;
const routeCtx = {
  app: {
    get: (name, _permission, handler) => {
      assert.equal(name, '/api/replenishment-suggestions/monthly-sales');
      routeHandler = handler;
    }
  },
  requireApiPermission: () => () => {},
  asyncHandler: fn => fn,
  buildSalesPlatformStoreFilter: () => ({ sql: ' AND sr.platform_store = ?', params: ['OS'] }),
  buildReplenishmentDataScopeFilter: () => ({ sql: ' AND rs.country_scope = ?', params: ['forecast-scope'] }),
  buildSalesDataScopeFilter: () => ({ sql: ' AND sr.country_scope = ?', params: ['sales-scope'] }),
  query: () => { throw new Error('monthly-sales must not use the synchronous DB query bridge'); },
  withAsyncPoolClient: async fn => {
    poolCalls++;
    return fn(async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('FROM replenishment_suggestions rs LEFT JOIN skus s')) {
        return [{ sku_code: 'SKU-A' }];
      }
      if (sql.includes('SELECT DISTINCT sr.sku_code') && !sql.includes('AS brand')) {
        return [{ sku_code: 'SKU-B' }];
      }
      if (sql.includes('COALESCE(SUM(sr.quantity), 0) AS total')) {
        return [{ sku_code: 'SKU-A', country: 'ID', y: '2026', mo: '05', total: 12 }];
      }
      if (sql.includes('AS brand')) {
        return [{ sku_code: 'SKU-B', country: 'ID', brand: 'Redragon', product_name: 'Mouse', model: 'M724', category: 'Mouse' }];
      }
      throw new Error('Unexpected monthly-sales SQL: ' + sql);
    });
  }
};
vm.runInNewContext(server.slice(routeStart, routeEnd), routeCtx, { timeout: 2000 });

async function invoke(query) {
  let body;
  let statusCode = 200;
  const res = {
    json: value => { body = value; return value; },
    status: code => { statusCode = code; return res; }
  };
  await routeHandler({ query }, res);
  return { body, statusCode };
}

(async () => {
  const result = await invoke({
    start: '2026-05',
    end: '2026-06',
    country: 'ID',
    brand: 'Redragon',
    keyword: 'M724',
    tab: 'online'
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.deepEqual(Array.from(result.body.columns), ['2026-05', '2026-06']);
  assert.equal(result.body.data['SKU-A|ID']['2026-05'], 12);
  assert.equal(result.body.salesOnlyRows[0].sku_code, 'SKU-B');
  assert.equal(poolCalls, 1, 'all monthly-sales reads should share one async pool client');
  assert.equal(calls.length, 4, 'forecast SKU, sales-only SKU, monthly totals, and sales-only rows should all be queried');

  const salesQueries = calls.filter(call => call.sql.includes('FROM sales_records'));
  assert.equal(salesQueries.length, 3);
  salesQueries.forEach(({ sql }) => {
    assert.match(sql, /sr\.order_date >= \?/,'date range should remain index-friendly');
    assert.match(sql, /sr\.is_valid_order = 1/);
    assert.match(sql, /shop_platform LIKE '%线上%'/);
    assert.match(sql, /sr\.platform_store = \?/);
    assert.equal(sql.includes('CASE WHEN length(sr.order_date)'), false);
  });
  assert(calls.some(call => call.params.includes('forecast-scope')));
  assert(calls.some(call => call.params.includes('sales-scope')));
  assert(calls.some(call => call.params.includes('OS')));
  assert(calls.some(call => call.params.includes('2026-05-01')));
  assert(calls.some(call => call.params.includes('2026-06-30')));

  const invalid = await invoke({ start: '', end: '2026-06' });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.body.error, 'start, end are required (YYYY-MM)');
  assert.equal(poolCalls, 1, 'invalid ranges must be rejected before opening an async DB client');
  console.log('rp-monthly-sales-async: PASS');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
