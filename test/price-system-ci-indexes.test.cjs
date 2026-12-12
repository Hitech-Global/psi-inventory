'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('CI FOB refresh lookup indexes are kept consistent across database adapters', () => {
  const root = path.resolve(__dirname, '..');
  const sources = ['db-pg.js', 'db-sqlite.js', 'db.js'].map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  const required = [
    'idx_ci_items_ci_id',
    'idx_ci_brand_normalized',
    'idx_hci_brand_normalized',
    'idx_skus_normalized_brand_code',
    'idx_sales_records_price_history'
  ];
  for (const source of sources) {
    for (const indexName of required) {
      assert.ok(source.includes(indexName), `missing ${indexName} in database adapter`);
    }
  }
});

test('normalized lookup indexes match the CI FOB refresh join expressions', () => {
  const root = path.resolve(__dirname, '..');
  const pg = fs.readFileSync(path.join(root, 'db-pg.js'), 'utf8');
  const sqlite = fs.readFileSync(path.join(root, 'db-sqlite.js'), 'utf8');
  const production = fs.readFileSync(path.join(root, 'db.js'), 'utf8');
  for (const source of [pg, sqlite]) {
    assert.match(source, /idx_ci_items_ci_id ON commercial_invoice_items\(ci_id\)/);
    assert.match(source, /idx_ci_brand_normalized ON commercial_invoices\(LOWER\(TRIM\(brand\)\)\)/);
    assert.match(source, /idx_hci_brand_normalized ON historical_commercial_invoices\(LOWER\(TRIM\(brand_name\)\)\)/);
    assert.match(source, /idx_skus_normalized_brand_code ON skus\(UPPER\(TRIM\(sku_code\)\), LOWER\(TRIM\(brand\)\)\)/);
  }
  assert.match(pg, /CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sales_records_price_history_cover ON sales_records\(country, sku_code, order_date\) INCLUDE \(quantity\) WHERE is_valid_order = 1/);
  assert.match(pg, /DROP INDEX CONCURRENTLY IF EXISTS idx_sales_records_price_history/);
  assert.match(sqlite, /idx_sales_records_price_history ON sales_records\(country, sku_code, order_date\) WHERE is_valid_order = 1/);
  assert.match(production, /CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sales_records_price_history_cover ON sales_records\(country, sku_code, order_date\) INCLUDE \(quantity\) WHERE is_valid_order = 1/);
  assert.match(production, /DROP INDEX CONCURRENTLY IF EXISTS idx_sales_records_price_history/);
});