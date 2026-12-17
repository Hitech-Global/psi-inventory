'use strict';
const {IntegrationError}=require('./catalog-service');
const fail=(code,status)=>{throw new IntegrationError(code,status)};
function value(v){if(typeof v!=='string'||!v.trim()||v.length>150||v!==v.trim())fail('INVALID_INPUT',400);return v}
function scoped(grant,args,scope){
 if(!grant||!Array.isArray(grant.scopes)||!grant.scopes.includes(scope)||!Array.isArray(grant.brands)||!Array.isArray(grant.locations))fail('FORBIDDEN',403);
 const sku=value(args?.sku_code),brand=value(args?.brand),country=value(args?.country),warehouse=value(args?.warehouse);
 if(!grant.brands.some(b=>typeof b==='string'&&b.toLowerCase()===brand.toLowerCase())||
    !grant.locations.some(l=>l&&l.country===country&&l.warehouse===warehouse))fail('FORBIDDEN',403);
 return [sku,country,warehouse,brand.toLowerCase()];
}
function createStockCostService({read}={}){
 if(typeof read!=='function')throw new TypeError('read adapter required');
 return Object.freeze({
  async getInventory(grant,args){
   const params=scoped(grant,args,'inventory:read');
   const rows=await read('SELECT i.sku_code,i.country,i.warehouse,i.available_qty,i.in_transit_qty,i.last_import_date,i.updated_at,s.brand FROM inventory i INNER JOIN skus s ON s.sku_code=i.sku_code WHERE i.sku_code=? AND i.country=? AND i.warehouse=? AND LOWER(TRIM(s.brand))=? LIMIT 2',params);
   if(rows.length>1)fail('AMBIGUOUS_INVENTORY',409);
   if(!rows.length)return null;
   const {sku_code,country,warehouse,available_qty,in_transit_qty,last_import_date,updated_at,brand}=rows[0];
   return {sku_code,country,warehouse,brand,available_qty,in_transit_qty,last_import_date,updated_at};
  },
  // Confirmed source records, NOT a new WAC calculation or price-system latest-cost resolver.
  // Exact master SKU and stored location only; no implicit alias or cross-warehouse fallback.
  async getConfirmedWacHistory(grant,args){
   const params=scoped(grant,args,'wac:read');
   const limit=args.limit===undefined?20:args.limit,offset=args.offset===undefined?0:args.offset;
   if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>5000)fail('INVALID_INPUT',400);
   const rows=await read("SELECT wh.id,wh.sku_code,wh.country,wh.warehouse,s.brand,wh.new_avg_cost,wh.local_currency,wh.confirmed_at,wh.version_no,wh.last_inbound_date,wh.effective_end_date FROM wac_history wh INNER JOIN skus s ON s.sku_code=wh.sku_code WHERE wh.sku_code=? AND wh.country=? AND wh.warehouse=? AND LOWER(TRIM(s.brand))=? AND (COALESCE(wh.brand,'')='' OR LOWER(TRIM(wh.brand))=LOWER(TRIM(s.brand))) AND COALESCE(wh.is_locked,0)=1 AND LOWER(COALESCE(wh.confirmation_status,'confirmed')) NOT IN ('reversed','void','cancelled') AND wh.confirmed_at IS NOT NULL AND wh.confirmed_at<>'' ORDER BY wh.confirmed_at DESC,wh.version_no DESC,wh.created_at DESC,wh.id DESC LIMIT ? OFFSET ?",[...params,limit+1,offset]);
   const items=rows.slice(0,limit).map(r=>{
    const {id,sku_code,country,warehouse,brand,new_avg_cost,local_currency,confirmed_at,version_no,last_inbound_date,effective_end_date}=r;
    // Preserve the stored decimal (PG numeric is a string). Missing currency is not inferred.
    return {wac_history_id:id,sku_code,country,warehouse,brand,new_avg_cost:new_avg_cost==null||new_avg_cost===''?null:String(new_avg_cost),local_currency:local_currency||null,confirmed_at,version_no,last_inbound_date,effective_end_date};
   });
   return {items,has_more:rows.length>limit,next_offset:rows.length>limit&&offset+limit<=5000?offset+limit:null};
  }
 });
}
module.exports={createStockCostService,scoped};
