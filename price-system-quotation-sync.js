'use strict';
function parseCategories(value){if(Array.isArray(value))return value.map(x=>String(x||'').trim()).filter(Boolean);try{const p=JSON.parse(value||'[]');return Array.isArray(p)?p.map(x=>String(x||'').trim()).filter(Boolean):[];}catch(_e){return[];}}
function createPriceSystemQuotationSync(deps){
 const {query,run,genId}=deps;
 function createSnapshotVersion(schemeId,actor,note){
  const schemeRows=query('SELECT * FROM price_system_schemes WHERE id = ?',[schemeId]).rows;
  const scheme=schemeRows[0];if(!scheme)return null;
  const fields=query('SELECT * FROM price_system_fields WHERE scheme_id = ? ORDER BY sort_order, field_name',[schemeId]).rows;
  const values=query('SELECT sku_code, field_key, value, currency FROM price_system_values WHERE scheme_id = ? ORDER BY sku_code, field_key',[schemeId]).rows;
  const landingCosts=query('SELECT * FROM price_system_landing_costs WHERE scheme_id = ? ORDER BY sku_code',[schemeId]).rows;
  const srpValues=query('SELECT * FROM price_system_srp_values WHERE scheme_id = ? ORDER BY sku_code',[schemeId]).rows;
  const previousRows=query('SELECT MAX(version_no) AS max_version FROM price_system_versions WHERE scheme_id = ?',[schemeId]).rows;
  const versionNo=Number(previousRows[0]&&previousRows[0].max_version||0)+1;
  run('INSERT INTO price_system_versions (id, scheme_id, version_no, snapshot_json, note, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)',[genId('psv'),schemeId,versionNo,JSON.stringify({scheme,fields,values,landingCosts,srpValues}),String(note||''),String(actor&&actor.id||''),String(actor&&actor.name||'')]);
  return versionNo;
 }
 return function syncPriceSystemQuotationForKeys(keys,actor,reason){
  const syncStartedAt=Date.now();
  const timings={scheme_query_ms:0,sku_query_ms:0,quotation_query_ms:0,field_query_ms:0,existing_values_query_ms:0,value_compare_ms:0,snapshot_ms:0};
  const byBrand=new Map();
  (Array.isArray(keys)?keys:[]).forEach(raw=>{const sku=String(raw&&raw.sku_code||'').trim(),brand=String(raw&&raw.brand||'').trim();if(!sku||!brand)return;const k=brand.toLowerCase();if(!byBrand.has(k))byBrand.set(k,{brand,skuCodes:new Set()});byBrand.get(k).skuCodes.add(sku);});
  const summary={schemes_updated:0,sku_updated:0,sku_cleared:0,versions:[],requested_sku_count:Array.from(byBrand.values()).reduce((sum,item)=>sum+item.skuCodes.size,0),schemes_checked:0,sku_rows:0,quotation_rows:0,existing_value_rows:0,fields_processed:0,timings};
  for(const {brand,skuCodes} of byBrand.values()){
   const schemeQueryStartedAt=Date.now();
   const schemes=query("SELECT ps.* FROM price_system_schemes ps WHERE ps.status='active' AND LOWER(TRIM(ps.brand))=LOWER(TRIM(?)) AND EXISTS (SELECT 1 FROM price_system_fields pf WHERE pf.scheme_id=ps.id AND pf.is_active=1 AND COALESCE(pf.sync_quotation,0)=1) ORDER BY ps.country,ps.platform,ps.shop_name",[brand]).rows;
   timings.scheme_query_ms+=Date.now()-schemeQueryStartedAt;
   summary.schemes_checked+=schemes.length;
   if(!schemes.length)continue;
   const requested=Array.from(skuCodes),skuRows=[];
   const skuQueryStartedAt=Date.now();
   for(let i=0;i<requested.length;i+=300){const part=requested.slice(i,i+300);skuRows.push(...query("SELECT sku_code, brand, category FROM skus WHERE LOWER(TRIM(brand))=LOWER(TRIM(?)) AND UPPER(TRIM(sku_code)) IN ("+part.map(()=>'?').join(',')+")",[brand].concat(part)).rows);}
   if(!skuRows.length)continue;
   const skuByKey=new Map(skuRows.map(r=>[String(r.sku_code||'').trim().toUpperCase(),r]));
   const codes=Array.from(skuByKey.values()).map(r=>String(r.sku_code||'').trim()),latest=new Map();
   const quotationQueryStartedAt=Date.now();
   for(let i=0;i<codes.length;i+=300){const part=codes.slice(i,i+300);const rows=query("SELECT q.id,COALESCE(NULLIF(TRIM(q.psi_sku_code),''),q.sku_code) AS matched_sku_code,q.quote_price,q.currency,q.quote_date,q.created_at FROM quotation_prices q INNER JOIN skus sm ON UPPER(TRIM(sm.sku_code))=UPPER(TRIM(COALESCE(NULLIF(TRIM(q.psi_sku_code),''),q.sku_code))) AND LOWER(TRIM(sm.brand))=LOWER(TRIM(q.brand)) WHERE LOWER(TRIM(q.brand))=LOWER(TRIM(?)) AND UPPER(TRIM(COALESCE(NULLIF(TRIM(q.psi_sku_code),''),q.sku_code))) IN ("+part.map(()=>'?').join(',')+") AND COALESCE(q.match_status,'matched')<>'unlinked' AND COALESCE(q.quote_price,0)>0 AND TRIM(COALESCE(q.currency,''))<>'' ORDER BY q.quote_date DESC,COALESCE(q.updated_at,q.created_at) DESC,q.created_at DESC,q.id DESC",[brand].concat(part)).rows;summary.quotation_rows+=rows.length;rows.forEach(r=>{const k=String(r.matched_sku_code||'').trim().toUpperCase();if(k&&!latest.has(k))latest.set(k,r);});}
   timings.quotation_query_ms+=Date.now()-quotationQueryStartedAt;
   // Load eligible fields for the active schemes in bounded batches, preserving per-scheme ordering.
   const fieldQueryStartedAt=Date.now();
   const fieldsByScheme=new Map();
   for(let i=0;i<schemes.length;i+=200){
    const ids=schemes.slice(i,i+200).map(s=>s.id);
    const rows=query('SELECT * FROM price_system_fields WHERE scheme_id IN ('+ids.map(()=>'?').join(',')+') AND is_active=1 AND COALESCE(sync_quotation,0)=1 ORDER BY scheme_id,sort_order,field_name',ids).rows;
    rows.forEach(field=>{if(!fieldsByScheme.has(field.scheme_id))fieldsByScheme.set(field.scheme_id,[]);fieldsByScheme.get(field.scheme_id).push(field);});
   }
   timings.field_query_ms+=Date.now()-fieldQueryStartedAt;
   // Bound the number of schemes and SKUs read together; release each group before the next.
   // Only exact scheme IDs are shared in a read, never the per-scheme value comparison maps.
   const eligibleSchemes=schemes.filter(s=>(fieldsByScheme.get(s.id)||[]).length);
   for(let groupStart=0;groupStart<eligibleSchemes.length;groupStart+=20){
    const group=eligibleSchemes.slice(groupStart,groupStart+20);
    const ids=group.map(s=>s.id);
    const existingByScheme=new Map(ids.map(id=>[id,new Map()]));
    const existingQueryStartedAt=Date.now();
    for(let i=0;i<codes.length;i+=300){
     const part=codes.slice(i,i+300);
     const rows=query('SELECT scheme_id,sku_code,field_key,value,currency FROM price_system_values WHERE scheme_id IN ('+ids.map(()=>'?').join(',')+') AND sku_code IN ('+part.map(()=>'?').join(',')+')',ids.concat(part)).rows;
     summary.existing_value_rows+=rows.length;
     rows.forEach(r=>{const values=existingByScheme.get(r.scheme_id);if(values)values.set(String(r.sku_code||'').trim().toUpperCase()+'|'+r.field_key,r);});
    }
    timings.existing_values_query_ms+=Date.now()-existingQueryStartedAt;
   for(const scheme of group){
    const fields=fieldsByScheme.get(scheme.id)||[];
    summary.fields_processed+=fields.length;
    const existing=existingByScheme.get(scheme.id);
    let updated=0,cleared=0;
    const compareStartedAt=Date.now();
    fields.forEach(field=>{const categories=parseCategories(field.applicable_categories);skuByKey.forEach((sku,key)=>{const category=String(sku.category||'').trim()||'未分类';if(categories.length&&!categories.includes(category))return;const quote=latest.get(key)||null;if(!quote||!Number.isFinite(Number(quote.quote_price))||Number(quote.quote_price)<=0)return;const value=Number(quote.quote_price),currency=String(quote.currency||'').trim().toUpperCase();if(!currency)return;const old=existing.get(key+'|'+field.field_key)||null;const oldValue=old&&old.value!=null&&old.value!==''?Number(old.value):null;const oldCurrency=String(old&&old.currency||'').trim().toUpperCase();if(oldValue===value&&oldCurrency===currency)return;run("INSERT INTO price_system_values (id,scheme_id,sku_code,field_key,value,currency,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(scheme_id,sku_code,field_key) DO UPDATE SET value=excluded.value,currency=excluded.currency,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP",[genId('psv'),scheme.id,sku.sku_code,field.field_key,value,currency,actor&&actor.id||'system']);updated++;});});
    timings.value_compare_ms+=Date.now()-compareStartedAt;
    if(updated||cleared){const note=String(reason||'Quotation auto sync')+': updated '+updated+' SKU(s); existing values were preserved when no valid quote was available';const snapshotStartedAt=Date.now();const versionNo=createSnapshotVersion(scheme.id,actor||{id:'system',name:'System'},note);timings.snapshot_ms+=Date.now()-snapshotStartedAt;summary.schemes_updated++;summary.sku_updated+=updated;summary.sku_cleared+=cleared;summary.versions.push({scheme_id:scheme.id,version_no:versionNo,updated,cleared});}
   }
   }
  }
  timings.total_ms=Date.now()-syncStartedAt;
  return summary;
 };
}
module.exports={createPriceSystemQuotationSync};