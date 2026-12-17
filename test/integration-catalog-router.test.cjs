'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createCatalogRouter}=require('../integrations/catalog-router');
const {IntegrationError}=require('../integrations/catalog-service');
const {createServiceAuthenticator,hashToken}=require('../integrations/service-auth');
const id='credential_12345678', token='psi_v1.'+id+'.'+'a'.repeat(43);
const authenticate=createServiceAuthenticator({lookup:async()=>({credential_id:id,client_id:'aftersales',token_hash:hashToken(token),active:true,revoked_at:null,expires_at_ms:2000,scopes:['sku:read'],brands:['Redragon']}),now:()=>1000});
function setup(options={}) {
  const routes={}, middleware=[], audits=[];
  const router={use(fn){middleware.push(fn)},all(path,fn){routes[path]=fn}};
  const catalog={searchSku:async(g,a)=>({grant:g.brands,args:a}),getSkuDetail:async(g,a)=>({sku_code:a.sku_code})};
  createCatalogRouter({express:{Router:()=>router},authenticate,catalog,audit:e=>audits.push(e),...options});
  function call(path,{method='GET',query={},params={},auth='Bearer '+token}={}) {
    const req={method,query,params,get:name=>name==='Authorization'?auth:undefined};
    const res={locals:{},headers:{},statusCode:200,set(k,v){this.headers[k]=v;return this},status(n){this.statusCode=n;return this},json(body){this.body=body;return this}};
    middleware[0](req,res,()=>{});
    return {res,done:routes[path](req,res)};
  }
  return {call,audits};
}
test('authenticated read projects validated query and redacted audit',async()=>{
  const {call,audits}=setup();
  const {res,done}=call('/skus',{query:{keyword:'M724',limit:'10',offset:'0'}});await done;
  assert.equal(res.statusCode,200);assert.equal(res.body.data.args.limit,10);
  assert.deepEqual(res.body.data.grant,['redragon']);assert.equal(res.headers['Cache-Control'],'private, no-store');
  assert.equal(audits[0].request_id,res.body.request_id);assert.equal(audits[0].client_id,'aftersales');
  assert.ok(!JSON.stringify(audits).includes(token));assert.ok(!JSON.stringify(audits).includes('M724'));
});
test('write methods, invalid token and ambiguous query are rejected',async()=>{
  const {call}=setup();
  for(const [args,code] of [[{method:'POST'},405],[{auth:'Bearer bad'},401],[{query:{keyword:['a','b']}},400],[{query:{keyword:'a',limit:'2.5'}},400],[{query:{keyword:'a',secret:'bad'}},400]]){
    const {res,done}=call('/skus',args);await done;assert.equal(res.statusCode,code);assert.ok(res.body.error.request_id);
  }
});
test('unexpected errors do not disclose internals',async()=>{
  const {call}=setup({catalog:{searchSku:async()=>{throw Error('private database URL')},getSkuDetail:async()=>{throw new IntegrationError('NOT_FOUND',404)}}});
  const a=call('/skus');await a.done;assert.equal(a.res.statusCode,500);assert.ok(!JSON.stringify(a.res.body).includes('database'));
  const b=call('/skus/:sku_code',{params:{sku_code:'X'}});await b.done;assert.equal(b.res.statusCode,404);
});
test('concurrency bound rejects excess work and recovers',async()=>{
  let release;const pending=new Promise(resolve=>{release=resolve});
  const {call}=setup({maxConcurrent:1,catalog:{searchSku:async()=>pending,getSkuDetail:async()=>({})}});
  const a=call('/skus');const b=call('/skus');await b.done;assert.equal(b.res.statusCode,503);
  release({items:[]});await a.done;const c=call('/skus');await c.done;assert.equal(c.res.statusCode,200);
});
