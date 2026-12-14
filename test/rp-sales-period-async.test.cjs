'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.join(__dirname, '..');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const routeStart = server.indexOf("app.get('/api/replenishment-suggestions/sales-period'");
const routeEnd = server.indexOf("app.get('/api/replenishment-suggestions/monthly-sales'", routeStart);
assert(routeStart >= 0 && routeEnd > routeStart, 'sales-period route must exist');

let routeHandler;
const calls = [];
let poolCalls = 0;
const routeCtx = {
  app: {
    get: (name, _permission, handler) => {
      assert.equal(name, '/api/replenishment-suggestions/sales-period');
      routeHandler = handler;
    }
  },
  requireApiPermission: () => () => {},
  asyncHandler: fn => fn,
  rpPreviousEqualRange: (start, end) => start && end && String(start) <= String(end)
    ? ({ start: '2026-05-02', end: '2026-05-31', days: 30 }) : null,
  buildSalesPlatformStoreFilter: () => ({ sql: ' AND sr.platform_store = ?', params: ['OS'] }),
  buildReplenishmentDataScopeFilter: () => ({ sql: ' AND rs.country_scope = ?', params: ['forecast-scope'] }),
  buildSalesDataScopeFilter: () => ({ sql: ' AND sr.country_scope = ?', params: ['sales-scope'] }),
  query: () => { throw new Error('sales-period must not use synchronous DB query bridge'); },
  withAsyncPoolClient: async fn => {
    poolCalls++;
    return fn(async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('FROM replenishment_suggestions rs') && sql.includes('LEFT JOIN skus s')) {
        return [{ sku_code: 'SKU-A' }];
      }
      if (sql.includes('SELECT DISTINCT sr.sku_code') && sql.includes('FROM sales_records sr')) {
        return [{ sku_code: 'SKU-B' }];
      }
      if (sql.includes('SUM(CASE WHEN sr.order_date')) {
        return [
          { sku_code: 'SKU-A', country: 'ID', current_qty: 12, previous_qty: 8 },
          { sku_code: 'SKU-B', country: 'ID', current_qty: 4, previous_qty: 2 }
        ];
      }
      throw new Error('Unexpected sales-period SQL: ' + sql);
    });
  }
};
vm.runInNewContext(server.slice(routeStart, routeEnd), routeCtx, { timeout: 2000 });

async function invoke(query) {
  let body;
  let statusCode = 200;
  let cacheControl = '';
  const res = {
    set: (name, value) => { if (name === 'Cache-Control') cacheControl = value; return res; },
    json: value => { body = value; return value; },
    status: code => { statusCode = code; return res; }
  };
  await routeHandler({ query }, res);
  return { body, statusCode, cacheControl };
}

(async () => {
  const result = await invoke({ start: '2026-06-01', end: '2026-06-30', country: 'ID', tab: 'total' });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.data['SKU-A|ID'].current_qty, 12);
  assert.equal(result.body.data['SKU-A|ID'].previous_qty, 8);
  assert.equal(result.body.data['SKU-B|ID'].current_qty, 4);
  assert.equal(result.body.range.previous_start, '2026-05-02');
  assert.equal(result.cacheControl, 'private, no-store');
  assert.equal(poolCalls, 1);
  assert.equal(calls.length, 3);
  calls.filter(call => call.sql.includes('FROM sales_records')).forEach(({ sql }) => {
    assert.match(sql, /sr\.order_date >= \?/);
    assert.match(sql, /sr\.is_valid_order = 1/);
    assert.match(sql, /sr\.platform_store = \?/);
    assert.equal(sql.includes('CASE WHEN length(sr.order_date)'), false);
  });
  assert(calls.some(call => call.params.includes('forecast-scope')));
  assert(calls.some(call => call.params.includes('sales-scope')));
  assert(calls.some(call => call.params.includes('OS')));

  const invalid = await invoke({ start: '2026-06-30', end: '2026-06-01' });
  assert.equal(invalid.statusCode, 400);
  assert.equal(poolCalls, 1, 'invalid ranges must be rejected before opening an async DB client');
  console.log('rp-sales-period-async: PASS');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
