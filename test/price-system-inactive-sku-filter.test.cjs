'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');

test('price system includes stopped and discontinued SKUs when they still have inventory', () => {
  assert.ok(api.includes("COALESCE(s.status, \\'normal\\') NOT IN (\\'stopped\\', \\'discontinued\\') OR COALESCE(i.stock_qty, 0) > 0"));
  assert.ok(api.includes("SELECT COUNT(*) AS count FROM skus WHERE brand = ? AND COALESCE(status, \\'normal\\') NOT IN (\\'stopped\\', \\'discontinued\\')"));
  assert.ok(api.includes("SELECT sku_code, brand, category FROM skus WHERE brand = ? AND COALESCE(status, \\'normal\\') NOT IN (\\'stopped\\', \\'discontinued\\')"));
});

test('price system listing and forecasting retain their active-SKU filters', () => {
  const matches = api.match(/COALESCE\((?:s\.)?status,/g) || [];
  assert.ok(matches.length >= 15, 'listing and forecasting paths should retain their stopped/discontinued filters');
});

test('clearance SKUs remain eligible for price schemes', () => {
  assert.ok(api.includes("NOT IN (\\'stopped\\', \\'discontinued\\')"));
  assert.ok(!api.includes("NOT IN (\\'stopped\\', \\'discontinued\\', \\'clearance\\')"));
});

test('bulk price value writes accept any existing same-brand SKU, including stopped SKUs still visible with inventory', () => {
  const start = api.indexOf("app.post('/api/price-system/schemes/:id/values'");
  const end = api.indexOf("app.get('/api/price-system/schemes/:id/versions'", start);
  assert.ok(start >= 0 && end > start, 'bulk value endpoint should exist');
  const route = api.slice(start, end);
  assert.match(route, /SELECT sku_code, brand, category FROM skus WHERE brand = \? AND sku_code IN/);
  assert.doesNotMatch(route, /COALESCE\(status,.*stopped/);
});

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]