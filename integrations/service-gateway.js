'use strict';
const {createCredentialStore}=require('./credential-store');
const {createServiceAuthenticator}=require('./service-auth');
const {createCatalogService}=require('./catalog-service');
const {createStockCostService}=require('./stock-cost-service');
const {createApplicableWacService}=require('./applicable-wac-service');
const {createSalesService}=require('./sales-service');
const {createOrderDateService}=require('./order-date-service');
const {createRestrictedOrderDateResolver}=require('./order-date-resolver');
const {createProcurementService}=require('./procurement-service');
// Separate machine-to-machine application: no browser session or business mutation routes.
function createServiceGateway({express,read,allowedHosts,orderDateEnabled=false,audit=()=>{}}={}){
 if(!express||typeof read!=='function'||!Array.isArray(allowedHosts)||!allowedHosts.length||allowedHosts.some(h=>typeof h!=='string'||!/^([a-z0-9.-]+)(:\d{1,5})?$/i.test(h)))throw new TypeError('explicit gateway host and read adapter required');
 const hosts=new Set(allowedHosts.map(h=>h.toLowerCase()));
 const app=express();app.disable('x-powered-by');app.set('strict routing',true);
 app.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');
  if(req.get('Origin')!==undefined||!hosts.has(String(req.get('Host')||'').toLowerCase()))return res.status(403).json({error:{code:'FORBIDDEN'}});
  next();
 });
 const store=createCredentialStore({read,write:async()=>{throw Error('READ_ONLY')},authorizeAdmin:()=>false});
 const authenticate=createServiceAuthenticator({lookup:store.lookup});
 const services={catalog:createCatalogService({read}),stockCost:createStockCostService({read}),applicableWac:createApplicableWacService({read}),sales:createSalesService({read}),procurement:createProcurementService({read})};
 app.get('/healthz',(_req,res)=>res.json({status:'ok'}));
 app.use('/mcp',require('./mcp-router').createMcpRouter({express,authenticate,services,allowedHosts,audit}));
 const orderDate=orderDateEnabled===true?createOrderDateService({resolve:createRestrictedOrderDateResolver({read})}):undefined;
 app.use('/api/integrations/v1',require('./catalog-router').createCatalogRouter({express,authenticate,...services,orderDate,audit}));
 app.use((_req,res)=>res.status(404).json({error:{code:'NOT_FOUND'}}));
 return app;
}
// Independent network pool with explicit dedicated read-only database credentials.
// Do not use the PSI primary admin DATABASE_URL as a fallback.
function createReadPool({env=process.env,Pool}={}){
 const raw=env.PSI_INTEGRATIONS_DATABASE_URL;
 const host=env.PSI_INTEGRATIONS_DB_HOST,user=env.PSI_INTEGRATIONS_DB_USER,password=env.PSI_INTEGRATIONS_DB_PASSWORD;
 const fields=[host,user,password].some(v=>v!==undefined&&v!=='');
 let connection;
 if(fields){
  if(raw)throw Error('Conflicting database configuration');
  if(typeof host!=='string'||!/^[a-z0-9.-]+\.pooler\.supabase\.com$/i.test(host)||typeof user!=='string'||!/^psi_mcp_reader\.[a-z0-9]{20}$/.test(user)||typeof password!=='string'||password.length===0)throw Error('Invalid dedicated database fields');
  // Raw password is passed as a field, not interpolated into a URI. No percent encoding.
  connection={host,user,password,port:5432,database:'postgres'};
 }else{
  if(!raw)throw Error('PSI_INTEGRATIONS_DATABASE_URL required');
  const url=new URL(raw);
  if(!['postgres:','postgresql:'].includes(url.protocol)||!url.username||!url.password||!url.hostname||!url.pathname||url.search||url.hash)throw Error('Invalid dedicated database URL');
  connection={connectionString:raw};
 }
 const pool=new (Pool||require('pg').Pool)({...connection,ssl:{rejectUnauthorized:true,...(env.PSI_INTEGRATIONS_DATABASE_CA?{ca:env.PSI_INTEGRATIONS_DATABASE_CA}:{})},max:2,connectionTimeoutMillis:3000,idleTimeoutMillis:10000,statement_timeout:4000,query_timeout:5000,options:'-c default_transaction_read_only=on'});
 pool.on('error',()=>{});let pending=0,closed=false;
 async function read(sql,params){
  if(closed||pending>=8)throw Error('GATEWAY_BUSY');
  if(typeof sql!=='string'||!/^SELECT\s/i.test(sql.trim())||sql.includes(';')||!Array.isArray(params))throw Error('READ_ONLY');
  let n=0;const translated=sql.replace(/\?/g,()=>'$'+(++n));
  if(n!==params.length)throw Error('PARAMETER_MISMATCH');
  pending++;
  try{return (await pool.query(translated,params)).rows}finally{pending--}
 }
 return {read,async close(){closed=true;await pool.end()}};
}
// Fail closed on a misconfigured owner/service-role connection, even if its URL is supplied under the dedicated name.
async function verifyGatewayDatabase(read){
 const rows=await read("SELECT current_user AS role_name, current_setting('transaction_read_only') AS read_only, r.rolcanlogin, r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolinherit, EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid) AS has_parent_roles, EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND (has_table_privilege(r.rolname,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege(r.rolname,c.oid,'INSERT,UPDATE'))) AS can_write, has_column_privilege(r.rolname,'public.skus','standard_purchase_price','SELECT') AS purchase_price_access, has_column_privilege(r.rolname,'public.sales_records','order_no','SELECT') AS order_number_access, has_column_privilege(r.rolname,'public.wac_history','new_avg_cost','SELECT') AS wac_access FROM pg_roles r WHERE r.rolname=current_user",[]);
 const r=rows.length===1?rows[0]:null;
 if(!r||r.role_name!=='psi_mcp_reader'||r.read_only!=='on'||r.rolcanlogin!==true||r.wac_access!==true||['rolsuper','rolbypassrls','rolcreatedb','rolcreaterole','rolreplication','rolinherit','has_parent_roles','can_write','purchase_price_access','order_number_access'].some(k=>r[k]!==false))throw Error('GATEWAY_DATABASE_ROLE_UNSAFE');
 await read('SELECT credential_id, token_hash, locations_json, countries_json FROM integration_credentials LIMIT 0',[]);
}
// Deployment shell only: no database adapter, credentials, tool registration, or business data.
// Explicit standby is separate from readiness; release smoke expects status "ok", not "standby".
function createStandbyGateway(express){
 const app=express();app.disable('x-powered-by');
 app.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');
  if(req.get('Origin')!==undefined)return res.status(403).json({error:{code:'FORBIDDEN'}});
  next();
 });
 app.get('/healthz',(_req,res)=>res.json({status:'standby',ready:false}));
 app.use((_req,res)=>res.status(503).json({error:{code:'GATEWAY_NOT_ENABLED'}}));
 return app;
}
async function verifyOrderDateDatabase(read){
 const rows=await read("SELECT p.prosecdef AS is_definer, ('search_path=pg_catalog'=ANY(p.proconfig)) AS fixed_search_path, r.rolname AS owner_name, r.rolcanlogin AS owner_login, r.rolsuper AS owner_super, r.rolbypassrls AS owner_bypass, r.rolinherit AS owner_inherit, has_function_privilege(current_user,p.oid,'EXECUTE') AS gateway_execute, has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute, has_function_privilege('authenticated',p.oid,'EXECUTE') AS auth_execute, EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid OR (m.roleid=r.oid AND (m.member<>(SELECT oid FROM pg_roles WHERE rolname='postgres') OR m.inherit_option))) AS owner_has_membership, has_column_privilege(current_user,'public.sales_records','order_no','SELECT') AS raw_order_access FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.oid=to_regprocedure('psi_private.lookup_original_order_date(text,text,text,text,text,text)')",[]);
 const r=rows.length===1?rows[0]:null;
 if(!r||r.is_definer!==true||r.fixed_search_path!==true||r.owner_name!=='psi_order_date_resolver'||r.gateway_execute!==true||['owner_login','owner_super','owner_bypass','owner_inherit','anon_execute','auth_execute','owner_has_membership','raw_order_access'].some(k=>r[k]!==false))throw Error('ORDER_DATE_DATABASE_UNSAFE');
}
async function startGateway(env=process.env){
 const enabled=env.PSI_INTEGRATIONS_GATEWAY_ENABLED==='1',standby=env.PSI_INTEGRATIONS_GATEWAY_STANDBY==='1';
 if(!enabled&&!standby)throw Error('Gateway explicitly disabled');
 if(enabled&&standby)throw Error('Conflicting gateway modes');
 const hosts=(env.PSI_INTEGRATIONS_GATEWAY_HOSTS||'').split(',').map(v=>v.trim()).filter(Boolean);
 const port=Number(env.PORT||3001);if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port');
 if(standby){
  if(env.PSI_INTEGRATIONS_DATABASE_URL||env.PSI_INTEGRATIONS_DB_PASSWORD)throw Error('Standby must not receive database credentials');
  const server=createStandbyGateway(require('express')).listen(port,'0.0.0.0');
  process.once('SIGTERM',()=>server.close());process.once('SIGINT',()=>server.close());
  return server;
 }
 const db=createReadPool({env});
 try{
  // Check the required schema without reading or logging any credential record.
  await verifyGatewayDatabase(db.read);
  const orderDateEnabled=env.PSI_ORDER_DATE_ENABLED==='1';
  if(orderDateEnabled)await verifyOrderDateDatabase(db.read);
  const app=createServiceGateway({express:require('express'),read:db.read,allowedHosts:hosts,orderDateEnabled,audit:e=>console.info('[PSI-GATEWAY]',JSON.stringify(e))});
  const server=app.listen(port,'0.0.0.0');
  server.on('error',()=>{db.close().finally(()=>{process.exitCode=1})});
  const shutdown=()=>server.close(()=>db.close());
  process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);
  return server;
 }catch(e){await db.close();throw e}
}
// Log only a fixed allowlist of diagnostic codes; never log URLs, messages or stack traces.
function startupFailureCode(error){
 const code=error?.code;
 if(['28P01','28000','42501','42P01','42703','0A000','08P01','08006','08001','53300','57P03','ECONNREFUSED','ECONNRESET','ENETUNREACH','ENOTFOUND','EAI_AGAIN','ETIMEDOUT','SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID','ERR_INVALID_URL'].includes(code))return code;
 if(error?.message==='ORDER_DATE_DATABASE_UNSAFE')return 'UNSAFE_ORDER_DATE_ROLE';
 if(error?.message==='GATEWAY_DATABASE_ROLE_UNSAFE')return 'UNSAFE_ROLE';
 if(error?.message==='Invalid dedicated database URL')return 'INVALID_DATABASE_URL';
 if(error?.message==='Invalid dedicated database fields')return 'INVALID_DATABASE_FIELDS';
 if(error?.message==='Conflicting database configuration')return 'CONFLICTING_DATABASE_CONFIG';
 if(error?.message==='PSI_INTEGRATIONS_DATABASE_URL required')return 'MISSING_DATABASE_URL';
 return 'UNKNOWN_STARTUP_FAILURE';
}
if(require.main===module)startGateway().catch(error=>{console.error('PSI gateway startup failed: '+startupFailureCode(error));process.exitCode=1});
module.exports={createServiceGateway,createStandbyGateway,createReadPool,verifyGatewayDatabase,verifyOrderDateDatabase,startGateway,startupFailureCode};

