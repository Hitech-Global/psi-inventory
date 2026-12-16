'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const express=require('express');
const {createCatalogRouter}=require('../integrations/catalog-router');
const {createCatalogService}=require('../integrations/catalog-service');
const {createServiceAuthenticator}=require('../integrations/service-auth');
const {SCHEMA,createCredentialStore}=require('../integrations/credential-store');

test('HTTP through Express, service credentials and SQLite with isolated loopback listener',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(SCHEMA);
 db.exec("CREATE TABLE skus (id TEXT,sku_code TEXT,product_name TEXT,model TEXT,barcode TEXT,brand TEXT,category TEXT,status TEXT,lifecycle_status TEXT,purchase_price_rmb REAL)");
 const insert=db.prepare('INSERT INTO skus VALUES (?,?,?,?,?,?,?,?,?,?)');
 insert.run('1','RDM724','Mouse','M724','0001','Redragon','Mouse','normal','active',123);
 insert.run('2','NTM724','Mouse','M724','0002','Netac','Mouse','normal','active',987);
 const read=async(s,p)=>db.prepare(s).all(...p),write=async(s,p)=>db.prepare(s).run(...p);
 const store=createCredentialStore({read,write,authorizeAdmin:a=>a==='test-admin'});
 const credential=await store.issue('test-admin',{client_id:'aftersales',scopes:['sku:read'],brands:['Redragon'],ttl_ms:60000});
 const app=express(),audits=[];
 app.disable('x-powered-by');
 app.use('/api/integrations/v1',createCatalogRouter({express,catalog:createCatalogService({read}),authenticate:createServiceAuthenticator({lookup:store.lookup}),audit:e=>audits.push(e)}));
 const server=app.listen(0,'127.0.0.1');t.after(()=>new Promise(resolve=>server.close(resolve)));
 await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port+'/api/integrations/v1';
 const headers={Authorization:'Bearer '+credential.token};
 let r=await fetch(base+'/skus?keyword=M724',{headers});assert.equal(r.status,200);
 assert.equal(r.headers.get('cache-control'),'private, no-store');
 const body=await r.json();assert.deepEqual(body.data.items.map(x=>x.sku_code),['RDM724']);
 assert.ok(!('purchase_price_rmb' in body.data.items[0]));
 assert.equal(body.request_id,r.headers.get('x-request-id'));
 r=await fetch(base+'/skus/RDM724',{headers});assert.equal(r.status,200);assert.equal((await r.json()).data.barcode,'0001');
 for(const [suffix,expected,options] of [
  ['/skus?keyword=M724',401,{}],
  ['/skus?keyword=M724&brand=Netac',403,{headers}],
  ['/skus/NTM724',404,{headers}],
  ['/skus?keyword=x&keyword=y',400,{headers}],
  ['/skus?keyword=x&limit=51',400,{headers}],
  ['/skus/%ZZ',400,{headers}],
  ['/skus/RDM724',405,{headers,method:'DELETE'}]
 ]){
  const response=await fetch(base+suffix,options);assert.equal(response.status,expected,suffix);
  assert.ok((await response.json()).error.request_id);
 }
 await store.revoke('test-admin',credential.credential_id);
 r=await fetch(base+'/skus/RDM724',{headers});assert.equal(r.status,401);
 assert.ok(!JSON.stringify(audits).includes(credential.token));
 assert.ok(!JSON.stringify(audits).includes('M724'));
});
