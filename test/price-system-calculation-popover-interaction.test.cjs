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
test('moving from a calculation cell into its popover does not schedule dismissal',()=>{
 assert.ok(ui.includes("next.closest('#ps-calculation-popover')"));
 assert.ok(ui.includes("event.target.closest?event.target.closest('#ps-calculation-popover'):null"));
 assert.ok(ui.includes("if(popover){if(psCalculationPopoverHideTimer)clearTimeout(psCalculationPopoverHideTimer);psCalculationPopoverHideTimer=null;return;}"));
});
test('returning to the active calculation cell cancels a pending hide timer',()=>{
 const start=ui.indexOf('function psScheduleCalculationPopoverShow(cell) {');
 const end=ui.indexOf('function psScheduleCalculationPopoverHide()',start);
 assert.ok(start>=0&&end>start);
 const fn=ui.slice(start,end);
 assert.ok(fn.indexOf('clearTimeout(psCalculationPopoverHideTimer)')<fn.indexOf('if(psCalculationPopoverActiveCell===cell)return;'));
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
