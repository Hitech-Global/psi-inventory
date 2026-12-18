'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {randomBytes,createHash}=require('node:crypto');
const {createWarmRestRuntime}=require('../integrations/warm-rest-runtime');
const id=randomBytes(18).toString('base64url'),token='psi_v1.'+id+'.'+randomBytes(32).toString('base64url');
function fixture({fail=false}={}){
 let active=1,created=0,checked=0,closed=0,reads=0,clock=1000;
 const env={PSI_WARM_REST_ENABLED:'1',PSI_WARM_REST_HOST:'psi.test'};
 const runtime=createWarmRestRuntime({express,env,now:()=>clock,makePool:()=>{created++;return{close:async()=>{closed++},read:async(sql,p)=>{
  reads++;
  if(sql.includes('FROM integration_credentials'))return p[0]===id?[{credential_id:id,client_id:'test',token_hash:createHash('sha256').update(token).digest('hex'),scopes_json:'["sku:read"]',brands_json:'["redragon"]',locations_json:'[]',countries_json:'[]',expires_at_ms:Date.now()+60000,revoked_at_ms:active?null:1,active}]:[];
  if(sql.includes('FROM skus')&&p[0]==='redragon'&&p[1]==='RDM724B')return [{id:'test-sku',sku_code:'RDM724B',brand:'Redragon',category:'mouse',product_name:'Test',model:'M724B',barcode:'',status:'active',lifecycle_status:'active'}];
  throw Error('Unexpected query');
 }}},verify:async()=>{checked++;if(fail)throw Error('fixture failure')}});
 return {runtime,counts:()=>({created,checked,closed,reads}),revoke:()=>{active=0},tick:()=>{clock+=31000}};
}
async function serve(t,runtime){
 const app=express();runtime.mount(app);app.get('/ordinary',(_q,s)=>s.json({ok:true}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await runtime.close()});
 const root='http://127.0.0.1:'+server.address().port;
 // Node HTTP is used rather than fetch, so the explicit Host header is reliable.
 const http=require('node:http');
 return (path,headers={},method='GET')=>new Promise((resolve,reject)=>{const req=http.request(root+path,{method,headers:{Host:'psi.test',...headers}},res=>{let body='';res.setEncoding('utf8');res.on('data',s=>body+=s);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(body)}))});req.on('error',reject);req.end()});
}
const path='/api/integrations/v1/skus/RDM724B?brand=redragon';
test('disabled runtime does not create pool',()=>{const r=createWarmRestRuntime({express,env:{},makePool:()=>{throw Error('unexpected')}});assert.equal(r.enabled,false)});
test('machine route blocks unsafe requests and rechecks credential after revocation',async t=>{
 const f=fixture(),get=await serve(t,f.runtime),auth={Authorization:'Bearer '+token};
 assert.equal((await get(path)).status,401);
 assert.equal((await get(path,{...auth,Origin:'https://psi.test'})).status,403);
 assert.equal((await get(path,{...auth,Cookie:'session=fixture'})).status,403);
 assert.equal((await get(path,{...auth,Host:'wrong.test'})).status,403);
 assert.equal((await get(path,auth,'POST')).status,405);
 assert.equal(f.counts().created,0);
 const result=await get(path,auth);assert.equal(result.status,200);assert.equal(result.body.data.category,'mouse');
 assert.equal((await get('/api/integrations/v1/skus/RDM724B?brand=other',auth)).status,403);
 assert.equal((await get('/api/integrations/v1/wac/applicable/RDM724B?brand=redragon&country=ID&warehouse=Bekasi&as_of_date=2026-12-18',auth)).status,403);
 f.revoke();assert.equal((await get(path,auth)).status,401);assert.equal(f.counts().checked,1);
 assert.equal((await get('/ordinary')).status,200);
});
test('failed readiness is isolated and retries are bounded',async t=>{
 const f=fixture({fail:true}),get=await serve(t,f.runtime),auth={Authorization:'Bearer '+token};
 assert.equal((await get(path,auth)).status,503);assert.equal((await get(path,auth)).status,503);assert.equal(f.counts().created,1);assert.equal(f.counts().closed,1);
 assert.equal((await get('/ordinary')).status,200);f.tick();assert.equal((await get(path,auth)).status,503);assert.equal(f.counts().created,2);
});
