'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
process.env.DB_DRIVER='sqlite';process.env.DB_PATH=':memory:';
const {readFreightSummaryContext,settledConversion}=require('../shared-logistics-fee-server');
test('CI list batches related reads and uses same locked and reference conversions',async()=>{
 const calls=[];
 const ids=Array.from({length:50},(_,i)=>'ci'+i);
 const aq=async(sql,params)=>{
  calls.push(sql);
  if(sql.includes('FROM commercial_invoices'))return ids.map(id=>({id}));
  if(sql.includes('FROM logistics_batches'))return ids.map(id=>({id:'b'+id,related_ci_id:id,total_freight:100,freight_currency:'IDR'}));
  if(sql.includes('FROM shared_logistics_fees'))return ids.map(id=>({id:'f'+id,ci_id:id,payment_request_id:'pr',currency:'IDR',amount_minor:10000}));
  if(sql.includes('FROM shared_logistics_fee_batches'))return ids.map(id=>({fee_id:'f'+id,batch_id:'b'+id}));
  if(sql.includes('FROM ci_cost_items'))return ids.map(id=>({logistics_batch_id:'b'+id,payable_item_id:'payable'}));
  if(sql.includes('FROM payment_request_items'))return [{payable_item_id:'payable',id:'pr'}];
  if(sql.includes('FROM payment_requests'))return [{id:'pr',approval_status:'approved',payment_status:'paid'}];
  if(sql.includes('FROM payment_settlement_logs'))return [{payment_request_id:'pr',amount:100,original_currency:'IDR',local_currency:'IDR',local_amount:100,local_rate:1,local_rate_date:'2026-01-01',paid_date:'2026-01-01',rmb_rate:0.01,rmb_rate_date:'2026-01-01',rmb_amount:1}];
  if(sql.includes('FROM exchange_rates'))return [{from_currency:'IDR',to_currency:'RMB',rate_date:'2026-01-01',rate:0.02,id:'new',auto_quote:0},{from_currency:'IDR',to_currency:'RMB',rate_date:'2026-01-01',rate:0.03,id:'old',auto_quote:0}];
  throw Error(sql);
 };
 const {ciRows,batchesByCI,reads}=await readFreightSummaryContext(aq,ids);
 assert.equal(calls.length,9);assert.equal(ciRows.length,50);
 for(const id of ids){assert.equal(batchesByCI.get(id).length,1);assert.equal(reads.fees(id)[0].allocations[0].batch_id,'b'+id);assert.equal(reads.linkedPayment(reads.costItem('b'+id).payable_item_id).id,'pr');}
 assert.equal(settledConversion('pr',10000,'IDR','RMB',false,false,reads).amount_minor,100);
 assert.equal(settledConversion('pr',10000,'IDR','RMB',true,true,reads).amount_minor,200);
 assert.equal(settledConversion('missing',10000,'IDR','RMB',false,false,reads).error,'付款申请未审批通过、已撤销或已冲销，禁止确认成本');
 assert.equal(calls.length,9);
});
test('empty relations avoid unnecessary queries',async()=>{
 let count=0;const result=await readFreightSummaryContext(async()=>{count++;return [];},['ci']);
 assert.equal(count,3);assert.equal(result.ciRows.length,0);
});
