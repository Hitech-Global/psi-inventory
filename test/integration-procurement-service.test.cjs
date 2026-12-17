'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const express=require('express');
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const {createProcurementService}=require('../integrations/procurement-service');
const {createCatalogService}=require('../integrations/catalog-service');
const {createStockCostService}=require('../integrations/stock-cost-service');
const {createSalesService}=require('../integrations/sales-service');
const {createCatalogRouter}=require('../integrations/catalog-router');
const {createMcpRouter}=require('../integrations/mcp-router');
const {createCredentialStore,SCHEMA}=require('../integrations/credential-store');
const {createServiceAuthenticator}=require('../integrations/service-auth');
const key={sku_code:'RDM724',brand:'Redragon',country:'Indonesia',warehouse:'Bekasi'};
const grant={scopes:['procurement:read'],brands:['redragon'],locations:[{country:'Indonesia',warehouse:'Bekasi'}]};
function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(SCHEMA);
 const source=fs.readFileSync(path.join(__dirname,'../db-sqlite.js'),'utf8');
 for(const name of ['skus','inventory','purchase_orders','purchase_order_items','proforma_invoices','proforma_invoice_items','commercial_invoices','logistics_batches','packing_lists','packing_list_items']){
  const ddl=source.match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+'\\s*\\([\\s\\S]*?\\n\\s{4}\\)'));assert.ok(ddl,name);db.exec(ddl[0]);
 }
 db.exec("ALTER TABLE packing_lists ADD COLUMN logistics_batch_id TEXT DEFAULT ''");
 db.exec(`
 INSERT INTO skus(id,sku_code,brand) VALUES('s','RDM724','Redragon');
 INSERT INTO inventory(id,sku_code,country,warehouse,po_unconfirmed_pi_qty,pi_confirmed_unshipped_qty,in_transit_qty,weighted_avg_cost) VALUES('i','RDM724','Indonesia','Bekasi',7,11,13,999);
 INSERT INTO purchase_orders(id,po_no,po_date,country,target_warehouse,brand,total_amount) VALUES('p','PO1','2026-12-01','Indonesia','Bekasi','Redragon',999);
 INSERT INTO purchase_order_items(id,po_id,sku_code,po_qty,transferred_pi_qty,unit_price) VALUES('pl','p','RDM724',20,13,999);
 INSERT INTO proforma_invoices(id,pi_no,pi_date,related_po_id,brand,country,target_warehouse,total_amount) VALUES('pi','PI1','2026-12-02','p','Redragon','','',999);
 INSERT INTO proforma_invoice_items(id,pi_id,sku_code,pi_confirmed_qty,shipped_qty,unit_price) VALUES('pil','pi','RDM724',13,2,999);
 INSERT INTO commercial_invoices(id,ci_no,ci_date,brand,country,target_warehouse,ci_status) VALUES('ci','CI1','2026-12-03','Redragon','Indonesia','Bekasi','shipped'),('void','CI2','2026-12-03','Redragon','Indonesia','Bekasi','cancelled');
 INSERT INTO logistics_batches(id,batch_no,related_ci_id,target_country,target_warehouse,eta_date,logistics_status) VALUES('b','B1','ci','Indonesia','Bekasi','2027-01-01','pending'),('b2','B2','ci','Indonesia','Bekasi','','completed'),('bad','BAD','ci','Indonesia','Medan','2027-01-02','pending'),('vb','VOID','void','Indonesia','Bekasi','2027-01-02','pending');
 INSERT INTO packing_lists(id,pl_no,related_ci_id,logistics_batch_id) VALUES('a','PL1','ci','b'),('c','PL2','ci','b'),('d','PL3','ci','b2'),('e','PL4','ci','bad'),('f','PL5','void','vb');
 INSERT INTO packing_list_items(id,pl_id,sku_code,total_qty) VALUES('x','a','RDM724',3),('y','c','RDM724',4),('z','d','RDM724',9),('bad','e','RDM724',999),('void','f','RDM724',999);
 `);
 const read=async(sql,p)=>db.prepare(sql).all(...p),write=async(sql,p)=>db.prepare(sql).run(...p);
 return {db,read,write,procurement:createProcurementService({read})};
}
test('procurement reads existing pipeline, source lines and independent batch facts',async t=>{
 const {procurement}=setup(t);
 const pipeline=await procurement.getPurchasePipeline(grant,key);
 assert.deepEqual([pipeline.po_unconfirmed_pi_qty,pipeline.pi_confirmed_unshipped_qty,pipeline.in_transit_qty],[7,11,13]);
 assert.ok(!('weighted_avg_cost' in pipeline));
 const po=(await procurement.listPurchaseHistory(grant,{...key,kind:'po'})).items[0];
 const pi=(await procurement.listPurchaseHistory(grant,{...key,kind:'pi'})).items[0];
 assert.deepEqual([po.po_qty,po.transferred_pi_qty,pi.pi_confirmed_qty,pi.shipped_qty],[20,13,13,2]);
 assert.ok(!('unit_price' in po)&&!('total_amount' in pi));
 const page=await procurement.listShipmentBatches(grant,{...key,limit:1});
 assert.equal(page.items[0].batch_sku_qty,7);assert.equal(page.items[0].eta_date,'2027-01-01');assert.equal(page.next_offset,1);
 const rest=await procurement.listShipmentBatches(grant,{...key,offset:1});
 assert.equal(rest.items.length,1);assert.equal(rest.items[0].batch_sku_qty,9);assert.equal(rest.items[0].eta_date,'');assert.equal(rest.items[0].logistics_status,'completed');
 assert.equal(await procurement.getPurchasePipeline(grant,{...key,sku_code:'missing'}),null);
});
test('procurement authorization denies other scopes and locations before DB',async()=>{
 const p=createProcurementService({read:async()=>assert.fail('unexpected DB read')});
 for(const g of [null,{...grant,scopes:['inventory:read']},{...grant,locations:[]}]){
  await assert.rejects(p.getPurchasePipeline(g,key),{code:'FORBIDDEN'});
 }
 await assert.rejects(p.listShipmentBatches(grant,{...key,warehouse:'Medan'}),{code:'FORBIDDEN'});
 await assert.rejects(p.listPurchaseHistory(grant,{...key,kind:'ci'}),{code:'INVALID_INPUT'});
 await assert.rejects(p.listShipmentBatches(grant,{...key,limit:51}),{code:'INVALID_INPUT'});
});
test('real REST and official MCP client expose procurement only with explicit grant',async t=>{
 const {read,write,procurement}=setup(t);
 const store=createCredentialStore({read,write,authorizeAdmin:a=>a==='admin'});
 const args={client_id:'test',brands:['Redragon'],locations:grant.locations,ttl_ms:60000};
 await assert.rejects(store.issue('admin',{...args,locations:[],scopes:['procurement:read']}),{code:'INVALID_INPUT'});
 const cred=await store.issue('admin',{...args,scopes:['procurement:read']});
 const other=await store.issue('admin',{...args,scopes:['inventory:read']});
 const authenticate=createServiceAuthenticator({lookup:store.lookup});
 const services={catalog:createCatalogService({read}),stockCost:createStockCostService({read}),sales:createSalesService({read}),procurement};
 const app=express(),http=app.listen(0,'127.0.0.1');t.after(()=>new Promise(resolve=>http.close(resolve)));await once(http,'listening');
 const host='127.0.0.1:'+http.address().port;
 app.use('/api/integrations/v1',createCatalogRouter({express,authenticate,...services}));
 app.use('/mcp',createMcpRouter({express,authenticate,services,allowedHosts:[host]}));
 const url='http://'+host+'/api/integrations/v1/procurement/shipments/RDM724?brand=Redragon&country=Indonesia&warehouse=Bekasi';
 const get=k=>fetch(url,{headers:{Authorization:'Bearer '+k.token}});
 let r=await get(cred);assert.equal(r.status,200);assert.equal((await r.json()).data.items[0].batch_sku_qty,7);
 r=await get(other);assert.equal(r.status,403);
 const c=new Client({name:'test',version:'1.0.0'});t.after(()=>c.close());
 await c.connect(new StreamableHTTPClientTransport(new URL('http://'+host+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+cred.token}}}));
 assert.deepEqual((await c.listTools()).tools.map(x=>x.name).sort(),['get_purchase_pipeline','list_purchase_history','list_shipment_batches']);
 const res=await c.callTool({name:'get_purchase_pipeline',arguments:key});assert.equal(res.structuredContent.data.in_transit_qty,13);
 await store.revoke('admin',cred.credential_id);assert.equal((await get(cred)).status,401);
});
