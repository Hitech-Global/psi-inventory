'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('frozen columns measure widths before writes and process table rows in one pass', () => {
  const start = ui.indexOf('function psApplyFrozenColumns(root){');
  const end = ui.indexOf('\nlet psProjectedWacActiveCell', start);
  const body = ui.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(ui, /const psFrozenColumnCountByTable=new WeakMap\(\)/);
  assert.match(body, /const previousCount=psFrozenColumnCountByTable\.get\(table\)\|\|0/);
  assert.match(body, /const affectedCount=Math\.max\(previousCount,freezeCount\)/);
  assert.match(body, /for\(let rowIndex=0;rowIndex<rows\.length;rowIndex\+\+\)/);
  assert.doesNotMatch(body, /querySelectorAll\('\.ps-frozen-cell'\)/);
  assert.ok(body.indexOf('getBoundingClientRect()') < body.indexOf('for(let rowIndex=0;'));
  assert.match(body, /psFrozenColumnCountByTable\.set\(table,freezeCount\)/);
});

test('visibility updates bypass stale cached DOM and rebuild locally without a network reload', () => {
  const start = ui.indexOf('function psApplyFieldVisibilityImmediately(){');
  const end = ui.indexOf('\nwindow.psSetFieldVisibility=', start);
  const body = ui.slice(start, end);
  assert.match(body, /state\._psUseCachedView=false/);
  assert.match(body, /main\(\)/);
  assert.doesNotMatch(body, /loadData\(|api\(/);
});
