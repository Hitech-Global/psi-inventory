'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
test('field save prevents duplicate submissions and restores button state on success or failure',()=>{
 const start=source.indexOf('window.psSaveField=async function(id)');
 const end=source.indexOf('window.psApplyPercentToSkus=async function',start);
 assert.ok(start>=0&&end>start);
 const fn=source.slice(start,end);
 assert.ok(fn.includes('if(window.__psFieldSaveInFlight)return'));
 assert.ok(fn.includes('saveButton.disabled=true'));
 assert.ok(fn.includes('finally{'));
 assert.ok(fn.includes('window.__psFieldSaveInFlight=false'));
 assert.ok(fn.includes('saveButton.disabled=false'));
 assert.ok(fn.includes('catch(e){err(e);}'));
});
test('field editor uses the active scheme catalog without blocking on a duplicate fields request',()=>{
 const start=source.indexOf('window.psOpenFieldEditor=async function');
 const end=source.indexOf('window.psUpdateCategorySelectAll=function',start);
 const fn=source.slice(start,end);
 assert.ok(start>=0&&end>start);
 assert.ok(fn.includes('state.fields.find('));
 assert.ok(fn.includes("api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields')"));
 assert.ok(fn.includes('const latestFields=catalog.fields'));
});
