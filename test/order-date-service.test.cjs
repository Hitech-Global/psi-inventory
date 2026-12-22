'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createOrderDateService,scope}=require('../integrations/order-date-service');
const {normalizeGrant}=require('../integrations/grants');
const args={order_no:'fixture-1',sku_code:'RDM724',brand:'Redragon',country:'Indonesia',platform:'Shopee',platform_store:'Main'};
const grant={client_id:'aftersales-order-date',scopes:[scope],brands:['redragon'],countries:['Indonesia']};
test('new permission is independent and requires explicit country',()=>{
 assert.equal(normalizeGrant([scope],['Redragon']),null);
 assert.deepEqual(normalizeGrant([scope],['Redragon'],[],['Indonesia']).scopes,[scope]);
 assert.deepEqual(normalizeGrant(['sales:read'],['Redragon'],[],['Indonesia']).scopes,['sales:read']);
});
test('passes exact order identity; returns only date evidence',async()=>{
 const svc=createOrderDateService({resolve:async q=>{
  assert.deepEqual(q,{...args,brand:'redragon'});
  assert.ok(Object.isFrozen(q));
  return {status:'matched',order_date:'2026-12-01',unexpected:'private'};
 }});
 assert.deepEqual(await svc.getOrderDate(grant,args),{status:'matched',order_date:'2026-12-01',basis:'original_order_date'});
});
test('missing, conflicting dates are explicit and never estimated',async()=>{
 for(const status of ['missing','ambiguous']){
  const svc=createOrderDateService({resolve:async()=>({status})});
  assert.deepEqual(await svc.getOrderDate(grant,args),{status,order_date:null,basis:'original_order_date'});
 }
});
test('aggregate-only, foreign brand and country denied before resolution',async()=>{
 const svc=createOrderDateService({resolve:async()=>assert.fail('unexpected resolver')});
 for(const g of [null,{...grant,scopes:['sales:read']},{...grant,client_id:'other'},{...grant,scopes:[scope,'sales:read']},{...grant,brands:['netac']},{...grant,countries:['Thailand']}])await assert.rejects(svc.getOrderDate(g,args),{code:'FORBIDDEN'});
});
test('every identity field is required and wildcards/malformed arguments rejected',async()=>{
 const svc=createOrderDateService({resolve:async()=>assert.fail('unexpected resolver')});
 for(const k of Object.keys(args))for(const value of [undefined,'','*',' '+args[k],123])await assert.rejects(svc.getOrderDate(grant,{...args,[k]:value}),{code:'INVALID_INPUT'});
 await assert.rejects(svc.getOrderDate(grant,{...args,warehouse:'Bekasi'}),{code:'INVALID_INPUT'});
});
test('cannot trust invalid resolver result',async()=>{
 for(const result of [null,{status:'matched',order_date:'2026-02-30'},{status:'matched',order_date:null},{status:'missing',order_date:'2026-12-01'},{status:'unknown'}]){
  const svc=createOrderDateService({resolve:async()=>result});
  await assert.rejects(svc.getOrderDate(grant,args),{code:'INVALID_ORDER_DATE_RESULT'});
 }
});
test('propagates service failure rather than pretending order missing',async()=>{
 const svc=createOrderDateService({resolve:async()=>{throw Error('unavailable')}});
 await assert.rejects(svc.getOrderDate(grant,args),/unavailable/);
});
test('restricted resolver uses only the private function and bound arguments',async()=>{
 const {createRestrictedOrderDateResolver}=require('../integrations/order-date-resolver');
 const resolver=createRestrictedOrderDateResolver({read:async(sql,params)=>{
  assert.equal(sql,'SELECT status, order_date FROM psi_private.lookup_original_order_date(?, ?, ?, ?, ?, ?)');
  assert.deepEqual(params,['fixture-1','RDM724','redragon','Indonesia','Shopee','Main']);
  return [{status:'matched',order_date:'2026-12-01'}];
 }});
 const svc=createOrderDateService({resolve:resolver});
 assert.equal((await svc.getOrderDate(grant,args)).order_date,'2026-12-01');
});
