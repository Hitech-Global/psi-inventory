'use strict';
const {randomUUID}=require('node:crypto');
const {IntegrationError}=require('./catalog-service');
const {normalizeGrant}=require('./grants');
// Only a verified PSI session may supply these server-side request fields.
function adminActor(req){
 const p=req.currentUserPermissions;
 if(typeof req.currentUserId!=='string'||!req.currentUserId||req.currentUserRole!=='role_admin'||!Array.isArray(p)||!p.includes('system_config'))return null;
 return Object.freeze({id:req.currentUserId,canGrantCost:p.includes('cost_view')});
}
function createIntegrationAdminRouter({express,store,loadReference,allowedOrigins,allowOrderDateGrant=false,checkHealth=async()=>({status:'unknown'}),audit=()=>{}}={}){
 if(!express||!store||['list','issue','revoke'].some(k=>typeof store[k]!=='function')||typeof loadReference!=='function'||!Array.isArray(allowedOrigins)||!allowedOrigins.length||typeof audit!=='function')throw new TypeError('admin dependencies required');
 const origins=new Set(allowedOrigins.map(x=>{const u=new URL(x);if(!['https:','http:'].includes(u.protocol)||u.origin!==x)throw new TypeError('exact origin required');return x}));
 const router=express.Router();
 const error=(res,status,code)=>res.status(status).json({error:{code,request_id:res.locals.id}});
 router.use((req,res,next)=>{
  res.locals.id=randomUUID();res.set('X-Request-Id',res.locals.id);res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');
  if(!req.currentUserId)return error(res,401,'UNAUTHENTICATED');
  const actor=adminActor(req);if(!actor)return error(res,403,'FORBIDDEN');
  res.locals.actor=actor;
  if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!origins.has(req.get('Origin')))return error(res,403,'ORIGIN_FORBIDDEN');
  next();
 });
 function route(op,fn){return async(req,res)=>{
  let code='OK',status=200;
  try{const data=await fn(req,res.locals.actor);return res.json({data,request_id:res.locals.id});}
  catch(e){status=e instanceof IntegrationError&&[400,401,403,404,409].includes(e.status)?e.status:500;code=status===500?'INTERNAL_ERROR':e.code;return error(res,status,code);}
  finally{try{await audit({request_id:res.locals.id,actor_id:res.locals.actor.id,operation:op,status,code});}catch(_){}}
 }}
 function int(v,fallback,max){if(v===undefined)return fallback;if(typeof v!=='string'||!/^\d{1,5}$/.test(v)||Number(v)>max)throw new IntegrationError('INVALID_INPUT',400);return Number(v)}
 router.get('/health',route('health',async()=>{
  const health=await checkHealth();
  return {status:['ok','standby'].includes(health?.status)?health.status:'unknown'};
 }));
 router.get('/reference',route('reference',async(req,actor)=>({...await loadReference(actor),available_scopes:['sku:read','inventory:read',...(actor.canGrantCost?['wac:read']:[]),'sales:read','procurement:read',...(allowOrderDateGrant&&actor.canGrantCost?['sales:order-date:read']:[])]})));
 router.get('/credentials',route('list',async(req,actor)=>{
  if(Object.keys(req.query).some(k=>!['limit','offset'].includes(k)))throw new IntegrationError('INVALID_INPUT',400);
  const limit=int(req.query.limit,50,100),offset=int(req.query.offset,0,10000);
  return store.list(actor,{limit,offset});
 }));
 router.post('/credentials',express.json({limit:'32kb',strict:true}),route('issue',async(req,actor)=>{
  const b=req.body;
  if(!b||Array.isArray(b)||Object.keys(b).some(k=>!['client_id','scopes','brands','locations','countries','ttl_ms','issue_request_id'].includes(k)))throw new IntegrationError('INVALID_INPUT',400);
  if(typeof b.issue_request_id!=='string'||!(/^[a-f0-9]{32}$/i.test(b.issue_request_id)||/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(b.issue_request_id)))throw new IntegrationError('INVALID_INPUT',400);
  const grant=normalizeGrant(b.scopes,b.brands,b.locations??[],b.countries??[]);
  if(!grant)throw new IntegrationError('INVALID_INPUT',400);
  if(grant.scopes.includes('sales:order-date:read')&&(!allowOrderDateGrant||!actor.canGrantCost||b.client_id!=='aftersales-order-date'||grant.scopes.length!==1))throw new IntegrationError('FORBIDDEN',403);
  if(grant.scopes.includes('wac:read')&&!actor.canGrantCost)throw new IntegrationError('FORBIDDEN',403);
  const ref=await loadReference(actor);
  if(grant.brands.some(b=>!ref.brands.some(v=>v.trim().toLowerCase()===b))||grant.locations.some(l=>!ref.locations.some(v=>v.country===l.country&&v.warehouse===l.warehouse))||grant.countries.some(c=>!ref.countries.includes(c)))throw new IntegrationError('INVALID_REFERENCE',400);
  return store.issue(actor,{client_id:b.client_id,ttl_ms:b.ttl_ms,issue_request_id:b.issue_request_id.toLowerCase(),...grant});
 }));
 router.post('/credentials/:id/revoke',route('revoke',async(req,actor)=>{
  await store.revoke(actor,req.params.id);return {revoked:true};
 }));
 router.use((req,res)=>error(res,404,'NOT_FOUND'));
 router.use((err,req,res,next)=>{if(res.headersSent)return next(err);return error(res,err.status===413?413:400,err.status===413?'PAYLOAD_TOO_LARGE':'INVALID_INPUT')});
 return router;
}
function createReferenceLoader({read}){
 if(typeof read!=='function')throw new TypeError('read required');
 return async()=>{
  const [brands,locations,countries]=await Promise.all([
   read("SELECT DISTINCT brand FROM skus WHERE brand IS NOT NULL AND TRIM(brand)<>'' ORDER BY brand",[]),
   read("SELECT DISTINCT country_name AS country,name AS warehouse FROM warehouses WHERE status='active' AND TRIM(country_name)<>'' AND TRIM(name)<>'' ORDER BY country_name,name",[]),
   read("SELECT DISTINCT country FROM sales_records WHERE country IS NOT NULL AND TRIM(country)<>'' ORDER BY country",[])
  ]);
  return {brands:brands.map(r=>r.brand),locations:locations.map(r=>({country:r.country,warehouse:r.warehouse})),countries:countries.map(r=>r.country)};
 };
}
module.exports={createIntegrationAdminRouter,createReferenceLoader,adminActor};

