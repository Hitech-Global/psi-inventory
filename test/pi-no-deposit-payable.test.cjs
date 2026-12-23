'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('fs');
const vm=require('vm');
const path=require('path');
const src=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
const helper=src.slice(src.indexOf('const PI_NO_DEPOSIT_CANCEL_REASON ='),src.indexOf('/**\n * 物流保存后自动同步财务应付费用事实'));
function harness(existing, linked=false, direct=false) {
 const actions=[];
 const ctx={queryOne:(sql)=>sql.includes('FROM payment_request_items')?(linked?{id:'link'}:null):sql.includes('FROM payment_requests')?(direct?{id:'request'}:null):existing,
 cancelPayableItem:(...args)=>(actions.push(['cancel',...args]),true),
 syncPayableItemAmount:(...args)=>actions.push(['sync',...args]),
 createPayableItemFromSource:args=>actions.push(['create',args]),
 run:(...args)=>(actions.push(['run',...args]),{changes:1})};
 vm.runInNewContext(helper,ctx);
 return {actions,reconcile:ctx.reconcilePiDepositPayable};
}
const base={id:'pi-1',pi_no:'PI1',currency:'RMB',pi_date:'2026-12-23',supplier_name:'Supplier',need_deposit:1,payable_deposit:100};
const zero={...base,need_deposit:0,payable_deposit:0};
test('turning off deposit cancels only active payable, preserves amount history',()=>{
 const h=harness({id:'dep',lifecycle_status:'active'});h.reconcile(zero,base,'user');assert.equal(h.actions[0][0],'cancel');assert.equal(h.actions[0][1],'dep');
});
test('no deposit with no payable is a no-op',()=>{const h=harness(null);h.reconcile(zero,zero,'user');assert.equal(h.actions.length,0)});
test('reserved and paid deposits cannot be cancelled',()=>{for(const state of ['reserved','paid','partially_paid']){const h=harness({id:'dep',lifecycle_status:state});assert.throws(()=>h.reconcile(zero,base,'user'));assert.equal(h.actions.length,0)}});
test('active row with payment request link is not cancelled',()=>{const h=harness({id:'dep',lifecycle_status:'active'},true);assert.throws(()=>h.reconcile(zero,base,'user'));assert.equal(h.actions.length,0)});
test('valid deposit edits still sync existing active item',()=>{const h=harness({id:'dep',lifecycle_status:'active'});h.reconcile(base,base,'user');assert.deepEqual(h.actions[0],['sync','pi','pi-1','deposit',100])});
test('explicitly switching from no deposit to required creates a payable if absent',()=>{const h=harness(null);h.reconcile(base,zero,'user');assert.equal(h.actions[0][0],'create');assert.equal(h.actions[0][1].payableAmount,100)});
test('re-enable only automatically cancelled obligation without payment history',()=>{const h=harness({id:'dep',lifecycle_status:'cancelled',cancel_reason:'PI无需定金，自动取消原定金应付'});h.reconcile(base,zero,'user');assert.equal(h.actions[0][0],'run');const h2=harness({id:'dep',lifecycle_status:'cancelled',cancel_reason:'手工取消'});h2.reconcile(base,zero,'user');assert.equal(h2.actions.length,0)});
test('PI edit reconciliation is within transaction after header update, import keeps existing deposit terms',()=>{const route=src.slice(src.indexOf("app.put('/api/proforma-invoices/:id'"),src.indexOf("app.post('/api/proforma-invoices/:id/attachment'"));assert.ok(route.indexOf('reconcilePiDepositPayable({')>route.indexOf('UPDATE proforma_invoices SET'));assert.match(src,/needDeposit = Number\(exist.need_deposit\) \? 1 : 0/);const pg=fs.readFileSync(path.join(__dirname,'..','wave2b-pi-batch-import-pg.js'),'utf8');assert.match(pg,/effectiveNeedDeposit = vr.existing_pi_id \? Number\(vr.pi_need_deposit\)/);assert.match(pg,/deposit_ratio: effectiveDepositRatio/);});
