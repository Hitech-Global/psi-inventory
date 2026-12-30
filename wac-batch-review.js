'use strict';
// Read-only presentation of settled costs. Never write these projections into the batch.
module.exports=function batchReview(batch,currency,query,shared,allocate){
  const fees=query(`SELECT f.id,f.currency,s.amount_minor,r.request_no,r.approval_status,r.payment_status,
    (SELECT COUNT(*) FROM shared_logistics_fee_batches a WHERE a.fee_id=f.id) AS batches
    FROM shared_logistics_fee_batches s JOIN shared_logistics_fees f ON f.id=s.fee_id
    LEFT JOIN payment_requests r ON r.id=f.payment_request_id
    WHERE s.batch_id=? AND f.ci_id=? ORDER BY f.id`,[batch.id,batch.related_ci_id]).rows;
  const own=query(`SELECT DISTINCT r.id,r.request_no,r.payment_status,r.approval_status
    FROM ci_cost_items i JOIN payment_requests r ON r.id=i.payment_request_id
    WHERE i.logistics_batch_id=? AND i.ci_id=? AND i.include_in_landing_cost=1
    AND i.cost_category='warehouse_arrival' AND i.cost_subcategory='freight'`,[batch.id,batch.related_ci_id]).rows;
  const logs=own.length?query(`SELECT amount,original_currency,local_currency,local_amount,local_rate,local_rate_date,paid_date
    FROM payment_settlement_logs WHERE payment_request_id IN (${own.map(()=>'?').join(',')})
    AND status='applied' AND event_type='payment' AND COALESCE(reversed_at,'')='' ORDER BY paid_date,id`,own.map(x=>x.id)).rows:[];
  const total=Number(batch.total_freight),sum=(a,key)=>a.reduce((s,x)=>s+Number(x[key]),0);
  const norm=s=>s==='CNY'?'RMB':s;
  const paid=logs.length>0&&own.every(r=>r.payment_status==='paid'&&r.approval_status==='approved')&&
    logs.every(l=>norm(l.local_currency)===norm(currency)&&norm(l.original_currency)===norm(batch.freight_currency)&&l.local_amount>0&&l.local_rate>0)&&
    Math.abs(sum(logs,'amount')-total)<0.01;
  const local=paid?sum(logs,'local_amount'):total===0?0:null;
  const parts=fees.length&&currency?shared(batch.id,currency):{parts:[],errors:[]};
  const weights=query(`SELECT i.sku_code,SUM(i.cbm) AS cbm,SUM(i.gross_weight) AS kg
    FROM packing_list_items i JOIN packing_lists p ON p.id=i.pl_id WHERE p.logistics_batch_id=? GROUP BY i.sku_code ORDER BY i.sku_code`,[batch.id]).rows;
  const estimates=new Map();
  let valid=!parts.errors.length&&fees.length===parts.parts.length;
  for(const f of fees){
    const part=parts.parts.find(p=>p.fee_id===f.id);
    if(!part){valid=false;continue}
    f.local=part.amount_minor/100;f.events=part.payment_events;f.basis=part.basis;
    const key=batch.transport_mode==='sea'?'cbm':batch.transport_mode==='air'?'kg':'';
    if(!key||part.basis!==key||Math.abs(sum(weights,key)-Number(part.basis_value))>Math.max(1e-6,Number(part.basis_value)*1e-7)){valid=false;continue}
    const map=new Map(weights.map(r=>[r.sku_code,Number(r[key])]));
    const split=allocate([...map.keys()],map,f.local);
    if(!split){valid=false;continue}
    for(const [sku,n] of split)estimates.set(sku,(estimates.get(sku)||0)+n);
  }
  const settled=currency&&local!=null&&fees.every(f=>f.local!=null)?local+sum(fees,'local'):null;
  return {currency,fees,own,logs,local,settled,valid,estimate:valid?Object.fromEntries(estimates):null};
};
