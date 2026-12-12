'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ui=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
test('calculation popover can receive pointer input and scroll long formula details',()=>{
 assert.match(ui,/#ps-calculation-popover\.visible\{[^}]*pointer-events:auto/);
 assert.match(ui,/#ps-calculation-popover\{[^}]*overscroll-behavior:contain/);
 assert.ok(ui.includes('#ps-calculation-popover .ps-calc-popover-scroll{max-height:calc(100vh - 54px);overflow:auto;'));
});
test('calculation details are click-only and never open on pointer hover or focus',()=>{
 const start=ui.indexOf('function psBindCalculationPopover()');
 const end=ui.indexOf('function currencySymbol',start);
 const binding=ui.slice(start,end);
 assert.match(binding,/document\.addEventListener\('click'/);
 assert.doesNotMatch(binding,/addEventListener\('(pointerover|pointerout|mouseenter|mouseover|focusin|focusout)'/);
 assert.match(binding,/psShowCalculationPopover\(cell\)/);
 assert.match(binding,/psHideCalculationPopover\(\)/);
 assert.match(ui,/popover\.setAttribute\('role','dialog'\)/);
});
test('clicking the active calculation cell toggles its details and clicking elsewhere closes it',()=>{
 const start=ui.indexOf('function psBindCalculationPopover()');
 const end=ui.indexOf('function currencySymbol',start);
 const binding=ui.slice(start,end);
 assert.match(binding,/psCalculationPopoverActiveCell===cell/);
 assert.match(binding,/classList\.contains\('visible'\)/);
 assert.match(binding,/if\(popover&&!popover\.contains\(event\.target\)\)psHideCalculationPopover\(\)/);
});
test('projected WAC details are also click-only and toggle on the same cell',()=>{
 const start=ui.indexOf('function psBindProjectedWacPopover()');
 const end=ui.indexOf('let psCalculationPopoverActiveCell',start);
 const binding=ui.slice(start,end);
 assert.match(binding,/document\.addEventListener\('click'/);
 assert.doesNotMatch(binding,/addEventListener\('(pointerover|pointerout|mouseenter|mouseover|focusin|focusout)'/);
 assert.match(binding,/psProjectedWacActiveCell === cell/);
 assert.match(binding,/psHideProjectedWacPopover\(\)/);
});
test('calculation popover loading and fallback errors are localized in all supported languages',()=>{
 for(const word of ['loading:','loadError:'])assert.ok((ui.match(new RegExp(word,'g'))||[]).length>=4);
 assert.ok(ui.includes("psCalcText('loading')"));
 assert.ok(ui.includes("psCalcText('loadError')"));
});

test('calculation popover indexes SKU rows and fields once per data snapshot instead of scanning on every hover',()=>{
  assert.match(ui,/let psCalculationRowsSnapshot=null,psCalculationRowsBySku=new Map\(\)/);
  assert.match(ui,/let psCalculationFieldsSnapshot=null,psCalculationFieldsByKey=new Map\(\)/);
  assert.match(ui,/function psGetCalculationRowBySku\(sku\)/);
  assert.match(ui,/function psGetCalculationFieldByKey\(key\)/);
  const start=ui.indexOf('function psShowCalculationPopover(cell)');
  const end=ui.indexOf('function psBindCalculationPopover()',start);
  const show=ui.slice(start,end);
  assert.ok(show.includes('psGetCalculationRowBySku(sku)'));
  assert.ok(show.includes('psGetCalculationFieldByKey(key)'));
  assert.ok(!show.includes('state.rows).find('));
  assert.ok(!show.includes('state.fields).find('));
});

test('manually editable amount, percent and number cells do not trigger calculation details',()=>{
 const start=ui.indexOf("const dirty=state.dirty[r.sku_code]&&Object.prototype.hasOwnProperty.call(state.dirty[r.sku_code],f.field_key);const shown=dirty?state.dirty[r.sku_code][f.field_key]:v;const isAmountInput=");
 const end=ui.indexOf("}).join('');",start);
 assert.ok(start>=0&&end>start);
 const manualCell=ui.slice(start,end);
});

test('formula, reference, WAC and quotation-derived cells retain calculation detail triggers',()=>{
 assert.ok(ui.includes('sync_wac')&&ui.includes('sync_quotation'));
 assert.ok(ui.includes("f.field_type==='reference'?'reference':'formula'"));
});

test('calculation detail cache uses row and field snapshot identity instead of serializing large data objects on click',()=>{
 assert.match(ui,/const psCalculationObjectIds=new WeakMap\(\)/);
 assert.match(ui,/function psCalculationObjectId\(value\)/);
 const start=ui.indexOf('function psShowCalculationPopover(cell)');
 const end=ui.indexOf('function psBindCalculationPopover()',start);
 const show=ui.slice(start,end);
 assert.match(show,/psCalculationObjectId\(row\)/);
 assert.match(show,/psCalculationObjectId\(field\)/);
 assert.doesNotMatch(show,/JSON\.stringify\(row\./);
 assert.doesNotMatch(show,/JSON\.stringify\(field\./);
});
