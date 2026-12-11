'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
test('field editor warns before discarding unsaved changes and keeps editor open on cancel',()=>{
 assert.ok(source.includes('window.psCancelFieldEditor=function()'));
 const start=source.indexOf('window.psCancelFieldEditor=function()');
 const end=source.indexOf('function psBindFieldEditorDirtyTracking',start);
 const fn=source.slice(start,end);
 assert.ok(fn.includes('window.__psFieldEditorDirty'));
 assert.ok(fn.includes("confirm(tr('discardChanges'))"));
 assert.ok(fn.includes('return;'));
 assert.ok(fn.includes('window.psOpenFieldsModal()'));
});
test('field editor dirty tracking resets on open and successful save, not on failed save',()=>{
 assert.ok(source.includes('window.__psFieldEditorDirty=false;psBindFieldEditorDirtyTracking()'));
 const start=source.indexOf('window.psSaveField=async function(id)');
 const end=source.indexOf('window.psApplyPercentToSkus=async function',start);
 const fn=source.slice(start,end);
 assert.ok(fn.includes('window.__psFieldEditorDirty=false'));
 assert.ok(fn.includes('catch(e){err(e);}'));
 assert.ok(fn.includes('finally{'));
});
