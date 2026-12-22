'use strict';
// Only run against disposable PostgreSQL fixture DB. Never read DATABASE_URL.
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {createRequire}=require('node:module');
const {once}=require('node:events');
const requireIntegration=createRequire(require('node:path').resolve(__dirname,'../integrations/package.json'));
const {createOrderDateService,scope}=require('../integrations/order-date-service');
const {createRestrictedOrderDateResolver}=require('../integrations/order-date-resolver');
const {createCatalogRouter}=require('../integrations/catalog-router');
const {createServiceAuthenticator,hashToken}=require('../integrations/service-auth');
const {verifyOrderDateDatabase}=require('../integrations/service-gateway');
const fixture=process.env.PSI_ORDER_DATE_FIXTURE_URL;
test('disposable PostgreSQL 17 resolver, RLS and real Express HTTP route', {skip:!fixture}, async t=>{
 const url=new URL(fixture);
 assert.equal(url.hostname,'127.0.0.1');
 assert.equal(url.pathname,'/psi_order_date_fixture');
 const {Client}=requireIntegration('pg');
 const express=requireIntegration('express');
 const db=new Client({connectionString:fixture});await db.connect();t.after(()=>db.end());
 // Bootstrap is superuser only for test setup. Migration actor has CREATEROLE
 // but is not a superuser, mirroring the verified production role.
 await db.query(`CREATE ROLE postgres NOLOGIN INHERIT NOSUPERUSER CREATEROLE;
 ALTER DATABASE psi_order_date_fixture OWNER TO postgres;
 SET ROLE postgres;`);
 const actor=(await db.query("SELECT current_user, rolsuper, rolcreaterole FROM pg_roles WHERE rolname=current_user")).rows[0];
 assert.deepEqual(actor,{current_user:'postgres',rolsuper:false,rolcreaterole:true});
 await db.query(`CREATE ROLE psi_mcp_reader NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
 CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
 CREATE TABLE public.sales_records(order_no text,sku_code text,brand text,country text,platform text,platform_store text,order_date text);
 ALTER TABLE public.sales_records ENABLE ROW LEVEL SECURITY;
 GRANT SELECT (sku_code,brand,country,platform,platform_store,order_date) ON public.sales_records TO psi_mcp_reader;
 CREATE POLICY psi_mcp_reader_select ON public.sales_records FOR SELECT TO psi_mcp_reader USING (true);
 INSERT INTO public.sales_records VALUES
 ('fixture-1','RDM724','Redragon','Indonesia','SHOPEE','Main','2026-12-01'),
 ('fixture-1','RDM724','Redragon','Indonesia','Shopee','Other','2026-12-02'),
 ('fixture-2','RDM724','Redragon','Indonesia','Shopee','Main','2026-12-01'),
 ('fixture-2','RDM724','Redragon','Indonesia','Shopee','Main','2026-12-02');`);
 await db.query(readFileSync(require('node:path').resolve(__dirname,'../db-draft/order-date-private-resolver.sql'),'utf8'));
 await db.query('RESET ROLE');await db.query('SET ROLE psi_mcp_reader');
 const read=async(sql,params)=>{let n=0;return (await db.query(sql.replace(/\?/g,()=>'$'+(++n)),params)).rows};
 try{await verifyOrderDateDatabase(async(sql,params)=>{const result=await read(sql,params);console.log('fixture resolver gate',JSON.stringify(result));return result})}
 catch(e){
  const memberships=await db.query("SELECT r.rolname AS role,mr.rolname AS member,gr.rolname AS grantor,m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.roleid JOIN pg_roles mr ON mr.oid=m.member JOIN pg_roles gr ON gr.oid=m.grantor WHERE r.rolname='psi_order_date_resolver' OR mr.rolname='psi_order_date_resolver'");
  console.log('fixture resolver memberships',JSON.stringify(memberships.rows));throw e;
 }
 await assert.rejects(db.query('SELECT order_no FROM public.sales_records'),{code:'42501'});
 const token='psi_v1.'+'a'.repeat(16)+'.'+'b'.repeat(43),old='psi_v1.'+'c'.repeat(16)+'.'+'d'.repeat(43);
 const credentials=[{credential_id:'a'.repeat(16),client_id:'aftersales-order-date',token_hash:hashToken(token),scopes:[scope]},{credential_id:'c'.repeat(16),client_id:'aftersales',token_hash:hashToken(old),scopes:['sales:read']}].map(r=>({...r,active:true,expires_at_ms:200,revoked_at:null,brands:['redragon'],countries:['Indonesia']}));
 const authenticate=createServiceAuthenticator({lookup:async id=>credentials.find(r=>r.credential_id===id),now:()=>10});
 const service=createOrderDateService({resolve:createRestrictedOrderDateResolver({read})});
 const app=express(); const audits=[];
 app.use('/api/integrations/v1',createCatalogRouter({express,authenticate,catalog:{searchSku(){},getSkuDetail(){}},orderDate:service,audit:a=>audits.push(a)}));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
 const target='http://127.0.0.1:'+server.address().port+'/api/integrations/v1/sales/order-date';
 const args={order_no:'fixture-1',sku_code:'RDM724',brand:'Redragon',country:'Indonesia',platform:'Shopee',platform_store:'Main'};
 const post=(body,secret=token)=>fetch(target,{method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify(body)});
 let r=await post(args);assert.equal(r.status,200);assert.deepEqual((await r.json()).data,{status:'matched',order_date:'2026-12-01',basis:'original_order_date'});
 r=await post({...args,order_no:'fixture-2'});assert.equal((await r.json()).data.status,'ambiguous');
 r=await post({...args,platform_store:'Missing'});assert.equal((await r.json()).data.status,'missing');
 r=await post({...args,country:'Thailand'});assert.equal(r.status,403);
 r=await post(args,old);assert.equal(r.status,403);
 credentials[0].active=false;r=await post(args);assert.equal(r.status,401);
 assert.ok(!JSON.stringify(audits).includes('fixture-1'));
 await db.query('RESET ROLE');await db.query('SET ROLE anon');
 await assert.rejects(db.query("SELECT * FROM psi_private.lookup_original_order_date('fixture-1','RDM724','redragon','Indonesia','Shopee','Main')"),{code:'42501'});
 await db.query('RESET ROLE');await db.query('SET ROLE authenticated');
 await assert.rejects(db.query("SELECT * FROM psi_private.lookup_original_order_date('fixture-1','RDM724','redragon','Indonesia','Shopee','Main')"),{code:'42501'});
});
