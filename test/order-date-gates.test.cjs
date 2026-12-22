'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {verifyOrderDateDatabase}=require('../integrations/service-gateway');
const {createServiceAuthenticator,hashToken}=require('../integrations/service-auth');
const {createOrderDateService,scope}=require('../integrations/order-date-service');
const {createCatalogRouter}=require('../integrations/catalog-router');
const safe={is_definer:true,fixed_search_path:true,owner_name:'psi_order_date_resolver',owner_login:false,owner_super:false,owner_bypass:false,owner_inherit:false,gateway_execute:true,anon_execute:false,auth_execute:false,owner_has_membership:false,raw_order_access:false};
test('gateway startup security gate rejects missing and unsafe resolver',async()=>{
 await verifyOrderDateDatabase(async()=>[safe]);
 await assert.rejects(verifyOrderDateDatabase(async()=>[]),/UNSAFE/);
 for(const k of Object.keys(safe)){
  const value=typeof safe[k]==='boolean'?!safe[k]:'postgres';
  await assert.rejects(verifyOrderDateDatabase(async()=>[{...safe,[k]:value}]),/UNSAFE/);
 }
});
const token='psi_v1.'+'x'.repeat(16)+'.'+'y'.repeat(43);
const rec={credential_id:'x'.repeat(16),client_id:'aftersales-order-date',token_hash:hashToken(token),active:true,revoked_at:null,expires_at_ms:1000,scopes:[scope],brands:['redragon'],countries:['Indonesia']};
test('real auth contract isolates dedicated token; expired and revoked fail closed',async()=>{
 const auth=record=>createServiceAuthenticator({lookup:async()=>record,now:()=>10});
 const g=await auth(rec)('Bearer '+token);
 const svc=createOrderDateService({resolve:async()=>({status:'matched',order_date:'2026-12-01'})});
 const args={order_no:'fixture1',sku_code:'RDM724',brand:'Redragon',country:'Indonesia',platform:'Shopee',platform_store:'Main'};
 assert.equal((await svc.getOrderDate(g,args)).order_date,'2026-12-01');
 const legacy=await auth({...rec,client_id:'aftersales',scopes:['sales:read']})('Bearer '+token);
 await assert.rejects(svc.getOrderDate(legacy,args),{code:'FORBIDDEN'});
 for(const r of [{...rec,expires_at_ms:10},{...rec,active:false},{...rec,revoked_at:9}])await assert.rejects(auth(r)('Bearer '+token),{code:'UNAUTHENTICATED'});
});
function harness(service){
 const routes=new Map(),middleware=[];
 const router={use(...f){middleware.push(...f)},all(path,...f){routes.set(path,f)}};
 const express={Router:()=>router,json:()=>()=>{}};
 const audits=[];
 createCatalogRouter({express,catalog:{searchSku(){},getSkuDetail(){}},authenticate:async h=>createServiceAuthenticator({lookup:async()=>rec,now:()=>10})(h),orderDate:service,audit:r=>audits.push(r)});
 return {routes,audits,async call(request){
  const res={locals:{},headers:{},statusCode:200,set(k,v){this.headers[k]=v;return this},status(n){this.statusCode=n;return this},json(body){this.body=body;return this}};
  middleware[0](request,res,()=>{});
  await routes.get('/sales/order-date').at(-1)(request,res);
  return res;
 }};
}
test('REST route is absent by default; dedicated POST handler never logs order id',async()=>{
 assert.equal(harness(undefined).routes.has('/sales/order-date'),false);
 const service=createOrderDateService({resolve:async()=>({status:'matched',order_date:'2026-12-01'})});
 const h=harness(service);
 const body={order_no:'fixture-private-123',sku_code:'RDM724',brand:'Redragon',country:'Indonesia',platform:'Shopee',platform_store:'Main'};
 const request={method:'POST',query:{},body,is:()=>true,get:()=>('Bearer '+token)};
 const response=await h.call(request);assert.equal(response.statusCode,200);assert.equal(response.body.data.order_date,'2026-12-01');
 assert.ok(!JSON.stringify(h.audits).includes(body.order_no));
 assert.equal((await h.call({...request,method:'GET'})).statusCode,405);
 assert.equal((await h.call({...request,query:{order_no:'fixture'}})).statusCode,400);
 assert.equal((await h.call({...request,get:()=>undefined})).statusCode,401);
});
