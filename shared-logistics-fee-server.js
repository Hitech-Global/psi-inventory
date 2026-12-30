'use strict';
// One combined logistics bill; one financial request; independently allocated batch shares.
const {allocateSharedFee}=require('./shared-logistics-fee-core');
const {query,queryOne,run,transaction}=require('./db');
const minor=n=>Math.round(Number(n)*100);
const normalize=c=>String(c||'').toUpperCase()==='CNY'?'RMB':String(c||'').toUpperCase();
const validCurrency=c=>/^[A-Z]{3}$/.test(c);
function exactRate(from,to,date,reads) {
  from=normalize(from);to=normalize(to);
  if(from===to)return {rate:1,date,source:'identity'};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return null;
  for(const args of [[from,to,false],[to,from,true]]) {
    const r=reads?reads.rate(args[0],args[1],date,false):queryOne("SELECT rate,rate_date,id FROM exchange_rates WHERE from_currency=? AND to_currency=? AND rate_date=? AND rate_type='realtime' AND id NOT LIKE 'fxauto_%' ORDER BY created_at DESC,id DESC LIMIT 1",[args[0],args[1],date]);
    if(r&&Number(r.rate)>0) return {rate:args[2]?1/Number(r.rate):Number(r.rate),date,source:'realtime',rate_id:r.id};
  }
  return null;
}
// Automatic realtime quotes are admissible for *display-only* estimates, not
// as evidence of formally confirmed freight / WAC costs.
function referenceRate(from,to,date,reads) {
  const strict=exactRate(from,to,date,reads);
  if(strict)return strict;
  from=normalize(from);to=normalize(to);
  if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date||''))return null;
  for(const args of [[from,to,false],[to,from,true]]){
    const r=reads?reads.rate(args[0],args[1],date,true):queryOne("SELECT rate,id FROM exchange_rates WHERE from_currency=? AND to_currency=? AND rate_date=? AND rate_type='realtime' AND id LIKE 'fxauto_%' ORDER BY created_at DESC,id DESC LIMIT 1",
      [args[0],args[1],date]);
    if(r&&Number(r.rate)>0)return {rate:args[2]?1/Number(r.rate):Number(r.rate),
      date,source:'auto_reference_only',rate_id:r.id};
  }
  return null;
}
function deductionDate(row,rows){
  if(row.paid_date)return String(row.paid_date).slice(0,10);
  const dates=[...new Set(rows.filter(p=>p.event_type==='payment'&&row.created_at&&p.created_at===row.created_at&&p.paid_date).map(p=>String(p.paid_date).slice(0,10)))];
  if(dates.length)return dates.length===1?dates[0]:'';
  const stamp=String(row.created_at||'');
  if(!/([+-]\d\d(:?\d\d)?|Z)$/.test(stamp)||!stamp.includes(':'))return stamp.slice(0,10);
  const ms=Date.parse(stamp);
  return Number.isFinite(ms)?new Date(ms+28800000).toISOString().slice(0,10):'';
}
function settledConversion(requestId,amountMinor,sourceCurrency,targetCurrency,requirePayment=false,referenceOnly=false,reads){
  sourceCurrency=normalize(sourceCurrency);targetCurrency=normalize(targetCurrency);
  if(!validCurrency(sourceCurrency)||!validCurrency(targetCurrency))return {error:'币种代码无效'};
  if(sourceCurrency===targetCurrency&&!requirePayment)return {amount_minor:amountMinor,source:'face_currency'};
  if(!requestId)return {error:'缺少付款关联'};
  const payment=reads?reads.payment(requestId):queryOne('SELECT approval_status,payment_status FROM payment_requests WHERE id=?',[requestId]);
  if(!payment||payment.approval_status!=='approved'||
     ['cancelled','rejected','reversed','pending_approval'].includes(payment.payment_status))
    return {error:'付款申请未审批通过、已撤销或已冲销，禁止确认成本'};
  if(payment.payment_status!=='paid')
    return {error:'付款申请尚未全部付款，禁止确认成本'};
  const rows=reads?reads.settlements(requestId):query("SELECT event_type,created_at,amount,original_currency,local_amount,local_currency,local_rate,local_rate_date,local_rate_type,local_rate_direction,paid_date,rmb_rate,rmb_rate_date,rmb_rate_type,rmb_rate_direction,rmb_amount FROM payment_settlement_logs WHERE payment_request_id=? AND event_type IN ('payment','deduction') AND status='applied' AND COALESCE(reversed_at,'')='' ORDER BY paid_date,id",[requestId]).rows;
  if(!rows.length)return {error:'跨币种费用尚未实际结算'};
  if(Math.abs(rows.reduce((a,r)=>a+minor(r.amount||0),0)-amountMinor)>1)return {error:'实付金额尚未结清或存在超付'};
  let total=0,fx=[];
  for(const log of rows) {
    if(log.event_type==='deduction'){
      const day=deductionDate(log,rows),amount=Number(log.amount);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||normalize(log.original_currency)!==sourceCurrency||!(amount>0&&Number.isFinite(amount)))return {error:'抵扣结算日期、金额或币种异常'};
      const rates=[...new Set(rows.filter(p=>p.event_type==='payment'&&normalize(p.original_currency)===sourceCurrency&&
        String(p.paid_date).slice(0,10)===day&&String(p.rmb_rate_date).slice(0,10)===day&&Number(p.rmb_rate)>0).map(p=>Number(p.rmb_rate)))];
      const snap=targetCurrency==='RMB'&&sourceCurrency!=='RMB'&&rates.length===1?
        {rate:rates[0],source:'locked_payment'}:exactRate(sourceCurrency,targetCurrency,day,reads);
      if(!snap||!Number.isFinite(snap.rate))return {error:day+' 抵扣缺少同日汇率 '+sourceCurrency+'→'+targetCurrency};
      const converted=minor(amount*snap.rate)/100;
      total+=converted;
      fx.push({event_type:'deduction',from:sourceCurrency,to:targetCurrency,rate:snap.rate,rate_date:day,
        rate_id:snap.rate_id,source:snap.source,original_amount:amount,converted_amount:converted});
      continue;
    }
    // Confirmed RMB cost comes from the IMMUTABLE snapshot written together
    // with the actual payment, not from exchange_rates (which can change).
    // The referenceOnly path intentionally retains the legacy auto-quote preview.
    if(targetCurrency==='RMB'&&!referenceOnly){
      const paidDate=String(log.paid_date||'').slice(0,10);
      const date=String(log.rmb_rate_date||'').slice(0,10);
      const rate=Number(log.rmb_rate),rmb=Number(log.rmb_amount);
      const amount=Number(log.amount),original=normalize(log.original_currency);
      if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(paidDate)||
        !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)||date>paidDate||!Number.isFinite(rate)||rate<=0||
        log.rmb_amount==null||!Number.isFinite(rmb)||rmb<0||
        !Number.isFinite(amount)||amount<=0)
          return {error:'已付款记录缺少有效的付款日锁定RMB汇率或金额快照'};
      if(original&&original!==sourceCurrency)
        return {error:'付款记录原币种与合并运费币种不一致'};
      if(Math.abs(amount*rate-rmb)>0.02)
        return {error:'付款RMB金额与锁定汇率快照不一致'};
      total+=rmb;
      fx.push({from:sourceCurrency,to:'RMB',rate,rate_date:date,
        snapshot:'payment_settlement_logs',original_amount:amount,rmb_amount:rmb});
      continue;
    }
    const cur=normalize(log.local_currency),amt=Number(log.local_amount);
    const date=String(log.local_rate_date||'').slice(0,10);
    if(!validCurrency(cur)||!Number.isFinite(amt)||amt<=0||!(Number(log.local_rate)>0)||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date))return {error:'付款本币金额/汇率/汇率日期快照缺失'};
    const snap=referenceOnly?referenceRate(cur,targetCurrency,date,reads):exactRate(cur,targetCurrency,date,reads);
    if(!snap)return {error:date+' 缺少 '+cur+'→'+targetCurrency+' 同日汇率'};
    total+=amt*snap.rate;
    fx.push({from:cur,to:targetCurrency,rate:snap.rate,rate_date:date,rate_id:snap.rate_id,local_amount:amt});
  }
  return {amount_minor:Math.round(total*100),
    source:targetCurrency==='RMB'&&!referenceOnly?'locked_payment_rmb_snapshot':
      referenceOnly?'reference_only':'applied_settlements',
    reference_only:referenceOnly,fx,
    // Preserve immutable applied settlement snapshots for WAC's CI product-FX
    // anchor. Shared freight bills are not ci_cost_items, so their payment
    // events must travel with the batch allocation facts.
    payment_events:rows.filter(r=>r.event_type!=='deduction').map(log=>({
      amount:Number(log.amount)||0,
      original_currency:normalize(log.original_currency),
      local_amount:Number(log.local_amount)||0,
      local_currency:normalize(log.local_currency),
      local_rate:Number(log.local_rate)||0,
      local_rate_date:String(log.local_rate_date||'').slice(0,10),
      local_rate_type:String(log.local_rate_type||''),
      local_rate_direction:String(log.local_rate_direction||''),
      paid_date:String(log.paid_date||'').slice(0,10),
      rmb_rate:Number(log.rmb_rate)||0,
      rmb_rate_date:String(log.rmb_rate_date||'').slice(0,10),
      rmb_rate_type:String(log.rmb_rate_type||''),
      rmb_rate_direction:String(log.rmb_rate_direction||''),
      rmb_amount:Number(log.rmb_amount)||0
    }))};
}
function referenceConversion(requestId,amountMinor,sourceCurrency,targetCurrency,reads){
  return settledConversion(requestId,amountMinor,sourceCurrency,targetCurrency,true,true,reads);
}
function loadForCI(ciId){
  const fees=query('SELECT sf.*,pr.approval_status,pr.payment_status FROM shared_logistics_fees sf LEFT JOIN payment_requests pr ON pr.id=sf.payment_request_id WHERE sf.ci_id=? ORDER BY sf.created_at,sf.id',[ciId]).rows;
  for(const fee of fees)fee.allocations=query('SELECT sfb.*,lb.batch_no FROM shared_logistics_fee_batches sfb JOIN logistics_batches lb ON lb.id=sfb.batch_id WHERE sfb.fee_id=? ORDER BY lb.batch_no',[fee.id]).rows;
  return fees;
}
function sharedFeesForCost(ci,targetCurrency,requirePayment=false,reads){
  return (reads?reads.fees(ci.id):loadForCI(ci.id)).map(f=>{
    const conversion=settledConversion(f.payment_request_id,Number(f.amount_minor),f.currency,targetCurrency,requirePayment,false,reads);
    const reference_conversion=conversion.error?
      referenceConversion(f.payment_request_id,Number(f.amount_minor),f.currency,targetCurrency,reads):null;
    return {...f,conversion,reference_conversion};
  });
}
function resolveSharedFeeForwarder(batches,single=false){
  if(!Array.isArray(batches)||batches.length<(single?1:2))throw Object.assign(new Error('至少选择两个物流批次'),{status:400});
  const entries=batches.map(b=>({
    id:String(b.forwarder_id||'').trim(),
    name:String(b.forwarder_name||'').trim()
  }));
  if(entries.some(x=>!x.name))throw Object.assign(new Error('所选物流批次缺少货代，请先在物流批次中维护货代'),{status:400});
  const known=entries.every(x=>x.id),none=entries.every(x=>!x.id);
  if(!known&&!none)throw Object.assign(new Error('物流批次货代ID不完整，请先统一货代资料'),{status:400});
  const unique=new Set(entries.map(x=>known?x.id:x.name));
  if(unique.size!==1)throw Object.assign(new Error('不同货代的物流批次不能合并派送费，请分开创建'),{status:409});
  return entries[0].name;
}
function batchesForCI(ciId,ids){
  const p=ids.map(()=>'?').join(',');
  return query('SELECT lb.id,lb.batch_no,lb.related_ci_id,lb.transport_mode,lb.forwarder_id,lb.forwarder_name,COALESCE(SUM(pli.cbm),0) AS cbm,COALESCE(SUM(pli.gross_weight),0) AS gross_weight FROM logistics_batches lb LEFT JOIN packing_lists pl ON pl.logistics_batch_id=lb.id LEFT JOIN packing_list_items pli ON pli.pl_id=pl.id WHERE lb.id IN ('+p+') GROUP BY lb.id,lb.batch_no,lb.related_ci_id,lb.transport_mode,lb.forwarder_id,lb.forwarder_name',ids).rows.filter(x=>String(x.related_ci_id)===String(ciId));
}
function ownFreightInRmb(batch,reads){
  const amt=Number(batch.total_freight)||0;
  if(!(amt>0))return {amount_minor:0};
  const cur=normalize(batch.freight_currency||'USD');
  if(cur==='RMB')return {amount_minor:minor(amt)};
  const item=reads?reads.costItem(batch.id):queryOne("SELECT payment_request_id,payable_item_id FROM ci_cost_items WHERE logistics_batch_id=? AND cost_category='warehouse_arrival' AND cost_subcategory='freight' AND include_in_landing_cost=1 ORDER BY created_at DESC LIMIT 1",[batch.id]);
  let requestId=item&&item.payment_request_id||'';
  if(!requestId&&item&&item.payable_item_id){
    const linked=reads?reads.linkedPayment(item.payable_item_id):queryOne("SELECT pri.payment_request_id AS id FROM payment_request_items pri JOIN payment_requests p ON p.id=pri.payment_request_id WHERE pri.payable_item_id=? AND p.payment_status NOT IN ('cancelled','rejected') ORDER BY p.created_at DESC LIMIT 1",[item.payable_item_id]);
    requestId=linked&&linked.id||'';
  }
  return settledConversion(requestId,minor(amt),cur,'RMB',false,false,reads);
}

function ownFreightDisplay(batch,reads){
  const amount=Number(batch.total_freight)||0,cur=normalize(batch.freight_currency||'USD');
  if(!(amount>0))return {amount_minor:0,currency:cur,status:'original'};
  if(cur==='RMB')return {amount_minor:minor(amount),currency:'RMB',status:'converted'};
  const item=reads?reads.costItem(batch.id):queryOne("SELECT payment_request_id,payable_item_id FROM ci_cost_items WHERE logistics_batch_id=? AND cost_category='warehouse_arrival' AND cost_subcategory='freight' AND include_in_landing_cost=1 ORDER BY created_at DESC LIMIT 1",[batch.id]);
  let requestId=item&&item.payment_request_id||'';
  if(!requestId&&item&&item.payable_item_id){
    const linked=reads?reads.linkedPayment(item.payable_item_id):queryOne("SELECT pri.payment_request_id AS id FROM payment_request_items pri JOIN payment_requests p ON p.id=pri.payment_request_id WHERE pri.payable_item_id=? AND p.payment_status NOT IN ('cancelled','rejected') ORDER BY p.created_at DESC LIMIT 1",[item.payable_item_id]);
    requestId=linked&&linked.id||'';
  }
  const payment=requestId?(reads?reads.payment(requestId):queryOne('SELECT payment_status FROM payment_requests WHERE id=?',[requestId])):null;
  // Before payment, preserve the entered amount and currency; do not invent an FX rate.
  if(!payment||payment.payment_status!=='paid')
    return {amount_minor:minor(amount),currency:cur,status:'original'};
  const converted=settledConversion(requestId,minor(amount),cur,'RMB',false,false,reads);
  if(converted.error)return {amount_minor:null,currency:'RMB',status:'pending_fx',error:converted.error};
  return {amount_minor:Number(converted.amount_minor),currency:'RMB',status:'converted'};
}

// Request-local batch reads for the CI list only. Detail, write and WAC paths
// still use the original readers. The same conversion functions consume both.
async function readFreightSummaryContext(aq,ids){
  const ph=a=>a.map(()=>'?').join(',');
  const unique=a=>[...new Set(a.filter(Boolean))];
  const group=(rows,key)=>{const map=new Map();for(const r of rows){const k=r[key];if(!map.has(k))map.set(k,[]);map.get(k).push(r);}return map;};
  const first=(rows,key)=>{const map=new Map();for(const r of rows)if(!map.has(r[key]))map.set(r[key],r);return map;};
  const ciRows=await aq('SELECT id,ci_no,currency,goods_amount FROM commercial_invoices WHERE id IN ('+ph(ids)+')',ids);
  const batchRows=await aq('SELECT id,related_ci_id,total_freight,freight_currency FROM logistics_batches WHERE related_ci_id IN ('+ph(ids)+')',ids);
  const feeRows=await aq('SELECT sf.*,pr.approval_status,pr.payment_status FROM shared_logistics_fees sf LEFT JOIN payment_requests pr ON pr.id=sf.payment_request_id WHERE sf.ci_id IN ('+ph(ids)+') ORDER BY sf.created_at,sf.id',ids);
  const feeIds=unique(feeRows.map(f=>f.id));
  const allocations=feeIds.length?await aq('SELECT sfb.*,lb.batch_no FROM shared_logistics_fee_batches sfb JOIN logistics_batches lb ON lb.id=sfb.batch_id WHERE sfb.fee_id IN ('+ph(feeIds)+') ORDER BY lb.batch_no',feeIds):[];
  const byFee=group(allocations,'fee_id');
  for(const f of feeRows)f.allocations=byFee.get(f.id)||[];
  const byCI=group(feeRows,'ci_id'),batchesByCI=group(batchRows,'related_ci_id');
  const ownIds=unique(batchRows.filter(b=>Number(b.total_freight)>0&&normalize(b.freight_currency||'USD')!=='RMB').map(b=>b.id));
  const costRows=ownIds.length?await aq("SELECT logistics_batch_id,payment_request_id,payable_item_id FROM ci_cost_items WHERE logistics_batch_id IN ("+ph(ownIds)+") AND cost_category='warehouse_arrival' AND cost_subcategory='freight' AND include_in_landing_cost=1 ORDER BY created_at DESC",ownIds):[];
  const costItems=first(costRows,'logistics_batch_id');
  const payableIds=unique([...costItems.values()].filter(x=>!x.payment_request_id).map(x=>x.payable_item_id));
  const linkedRows=payableIds.length?await aq("SELECT pri.payable_item_id,pri.payment_request_id AS id FROM payment_request_items pri JOIN payment_requests p ON p.id=pri.payment_request_id WHERE pri.payable_item_id IN ("+ph(payableIds)+") AND p.payment_status NOT IN ('cancelled','rejected') ORDER BY p.created_at DESC",payableIds):[];
  const linked=first(linkedRows,'payable_item_id');
  const requestIds=unique(feeRows.map(x=>x.payment_request_id).concat([...costItems.values()].map(x=>x.payment_request_id||linked.get(x.payable_item_id)?.id)));
  const paymentRows=requestIds.length?await aq('SELECT id,approval_status,payment_status FROM payment_requests WHERE id IN ('+ph(requestIds)+')',requestIds):[];
  const payments=first(paymentRows,'id');
  const paidIds=paymentRows.filter(x=>x.approval_status==='approved'&&x.payment_status==='paid').map(x=>x.id);
  const settlementRows=paidIds.length?await aq("SELECT payment_request_id,event_type,created_at,amount,original_currency,local_amount,local_currency,local_rate,local_rate_date,local_rate_type,local_rate_direction,paid_date,rmb_rate,rmb_rate_date,rmb_rate_type,rmb_rate_direction,rmb_amount FROM payment_settlement_logs WHERE payment_request_id IN ("+ph(paidIds)+") AND event_type IN ('payment','deduction') AND status='applied' AND COALESCE(reversed_at,'')='' ORDER BY paid_date,id",paidIds):[];
  const byRequest=group(settlementRows,'payment_request_id');
  // Only reference estimates can need exchange_rates. Confirmed RMB still
  // uses the immutable settlement snapshot in settledConversion.
  const dates=unique(settlementRows.map(x=>x.event_type==='deduction'?deductionDate(x,byRequest.get(x.payment_request_id)||[]):String(x.local_rate_date||'').slice(0,10)).filter(x=>/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(x)));
  const currencies=unique(settlementRows.map(x=>normalize(x.event_type==='deduction'?x.original_currency:x.local_currency)).filter(validCurrency));
  const rates=dates.length&&currencies.length?await aq("SELECT from_currency,to_currency,rate,rate_date,id,CASE WHEN id LIKE 'fxauto_%' THEN 1 ELSE 0 END AS auto_quote FROM exchange_rates WHERE rate_type='realtime' AND rate_date IN ("+ph(dates)+") AND ((from_currency='RMB' AND to_currency IN ("+ph(currencies)+")) OR (to_currency='RMB' AND from_currency IN ("+ph(currencies)+"))) ORDER BY created_at DESC,id DESC",dates.concat(currencies,currencies)):[];
  const rateKey=(from,to,date,auto)=>JSON.stringify([from,to,date,auto?1:0]);
  const rateMap=new Map();
  for(const r of rates){const k=rateKey(r.from_currency,r.to_currency,r.rate_date,Number(r.auto_quote)===1);if(!rateMap.has(k))rateMap.set(k,r);}
  return {ciRows,batchesByCI,reads:{
    fees:id=>byCI.get(id)||[],costItem:id=>costItems.get(id),linkedPayment:id=>linked.get(id),
    payment:id=>payments.get(id),settlements:id=>byRequest.get(id)||[],
    rate:(from,to,date,auto)=>rateMap.get(rateKey(from,to,date,auto))
  }};
}

function installSharedLogisticsFeeRoutes(app,ctx) {
  const {requireApiPermission,requireCIAmountView,asyncHandler,genId,createApprovalInstance,sourceExpenseCountry}=ctx;
  app.get('/api/commercial-invoices/:id/shared-logistics-fees',requireApiPermission('ci_view'),requireCIAmountView,asyncHandler((req,res)=>{
    const ci=queryOne('SELECT * FROM commercial_invoices WHERE id=?',[req.params.id]);
    if(!ci)return res.status(404).json({error:'CI不存在'});
    const fees=sharedFeesForCost(ci,'RMB');
    const batches=query('SELECT id,batch_no,transport_mode,total_freight,freight_currency FROM logistics_batches WHERE related_ci_id=? ORDER BY batch_no',[ci.id]).rows;
    const batch_totals_rmb={},batch_totals_display={};
    batches.forEach(b=>{
      const own=ownFreightInRmb(b);
      batch_totals_rmb[b.id]={
        batch_no:b.batch_no,
        transport_mode:b.transport_mode,
        total_minor:own.error?null:Number(own.amount_minor),
        errors:own.error?[own.error]:[]
      };
      const shown=ownFreightDisplay(b);
      const display={batch_no:b.batch_no,transport_mode:b.transport_mode,display_totals:{},pending_fx:shown.status==='pending_fx'};
      if(shown.status!=='pending_fx'&&shown.currency&&Number.isFinite(Number(shown.amount_minor)))
        display.display_totals[shown.currency]=Number(shown.amount_minor)/100;
      batch_totals_display[b.id]=display;
    });
    const {splitConvertedMinor}=require('./shared-logistics-fee-core');
    fees.forEach(f=>{
      const converted=f.conversion;
      if(converted.error){
        f.allocations.forEach(a=>{
          const b=batch_totals_rmb[a.batch_id];
          if(b){b.errors.push(f.bill_no+': '+converted.error);b.total_minor=null;}
        });
        if(f.payment_status!=='paid'){
          for(const part of splitConvertedMinor(Number(f.amount_minor),f.allocations)){
            const b=batch_totals_display[part.batch_id]||(batch_totals_display[part.batch_id]={display_totals:{}});
            b.display_totals[f.currency]=(Number(b.display_totals[f.currency])||0)+Number(part.amount_minor)/100;
          }
        }else{
          f.allocations.forEach(a=>{const b=batch_totals_display[a.batch_id]||(batch_totals_display[a.batch_id]={display_totals:{}});b.pending_fx=true;});
        }
        return;
      }
      for(const part of splitConvertedMinor(Number(converted.amount_minor),f.allocations)){
        const b=batch_totals_rmb[part.batch_id];
        if(b&&b.total_minor!==null)b.total_minor+=part.amount_minor;
        const display=batch_totals_display[part.batch_id]||(batch_totals_display[part.batch_id]={display_totals:{}});
        display.display_totals.RMB=(Number(display.display_totals.RMB)||0)+Number(part.amount_minor)/100;
      }
    });
    const batchTotals=Object.values(batch_totals_rmb);
    const totalFreightHasError=batchTotals.some(b=>b.total_minor==null);
    const totalFreightMinor=totalFreightHasError?null:
      batchTotals.reduce((sum,b)=>sum+Number(b.total_minor||0),0);
    const transportModes=[...new Set(batches.map(b=>String(b.transport_mode||'').trim().toLowerCase()).filter(Boolean))]
      .sort((a,b)=>({sea:0,air:1}[a]??9)-({sea:0,air:1}[b]??9)||a.localeCompare(b));
    const availableCurrencies=query("SELECT code FROM currencies WHERE status='active' ORDER BY sort_order,code").rows
      .map(c=>normalize(c.code)).filter(validCurrency);
    res.json({
      ci_currency:ci.currency,
      fees,
      batch_totals_rmb,
      batch_totals_display,
      transport_modes:transportModes,
      total_freight_currency:'RMB',
      total_freight_rmb:totalFreightMinor==null?null:totalFreightMinor/100,
      total_freight_errors:batchTotals.flatMap(b=>b.errors||[]),
      currency_options:[...new Set(availableCurrencies)]
    });
  }));
  // CI list RMB freight = sum of distinct batch freight plus actual shared bill ONCE.
  // Unknown FX is shown as pending, never added as if it were RMB.
  app.get('/api/ci-freight-summaries',requireApiPermission('ci_view'),requireCIAmountView,asyncHandler(async (req,res)=>{
    const ids=String(req.query.ids||'').split(',').filter(Boolean);
    if(!ids.length||ids.length>200||ids.some(x=>!/^[a-zA-Z0-9_-]{1,100}$/.test(x)))
      return res.status(400).json({error:'请提供1至200个CI ID'});
    const load=aq=>readFreightSummaryContext(aq,ids);
    const isPg=(process.env.DB_DRIVER||'sqlite').toLowerCase()==='pg';
    const {ciRows,batchesByCI,reads}=isPg?await require('./pg-async').withAsyncPoolClient(load):await load(async(sql,params)=>query(sql,params).rows);
    const result={};
    for(const ci of ciRows) {
      const own=batchesByCI.get(ci.id)||[];
      const fees=sharedFeesForCost(ci,'RMB',false,reads);
      const hasBatch=own.length>0||fees.length>0;
      let totalMinor=0,referenceMinor=0,errors=[],referenceErrors=[],displayPending=false;
      const displayMinorByCurrency={},batch_totals_display={};
      const addDisplay=(target,currency,amountMinor)=>{
        const cur=normalize(currency||'');
        if(!validCurrency(cur)||!Number.isFinite(Number(amountMinor)))return;
        target[cur]=(target[cur]||0)+Number(amountMinor);
      };
      own.forEach(b=>{
        const strict=ownFreightInRmb(b,reads);
        if(strict.error){errors.push(b.id+': '+strict.error);}
        else{totalMinor+=Number(strict.amount_minor);referenceMinor+=Number(strict.amount_minor);}
        const shown=ownFreightDisplay(b,reads);
        if(shown.status==='pending_fx'){displayPending=true;}
        else addDisplay(displayMinorByCurrency,shown.currency,shown.amount_minor);
        batch_totals_display[b.id]={amounts_by_currency:{}};
        if(shown.status==='pending_fx')batch_totals_display[b.id].pending_fx=true;
        else addDisplay(batch_totals_display[b.id].amounts_by_currency,shown.currency,shown.amount_minor);
      });
      const {splitConvertedMinor}=require('./shared-logistics-fee-core');
      fees.forEach(f=>{
        const converted=f.conversion;
        if(!converted.error){
          const value=Number(converted.amount_minor);
          totalMinor+=value;referenceMinor+=value;
          const parts=splitConvertedMinor(value,f.allocations);
          parts.forEach(part=>{
            const b=batch_totals_display[part.batch_id]||(batch_totals_display[part.batch_id]={amounts_by_currency:{}});
            addDisplay(b.amounts_by_currency,'RMB',part.amount_minor);
          });
          addDisplay(displayMinorByCurrency,'RMB',value);
          return;
        }
        errors.push(f.bill_no+': '+converted.error);
        if(f.payment_status!=='paid'){
          addDisplay(displayMinorByCurrency,f.currency,f.amount_minor);
          for(const part of splitConvertedMinor(Number(f.amount_minor),f.allocations)){
            const b=batch_totals_display[part.batch_id]||(batch_totals_display[part.batch_id]={amounts_by_currency:{}});
            addDisplay(b.amounts_by_currency,f.currency,part.amount_minor);
          }
        }else displayPending=true;
        if(f.reference_conversion&&!f.reference_conversion.error)
          referenceMinor+=Number(f.reference_conversion.amount_minor);
        else referenceErrors.push(f.bill_no+': '+(f.reference_conversion?.error||'无可用参考汇率'));
      });
      const goods=Number(ci.goods_amount)||0;
      const currencies=Object.keys(displayMinorByCurrency);
      const displayTotals={};
      currencies.forEach(cur=>{displayTotals[cur]=displayMinorByCurrency[cur]/100;});
      Object.keys(batch_totals_display).forEach(id=>{
        const item=batch_totals_display[id],totals=item.amounts_by_currency||{};
        item.display_totals={};
        Object.keys(totals).forEach(cur=>{item.display_totals[cur]=totals[cur]/100;});
      });
      const onlyRmb=currencies.length===1&&currencies[0]==='RMB';
      result[ci.id]={currency:'RMB',has_shared:fees.length>0,has_batch:hasBatch,
        total_rmb:errors.length?null:totalMinor/100,
        freight_ratio:errors.length||!onlyRmb||normalize(ci.currency)!=='RMB'||goods<=0?null:Number((totalMinor/100/goods*100).toFixed(2)),
        reference_total_rmb:errors.length&&!referenceErrors.length?referenceMinor/100:null,
        reference_freight_ratio:errors.length&&!referenceErrors.length&&normalize(ci.currency)==='RMB'&&goods>0?
          Number((referenceMinor/100/goods*100).toFixed(2)):null,
        reference_only:errors.length>0&&!referenceErrors.length,
        display_totals:displayTotals,display_pending_fx:displayPending,
        batch_totals_display,
        errors:errors};
    }
    res.json(result);
  }));

  app.post('/api/commercial-invoices/:id/shared-logistics-fees',requireApiPermission('ci_edit'),requireApiPermission('payment_create'),requireCIAmountView,asyncHandler(async(req,res)=>{
    try{
      const ci=queryOne('SELECT * FROM commercial_invoices WHERE id=?',[req.params.id]);
      if(!ci)return res.status(404).json({error:'CI不存在'});
      if(ci.cost_confirmed||ci.cost_allocated||ci.wac_confirmed)return res.status(409).json({error:'CI成本已确认/分摊或WAC已确认，禁止新增费用'});
      const d=req.body||{},ids=Array.isArray(d.batch_ids)?d.batch_ids.map(String):[];
      const single=d.scope==='single_delivery';
      if(single&&(!d.request_key||ids.length!==1))return res.status(400).json({error:'单票派送费需要唯一请求号及一个批次'});
      if((!single&&ids.length<2)||ids.length>50||new Set(ids).size!==ids.length)return res.status(400).json({error:'请选择2到50个不同批次'});
      const batches=batchesForCI(ci.id,ids);
      if(batches.length!==ids.length)return res.status(400).json({error:'存在不属于该CI的物流批次'});
      // Use only batch master data as the payment payee; ignore untrusted client payee.
      const payee=resolveSharedFeeForwarder(batches,single);
      if(single&&String(d.confirm_payee||'').trim()!==payee)return res.status(409).json({error:'请重新核对本批次货代'});
      const key=String(d.request_key||'').trim();
      if(key&&!/^[a-zA-Z0-9-]{12,80}$/.test(key))return res.status(400).json({error:'请求标识无效'});
      // bill_no remains internal for audit/UNIQUE( ci_id, bill_no ); no longer collected in UI.
      // Legacy API clients may still supply a bill_no, but cannot set the payee.
      const id=genId('shfee');
      const billNo=key?'SHF-'+key:(String(d.bill_no||'').trim()||'SHF-'+id);
      if(billNo.length>120)return res.status(400).json({error:'内部业务标识过长'});
      const confirmed=queryOne('SELECT logistics_batch_id FROM wac_history WHERE logistics_batch_id IN ('+ids.map(()=>'?').join(',')+') LIMIT 1',ids);
      if(confirmed)return res.status(409).json({error:'参与的批次已有WAC确认记录，禁止追加入库成本；请使用正式成本调整流程'});
      const calc=single?require('./shared-logistics-fee-core').singleDelivery(d,batches[0]):allocateSharedFee(d,batches),cur=normalize(calc.currency);
      const activeCurrency=queryOne("SELECT code FROM currencies WHERE code=? AND status='active' LIMIT 1",[cur]);
      if(!activeCurrency)return res.status(400).json({error:'费用币种 '+cur+' 未在系统中启用，请先到币种设置启用'});
      const prior=queryOne('SELECT id FROM shared_logistics_fees WHERE ci_id=? AND bill_no=?',[ci.id,billNo]);
      if(prior)return res.status(409).json({error:key?'这笔合并派送费已创建，请到付款申请列表核对':'货代账单号重复',shared_fee_id:prior.id});
      const payId=genId('pay'),payNo='PAY-SHF-'+Date.now().toString(36)+'-'+payId.slice(-8);
      const value=calc.amount_minor/100,country=sourceExpenseCountry(ci.country,'CI '+ci.ci_no);
      transaction(()=>{
        run('INSERT INTO shared_logistics_fees (id,ci_id,ci_no,bill_no,fee_type,payee_name,currency,amount_minor,payment_request_id,remark) VALUES (?,?,?,?,?,?,?,?,?,?)',[id,ci.id,ci.ci_no,billNo,'delivery',payee,cur,calc.amount_minor,payId,String(d.remark||'')]);
        calc.allocations.forEach(a=>run('INSERT INTO shared_logistics_fee_batches (fee_id,batch_id,mode,basis,basis_value,amount_minor) VALUES (?,?,?,?,?,?)',[id,a.batch_id,a.mode,a.basis,a.weight,a.amount_minor]));
        const payableId=genId('payitem'),payableNo='PAY-ITEM-SHF-'+payableId;
        // PAY-CORE canonical payable ledger: one invoice means ONE payable_items fact.
        // One payment_request_items row reserves it, so approval, rejection, partial/full
        // payment and reconciled allocations follow the existing PAY-CORE lifecycle.
        run('INSERT INTO payable_items (id,fee_no,source_type,source_id,source_no,source_ci_id,fee_type,category_code,subcategory_code,payee_type,payee_key,payee_name_snapshot,payer_entity_key,payer_name_snapshot,currency,payable_amount_minor,is_active,lifecycle_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [payableId,payableNo,'shared_logistics',id,billNo,ci.id,'delivery','warehouse_arrival','delivery','service_provider','service_provider:'+payee,payee,'self','',cur,calc.amount_minor,1,'reserved']);
        run('INSERT INTO payment_requests (id,request_no,payment_category,payment_subcategory,source_type,source_id,source_no,payee_type,payee_key,payee_name_snapshot,supplier_name,payable_amount,paid_amount,unpaid_amount,currency,payment_status,approval_status,remark,has_deduction,deduction_amount,actual_pay_amount,related_ci_id,related_ci_no,related_po_no,include_in_landing_cost,expense_country) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [payId,payNo,'warehouse_arrival','delivery','shared_logistics',id,billNo,'service_provider','service_provider:'+payee,payee,payee,value,0,value,cur,'pending_approval','pending',(single?'单票派送 ':'合并派送 ')+billNo+' '+String(d.remark||''),0,0,value,ci.id,ci.ci_no,ci.related_po_no||'',1,country]);
        run('INSERT INTO payment_request_items (id,payment_request_id,payable_item_id,requested_amount_minor) VALUES (?,?,?,?)',
          [genId('pri'),payId,payableId,calc.amount_minor]);
      });
      let approval={auto_submitted:true};
      try{
        const pr=queryOne('SELECT * FROM payment_requests WHERE id=?',[payId]);
        const result=await createApprovalInstance(payId,pr,req);
        approval.approval_id=result.approvalId;
      }catch(e){approval={auto_submitted:false,approval_error:e.message};}
      res.json({id,payment_request_id:payId,payment_request_no:payNo,currency:cur,amount:value,allocations:calc.allocations,...approval});
    }catch(e){
      if(/UNIQUE|unique constraint/i.test(String(e.message||'')))return res.status(409).json({error:'合并派送费申请已存在或付款关联重复，请核对付款申请'});
      return res.status(e.status||400).json({error:e.message||'创建合并费用失败'});
    }
  }));
}
function sharedWacParts(batchId,targetCurrency){
  const {splitConvertedMinor}=require('./shared-logistics-fee-core');
  const rows=query('SELECT sf.* FROM shared_logistics_fees sf JOIN shared_logistics_fee_batches sb ON sb.fee_id=sf.id WHERE sb.batch_id=?',[batchId]).rows;
  const out=[],errors=[];
  rows.forEach(fee=>{
    const conversion=settledConversion(fee.payment_request_id,Number(fee.amount_minor),fee.currency,targetCurrency,true);
    if(conversion.error){errors.push({code:'SHARED_FREIGHT_FX_OR_PAYMENT_MISSING',message:'合并账单 '+fee.bill_no+': '+conversion.error});return;}
    const allocations=query('SELECT * FROM shared_logistics_fee_batches WHERE fee_id=?',[fee.id]).rows;
    const batches=splitConvertedMinor(Number(conversion.amount_minor),allocations);
    const part=batches.find(p=>String(p.batch_id)===String(batchId));
    if(!part){errors.push({code:'SHARED_FREIGHT_BATCH_LINK_MISSING',message:'合并账单 '+fee.bill_no+' 缺少关联批次'});return;}
    const lastPaidDate=(conversion.payment_events||[]).reduce((m,event)=>String(event.paid_date||'')>m?String(event.paid_date||''):m,'');
    out.push({fee_id:fee.id,bill_no:fee.bill_no,amount_minor:part.amount_minor,basis:part.basis,basis_value:part.basis_value,last_paid_date:lastPaidDate,payment_events:conversion.payment_events||[]});
  });
  return {parts:out,errors};
}

module.exports={readFreightSummaryContext,installSharedLogisticsFeeRoutes,sharedFeesForCost,settledConversion,exactRate,loadForCI,batchesForCI,sharedWacParts};
