'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');
const forecast = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

test('price system uses the same default-descending-ascending-default cycle as order forecast', () => {
  assert.match(forecast, /function initRpTableSort\(container\)/);
  assert.match(forecast, /\?\s*'desc'\s*:\s*\(state\.dir==='desc'\s*\?\s*'asc'\s*:\s*'none'\)/);
  assert.match(ui, /function initPriceSystemTableSort\(container\)/);
  assert.match(ui, /\?\s*'desc'\s*:\s*\(state\.dir==='desc'\s*\?\s*'asc'\s*:\s*'none'\)/);
  assert.match(ui, /indicator\.textContent=next==='desc'\?'▼':\(next==='asc'\?'▲':'↕'\)/);
});

test('price system sorting is client-side, stable, and can restore the original row order', () => {
  assert.match(ui, /function psApplyTableSort\(table,colIndex,dir\)/);
  assert.match(ui, /tbody\.querySelectorAll\(':scope > tr'\)/);
  assert.match(ui, /row\.dataset\.psOriginalOrder==null/);
  assert.match(ui, /if\(dir==='none'\)return a\.originalOrder-b\.originalOrder/);
  assert.match(ui, /initPriceSystemTableSort\(viewNode\)/);
  const sortBody = ui.slice(ui.indexOf('function psApplyTableSort'), ui.indexOf('function initPriceSystemTableSort'));
  assert.doesNotMatch(sortBody, /\bapi\s*\(/);
});

test('numeric columns and editable inputs expose raw values for accurate sorting', () => {
  assert.match(ui, /var _psTableSort=new WeakMap\(\)/);
  assert.match(ui, /function psSortValueAttr\(value\)/);
  assert.match(ui, /querySelector&&td\.querySelector\('input\.ps-input'\)/);
  assert.match(ui, /data-sort-value/);
  assert.match(ui, /psSortValueAttr\(context\.forecastAvg\)/);
  assert.match(ui, /psSortValueAttr\(Number\(r\.stock_qty\|\|0\)\)/);
  assert.match(ui, /psSortValueAttr\(context\.availableTurnover\)/);
  assert.match(ui, /psSortValueAttr\(v\)/);
  assert.match(ui, /psSortValueAttr\(shown\)/);
});

test('sort indicators have accessible sort state and localized hints', () => {
  assert.match(ui, /th\.setAttribute\('aria-sort','none'\)/);
  assert.match(ui, /th\.setAttribute\('aria-sort',next==='desc'\?'descending':\(next==='asc'\?'ascending':'none'\)\)/);
  assert.match(ui, /sortHint:'点击排序：降序 \/ 升序 \/ 默认'/);
  assert.match(ui, /sortHint:'Click to sort: descending \/ ascending \/ default'/);
  assert.match(ui, /sortHint:'Klik untuk mengurutkan: menurun \/ menaik \/ default'/);
});

test('table sort reads each row sort value once and batches DOM reordering in a fragment', () => {
  const start = ui.indexOf('function psApplyTableSort');
  const end = ui.indexOf('function initPriceSystemTableSort', start);
  const body = ui.slice(start, end);
  assert.match(body, /const decorated=rows\.map\(function\(row,index\)/);
  assert.match(body, /value:dir==='none'\?null:psSortCellValue\(row\.children\[colIndex\]\)/);
  assert.match(body, /decorated\.sort\(function\(a,b\)/);
  assert.doesNotMatch(body, /psSortCellValue\(a\.children|psSortCellValue\(b\.children/);
  assert.match(body, /document\.createDocumentFragment\(\)/);
  assert.match(body, /tbody\.appendChild\(fragment\)/);
});
test('sort reads cached raw cell values before querying editable inputs',()=>{
  const start=ui.indexOf('function psSortCellValue(td){');
  const end=ui.indexOf('function psCompareSortValue',start);
  const body=ui.slice(start,end);
  assert.ok(body.indexOf("getAttribute('data-sort-value')")<body.indexOf("td.querySelector('input.ps-input')"));
  assert.match(ui,/return '<td class="ps-value"'\+psSortValueAttr\(shown\)\+'><input class="ps-input/);
  const dirtyStart=ui.indexOf('window.psMarkDirty=function(input){');
  const dirtyEnd=ui.indexOf('function psApplySavedDirtySnapshot',dirtyStart);
  const dirty=ui.slice(dirtyStart,dirtyEnd);
  assert.match(dirty,/sortCell\.setAttribute\('data-sort-value',raw!==''&&Number\.isFinite\(Number\(raw\)\)\?raw:''\)/);
  assert.match(ui,/const psSortCollator=new Intl\.Collator\(undefined,\{numeric:true,sensitivity:'base'\}\)/);
});
