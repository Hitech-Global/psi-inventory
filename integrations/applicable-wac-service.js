'use strict';
const {IntegrationError}=require('./catalog-service');
const {scoped}=require('./stock-cost-service');
function day(v){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
 const d=new Date(v+'T00:00:00Z');
 return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v?v:null;
}
function storedDay(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(v)?day(v.slice(0,10)):null}
function amount(v){return typeof v==='string'&&/^\d{1,24}(?:\.\d{1,18})?$/.test(v)}
// Strict exact-location date selection for aftersales; never changes existing WAC or price formulas.
// The import validator in server.js treats missing end as the day before the next distinct start.
// Explicit overlapping periods or multiple same-day source records require review, not a guessed winner.
function createApplicableWacService({read}={}){
 if(typeof read!=='function')throw new TypeError('read required');
 return Object.freeze({
  async getApplicableWac(grant,args){
   const params=scoped(grant,args,'wac:read');
   const date=day(args.as_of_date);
   if(!date)throw new IntegrationError('INVALID_INPUT',400);
   const base={sku_code:params[0],country:params[1],warehouse:params[2],brand:args.brand,as_of_date:date,basis:'confirmed_exact_location_effective_period'};
   const result=(status,reason,cost=null)=>({...base,status,reason,cost});
   const rows=await read("SELECT wh.id,wh.sku_code,wh.country,wh.warehouse,s.brand,CAST(wh.new_avg_cost AS TEXT) AS new_avg_cost,wh.local_currency,wh.confirmed_at,wh.version_no,wh.last_inbound_date,wh.effective_end_date FROM wac_history wh JOIN skus s ON s.sku_code=wh.sku_code WHERE wh.sku_code=? AND wh.country=? AND wh.warehouse=? AND LOWER(TRIM(s.brand))=? AND (COALESCE(wh.brand,'')='' OR LOWER(TRIM(wh.brand))=LOWER(TRIM(s.brand))) AND COALESCE(wh.is_locked,0)=1 AND LOWER(COALESCE(wh.confirmation_status,'confirmed')) NOT IN ('reversed','void','cancelled') AND wh.confirmed_at IS NOT NULL AND wh.confirmed_at<>'' ORDER BY wh.confirmed_at DESC,wh.version_no DESC,wh.id DESC LIMIT 501",params);
   if(rows.length>500)return result('review_required','HISTORY_LIMIT');
   const normalized=[];
   for(const r of rows){
    const start=storedDay(r.confirmed_at),end=r.effective_end_date==null||r.effective_end_date===''?null:storedDay(r.effective_end_date);
    if(!start||(r.effective_end_date&& !end)||(end&&end<start))return result('review_required','INVALID_EFFECTIVE_PERIOD');
    normalized.push({r,start,end});
   }
   const starts=[...new Set(normalized.map(x=>x.start))].sort();
   const next=new Map(starts.map((x,i)=>[x,starts[i+1]||null]));
   const candidates=normalized.filter(x=>x.start<=date&&(x.end?date<=x.end:!next.get(x.start)||date<next.get(x.start)));
   if(!candidates.length)return result('missing','NO_APPLICABLE_RECORD');
   if(candidates.length!==1)return result('review_required','OVERLAPPING_RECORDS');
   const {r,start,end}=candidates[0],currency=r.local_currency;
   if(!amount(r.new_avg_cost)||typeof currency!=='string'||!(/^[A-Z]{3}$/.test(currency))||typeof r.id!=='string'||!r.id)return result('review_required','INCOMPLETE_COST');
   return result('matched',null,{wac_history_id:r.id,sku_code:r.sku_code,brand:r.brand,country:r.country,warehouse:r.warehouse,new_avg_cost:r.new_avg_cost,local_currency:currency,confirmed_at:r.confirmed_at,version_no:r.version_no,last_inbound_date:r.last_inbound_date,effective_start_date:start,effective_end_date:end,effective_end_exclusive:end?null:next.get(start)});
  }
 });
}
module.exports={createApplicableWacService};
