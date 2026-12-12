'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const api=fs.readFileSync(path.join(__dirname,'..','price-system-api.js'),'utf8');
test('price system sales history uses an index-friendly exact country predicate',()=>{
 const start=api.indexOf('const weekdaySalesRows = [];');
 const end=api.indexOf('const weekdaySalesWeightsBySku',start);
 assert.ok(start>=0&&end>start);
 const query=api.slice(start,end);
 assert.ok(query.includes('AND sr.country = ?'));
 assert.ok(query.includes('AND sr.is_valid_order = 1'));
 assert.ok(!query.includes("COALESCE(sr.country, '') = ?"));
 assert.ok(query.includes('AND sr.order_date >= ? AND sr.order_date <= ?'));
 assert.ok(query.includes('GROUP BY sr.sku_code, ${salesDate}'));
 assert.ok(!query.includes('AND ${salesDate} >= ? AND ${salesDate} <= ?'));
 assert.ok(query.includes('salesScopeFilter.sql'));
});
test('sales history country parameter remains the active scheme country and SKU chunking is preserved',()=>{
 const start=api.indexOf('const weekdaySalesRows = [];');
 const end=api.indexOf('const weekdaySalesWeightsBySku',start);
 const query=api.slice(start,end);
 assert.ok(query.includes('chunk.concat([scheme.country, projectionHistoryStart, projectionHistoryEnd], salesScopeFilter.params)'));
 assert.ok(query.includes('for (let offset = 0; offset < skuCodes.length; offset += 400)'));
});