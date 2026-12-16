'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const express=require('express');
const {DatabaseSync}=require('node:sqlite');
const {createIntegrationAdminRouter,createReferenceLoader,adminActor}=require('../integrations/admin-router');
const {createCredentialStore,SCHEMA}=require('../integrations/credential-store');
const {createAdapter}=require('../assets/integration-admin-adapter');
test('admin session and reference boundary through real HTTP and frontend adapter',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(SCHEMA);
 db.exec("CREATE TABLE skus(brand TEXT); INSERT INTO skus VALUES ('Redragon'); CREATE TABLE warehouses(country_name TEXT,name TEXT,status TEXT); INSERT INTO warehouses VALUES ('Indonesia','Bekasi','active'),('Indonesia','Old','disabled'); CREATE TABLE sales_records(country TEXT); INSERT INTO sales_records VALUES ('Indonesia'),('Singapore')");
 const read=async(s,p)=>db.prepare(s).all(...p),write=async(s,p)=>db.prepare(s).run(...p);
 const store=createCredentialStore({read,write,authorizeAdmin:a=>a.id==='admin'});
 const app=express(),audits=[];
 const http=app.listen(0,'127.0.0.1');t.after(()=>new Promise(r=>http.close(r)));await once(http,'listening');
 const origin='http://127.0.0.1:'+http.address().port;
 // Simulated trusted session middleware, never reads user-supplied identity headers.
 app.use((req,res,next)=>{
  const session=req.get('Cookie');
  if(session==='test=admin'||session==='test=no-cost'){req.currentUserId='admin';req.currentUserRole='role_admin';req.currentUserPermissions=['system_config',...(session==='test=admin'?['cost_view']:[])];}
  if(session==='test=operator'){req.currentUserId='operator';req.currentUserRole='role_operator';req.currentUserPermissions=['system_config','cost_view'];}
  next();
 });
 app.use('/api/integrations/admin/v1',createIntegrationAdminRouter({express,store,loadReference:createReferenceLoader({read}),allowedOrigins:[origin],audit:e=>audits.push(e)}));
 function adapter(session,requestOrigin=origin){
  return createAdapter({fetch:(path,options)=>fetch(origin+path,{...options,headers:{...options.headers,Cookie:session,...(requestOrigin?{Origin:requestOrigin}:{})}})});
 }
 const admin=adapter('test=admin'),operator=adapter('test=operator');
 const ref=await admin.reference();assert.deepEqual(ref,{brands:['Redragon'],locations:[{country:'Indonesia',warehouse:'Bekasi'}],countries:['Indonesia','Singapore']});
 await assert.rejects(operator.list(),{status:403});
 await assert.rejects(adapter('').list(),{status:401});
 const payload={client_id:'aftersales',scopes:['wac:read'],brands:['Redragon'],locations:ref.locations,countries:[],ttl_ms:60000};
 await assert.rejects(adapter('test=no-cost').issue(payload),{status:403});
 await assert.rejects(adapter('test=admin','https://untrusted.test').issue(payload),{code:'ORIGIN_FORBIDDEN'});
 await assert.rejects(adapter('test=admin',null).issue(payload),{code:'ORIGIN_FORBIDDEN'});
 await assert.rejects(admin.issue({...payload,locations:[{country:'Indonesia',warehouse:'Old'}]}),{code:'INVALID_REFERENCE'});
 await assert.rejects(admin.issue({...payload,brands:['Netac']}),{code:'INVALID_REFERENCE'});
 assert.equal((await admin.list()).length,0);
 const created=await admin.issue(payload);assert.match(created.token,/^psi_v1\./);
 const list=await admin.list();assert.equal(list.length,1);assert.ok(!('token' in list[0])&&!('token_hash' in list[0]));
 await admin.revoke(created.credential_id);assert.equal((await admin.list())[0].active,false);
 assert.ok(!JSON.stringify(audits).includes(created.token));
 assert.equal(adminActor({currentUserId:'x',currentUserRole:'role_admin',currentUserPermissions:[]}),null);
});
test('browser transport sends no auth header, no-store, and cancels stale read',async()=>{
 let options,url;
 const adapter=createAdapter({fetch:async(u,o)=>{url=u;options=o;return {ok:true,json:async()=>({data:[]})}}});
 await adapter.list({limit:20,offset:5});assert.equal(url,'/api/integrations/admin/v1/credentials?limit=20&offset=5');
 assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');assert.ok(!options.headers.Authorization);
 const caller=new AbortController();
 const waiting=createAdapter({fetch:(u,o)=>new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}))});
 const pending=waiting.list({signal:caller.signal});caller.abort();await assert.rejects(pending,/aborted/);
});
