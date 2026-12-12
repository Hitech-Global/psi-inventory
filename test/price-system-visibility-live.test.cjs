'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('field visibility applies to the price table immediately without closing the manager', () => {
  const start = ui.indexOf('function psApplyFieldVisibilityImmediately(){');
  const end = ui.indexOf('\nwindow.psSetFieldVisibility=', start);
  const body = ui.slice(start, end);
  assert.match(body, /main\(\)/);
  assert.match(body, /psUpdateFieldVisibilityUI\(\)/);
  assert.match(body, /psEnsureCacheScope|main\(\)/);
  assert.doesNotMatch(body, /loadData\(|loadSchemes\(|api\(/);
});

test('single-field and show-all actions persist preferences and apply immediately', () => {
  const singleStart = ui.indexOf('window.psSetFieldVisibility=function(id,visible){');
  const singleEnd = ui.indexOf('\n};', singleStart);
  const single = ui.slice(singleStart, singleEnd);
  assert.match(single, /psSaveHiddenFieldIds\(state\.schemeId,Array\.from\(hidden\)\)/);
  assert.match(single, /psApplyFieldVisibilityImmediately\(\)/);
  assert.doesNotMatch(single, /__psFieldVisibilityNeedsTableRefresh=true/);
  const allStart = ui.indexOf('window.psShowAllFields=function(){');
  const allEnd = ui.indexOf('\n};', allStart);
  const all = ui.slice(allStart, allEnd);
  assert.match(all, /psSaveHiddenFieldIds\(state\.schemeId,\[\]\)/);
  assert.match(all, /psApplyFieldVisibilityImmediately\(\)/);
});


test('visibility toggles reuse detached table columns and avoid rebuilding SKU rows when possible',()=>{
 assert.match(ui,/const psTableColumnCache=new WeakMap\(\)/);
 assert.match(ui,/function psApplyTableColumnVisibility\(root\)/);
 assert.match(ui,/cache\.headers\.set\(key,header\);header\.remove\(\)/);
 assert.match(ui,/cells\.set\(key,cell\);cell\.remove\(\)/);
 assert.match(ui,/headerRow\.insertBefore\(header,headerRow\.cells\[insertAt\]\|\|null\)/);
 assert.match(ui,/psApplyTableColumnVisibility\(root\)/);
});

test('sales-period sorting follows the live column index after columns are hidden or restored',()=>{
 assert.match(ui,/const columnKeys=table&&psTableColumnCache\.get\(table\)\?\.keys\|\|\[\]/);
 assert.match(ui,/const salesColumnIndex=columnKeys\.indexOf\('__sales_period'\)/);
 assert.doesNotMatch(ui,/sort\.col===3\)psApplyTableSort\(table,sort\.col,sort\.dir\)/);
});


test('hiding a column closes a detail popover whose trigger cell has been detached',()=>{
 assert.match(ui,/if\(psCalculationPopoverActiveCell&&!psCalculationPopoverActiveCell\.isConnected\)psHideCalculationPopover\(\)/);
 assert.match(ui,/if\(psProjectedWacActiveCell&&!psProjectedWacActiveCell\.isConnected\)psHideProjectedWacPopover\(\)/);
});
