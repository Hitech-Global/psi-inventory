'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('fee field visibility is stored independently for each price scheme', () => {
  assert.match(ui, /PS_HIDDEN_FIELDS_STORAGE_PREFIX='ps_hidden_fields_v1_'/);
  assert.match(ui, /function psHiddenFieldsStorageKey\(schemeId\)[\s\S]*encodeURIComponent\(String\(schemeId\|\|''\)\)/);
  assert.match(ui, /function psGetHiddenFieldIds\(schemeId,fields\)/);
  assert.match(ui, /if\(!source\.length\)return new Set\(saved\.filter\(Boolean\)\)/);
  assert.match(ui, /function psGetVisibleFields\(fields\)/);
  assert.match(ui, /return source\.filter\(field=>!hidden\.has/);
  assert.match(ui, /function psSaveHiddenFieldIds\(schemeId,ids\)/);
});

test('fee field settings provides a visibility switch, visible count, and show-all action', () => {
  assert.match(ui, /class="ps-field-visibility-input"/);
  assert.match(ui, /onchange="psSetFieldVisibility\(\\'/);
  assert.match(ui, /id="ps-fields-count"/);
  assert.match(ui, /id="ps-fields-show-all"/);
  assert.match(ui, /window\.psSetFieldVisibility=function/);
  assert.match(ui, /window\.psShowAllFields=function/);
  assert.match(ui, /psSaveHiddenFieldIds\(state\.schemeId,\[\]\)/);
  assert.match(ui, /\.ps-field-row\.is-hidden/);
});

test('hidden fee fields are removed from the table and Excel export, not from calculation data', () => {
  const mainStart = ui.indexOf('function main(){');
  const mainEnd = ui.indexOf('function updateSave()', mainStart);
  const main = ui.slice(mainStart, mainEnd);
  assert.match(main, /const visibleFields=psGetVisibleFields\(state\.fields\)/);
  assert.match(main, /visibleFields\.map\(f=>/);
  assert.match(main, /const cells=visibleFields\.map\(f=>/);

  const exportStart = ui.indexOf('window.psExportExcel=async function(){');
  const exportEnd = ui.indexOf('window.psDeactivateScheme', exportStart);
  const exportCode = ui.slice(exportStart, exportEnd);
  assert.match(exportCode, /const visibleFields=psGetVisibleFields\(state\.fields\)/);
  assert.match(exportCode, /const exportFields=visibleFields\.filter/);
  assert.match(exportCode, /const includeSrp=visibleFields\.some/);

  assert.match(ui, /function formulaTokenDefinitions\(excludeKey\)[\s\S]*\(state\.fields\|\|\[\]\)\.forEach/);
  assert.match(ui, /function formulaDisplayExpression\(expression\)[\s\S]*state\.fields\.map/);
});

test('frozen columns skip hidden fields but retain the saved freeze boundary for later restore', () => {
  assert.match(ui, /function psFreezeColumnOptions\(\)[\s\S]*hidden:hidden\.has/);
  assert.match(ui, /const options=allOptions\.filter\(option=>!option\.hidden\)/);
  assert.match(ui, /If the saved freeze boundary is hidden[\s\S]*Keep the saved boundary unchanged/);
  assert.match(ui, /psFreezeColumnOptions\(\)\.some\(option=>option\.key===next&&!option\.hidden\)/);
});

test('frozen columns measure widths in one read phase before applying sticky styles', () => {
 const start=ui.indexOf('function psApplyFrozenColumns(root)');
 const end=ui.indexOf('let psProjectedWacActiveCell',start);
 const body=ui.slice(start,end);
 const measure=body.indexOf('const offsets=[]');
 const clear=body.indexOf("cell.classList.remove('ps-frozen-cell','ps-frozen-last')");
 const apply=body.indexOf("cell.classList.add('ps-frozen-cell')");
 assert.ok(measure>=0&&clear>measure&&apply>clear);
 assert.match(body,/header\.getBoundingClientRect\(\)\.width/);
 assert.match(body,/offsets\[column\]\+'px'/);
 assert.match(body,/visibleIndexByKey=new Map\(options\.map/);
 assert.match(body,/table\.querySelectorAll\('\.ps-frozen-cell'\)/);
 assert.doesNotMatch(body,/Array\.from\(row\.cells\)/);
});