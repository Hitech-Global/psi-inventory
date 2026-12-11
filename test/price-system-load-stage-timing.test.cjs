'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');

test('price-system data build reports non-sensitive stage timings and workload counts', () => {
  assert.ok(api.includes("console.info('[price-system-perf]'"));
  for (const key of ['fieldLoadMs', 'skuInventoryMs', 'forecastMs', 'salesHistoryMs', 'inboundProjectionMs', 'formulaAndRowsMs', 'totalMs']) {
    assert.ok(api.includes(key), 'missing timing stage: ' + key);
  }
  assert.ok(api.includes('sku_count: skuRows.length'));
  assert.ok(api.includes('field_count: fields.length'));
  assert.ok(api.includes('detail_only: !!detailSku'));
});
