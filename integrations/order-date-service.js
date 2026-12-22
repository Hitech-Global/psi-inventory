'use strict';
const {IntegrationError}=require('./catalog-service');
const fail=(code,status)=>{throw new IntegrationError(code,status)};
const scope='sales:order-date:read';
function exact(value,max=150){
 if(typeof value!=='string'||value.length===0||value.length>max||value!==value.trim()||value==='*'||/[\u0000-\u001f\u007f]/.test(value))fail('INVALID_INPUT',400);
 return value;
}
function validDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const n=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===value;
}
// The resolver returns date evidence only. It is deliberately injected and
// never reads sales_records.order_no via the ordinary gateway role.
function createOrderDateService({resolve}={}){
 if(typeof resolve!=='function')throw new TypeError('restricted date resolver required');
 return Object.freeze({
  async getOrderDate(grant,args={}){
   if(!grant||grant.client_id!=='aftersales-order-date'||!Array.isArray(grant.scopes)||grant.scopes.length!==1||!grant.scopes.includes(scope)||!Array.isArray(grant.brands)||!Array.isArray(grant.countries))fail('FORBIDDEN',403);
   if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!['order_no','sku_code','brand','country','platform','platform_store'].includes(k)))fail('INVALID_INPUT',400);
   const request={order_no:exact(args.order_no),sku_code:exact(args.sku_code),brand:exact(args.brand,100).toLowerCase(),country:exact(args.country),platform:exact(args.platform),platform_store:exact(args.platform_store)};
   if(!grant.brands.includes(request.brand)||!grant.countries.includes(request.country))fail('FORBIDDEN',403);
   const result=await resolve(Object.freeze(request));
   // Only a unique date may be used. A missing or conflicting date never
   // falls back to latest WAC, case date, or a different store.
   if(!result||typeof result!=='object'||!['matched','missing','ambiguous'].includes(result.status))fail('INVALID_ORDER_DATE_RESULT',500);
   if(result.status==='matched'){
    if(!validDate(result.order_date))fail('INVALID_ORDER_DATE_RESULT',500);
    return {status:'matched',order_date:result.order_date,basis:'original_order_date'};
   }
   if(result.order_date!=null)fail('INVALID_ORDER_DATE_RESULT',500);
   return {status:result.status,order_date:null,basis:'original_order_date'};
  }
 });
}
module.exports={createOrderDateService,scope};
