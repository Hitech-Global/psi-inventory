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

test('price system SKU sync, sales, manual edits and version restores use the same active-SKU rule', () => {
  const matches = api.match(/COALESCE\((?:s\.)?status,/g) || [];
  assert.ok(matches.length >= 15, 'all current SKU selection paths should exclude stopped/discontinued records');
});

test('clearance SKUs remain eligible for price schemes', () => {
  assert.ok(api.includes("NOT IN (\\'stopped\\', \\'discontinued\\')"));
  assert.ok(!api.includes("NOT IN (\\'stopped\\', \\'discontinued\\', \\'clearance\\')"));
});
