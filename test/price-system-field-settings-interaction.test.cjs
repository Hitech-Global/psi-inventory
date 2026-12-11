'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('field editor opens immediately from a fresh scheme cache and only fetches catalog when stale', () => {
  const start = source.indexOf('window.psOpenFieldEditor=async function');
  const end = source.indexOf('window.psSaveField=async function', start);
  assert.ok(start >= 0 && end > start);
  const editor = source.slice(start, end);
  assert.ok(editor.includes('state.fields.find('));
  assert.ok(editor.includes('const cachedCatalog=psGetSchemeData(schemeId)'));
  assert.ok(editor.includes('Date.now()-cachedCatalog.fetchedAt<PS_SCHEME_DATA_TTL'));
  assert.ok(editor.includes('if(hasFreshCachedCatalog)'));
  assert.ok(editor.includes("api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields')"));
  assert.ok(editor.includes('const latestFields=catalog.fields'));
  assert.ok(editor.indexOf('if(hasFreshCachedCatalog)') < editor.indexOf("api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields')"));
});

test('field visibility changes update the price table immediately while keeping the manager open', () => {
  const start = source.indexOf('window.psSetFieldVisibility=function');
  const end = source.indexOf('window.psSetFreezeField=async function', start);
  assert.ok(start >= 0 && end > start);
  const handlers = source.slice(start, end);
  assert.ok(handlers.includes('psApplyFieldVisibilityImmediately()'));
  assert.ok(!handlers.includes('window.__psFieldVisibilityNeedsTableRefresh=true'));
  const applyStart=source.indexOf('function psApplyFieldVisibilityImmediately(){');
  const applyEnd=source.indexOf('window.psSetFieldVisibility=',applyStart);
  const apply=source.slice(applyStart,applyEnd);
  assert.ok(apply.includes('main()'));
  assert.ok(apply.includes('psUpdateFieldVisibilityUI()'));
  assert.ok(!apply.includes('loadData('));
  assert.ok(source.includes('window.psCloseFieldsModal=function()'));
});

test('field manager and field-copy modal index schemes once instead of searching for each reference field',()=>{
  const managerStart=source.indexOf('window.psOpenFieldsModal=function(){');
  const managerEnd=source.indexOf('function psFieldCopyParseRules',managerStart);
  assert.ok(managerStart>=0&&managerEnd>managerStart);
  const manager=source.slice(managerStart,managerEnd);
  assert.ok(manager.includes('const schemesById=new Map(state.schemes.map(item=>[String(item.id),item]))'));
  assert.ok(manager.includes('schemesById.get(String(f.source_scheme_id||\'\'))'));
  assert.ok(!manager.includes('state.schemes.find(item=>String(item.id)===String(f.source_scheme_id||\'\'))'));
  const copyStart=source.indexOf('function psRenderFieldCopyModal(){');
  const copyEnd=source.indexOf('window.psOpenFieldCopyModal=',copyStart);
  assert.ok(copyStart>=0&&copyEnd>copyStart);
  const copy=source.slice(copyStart,copyEnd);
  assert.ok(copy.includes('const schemesById=new Map(state.schemes.map(item=>[String(item.id),item]))'));
  assert.ok(copy.includes('schemesById.get(String(field.source_scheme_id||\'\'))'));
  assert.ok(!copy.includes('state.schemes.find(item=>String(item.id)===String(field.source_scheme_id||\'\'))'));
});

test('field editor reuses SKU category options across repeated opens for the same rows snapshot',()=>{
  assert.match(source,/let psFieldEditorCategoryCache=\{rows:null,values:\[\]\}/);
  assert.match(source,/if\(psFieldEditorCategoryCache\.rows!==rows\)/);
  assert.match(source,/const categoryList=psGetFieldEditorCategories\(selected\)/);
  const editor=source.slice(source.indexOf('window.psOpenFieldEditor=async function'),source.indexOf('window.__psFieldEditorDirty=false'));
  assert.doesNotMatch(editor,/state\.rows\.map\(x=>String\(x\.category/);
});

test('formula rule JSON parsing is bounded and reused by identical rule definitions',()=>{
  assert.match(source,/const PS_FORMULA_RULES_CACHE_LIMIT=128/);
  assert.match(source,/if\(psFormulaRulesCache\.has\(source\)\)/);
  assert.match(source,/while\(psFormulaRulesCache\.size>PS_FORMULA_RULES_CACHE_LIMIT\)/);
});

test('saving field order keeps the settings manager responsive and defers the full table rebuild until close',()=>{
  const start=source.indexOf('window.psPersistFieldOrder=async function(next)');
  const end=source.indexOf('const FORMULA_BASE_FIELDS=',start);
  assert.ok(start>=0&&end>start);
  const save=source.slice(start,end);
  assert.ok(save.includes('window.__psFieldVisibilityNeedsTableRefresh=true'));
  assert.ok(save.includes('psUpdateFieldOrderManagerUI()'));
  assert.ok(!save.includes('psOpenFieldsModal()'));
  const closeStart=source.indexOf('window.psCloseFieldsModal=function()');
  const closeEnd=source.indexOf('window.psSetFieldVisibility=function',closeStart);
  const close=source.slice(closeStart,closeEnd);
  assert.ok(close.includes('if(refresh)main()'));
});

test('field ordering moves existing manager rows in place without rebuilding the modal',()=>{
  const helperStart=source.indexOf('function psUpdateFieldOrderManagerUI(){');
  const helperEnd=source.indexOf('window.psPersistFieldOrder=async function(next)',helperStart);
  assert.ok(helperStart>=0&&helperEnd>helperStart);
  const helper=source.slice(helperStart,helperEnd);
  assert.ok(helper.includes("feeList.querySelectorAll(':scope > .ps-field-row')"));
  assert.ok(helper.includes('feeList.appendChild(row)'));
  assert.ok(helper.includes('state.orderSaving?tr(\'savingOrder\'):tr(\'fieldOrderHint\')'));
  const saveEnd=source.indexOf('const FORMULA_BASE_FIELDS=',helperEnd);
  const save=source.slice(helperEnd,saveEnd);
  assert.ok(save.includes('psUpdateFieldOrderManagerUI()'));
  assert.ok(!save.includes('psOpenFieldsModal()'));
  assert.ok(save.includes('state.fields=previous'));
  assert.ok(save.includes('window.__psFieldVisibilityNeedsTableRefresh=true'));
});

test('formula category tags reuse the bounded formula-rule parser cache',()=>{
  const start=source.indexOf('window.psOpenFieldsModal=function(){');
  const end=source.indexOf('const PS_FORMULA_RULES_CACHE_LIMIT=',start);
  assert.ok(start>=0&&end>start);
  const manager=source.slice(start,end);
  assert.ok(manager.includes('Object.keys(psFieldCopyParseRules(f.formula_rules))'));
  assert.ok(!manager.includes("JSON.parse(f.formula_rules||'{}')"));
});

test('field order save refreshes the table only when the manager was closed before the save completed',()=>{
  const start=source.indexOf('window.psPersistFieldOrder=async function(next)');
  const end=source.indexOf('const FORMULA_BASE_FIELDS=',start);
  const save=source.slice(start,end);
  assert.ok(save.includes("if(document.querySelector('#modal-content.modal-price-fields'))"));
  assert.ok(save.includes('window.__psFieldVisibilityNeedsTableRefresh=false;\n   main();'));
  assert.ok(save.includes('window.__psFieldVisibilityNeedsTableRefresh=true;\n   psUpdateFieldOrderManagerUI();'));
});
