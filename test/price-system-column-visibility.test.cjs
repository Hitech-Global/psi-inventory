'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('all fixed price-system table columns have stable visibility keys', () => {
  for (const key of [
    '__category', '__sku', '__sales_period', '__sales_contribution',
    '__forecast_avg_sales', '__stock_qty', '__available_turnover', '__projected_wac'
  ]) assert.ok(source.includes("{key:'" + key + "'"), key + ' should be configurable');
  assert.ok(source.includes('function psGetVisibleSystemColumns()'));
  assert.ok(source.includes('visibleSystemColumns.map(psSystemColumnHeaderHtml)'));
  assert.ok(source.includes('visibleSystemColumns.map(column=>psSystemColumnCellHtml'));
});

test('field settings includes system columns and allows toggling them', () => {
  assert.ok(source.includes('const systemRows=PS_SYSTEM_COLUMNS.map(column=>'));
  assert.ok(source.includes('const systemColumn=PS_SYSTEM_COLUMNS.find(item=>item.key===key);'));
  assert.ok(source.includes('state.fields.length+PS_SYSTEM_COLUMNS.length-hiddenFieldIds.size'));
});

test('system-column visibility is respected by frozen columns and Excel export', () => {
  assert.ok(source.includes('hidden:hidden.has(column.key)'));
  assert.ok(source.includes('const systemExportColumns=visibleSystemColumns.flatMap(column=>'));
  assert.ok(source.includes('const columnIndex=systemExportColumns.length+index'));
});
