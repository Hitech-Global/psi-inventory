'use strict';
// Aggregated, read-only sales quantity for the aftersales period-rate workbench.
// No order, customer, amounts, cost, or transaction-level information.
const {IntegrationError}=require('./catalog-service');
const fail=(code,status)=>{throw new IntegrationError(code,status)};
const validText=v=>typeof v==='string'&&v.length>0&&v.length<=150&&v===v.trim()&&v!=='*'&&!/[\x00-\x1f\x7f]/.test(v);
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const platformExpr="CASE WHEN (sr.shop_platform LIKE '%线下%' OR lower(COALESCE(sr.shop_platform,''))='offline') THEN 'offline' WHEN (sr.shop_platform LIKE '%线上%' OR lower(COALESCE(sr.shop_platform,''))='online') THEN CASE lower(trim(COALESCE(sr.platform,''))) WHEN 'shopee' THEN 'shopee' WHEN 'tiktok' THEN 'tiktok' ELSE 'unknown' END ELSE 'unknown' END";
const skuExpr="CASE WHEN EXISTS (SELECT 1 FROM skus s WHERE s.sku_code=sr.sku_code AND lower(trim(s.brand))=lower(trim(sr.brand))) THEN sr.sku_code ELSE NULL END";
const placeholders=xs=>xs.map(()=>'?').join(',');
function createRateSalesReader({read}={}){
 if(typeof read!=='function')throw TypeError('read required');
 return async function getRateSales(grant,args={}){
  if(grant?.client_id!=='aftersales-rate'||!Array.isArray(grant.scopes)||grant.scopes.length!==1||grant.scopes[0]!=='sales:read'||!Array.isArray(grant.brands)||!Array.isArray(grant.countries))fail('FORBIDDEN',403);
  if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!['brand','country','start','end'].includes(k))||!day(args.start)||!day(args.end))fail('INVALID_INPUT',400);
  const days=(Date.parse(args.end)-Date.parse(args.start))/86400000+1;if(days<1||days>366)fail('INVALID_INPUT',400);
  if(args.brand!==undefined&&!validText(args.brand)||args.country!==undefined&&!validText(args.country))fail('INVALID_INPUT',400);
  const brands=args.brand===undefined?grant.brands:[args.brand.toLowerCase()];
  const countries=args.country===undefined?grant.countries:[args.country];
  if(!brands.length||!countries.length||brands.length>20||countries.length>20||brands.some(b=>!validText(b)||!grant.brands.includes(b))||countries.some(c=>!validText(c)||!grant.countries.includes(c)))fail('FORBIDDEN',403);
  const sql="SELECT sr.country,lower(trim(sr.brand)) AS brand,substring(sr.order_date,1,7) AS month,"+skuExpr+" AS sku_code,"+platformExpr+" AS platform, SUM(sr.quantity) AS qty,COUNT(*) FILTER(WHERE sr.quantity IS NULL OR sr.quantity<=0) AS invalid_qty,MIN(sr.order_date) AS first_date,MAX(sr.order_date) AS last_date FROM sales_records sr WHERE sr.is_valid_order=1 AND lower(trim(sr.brand)) IN ("+placeholders(brands)+") AND sr.country IN ("+placeholders(countries)+") AND sr.order_date>=? AND sr.order_date<=? GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4,5 LIMIT 25001";
  const rows=await read(sql,[...brands,...countries,args.start,args.end]);
  if(!Array.isArray(rows)||rows.length>25000)fail('SALES_RATE_LIMIT',500);
  const seen=new Set();
  const result=rows.map(r=>{
   const qty=Number(r.qty),invalid=Number(r.invalid_qty),key=JSON.stringify([r.country,r.brand,r.month,r.sku_code,r.platform]);
   if(!brands.includes(r.brand)||!countries.includes(r.country)||!['shopee','tiktok','offline','unknown'].includes(r.platform)||(r.sku_code!==null&&!validText(r.sku_code))||!/^\d{4}-\d{2}$/.test(r.month)||!day(r.first_date)||!day(r.last_date)||r.first_date<args.start||r.last_date>args.end||r.last_date<r.first_date||r.first_date.slice(0,7)!==r.month||r.last_date.slice(0,7)!==r.month||!Number.isSafeInteger(qty)||qty<0||invalid!==0||seen.has(key))fail('INVALID_SALES_RESULT',500);
   seen.add(key);
   return {country:r.country,brand:r.brand,month:r.month,sku_code:r.sku_code,platform:r.platform,qty,first_date:r.first_date,last_date:r.last_date};
  });
  return {basis:'valid_order_quantity_order_date',start:args.start,end:args.end,brands,countries,rows:result};
 };
}
module.exports={createRateSalesReader};
