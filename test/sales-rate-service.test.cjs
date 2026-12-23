'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRateSalesReader}=require('../integrations/sales-rate-service');
const grant={client_id:'aftersales-rate',scopes:['sales:read'],brands:['netac','redragon'],countries:['印度尼西亚','泰国']};
const period={start:'2026-11-01',end:'2026-12-22'};
const row={country:'印度尼西亚',brand:'redragon',month:'2026-12',sku_code:'RD1',platform:'shopee',qty:'100',invalid_qty:'0',first_date:'2026-12-01',last_date:'2026-12-21'};
test('aggregates all sales including zero-return SKU, exact scoped grant, no transaction fields',async()=>{
 let call;const reader=createRateSalesReader({read:async(sql,args)=>{call={sql,args};return [row,{...row,sku_code:'RD2',platform:'unknown',qty:'20'}]}});
 const data=await reader(grant,{...period,brand:'Redragon',country:'印度尼西亚'});
 assert.deepEqual(call.args,['redragon','印度尼西亚',period.start,period.end]);assert.match(call.sql,/is_valid_order=1/);assert.doesNotMatch(call.sql,/order_no|customer|new_avg_cost/);
 assert.equal(data.rows.length,2);assert.equal(data.rows[0].qty,100);assert.equal(data.rows[1].platform,'unknown');
});
test('rejects wrong credentials, out-of-scope, unbounded and invalid dates before query',async()=>{
 let calls=0;const reader=createRateSalesReader({read:async()=>{calls++;return []}});
 for(const [g,a] of [[{...grant,client_id:'other'},period],[{...grant,scopes:['sales:read','wac:read']},period],[grant,{...period,brand:'other'}],[grant,{...period,country:'other'}],[grant,{...period,start:'2026-02-30'}],[grant,{...period,start:'2024-01-01'}],[grant,{...period,sku_code:'x'}]])await assert.rejects(reader(g,a));
 assert.equal(calls,0);
});
test('unknown platform, orphan SKU and empty scopes are represented without hiding data',async()=>{
 const reader=createRateSalesReader({read:async()=>[{...row,sku_code:null,platform:'unknown'}]});
 assert.equal((await reader(grant,period)).rows[0].sku_code,null);assert.deepEqual((await createRateSalesReader({read:async()=>[]})(grant,period)).rows,[]);
});
test('rejects partial duplicate corrupt out-of-scope and over-limit database results',async()=>{
 for(const rows of [[row,row],[{...row,brand:'other'}],[{...row,invalid_qty:'1'}],[{...row,qty:'-5'}],Array(25001).fill(row)])await assert.rejects(createRateSalesReader({read:async()=>rows})(grant,period));
});
