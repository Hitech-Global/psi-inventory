'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const express=require('express');
const {createSalesService}=require('../integrations/sales-service');
const {createCatalogService}=require('../integrations/catalog-service');
const {createCatalogRouter}=require('../integrations/catalog-router');
const {SCHEMA,createCredentialStore}=require('../integrations/credential-store');
const {createServiceAuthenticator}=require('../integrations/service-auth');
const args={sku_code:'RDM724',brand:'Redragon',country:'Indonesia',start:'2026-12-01',end:'2026-12-10'};
const grant={scopes:['sales:read'],brands:['redragon'],countries:['Indonesia']};
function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(SCHEMA);
 const source=fs.readFileSync(path.join(__dirname,'../db-sqlite.js'),'utf8');
 for(const name of ['skus','sales_records']){
  const ddl=source.match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+'\\s*\\([\\s\\S]*?\\n\\s{4}\\)'));assert.ok(ddl);db.exec(ddl[0]);
 }
 db.exec("ALTER TABLE sales_records ADD COLUMN platform TEXT DEFAULT ''; ALTER TABLE sales_records ADD COLUMN platform_store TEXT DEFAULT ''");
 db.prepare('INSERT INTO skus(id,sku_code,brand) VALUES (?,?,?)').run('s','RDM724','Redragon');
 const insert=db.prepare('INSERT INTO sales_records(id,order_no,sku_code,brand,country,order_date,shop_platform,platform,platform_store,quantity,is_valid_order) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
 const rows=[
 ['1','Redragon','Indonesia','2026-12-01','线上','Shopee','Main',10,1],
 ['2','Redragon','Indonesia','2026-12-10','online','TikTok','TK',5,1],
 ['3','Redragon','Indonesia','2026-12-03','线下','','',4,1],
 ['4','Redragon','Indonesia','2026-12-04','offline','','',6,1],
 ['5','Redragon','Indonesia','2026-12-04','other','','',2,1],
 ['6','Redragon','Indonesia','2026-12-05','online','Shopee','Main',99,0],
 ['7','Redragon','Thailand','2026-12-05','online','Shopee','Main',98,1],
 ['8','Netac','Indonesia','2026-12-05','online','Shopee','Main',97,1],
 ['9','Redragon','Indonesia','2026-12-11','online','Shopee','Main',96,1],
 ['10','Redragon','Indonesia','2026-12-05','online','Shopee','Medan',3,1],
 ['11','Redragon','Indonesia','2026-12-05','online','Shopee','Main',-1,1]
 ];
 for(const [id,brand,country,date,channel,platform,store,qty,valid] of rows)insert.run(id,'private-'+id,'RDM724',brand,country,date,channel,platform,store,qty,valid);
 const read=async(sql,p)=>db.prepare(sql).all(...p),write=async(sql,p)=>db.prepare(sql).run(...p);
 return {read,write,service:createSalesService({read})};
}
test('sales summary retains valid-order signed quantity and original channel rules',async t=>{
 const {service}=setup(t);
 const all=await service.getSalesSummary(grant,args);
 assert.deepEqual([all.total_qty,all.online_qty,all.offline_qty],[29,17,10]);
 const filtered=await service.getSalesSummary(grant,{...args,platform:'sHoPeE',platform_store:'Main'});
 assert.deepEqual([filtered.total_qty,filtered.online_qty,filtered.offline_qty],[19,9,10]);
 const online=await service.getSalesSummary(grant,{...args,tab:'online',platform:'Shopee'});
 assert.deepEqual([online.total_qty,online.online_qty,online.offline_qty],[12,12,0]);
 const offline=await service.getSalesSummary(grant,{...args,tab:'offline',platform:'Shopee'});
 assert.deepEqual([offline.total_qty,offline.online_qty,offline.offline_qty],[10,0,10]);
 assert.ok(!JSON.stringify(all).includes('private-'));
});
test('invalid dates, filters and unauthorized countries rejected before querying',async()=>{
 const service=createSalesService({read:async()=>assert.fail('unexpected read')});
 for(const g of [null,{...grant,scopes:['inventory:read']},{...grant,countries:[],locations:[{country:'Indonesia',warehouse:'Bekasi'}]}])await assert.rejects(service.getSalesSummary(g,args),{code:'FORBIDDEN'});
 await assert.rejects(service.getSalesSummary(grant,{...args,country:'Thailand'}),{code:'FORBIDDEN'});
 for(const p of [{start:'2026-02-30'},{end:'2028-12-01'},{end:'2026-11-30'},{tab:'unknown'},{platform:'*'}])await assert.rejects(service.getSalesSummary(grant,{...args,...p}),{code:'INVALID_INPUT'});
});
test('real HTTP sales permissions require explicit country and revocation works',async t=>{
 const {read,write,service}=setup(t);
 const store=createCredentialStore({read,write,authorizeAdmin:a=>a==='admin'});
 const common={client_id:'aftersales',brands:['Redragon'],ttl_ms:60000};
 await assert.rejects(store.issue('admin',{...common,scopes:['sales:read'],locations:[{country:'Indonesia',warehouse:'Bekasi'}]}),{code:'INVALID_INPUT'});
 const key=await store.issue('admin',{...common,scopes:['sales:read'],countries:['Indonesia']});
 const other=await store.issue('admin',{...common,scopes:['inventory:read'],locations:[{country:'Indonesia',warehouse:'Bekasi'}]});
 const app=express();app.use('/api/integrations/v1',createCatalogRouter({express,catalog:createCatalogService({read}),sales:service,authenticate:createServiceAuthenticator({lookup:store.lookup})}));
 const server=app.listen(0,'127.0.0.1');t.after(()=>new Promise(resolve=>server.close(resolve)));await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port+'/api/integrations/v1/sales/summary/RDM724?brand=Redragon&country=Indonesia&start=2026-12-01&end=2026-12-10';
 const get=(url,k)=>fetch(url,{headers:{Authorization:'Bearer '+k.token}});
 let r=await get(base,key);assert.equal(r.status,200);assert.equal((await r.json()).data.total_qty,29);
 r=await get(base,other);assert.equal(r.status,403);
 r=await get(base.replace('Indonesia','Thailand'),key);assert.equal(r.status,403);
 await store.revoke('admin',key.credential_id);r=await get(base,key);assert.equal(r.status,401);
});
