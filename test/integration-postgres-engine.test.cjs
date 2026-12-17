'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {SCHEMA,createCredentialStore}=require('../integrations/credential-store');
const {createServiceAuthenticator}=require('../integrations/service-auth');
const {createCatalogService}=require('../integrations/catalog-service');
const {createStockCostService}=require('../integrations/stock-cost-service');
const {createSalesService}=require('../integrations/sales-service');
const {createProcurementService}=require('../integrations/procurement-service');
const {createReferenceLoader}=require('../integrations/admin-router');
test('PostgreSQL engine executes all read services and unique issuance against PSI schema',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.waitReady;
 const source=fs.readFileSync(path.join(__dirname,'../db-pg.js'),'utf8');
 const tables=['skus','inventory','wac_history','sales_records','purchase_orders','purchase_order_items','proforma_invoices','proforma_invoice_items','commercial_invoices','logistics_batches','packing_lists','packing_list_items','warehouses'];
 for(const name of tables){
  const ddl=source.match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+'\\s*\\([\\s\\S]*?\\n\\s{4}\\)'));
  assert.ok(ddl,name);await db.exec(ddl[0]);
 }
 // Apply only the existing additive columns used by these services.
 for(const [table,column] of [['wac_history','effective_end_date'],['sales_records','platform'],['sales_records','platform_store'],['packing_lists','logistics_batch_id']]){
  const re=new RegExp('ALTER TABLE '+table+' ADD COLUMN IF NOT EXISTS '+column+'[^\x60"\\n]*','i');
  const ddl=source.match(re);assert.ok(ddl,table+'.'+column);await db.exec(ddl[0]);
 }
 await db.exec(SCHEMA);
 await db.exec(`
 INSERT INTO skus(id,sku_code,brand,barcode) VALUES('s','RDM724','Redragon','00123');
 INSERT INTO inventory(id,sku_code,country,warehouse,available_qty,in_transit_qty,po_unconfirmed_pi_qty,pi_confirmed_unshipped_qty) VALUES('i','RDM724','Indonesia','Bekasi',30,13,7,11);
 INSERT INTO wac_history(id,version_no,sku_code,brand,country,warehouse,new_avg_cost,local_currency,confirmed_at,is_locked,confirmation_status) VALUES('w1',1,'RDM724','Redragon','Indonesia','Bekasi',123.2500,'IDR','2026-12-01',1,'confirmed');
 INSERT INTO sales_records(id,sku_code,brand,country,order_date,shop_platform,platform,platform_store,quantity,is_valid_order) VALUES('sale1','RDM724','Redragon','Indonesia','2026-12-01','online','Shopee','Main',10,1);
 INSERT INTO purchase_orders(id,po_no,po_date,country,target_warehouse,brand) VALUES('p','PO1','2026-12-01','Indonesia','Bekasi','Redragon');
 INSERT INTO purchase_order_items(id,po_id,sku_code,po_qty,transferred_pi_qty) VALUES('pl','p','RDM724',20,13);
 INSERT INTO proforma_invoices(id,pi_no,pi_date,related_po_id,brand) VALUES('pi','PI1','2026-12-02','p','Redragon');
 INSERT INTO proforma_invoice_items(id,pi_id,sku_code,pi_confirmed_qty,shipped_qty) VALUES('pil','pi','RDM724',13,2);
 INSERT INTO commercial_invoices(id,ci_no,ci_date,brand,country,target_warehouse,ci_status) VALUES('ci','CI1','2026-12-03','Redragon','Indonesia','Bekasi','shipped');
 INSERT INTO logistics_batches(id,batch_no,related_ci_id,target_country,target_warehouse,eta_date) VALUES('b','B1','ci','Indonesia','Bekasi','2027-01-01');
 INSERT INTO packing_lists(id,pl_no,related_ci_id,logistics_batch_id) VALUES('a','PL1','ci','b');
 INSERT INTO packing_list_items(id,pl_id,sku_code,total_qty) VALUES('x','a','RDM724',3);
 `);
 const sql=(s)=>{let n=0;return s.replace(/\?/g,()=>'$'+(++n))};
 const read=async(s,p)=>(await db.query(sql(s),p)).rows,write=async(s,p)=>db.query(sql(s),p);
 const store=createCredentialStore({read,write,authorizeAdmin:()=>true});
 const payload={client_id:'aftersales',scopes:['sku:read','inventory:read','wac:read','sales:read','procurement:read'],brands:['Redragon'],locations:[{country:'Indonesia',warehouse:'Bekasi'}],countries:['Indonesia'],ttl_ms:60000,issue_request_id:'0123456789abcdef0123456789abcdef'};
 const cred=await store.issue('admin',payload);
 await assert.rejects(store.issue('admin',payload),{code:'ISSUE_ALREADY_PROCESSED'});
 const grant=await createServiceAuthenticator({lookup:store.lookup})('Bearer '+cred.token);
 const key={sku_code:'RDM724',brand:'Redragon',country:'Indonesia',warehouse:'Bekasi'};
 const catalog=createCatalogService({read});assert.equal((await catalog.getSkuDetail(grant,key)).barcode,'00123');
 const stock=createStockCostService({read});assert.equal(Number((await stock.getInventory(grant,key)).available_qty),30);
 assert.equal((await stock.getConfirmedWacHistory(grant,key)).items[0].new_avg_cost,'123.2500');
 const sales=createSalesService({read});assert.equal((await sales.getSalesSummary(grant,{...key,start:'2026-12-01',end:'2026-12-01'})).total_qty,10);
 const p=createProcurementService({read});
 assert.equal(Number((await p.getPurchasePipeline(grant,key)).in_transit_qty),13);
 assert.equal(Number((await p.listPurchaseHistory(grant,{...key,kind:'po'})).items[0].po_qty),20);
 assert.equal(Number((await p.listPurchaseHistory(grant,{...key,kind:'pi'})).items[0].pi_confirmed_qty),13);
 assert.equal(Number((await p.listShipmentBatches(grant,key)).items[0].batch_sku_qty),3);
 assert.deepEqual((await createReferenceLoader({read})()).countries,['Indonesia']);
 await store.revoke('admin',cred.credential_id);
 await assert.rejects(createServiceAuthenticator({lookup:store.lookup})('Bearer '+cred.token),{code:'UNAUTHENTICATED'});
});
