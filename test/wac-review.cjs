'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const review=require('../wac-batch-review');
const src=fs.readFileSync('assets/ci-wac-integration.js','utf8');
const calculator=fs.readFileSync('wac-calculator.js','utf8');
const allocate=vm.runInNewContext(calculator.slice(calculator.indexOf('function allocateByWeight('),calculator.indexOf('function buildWacAllocationTrace('))+';allocateByWeight');
const items=[['A',8.4280878,1860],['B',.2357784,40],['C',5.508594,1400],['D',4.0082328,680]].map(([sku_code,cbm,total_qty])=>({sku_code,cbm,total_qty}));
const batch={id:'b',batch_no:'demo',transport_mode:'sea',clearance_type:'non_formal',brand:'Test',target_country:'ID',total_freight:39098.80,international_freight:39098.80,freight_currency:'RMB'};
const paid={approval_status:'approved',payment_status:'paid'};
const part={fee_id:'x',amount_minor:175000000,basis:'cbm',basis_value:18.180693};
function build(parts){
  const data=[[{id:'x',batches:1,amount_minor:175000000,currency:'IDR',...paid}],[{id:'a',...paid}],[{amount:39098.8,original_currency:'RMB',local_currency:'IDR',local_amount:107832661.64,local_rate:2757.953227}],items];
  return review(batch,'IDR',sql=>{assert.match(sql,/^SELECT/);return {rows:data.shift()}},()=>({parts,errors:[]}),allocate);
}
const report=build([part]);assert.equal(report.settled,109582661.64);
assert.equal(Object.values(report.estimate).reduce((a,b)=>a+b,0).toFixed(2),'1750000.00');
assert.equal(build([]).settled,null);
assert.equal(build([{...part,basis_value:15}]).estimate,null);
const context={global:{getLang:()=> 'zh'}};
const render=vm.runInNewContext(src.slice(src.indexOf('  function esc('),src.indexOf('  function wireReview('))+';renderLogisticsDetail',context);
batch.wac_review=report;
const out=render(batch,{items},null);
assert(out.includes('109,582,661.64')&&out.includes('独立派送费')&&out.includes('非正清'));
assert(!out.includes('RMB 0.00'));
for(const lang of ['en','id']){
 context.global.getLang=()=>lang;
 const m={local_currency:'IDR',already_confirmed:true,freight_local_amount:report.settled};
 context.global._wacPreview={meta:m,items:items.map(x=>({...x,batch_qty:x.total_qty,new_wac:105,original_avg_cost:100}))};
 const html=render(batch,{items},m);assert(html.includes('5.00%'));assert(html.includes(lang==='en'?'Delivery fee':'Biaya pengiriman'));
}
console.log('settlement, reconciliation, multilingual rendering and WAC snapshot passed');
