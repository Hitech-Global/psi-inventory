'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createCatalogService}=require('../integrations/catalog-service');
const grant={scopes:['sku:read'],brands:['Joypeer']};
test('list requires sku grant and explicit authorized brand',async()=>{
 let called=0;const c=createCatalogService({read:async()=>{called++;return []}});
 for(const [g,a] of [[{...grant,scopes:['sales:read']},{brand:'Joypeer'}],[grant,{brand:'Netac'}],[grant,{}],[grant,{brand:'Joypeer',limit:101}]]){
  await assert.rejects(()=>c.listSkuSnapshot(g,a));
 }assert.equal(called,0);
});
test('snapshot keyset, projected fields, pagination',async()=>{
 const c=createCatalogService({read:async(sql,p)=>{
  assert.match(sql,/CAST\(id AS TEXT\) COLLATE "C" > \?/);assert.deepEqual(p,['joypeer','a',2]);
  return [{id:'b',sku_code:'X',brand:'Joypeer',standard_purchase_price:123},{id:'c',sku_code:'Y'}];
 }});
 const r=await c.listSkuSnapshot(grant,{brand:'Joypeer',after:'a',limit:1});
 assert.equal(r.items.length,1);assert.equal(r.next_cursor,'b');assert.equal(r.has_more,true);assert.equal(Object.hasOwn(r.items[0],'standard_purchase_price'),false);
});
test('full scan ends with null cursor',async()=>{
 const c=createCatalogService({read:async(sql,p)=>{assert.deepEqual(p,['joypeer',101]);return []}});
 assert.deepEqual(await c.listSkuSnapshot(grant,{brand:'Joypeer'}),{items:[],has_more:false,next_cursor:null});
});
test('dedicated route validates request method, query fields, permissions and response',async()=>{
 const {createCatalogRouter}=require('../integrations/catalog-router');
 const routes=new Map();const router={use(){},all(path,fn){routes.set(path,fn)}};
 const auth=async token=>token==='good'?grant:{scopes:['sales:read'],brands:['Joypeer']};
 let reads=0;const catalog=createCatalogService({read:async()=>{reads++;return [{id:'a',sku_code:'X',brand:'Joypeer'}]}});
 createCatalogRouter({express:{Router:()=>router},authenticate:auth,catalog});
 const call=async(method,query,token='good')=>{
  let code=200,body;const res={locals:{},set(){},status(c){code=c;return this},json(b){body=b;return this}};
  await routes.get('/catalog/snapshot')({method,query,get:()=>token},res);return {code,body};
 };
 assert.equal((await call('POST',{brand:'Joypeer'})).code,405);
 assert.equal((await call('GET',{brand:'Joypeer',extra:'x'})).code,400);
 assert.equal((await call('GET',{brand:'Joypeer'},'bad')).code,403);
 assert.equal(reads,0);
 const ok=await call('GET',{brand:'Joypeer'});assert.equal(ok.code,200);assert.equal(ok.body.data.items[0].sku_code,'X');
});
