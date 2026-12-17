'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{once}=require('node:events');
const express=require('express');
const {DatabaseSync}=require('node:sqlite');
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const {SCHEMA,createCredentialStore}=require('../integrations/credential-store');
const {createServiceGateway,createStandbyGateway,createReadPool,verifyGatewayDatabase,startGateway}=require('../integrations/service-gateway');
test('standalone gateway shares credentials with admin store, exposes only read endpoints and revokes access immediately',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(SCHEMA);
 db.exec("CREATE TABLE skus(id TEXT,sku_code TEXT,product_name TEXT,brand TEXT,category TEXT,model TEXT,barcode TEXT,status TEXT,lifecycle_status TEXT); INSERT INTO skus VALUES('1','RDM724','Mouse','Redragon','Mouse','M724','00123','active','active')");
 const read=async(s,p)=>db.prepare(s).all(...p),write=async(s,p)=>db.prepare(s).run(...p);
 const store=createCredentialStore({read,write,authorizeAdmin:()=>true});
 const cred=await store.issue('admin',{client_id:'aftersales',scopes:['sku:read'],brands:['Redragon'],ttl_ms:60000});
 const parent=express(),http=parent.listen(0,'127.0.0.1');t.after(()=>new Promise(r=>http.close(r)));await once(http,'listening');
 const host='127.0.0.1:'+http.address().port,url='http://'+host;
 const events=[];parent.use(createServiceGateway({express,read,allowedHosts:[host],audit:e=>events.push(e)}));
 const client=new Client({name:'aftersales-test',version:'1.0.0'});t.after(()=>client.close());
 await client.connect(new StreamableHTTPClientTransport(new URL(url+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+cred.token}}}));
 assert.deepEqual((await client.listTools()).tools.map(x=>x.name).sort(),['get_sku_detail','search_sku']);
 const result=await client.callTool({name:'get_sku_detail',arguments:{sku_code:'RDM724',brand:'Redragon'}});
 assert.equal(result.structuredContent.data.barcode,'00123');
 const headers={Authorization:'Bearer '+cred.token};
 let r=await fetch(url+'/api/integrations/v1/skus/RDM724?brand=Redragon',{headers});assert.equal(r.status,200);
 r=await fetch(url+'/api/integrations/admin/v1/credentials',{headers});assert.equal(r.status,404);
 r=await fetch(url+'/api/integrations/v1/skus/RDM724',{method:'DELETE',headers});assert.equal(r.status,405);
 r=await fetch(url+'/api/integrations/v1/skus/RDM724',{headers:{...headers,Origin:'https://other.test'}});assert.equal(r.status,403);
 await store.revoke('admin',cred.credential_id);
 await assert.rejects(client.listTools(),/401|UNAUTHENTICATED/i);
 r=await fetch(url+'/api/integrations/v1/skus/RDM724',{headers});assert.equal(r.status,401);
 assert.ok(!JSON.stringify(events).includes(cred.token));
});
test('gateway requires independent database URL and rejects writes, mismatched parameters, and disabled startup',async()=>{
 await assert.rejects(startGateway({}),/disabled/);
 assert.throws(()=>createReadPool({env:{DATABASE_URL:'postgres://admin:secret@localhost/db'}}),/required/);
 let options,queries=[],ended=false;
 class FakePool{constructor(o){options=o}on(){}async query(s,p){queries.push([s,p]);return {rows:[{ok:true}]}}async end(){ended=true}}
 const db=createReadPool({env:{PSI_INTEGRATIONS_DATABASE_URL:'postgres://readonly:fixture@localhost/db'},Pool:FakePool});
 assert.equal(options.max,2);assert.match(options.options,/default_transaction_read_only=on/);assert.equal(options.ssl.rejectUnauthorized,true);
 assert.deepEqual(await db.read('SELECT ? AS ok',[1]),[{ok:true}]);assert.equal(queries[0][0],'SELECT $1 AS ok');
 await assert.rejects(db.read('DELETE FROM skus',[]),/READ_ONLY/);
 await assert.rejects(db.read('SELECT ?',[]),/PARAMETER_MISMATCH/);
 await db.close();assert.equal(ended,true);await assert.rejects(db.read('SELECT 1',[]),/BUSY/);
});

test('gateway startup fails closed if database identity, privileges or transaction mode are unsafe',async()=>{
 const row={role_name:'psi_mcp_reader',read_only:'on',rolcanlogin:true,rolsuper:false,rolbypassrls:false,rolcreatedb:false,rolcreaterole:false,rolreplication:false,rolinherit:false,has_parent_roles:false,can_write:false,purchase_price_access:false,order_number_access:false,wac_access:true};
 let calls=0;await verifyGatewayDatabase(async()=>{calls++;return calls===1?[row]:[]});assert.equal(calls,2);
 for(const change of [{role_name:'postgres'},{read_only:'off'},{rolcanlogin:false},{rolbypassrls:true},{has_parent_roles:true},{can_write:true},{purchase_price_access:true},{order_number_access:true},{wac_access:false}]){
  let n=0;await assert.rejects(verifyGatewayDatabase(async()=>{n++;return [{...row,...change}]}),/GATEWAY_DATABASE_ROLE_UNSAFE/);assert.equal(n,1);
 }
});

test('standby has no data routes, no login and cannot accept database configuration',async t=>{
 const app=createStandbyGateway(express),http=app.listen(0,'127.0.0.1');t.after(()=>new Promise(r=>http.close(r)));await once(http,'listening');
 const url='http://127.0.0.1:'+http.address().port;
 let r=await fetch(url+'/healthz');assert.equal(r.status,200);assert.deepEqual(await r.json(),{status:'standby',ready:false});
 for(const route of ['/mcp','/api/integrations/v1/skus','/api/integrations/admin/v1/credentials']){
  r=await fetch(url+route);assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:{code:'GATEWAY_NOT_ENABLED'}});
 }
 r=await fetch(url+'/healthz',{headers:{Origin:'https://untrusted.example'}});assert.equal(r.status,403);
 await assert.rejects(startGateway({PSI_INTEGRATIONS_GATEWAY_STANDBY:'1',PSI_INTEGRATIONS_GATEWAY_ENABLED:'1'}),/Conflicting/);
 await assert.rejects(startGateway({PSI_INTEGRATIONS_GATEWAY_STANDBY:'1',PSI_INTEGRATIONS_DATABASE_URL:'fixture'}),/must not receive/);
});

test('separate dedicated database fields preserve password punctuation without URI parsing',async()=>{
 const env={PSI_INTEGRATIONS_DB_HOST:'aws-1-ap-northeast-2.pooler.supabase.com',PSI_INTEGRATIONS_DB_USER:'psi_mcp_reader.dpddstdurvcjqgjlukuj',PSI_INTEGRATIONS_DB_PASSWORD:'fixture:@#%/?&[]'};
 let options;
 class FakePool{constructor(o){options=o}on(){}async end(){}}
 const db=createReadPool({env,Pool:FakePool});
 assert.equal(options.user,env.PSI_INTEGRATIONS_DB_USER);
 assert.equal(options.host,env.PSI_INTEGRATIONS_DB_HOST);
 assert.equal(options.password,env.PSI_INTEGRATIONS_DB_PASSWORD);
 assert.equal(options.port,5432);assert.equal(options.database,'postgres');
 assert.equal(options.connectionString,undefined);assert.equal(options.ssl.rejectUnauthorized,true);
 await db.close();
 assert.throws(()=>createReadPool({env:{...env,PSI_INTEGRATIONS_DATABASE_URL:'postgres://fixture:fixture@localhost/db'},Pool:FakePool}),/Conflicting/);
 assert.throws(()=>createReadPool({env:{...env,PSI_INTEGRATIONS_DB_USER:'postgres.dpddstdurvcjqgjlukuj'},Pool:FakePool}),/Invalid dedicated database fields/);
 assert.throws(()=>createReadPool({env:{...env,PSI_INTEGRATIONS_DB_HOST:'other.example.com'},Pool:FakePool}),/Invalid dedicated database fields/);
 await assert.rejects(startGateway({PSI_INTEGRATIONS_GATEWAY_STANDBY:'1',...env}),/must not receive/);
});
