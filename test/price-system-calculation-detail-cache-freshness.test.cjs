'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ui=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
test('price scheme cache invalidation also clears calculation details to avoid stale formula explanations',()=>{
 const start=ui.indexOf('function psInvalidateAllSchemeCaches(){');
 const end=ui.indexOf('function psEnsureCacheScope()',start);
 assert.ok(start>=0&&end>start);
 const fn=ui.slice(start,end);
 assert.ok(fn.includes('if(window._psCalculationDetailCache)window._psCalculationDetailCache.clear();'));
 assert.ok(fn.includes('cache.data.clear();cache.pending.clear();'));
});
test('calculation detail cache identity includes WAC and formula source metadata, not only the displayed result',()=>{
 const marker='const cacheKey=[String(state.scheme&&state.scheme.id||\'\'),sku,key,JSON.stringify(row.values||{}),';
 const start=ui.indexOf(marker);
 assert.ok(start>=0);
 const end=ui.indexOf(".join('|');",start);
 assert.ok(end>start);
 const key=ui.slice(start,end);
 for(const dependency of ['row.landing_cost','row.value_currencies','row.formula_context','row.formula_exchange_rates','row.formula_errors','field.formula_rules']){
  assert.ok(key.includes(dependency),dependency+' must participate in detail cache identity');
 }
});
