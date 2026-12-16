'use strict';
const {createCredentialStore}=require('./credential-store');
const {createIntegrationAdminRouter,createReferenceLoader,adminActor}=require('./admin-router');
// Explicit opt-in, separate pool, no automatic migration or external service routes.
function createAdminRuntime({env=process.env,express,sqliteRead,sqliteWrite,pgFactory,audit=()=>{}}={}){
 const disabled=Object.freeze({enabled:false,capability:()=>false,mount(){},close:async()=>{}});
 if(env.PSI_INTEGRATIONS_ADMIN_ENABLED!=='1')return disabled;
 const origins=(env.PSI_INTEGRATIONS_ADMIN_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);
 if(!origins.length||origins.some(s=>{try{const u=new URL(s);return u.origin!==s||!(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)&&env.NODE_ENV!=='production'))}catch(_){return true}}))throw new Error('Invalid integration admin origins');
 let pool=null,closed=false,inFlight=0;
 const pg=(env.DB_DRIVER||'sqlite').toLowerCase()==='pg';
 function getPool(){
  if(pool)return pool;
  if(pgFactory){pool=pgFactory();return pool}
  const {Pool}=require('pg');
  const {_getClientConfig}=require('../db-pg');
  const cfg=_getClientConfig();
  pool=new Pool({connectionString:cfg.connectionString,ssl:cfg.ssl,max:2,connectionTimeoutMillis:3000,idleTimeoutMillis:10000,statement_timeout:4000,query_timeout:5000});
  pool.on('error',()=>{});return pool;
 }
 async function execute(sql,params,write=false){
  if(closed||inFlight>=8)throw new Error('INTEGRATION_DB_BUSY');
  inFlight++;
  try{
   if(pg){
    const {_normalizeSql}=require('../db-pg');
    const result=await getPool().query(_normalizeSql(sql),params);
    return result.rows;
   }
   return await (write?sqliteWrite:sqliteRead)(sql,params);
  }finally{inFlight--}
 }
 if(!pg&&[sqliteRead,sqliteWrite].some(f=>typeof f!=='function'))throw new TypeError('SQLite adapter required');
 const read=(sql,p)=>execute(sql,p),write=(sql,p)=>execute(sql,p,true);
 const store=createCredentialStore({read,write,authorizeAdmin:a=>!!a&&typeof a.id==='string'});
 const router=createIntegrationAdminRouter({express,store,loadReference:createReferenceLoader({read}),allowedOrigins:origins,audit});
 return Object.freeze({enabled:true,capability:user=>user?.status==='active'&&!!adminActor({currentUserId:user.id,currentUserRole:user.role_id,currentUserPermissions:user.permissions}),mount(app){app.use('/api/integrations/admin/v1',router)},async close(){closed=true;if(pool)await pool.end()}});
}
module.exports={createAdminRuntime};
