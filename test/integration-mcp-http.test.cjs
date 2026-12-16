'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const express=require('express');
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const {createMcpRouter}=require('../integrations/mcp-router');
const {createServiceAuthenticator,hashToken}=require('../integrations/service-auth');
const {createStockCostService}=require('../integrations/stock-cost-service');
const {createCatalogService}=require('../integrations/catalog-service');
const {createSalesService}=require('../integrations/sales-service');
test('official MCP client discovers only granted tools and reads confirmed cost over HTTP',async t=>{
 const id='credential_12345678',token='psi_v1.'+id+'.'+'a'.repeat(43);
 let record={credential_id:id,client_id:'aftersales',token_hash:hashToken(token),active:true,revoked_at:null,expires_at_ms:Date.now()+60000,scopes:['sku:read','wac:read'],brands:['Redragon'],locations:[{country:'Indonesia',warehouse:'Bekasi'}]};
 const read=async(sql,params)=>{
  if(sql.includes('FROM wac_history')){
   assert.deepEqual(params.slice(0,4),['RDM724','Indonesia','Bekasi','redragon']);
   return [{id:'wac-1',sku_code:'RDM724',brand:'Redragon',country:'Indonesia',warehouse:'Bekasi',new_avg_cost:'123.2500',local_currency:'IDR',confirmed_at:'2026-12-01',version_no:1,last_inbound_date:'2026-11-30',effective_end_date:''}];
  }
  return [];
 };
 const services={catalog:createCatalogService({read}),stockCost:createStockCostService({read}),sales:createSalesService({read})};
 const app=express(),audit=[];
 const http=app.listen(0,'127.0.0.1');t.after(()=>new Promise(resolve=>http.close(resolve)));await once(http,'listening');
 const host='127.0.0.1:'+http.address().port;
 app.use('/mcp',createMcpRouter({express,authenticate:createServiceAuthenticator({lookup:async key=>key===id?record:null}),services,allowedHosts:[host],audit:e=>audit.push(e)}));
 const url=new URL('http://'+host+'/mcp');
 const client=new Client({name:'aftersales-test',version:'1.0.0'});
 t.after(()=>client.close());await client.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers:{Authorization:'Bearer '+token}}}));
 const tools=await client.listTools();assert.deepEqual(tools.tools.map(x=>x.name).sort(),['get_confirmed_wac_history','get_sku_detail','search_sku']);
 assert.ok(tools.tools.every(x=>x.annotations.readOnlyHint===true));
 const args={sku_code:'RDM724',brand:'Redragon',country:'Indonesia',warehouse:'Bekasi'};
 let result=await client.callTool({name:'get_confirmed_wac_history',arguments:args});
 assert.equal(result.isError,undefined);assert.equal(result.structuredContent.data.items[0].new_avg_cost,'123.2500');
 assert.equal(result.structuredContent.data.items[0].wac_history_id,'wac-1');
 result=await client.callTool({name:'get_confirmed_wac_history',arguments:{...args,warehouse:'Medan'}});
 assert.equal(result.isError,true);assert.match(result.content[0].text,/FORBIDDEN/);
 const post={method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})};
 let res=await fetch(url,post);assert.equal(res.status,401);
 res=await fetch(url,{...post,headers:{...post.headers,Authorization:'Bearer '+token,Origin:'https://untrusted.example'}});assert.equal(res.status,403);
 record={...record,revoked_at:Date.now(),active:false};
 await assert.rejects(client.listTools(),/401|UNAUTHENTICATED/i);
 assert.ok(!JSON.stringify(audit).includes(token));assert.ok(!JSON.stringify(audit).includes('123.2500'));
});
