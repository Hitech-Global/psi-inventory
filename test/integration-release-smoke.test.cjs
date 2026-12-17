'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {config,runSmoke}=require('../integrations/release-smoke');
const env={PSI_SMOKE_BASE_URL:'https://gateway.example.test/',PSI_SMOKE_TOKEN:'psi_v1.credential_12345678.'+'a'.repeat(43),PSI_SMOKE_SKU:'RDM724',PSI_SMOKE_BRAND:'Redragon',PSI_SMOKE_COUNTRY:'Indonesia',PSI_SMOKE_WAREHOUSE:'Bekasi',PSI_SMOKE_DATE:'2026-12-10'};
function fixture({wrongStatus=false,extraTool=false}={}){
 const input=config(env);
 const data={...input.key,status:'matched',cost:{wac_history_id:'w1',new_avg_cost:'123.25',local_currency:'IDR'}};
 let closed=false;
 const fetchImpl=async(url,opts)=>{
  assert.equal(url.origin,input.base.origin);assert.equal(opts.redirect,'error');
  if(url.pathname==='/healthz')return new Response(JSON.stringify({status:'ok'}),{status:opts.headers?.Origin?403:200});
  if(opts.method==='DELETE')return new Response(null,{status:405});
  if(url.pathname.includes('/admin/'))return new Response(null,{status:404});
  if(!opts.headers?.Authorization)return new Response(null,{status:401});
  return new Response(JSON.stringify({data}),{status:200});
 };
 const makeClient=async()=>({
  async listTools(){return {tools:['get_applicable_wac','get_confirmed_wac_history','get_sku_detail','search_sku',...(extraTool?['get_sales_summary']:[])].map(name=>({name,annotations:{readOnlyHint:true}}))}},
  async callTool(req){return {structuredContent:{data:req.name==='get_sku_detail'?{sku_code:input.key.sku_code}:wrongStatus?{...data,status:'missing',cost:null}:data}}},
  async close(){closed=true}
 });
 return {input,deps:{fetchImpl,makeClient},closed:()=>closed};
}
test('release smoke requires HTTPS and does not accept URL credentials or missing scope inputs',()=>{
 for(const change of [{PSI_SMOKE_BASE_URL:'http://gateway.example.test/'},{PSI_SMOKE_BASE_URL:'https://user:secret@gateway.example.test/'},{PSI_SMOKE_WAREHOUSE:''},{PSI_SMOKE_TOKEN:'bad'}])assert.throws(()=>config({...env,...change}));
});
test('release smoke returns only verification status and closes client',async()=>{
 const f=fixture(),r=await runSmoke(f.input,f.deps);assert.deepEqual(r,{ok:true,checks:9});assert.equal(f.closed(),true);
});
test('release smoke rejects missing WAC or overbroad scope instead of declaring live acceptance',async()=>{
 for(const [opts,stage] of [[{wrongStatus:true},'wac'],[{extraTool:true},'scopes']]){
  const f=fixture(opts);assert.deepEqual(await runSmoke(f.input,f.deps),{ok:false,stage});assert.equal(f.closed(),true);
 }
});
