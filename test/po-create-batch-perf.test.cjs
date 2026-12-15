'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
const start=src.indexOf('function readPOCreationSkuPrices('),end=src.indexOf('\nfunction poHasNoncancelledPI(',start);
function harness(){
 let handler,seq=0,reads=[],writes=[],transactions=0,response,status=200;
 const ctx={app:{post(_url,_p,fn){handler=fn;}},requireApiPermission:()=>()=>{},asyncHandler:f=>f,
 genId:prefix=>prefix+(++seq),generatePONumber:()=>'PO-TEST',
 query(sql,params){reads.push({sql,params});return {rows:params.filter(x=>x!=='missing').map(sku_code=>({sku_code,purchase_price_rmb:sku_code==='free'?0:2.5,purchase_price_usd:3.25}))};},
 queryOne(){throw Error('per-row read must not execute');},run(sql,params){writes.push({sql,params});},transaction(fn){transactions++;fn();},
 updateInventoryTransitDataAsync:async()=>{},refreshForecastAfterProcurementMutationBestEffort:async()=>({success:true}),console};
 vm.runInNewContext(src.slice(start,end),ctx);
 return {reads,writes,get transactions(){return transactions;},async post(body){await handler({body},{status(c){status=c;return this;},json(v){response=v;return this;}});return {status,response};}};
}
test('PO creation batches SKU reads and item inserts, preserving duplicates, warnings, amounts and quantity',async()=>{
 const h=harness(),items=Array.from({length:50},(_,i)=>({sku_code:'sku'+i,po_qty:i+1,remark:'row'+i,forecast_turnover_months:2}));items.push({sku_code:'sku0',po_qty:3},{sku_code:'free',po_qty:8});
 const {status,response}=await h.post({supplier_name:'A',currency:'RMB',items});assert.equal(status,200);assert.equal(h.reads.length,1);assert.equal(h.reads[0].params.length,51);assert.equal(h.writes.length,3);assert.equal(h.transactions,1);
 assert.equal(response.total_amount,(50*51/2+3)*2.5);assert.equal(response.price_warnings.length,1);
 const values=h.writes[1].params;assert.equal(values.length,52*11);assert.deepEqual(Array.from(values.slice(3,11)),['sku0',1,2.5,2.5,0,1,2,'row0']);assert.equal(values[50*11+3],'sku0');assert.equal(values[51*11+5],0);assert.equal(h.writes[2].params[0],response.total_amount);
});
test('missing SKU rejects the complete PO before writes; IDR never falls back to RMB/USD',async()=>{
 const h=harness(),bad=await h.post({supplier_name:'A',currency:'USD',items:[{sku_code:'missing',po_qty:1}]});assert.equal(bad.status,400);assert.equal(h.writes.length,0);assert.equal(h.transactions,0);
 const idr=harness(),r=await idr.post({supplier_name:'A',currency:'IDR',items:[{sku_code:'sku1',po_qty:100}]});assert.equal(r.status,200);assert.equal(r.response.total_amount,0);assert.equal(r.response.price_warnings.length,1);assert.doesNotMatch(idr.reads[0].sql,/purchase_price_/);
});
test('large PO uses bounded batches',async()=>{
 const h=harness(),items=Array.from({length:201},(_,i)=>({sku_code:'sku'+i,po_qty:1}));
 const r=await h.post({supplier_name:'A',currency:'USD',items});assert.equal(r.status,200);assert.equal(h.reads.length,2);assert.equal(h.writes.length,5);assert.ok(h.writes.every(w=>w.params.length<=880));assert.equal(r.response.total_amount,201*3.25);
});
