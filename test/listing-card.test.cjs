'use strict';
const assert=require('node:assert/strict'),card=require('../listing-card');
const labels={country:()=> 'Indonesia',logistics:(_,x)=>x,listing:(_,x)=>x};
process.env.APP_BASE_URL='https://example.org';
const ctx={id:'ship1',brand:'Example',country:'ID',stage:'awaiting_delivery',plan_date:'2026-12-30',batch_total_quantity:1740,listing_status:'pending_plan',contacts:[{feishu_open_id:'ou_123'}],products:Array.from({length:26},(_,i)=>({sku:'SKU'+i,fresh:i===0?1:0,qty:50})),related_ci:'SECRET-CI',total_weight:12345,freight:'SECRET-COST'};
function render(change){return JSON.stringify(card('batch',ctx,'en','manual',change,labels))}
const normal=render();
for(const v of ['26 SKU','SKU0','NEW','1,740','+21 more','listingBatch=ship1','<at id=ou_123>'])assert(normal.includes(v),v);
for(const v of ['SECRET','SKU5','12345'])assert(!normal.includes(v));
const delta=render({statusType:'logistics',oldStatus:'customs_clearing',newStatus:'awaiting_delivery',previousEta:'2026-12-27'});
assert.equal(delta.match(/awaiting.*?delivery/g).length,1);
assert(delta.includes('+3 days')&&!delta.includes('SKU0'));
ctx.listing_status='listed';assert(render().includes('No further action'));
const {singleDelivery}=require('../shared-logistics-fee-core');
const batch={id:'batch',transport_mode:'sea',cbm:4};
assert.equal(singleDelivery({currency:'IDR',amount:'123.45'},batch).allocations[0].amount_minor,12345);
assert.throws(()=>singleDelivery({currency:'IDR',amount:'0'},batch));
console.log('Listing and single fee tests passed');
