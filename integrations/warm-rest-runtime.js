'use strict';
// Opt-in machine-only REST on the existing always-on host. No browser/session
// authorization, no fallback to the primary DATABASE_URL and no writes.
const {createReadPool,verifyGatewayDatabase}=require('./service-gateway');
const {createCredentialStore}=require('./credential-store');
const {createServiceAuthenticator}=require('./service-auth');
const {createCatalogService}=require('./catalog-service');
const {createApplicableWacService}=require('./applicable-wac-service');
const {createSalesService}=require('./sales-service');
const {createCatalogRouter}=require('./catalog-router');
function createWarmRestRuntime({express,env=process.env,makePool=createReadPool,verify=verifyGatewayDatabase,audit=()=>{},now=Date.now}={}){
 const disabled=Object.freeze({enabled:false,mount(){},async close(){}});
 if(env.PSI_WARM_REST_ENABLED!=='1')return disabled;
 const host=env.PSI_WARM_REST_HOST;
 if(typeof host!=='string'||! /^[a-z0-9.-]+(?::[0-9]{1,5})?$/.test(host))return disabled;
 let pool=null,ready=false,attempt=null,retryAt=0,closed=false,pending=0;
 async function ensureReady(){
  if(closed)throw Error('REST_CLOSED');
  if(ready)return;
  if(attempt)return attempt;
  if(now()<retryAt)throw Error('REST_NOT_READY');
  attempt=(async()=>{
   let candidate;
   try{
    candidate=makePool({env});
    await verify(candidate.read);
    if(closed)throw Error('REST_CLOSED');
    pool=candidate;ready=true;
   }catch(_){
    retryAt=now()+30000;
    if(candidate)try{await candidate.close()}catch(_){}
    throw Error('REST_NOT_READY');
   }
  })().finally(()=>{attempt=null});
  return attempt;
 }
 const read=(sql,params)=>{if(!ready||closed||!pool)throw Error('REST_NOT_READY');return pool.read(sql,params)};
 const store=createCredentialStore({read,write:async()=>{throw Error('READ_ONLY')},authorizeAdmin:()=>false});
 const router=express.Router();
 router.use(async(req,res,next)=>{
  res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');
  if(req.get('Origin')!==undefined||req.get('Cookie')!==undefined||String(req.get('Host')||'').toLowerCase()!==host)return res.status(403).json({error:{code:'FORBIDDEN'}});
  if(req.method!=='GET'){res.set('Allow','GET');return res.status(405).json({error:{code:'METHOD_NOT_ALLOWED'}})}
  if(!/^Bearer psi_v1\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{43}$/.test(req.get('Authorization')||'')){res.set('WWW-Authenticate','Bearer');return res.status(401).json({error:{code:'UNAUTHENTICATED'}})}
  if(pending>=4){res.set('Retry-After','1');return res.status(503).json({error:{code:'BUSY'}})}
  pending++;
  let released=false;const release=()=>{if(!released){released=true;pending--}};
  res.once('finish',release);res.once('close',release);
  try{await ensureReady();if(!res.destroyed)next()}catch(_){if(!res.destroyed){res.set('Retry-After','30');res.status(503).json({error:{code:'REST_NOT_READY'}})}}
 });
 router.use(createCatalogRouter({express,authenticate:createServiceAuthenticator({lookup:store.lookup}),catalog:createCatalogService({read}),applicableWac:createApplicableWacService({read}),sales:createSalesService({read}),audit,maxConcurrent:4}));
 return Object.freeze({enabled:true,mount(app){app.use('/api/integrations/v1',router)},async close(){closed=true;ready=false;if(attempt)try{await attempt}catch(_){}if(pool)await pool.close()}});
}
module.exports={createWarmRestRuntime};
