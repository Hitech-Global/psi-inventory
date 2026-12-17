'use strict';
// Deployment smoke test. Reads only; no secrets or business values in output.
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const assert=require('node:assert/strict');
function config(env=process.env){
 const base=new URL(env.PSI_SMOKE_BASE_URL||'');
 const token=env.PSI_SMOKE_TOKEN;
 if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash||base.pathname!=='/'||typeof token!=='string'||!/^psi_v1\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{43}$/.test(token))throw Error('INVALID_SMOKE_CONFIG');
 const key={sku_code:env.PSI_SMOKE_SKU,brand:env.PSI_SMOKE_BRAND,country:env.PSI_SMOKE_COUNTRY,warehouse:env.PSI_SMOKE_WAREHOUSE,as_of_date:env.PSI_SMOKE_DATE};
 if(Object.values(key).some(v=>typeof v!=='string'||!v||v!==v.trim()||v.length>150)||!/^\d{4}-\d{2}-\d{2}$/.test(key.as_of_date))throw Error('INVALID_SMOKE_CONFIG');
 return {base,token,key};
}
async function runSmoke({base,token,key},{fetchImpl=fetch,makeClient,timeoutMs=8000}={}){
 let stage='health';
 const request=(path,opts={})=>fetchImpl(new URL(path,base),{...opts,redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
 const headers={Authorization:'Bearer '+token};
 let client;
 try{
  let r=await request('/healthz');assert.equal(r.status,200);assert.equal((await r.json()).status,'ok');
  stage='unauthenticated';r=await request('/api/integrations/v1/skus/'+encodeURIComponent(key.sku_code));assert.equal(r.status,401);
  stage='browser_origin';r=await request('/healthz',{headers:{Origin:'https://untrusted.example'}});assert.equal(r.status,403);
  stage='no_write';r=await request('/api/integrations/v1/skus/'+encodeURIComponent(key.sku_code),{method:'DELETE',headers});assert.equal(r.status,405);
  stage='no_admin';r=await request('/api/integrations/admin/v1/credentials',{headers});assert.equal(r.status,404);
  stage='mcp_connect';
  client=makeClient?await makeClient(new URL('/mcp',base),headers):new Client({name:'psi-release-smoke',version:'1.0.0'});
  if(!makeClient)await client.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{requestInit:{headers,redirect:'error'}}),{timeout:timeoutMs});
  stage='scopes';const tools=(await client.listTools()).tools;
  const names=tools.map(t=>t.name).sort();
  assert.deepEqual(names,['get_applicable_wac','get_confirmed_wac_history','get_sku_detail','search_sku']);
  assert.ok(tools.every(t=>t.annotations?.readOnlyHint===true));
  stage='sku';const sku=await client.callTool({name:'get_sku_detail',arguments:{sku_code:key.sku_code,brand:key.brand}},undefined,{timeout:timeoutMs});
  assert.ok(!sku.isError);assert.equal(sku.structuredContent.data.sku_code,key.sku_code);
  stage='wac';const wac=await client.callTool({name:'get_applicable_wac',arguments:key},undefined,{timeout:timeoutMs});
  assert.ok(!wac.isError);const data=wac.structuredContent.data;
  assert.equal(data.status,'matched');assert.equal(data.as_of_date,key.as_of_date);assert.equal(data.sku_code,key.sku_code);assert.equal(data.country,key.country);assert.equal(data.warehouse,key.warehouse);
  assert.equal(data.brand.toLowerCase(),key.brand.toLowerCase());assert.ok(data.cost?.wac_history_id);assert.match(data.cost.new_avg_cost,/^\d+(?:\.\d+)?$/);assert.match(data.cost.local_currency,/^[A-Z]{3}$/);
  stage='rest_parity';const {sku_code,...query}=key;
  r=await request('/api/integrations/v1/wac/applicable/'+encodeURIComponent(sku_code)+'?'+new URLSearchParams(query),{headers});assert.equal(r.status,200);
  assert.deepEqual((await r.json()).data,data);
  return {ok:true,checks:9};
 }catch(_){return {ok:false,stage}}
 finally{if(client)try{await client.close()}catch(_){}}
}
if(require.main===module)(async()=>{
 try{const result=await runSmoke(config());console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1}
 catch(_){console.log(JSON.stringify({ok:false,stage:'config'}));process.exitCode=1}
})();
module.exports={config,runSmoke};
