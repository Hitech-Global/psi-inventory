'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const express=require('express');
const {createCatalogRouter}=require('../integrations/catalog-router');
const {createCatalogService}=require('../integrations/catalog-service');
const {createStockCostService}=require('../integrations/stock-cost-service');
const {createServiceAuthenticator}=require('../integrations/service-auth');
const {SCHEMA,createCredentialStore}=require('../integrations/credential-store');
test('real HTTP enforces separate scopes, paired locations and revocation for stock and cost',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(SCHEMA);
 db.exec(`
 CREATE TABLE skus (id TEXT,sku_code TEXT,product_name TEXT,model TEXT,barcode TEXT,brand TEXT,category TEXT,status TEXT,lifecycle_status TEXT);
 CREATE TABLE inventory (sku_code TEXT,country TEXT,warehouse TEXT,available_qty INTEGER,in_transit_qty INTEGER,last_import_date TEXT,updated_at TEXT,weighted_avg_cost REAL,inventory_value REAL);
 CREATE TABLE wac_history (id TEXT,sku_code TEXT,brand TEXT,country TEXT,warehouse TEXT,new_avg_cost REAL,local_currency TEXT,confirmed_at TEXT,version_no INTEGER,last_inbound_date TEXT,effective_end_date TEXT,is_locked INTEGER,confirmation_status TEXT,created_at TEXT);
 INSERT INTO skus VALUES ('1','RDM724','Mouse','M724','001','Redragon','Mouse','normal','active');
 INSERT INTO inventory VALUES ('RDM724','Indonesia','Bekasi',30,12,'2026-12-01','2026-12-02',123,3690),('RDM724','Indonesia','Bangkok',99,1,'','',999,999);
 INSERT INTO wac_history VALUES ('w1','RDM724','Redragon','Indonesia','Bekasi',123.25,'IDR','2026-12-01',1,'2026-12-01','',1,'confirmed','2026-12-01');
 `);
 const read=async(s,p)=>db.prepare(s).all(...p),write=async(s,p)=>db.prepare(s).run(...p);
 const store=createCredentialStore({read,write,authorizeAdmin:a=>a==='test-admin'});
 const common={client_id:'aftersales',brands:['Redragon'],locations:[{country:'Indonesia',warehouse:'Bekasi'},{country:'Thailand',warehouse:'Bangkok'}],ttl_ms:60000};
 const inventory=await store.issue('test-admin',{...common,scopes:['inventory:read']});
 const wac=await store.issue('test-admin',{...common,scopes:['wac:read']});
 const both=await store.issue('test-admin',{...common,scopes:['sku:read','inventory:read','wac:read']});
 const grant=await createServiceAuthenticator({lookup:store.lookup})('Bearer '+both.token);
 assert.ok(Object.isFrozen(grant.locations)&&Object.isFrozen(grant.locations[0]));
 assert.deepEqual(grant.locations,common.locations);
 assert.deepEqual((await store.list('test-admin')).find(r=>r.credential_id===both.credential_id).locations,common.locations);
 for(const locations of [[],null,[{country:'Indonesia',warehouse:'*'}],[{country:'Indonesia',warehouse:'Bekasi',extra:true}]]){
   await assert.rejects(store.issue('test-admin',{...common,scopes:['wac:read'],locations}),{code:'INVALID_INPUT'});
 }
 const app=express(),audits=[];
 app.use('/api/integrations/v1',createCatalogRouter({express,catalog:createCatalogService({read}),stockCost:createStockCostService({read}),authenticate:createServiceAuthenticator({lookup:store.lookup}),audit:e=>audits.push(e)}));
 const server=app.listen(0,'127.0.0.1');t.after(()=>new Promise(resolve=>server.close(resolve)));await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port+'/api/integrations/v1';
 const q='?brand=Redragon&country=Indonesia&warehouse=Bekasi';
 async function get(path,key,status,method='GET'){
   const res=await fetch(base+path,{headers:{Authorization:'Bearer '+key.token},method});assert.equal(res.status,status,path);return res.json();
 }
 const inv=(await get('/inventory/RDM724'+q,inventory,200)).data;
 assert.equal(inv.available_qty,30);assert.ok(!('weighted_avg_cost' in inv));assert.ok(!('inventory_value' in inv));
 assert.equal((await get('/wac/history/RDM724'+q,wac,200)).data.items[0].new_avg_cost,'123.25');
 await get('/wac/history/RDM724'+q,inventory,403);
 await get('/inventory/RDM724'+q,wac,403);
 await get('/skus/RDM724',wac,403);
 await get('/inventory/RDM724'+q.replace('Bekasi','Bangkok'),both,403);
 await get('/wac/history/RDM724'+q.replace('Redragon','Netac'),both,403);
 await get('/inventory/RDM724?brand=Redragon&country=Indonesia',both,400);
 await get('/wac/history/RDM724'+q+'&limit=51',both,400);
 await get('/inventory/RDM724'+q,both,405,'POST');
 await store.revoke('test-admin',both.credential_id);
 await get('/wac/history/RDM724'+q,both,401);
 assert.ok(!JSON.stringify(audits).includes('123.25'));
 assert.ok(!JSON.stringify(audits).includes(both.token));
});
