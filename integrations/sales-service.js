'use strict';
const {IntegrationError}=require('./catalog-service');
const {createRateSalesReader}=require('./sales-rate-service');
const fail=(code,status)=>{throw new IntegrationError(code,status)};
function text(v,max=150){if(typeof v!=='string'||!v.length||v.length>max||v!==v.trim()||v==='*')fail('INVALID_INPUT',400);return v}
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))fail('INVALID_INPUT',400);const n=Date.parse(v+'T00:00:00Z');if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==v)fail('INVALID_INPUT',400);return n}
const ONLINE="(sr.shop_platform LIKE '%线上%' OR lower(COALESCE(sr.shop_platform, '')) = 'online')";
const OFFLINE="(sr.shop_platform LIKE '%线下%' OR lower(COALESCE(sr.shop_platform, '')) = 'offline')";
function qty(v){const n=Number(v??0);if(!Number.isSafeInteger(n))fail('INVALID_SALES_QUANTITY',500);return n}
function createSalesService({read}={}){
 if(typeof read!=='function')throw new TypeError('read adapter required');
 return Object.freeze({
  getRateSales:createRateSalesReader({read}),
  async getSalesSummary(grant,args={}){
   if(!grant||!Array.isArray(grant.scopes)||!grant.scopes.includes('sales:read')||!Array.isArray(grant.brands)||!Array.isArray(grant.countries))fail('FORBIDDEN',403);
   const sku=text(args.sku_code),brand=text(args.brand),country=text(args.country);
   if(!grant.brands.includes(brand.toLowerCase())||!grant.countries.includes(country))fail('FORBIDDEN',403);
   const from=date(args.start),to=date(args.end),days=(to-from)/86400000+1;
   if(days<1||days>366)fail('INVALID_INPUT',400);
   const tab=args.tab??'total';
   if(!['total','online','offline'].includes(tab))fail('INVALID_INPUT',400);
   const platform=args.platform===undefined?undefined:text(args.platform),store=args.platform_store===undefined?undefined:text(args.platform_store);
   // Match the existing sales-period endpoint's raw order_date and valid-order filter.
   // Explicitly require both row brand and SKU master brand; no order-level or customer fields.
   let sql="SELECT COALESCE(SUM(sr.quantity),0) AS total_qty, COALESCE(SUM(CASE WHEN "+ONLINE+" THEN sr.quantity ELSE 0 END),0) AS online_qty, COALESCE(SUM(CASE WHEN "+OFFLINE+" THEN sr.quantity ELSE 0 END),0) AS offline_qty FROM sales_records sr WHERE sr.sku_code=? AND sr.country=? AND LOWER(TRIM(sr.brand))=? AND EXISTS (SELECT 1 FROM skus s WHERE s.sku_code=sr.sku_code AND LOWER(TRIM(s.brand))=?) AND sr.order_date>=? AND sr.order_date<=? AND sr.is_valid_order=1";
   const params=[sku,country,brand.toLowerCase(),brand.toLowerCase(),args.start,args.end];
   if(tab==='online')sql+=' AND '+ONLINE;
   if(tab==='offline')sql+=' AND '+OFFLINE;
   const filters=[],filterParams=[];
   if(platform!==undefined){filters.push("LOWER(TRIM(COALESCE(sr.platform,'')))=LOWER(TRIM(?))");filterParams.push(platform)}
   if(store!==undefined){filters.push("LOWER(TRIM(COALESCE(sr.platform_store,'')))=LOWER(TRIM(?))");filterParams.push(store)}
   // As in buildSalesPlatformStoreFilter, offline sales remain unaffected.
   if(filters.length&&tab!=='offline'){
    sql+=' AND '+(tab==='online'?'('+filters.join(' AND ')+')':'('+OFFLINE+' OR ('+ONLINE+' AND '+filters.join(' AND ')+'))');
    params.push(...filterParams);
   }
   const rows=await read(sql,params);if(rows.length!==1)fail('INVALID_SALES_RESULT',500);
   const r=rows[0];
   return {sku_code:sku,brand,country,start:args.start,end:args.end,days,tab,platform:platform??null,platform_store:store??null,total_qty:qty(r.total_qty),online_qty:qty(r.online_qty),offline_qty:qty(r.offline_qty),basis:'valid_order_quantity_order_date'};
  }
 });
}
module.exports={createSalesService};

