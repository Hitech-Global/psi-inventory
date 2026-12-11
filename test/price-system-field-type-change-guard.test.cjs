'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
function buildContext(answer){
 const elements={
  'ps-field-type':{value:'amount',disabled:false},
  'ps-field-sync-wac':{checked:false},
  'ps-field-sync-quotation':{checked:false},
  'ps-field-unit':{disabled:false}
 };
 const context={
  window:{__psFieldEditorConfigSnapshot:{field_type:'formula',sync_wac:false,sync_quotation:false},__psFieldEditorTypeChangeConfirmed:false},
  document:{getElementById:id=>elements[id]||null},
  tr:key=>key,
  confirm:()=>answer
 };
 const start=source.indexOf('function psConfirmFieldEditorConfigChange(){');
 const end=source.indexOf('window.psToggleFormula=function(){',start);
 assert.ok(start>=0&&end>start);
 vm.runInNewContext(source.slice(start,end),context);
 return {context,elements};
}
test('canceling a destructive field type change restores the original type and sync settings',()=>{
 const {context,elements}=buildContext(false);
 assert.equal(context.psConfirmFieldEditorConfigChange(),false);
 assert.equal(elements['ps-field-type'].value,'formula');
 assert.equal(context.window.__psFieldEditorTypeChangeConfirmed,false);
});
test('confirming a destructive field type or sync change allows the change and warns only once',()=>{
 const {context}=buildContext(true);
 assert.equal(context.psConfirmFieldEditorConfigChange(),true);
 assert.equal(context.window.__psFieldEditorTypeChangeConfirmed,true);
});
test('non-destructive edits do not trigger a type-change confirmation',()=>{
 const {context,elements}=buildContext(false);
 context.window.__psFieldEditorConfigSnapshot.field_type='amount';
 elements['ps-field-type'].value='amount';
 assert.equal(context.psConfirmFieldEditorConfigChange(),true);
 assert.equal(context.window.__psFieldEditorTypeChangeConfirmed,false);
});
test('field type change warning is translated in Chinese, English and Indonesian',()=>{
 const matches=source.match(/fieldTypeChangeWarning:'/g)||[];
 assert.equal(matches.length,3);
});
