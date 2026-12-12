'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','price-system-quotation-sync.js'),'utf8');
test('quotation-to-price-system synchronization exposes non-sensitive stage timings and workload counts',()=>{
  for(const key of ['scheme_query_ms','sku_query_ms','quotation_query_ms','field_query_ms','existing_values_query_ms','value_compare_ms','snapshot_ms','total_ms']) assert.ok(source.includes(key),'missing sync timing '+key);
  for(const key of ['requested_sku_count','schemes_checked','sku_rows','quotation_rows','existing_value_rows','fields_processed']) assert.ok(source.includes(key),'missing sync workload '+key);
});