'use strict';
const {McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js');
const {z}=require('zod');
const {IntegrationError}=require('./catalog-service');
const txt=z.string().trim().min(1).max(150);
const limit=z.number().int().min(1).max(50).optional(),offset=z.number().int().min(0).max(5000).optional();
const location={sku_code:txt,brand:txt,country:txt,warehouse:txt};
function createPsiMcpServer({grant,catalog,stockCost,sales,procurement,applicableWac,audit=()=>{}}={}){
 if(!grant||!Array.isArray(grant.scopes)||!catalog||!stockCost||!sales)throw new TypeError('authenticated grant and read services required');
 const server=new McpServer({name:'psi-integrations',version:'1.0.0'},{maxToolInputElements:30});
 const register=(scope,name,description,inputSchema,invoke)=>{
  if(!grant.scopes.includes(scope))return;
  server.registerTool(name,{description,inputSchema,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},async args=>{
   let code='OK';const started=Date.now();
   try{
    const data=await invoke(grant,args);
    const result={data};
    return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result};
   }catch(e){
    code=e instanceof IntegrationError&&[400,403,404,409].includes(e.status)?e.code:'INTERNAL_ERROR';
    return {isError:true,content:[{type:'text',text:JSON.stringify({error:{code}})}]};
   }finally{try{await audit({operation:name,client_id:grant.client_id,code,duration_ms:Date.now()-started})}catch(_){}}
  });
 };
 register('sku:read','search_sku','Search authorized SKU master records by keyword; excludes monetary fields.',{keyword:z.string().trim().min(1).max(100),brand:txt.optional(),limit,offset},(g,a)=>catalog.searchSku(g,a));
 register('sku:read','get_sku_detail','Read one exact authorized master SKU.',{sku_code:txt,brand:txt.optional()},(g,a)=>catalog.getSkuDetail(g,a));
 register('inventory:read','get_inventory','Read recorded available and in-transit quantities for one exact country/warehouse/SKU. Not a reservation or stock movement.',location,(g,a)=>stockCost.getInventory(g,a));
 register('wac:read','get_confirmed_wac_history','Read confirmed WAC history, source ID, currency and dates for an exact location and SKU. Records are not an authoritative applicable-cost selection; do not use missing or ambiguous results for financial posting.',{...location,limit,offset},(g,a)=>stockCost.getConfirmedWacHistory(g,a));
 if(applicableWac)register('wac:read','get_applicable_wac','Select a confirmed exact-SKU and exact-location WAC source for an explicit date; missing, incomplete or overlapping periods require review. No financial posting.',{...location,as_of_date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)},(g,a)=>applicableWac.getApplicableWac(g,a));
 register('sales:read','get_sales_summary','Read aggregated valid-order quantity for authorized country and brand; no individual orders. Platform/store filters leave offline sales unaffected in total view.',{sku_code:txt,brand:txt,country:txt,start:txt,end:txt,tab:z.enum(['total','online','offline']).optional(),platform:txt.optional(),platform_store:txt.optional()},(g,a)=>sales.getSalesSummary(g,a));
 if(procurement){
  register('procurement:read','get_purchase_pipeline','Read stored PO-unconfirmed, PI-unshipped and in-transit quantities. Missing inventory row is null; no recalculation.',location,(g,a)=>procurement.getPurchasePipeline(g,a));
  register('procurement:read','list_purchase_history','Read scoped PO or PI source lines and status, without financial amounts.',{...location,kind:z.enum(['po','pi']),limit,offset},(g,a)=>procurement.listPurchaseHistory(g,a));
  register('procurement:read','list_shipment_batches','Read recorded logistics ETA and batch PL SKU quantities. Batch quantity is not remaining in-transit stock; ETA is not a promised warehouse arrival.',{...location,limit,offset},(g,a)=>procurement.listShipmentBatches(g,a));
 }
 return server;
}
module.exports={createPsiMcpServer};
