'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');

test('price-system inventory aggregation is restricted to the selected brand before grouping', () => {
  assert.ok(
    api.includes("'FROM inventory WHERE country = ?' + warehouseFilter + ' AND sku_code IN (SELECT sku_code FROM skus WHERE brand = ?) GROUP BY sku_code' +"),
    'inventory aggregation must filter by brand before GROUP BY'
  );
  assert.ok(
    api.includes('params.concat([scheme.brand, scheme.brand], detailSku ? [detailSku] : [])'),
    'bind parameters must match the country/warehouse/brand/outer-brand/SKU filter order'
  );
});
