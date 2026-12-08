'use strict';
// Regression guard for platform/store sales import and forecast filtering.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const app = fs.readFileSync('app.js', 'utf8');
const server = fs.readFileSync('server.js', 'utf8');
const salesImport = fs.readFileSync('sales-import-service.js', 'utf8');
const bigSeller = fs.readFileSync('assets/bigseller-sales-import.js', 'utf8');
const sqlite = fs.readFileSync('db-sqlite.js', 'utf8');
const postgres = fs.readFileSync('db-pg.js', 'utf8');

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
