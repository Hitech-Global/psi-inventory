'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
test('field deletion checks formula and SRP dependencies before calling the delete endpoint',()=>{
 const start=source.indexOf('function psFieldFormulaReferencesKey');
 const end=source.indexOf('window.psOpenVersionsModal=async function',start);
 assert.ok(start>=0&&end>start);
 const block=source.slice(start,end);
 assert.ok(block.includes('candidate.formula'));
 assert.ok(block.includes('candidate.formula_rules'));
 assert.ok(block.includes('scheme.srp_formula'));
 assert.ok(block.includes('fieldDeleteHasDependencies'));
 assert.ok(block.indexOf('psFieldDependents(field)')<block.indexOf("api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields/'"));
 assert.ok(block.includes('window.__psFieldDeleteInFlight'));
});
test('formula dependency matching uses whole identifier tokens, not substring matches',()=>{
 const start=source.indexOf('function psFieldFormulaReferencesKey');
 const end=source.indexOf('\nfunction psFieldDependents',start);
 const fn=source.slice(start,end);
 assert.ok(fn.includes('source.match(/[A-Za-z_][A-Za-z0-9_]*/g)'));
 assert.ok(fn.includes('token.toLowerCase()===target'));
});
