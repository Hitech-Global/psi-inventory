'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
const i18n = fs.readFileSync(path.join(__dirname,'..','i18n.js'),'utf8');
function slice(start,end) {
  const a=app.indexOf(start), b=app.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return app.slice(a,b);
}
const countrySource=slice('function countryLabel(','// ==================== CI 入库状态展示层派生');
const listSource=slice('async function renderInbound()','function wacCalcFmtMoney');
const previewSource=slice('async function wacConfirm(batchId)','function renderWacNotificationHistory');
const row={id:'lb1',batch_no:'LOG-1',ci_no:'CI-1',target_country:'印度尼西亚',target_warehouse:'Bekasi',brand:'Netac',actual_arrival_date:'2026-12-01',pl_total_qty:10,goods_amount:500,ci_currency:'IDR',wac_status:'pending'};
const confirmed={...row,id:'lb2',batch_no:'LOG-2',wac_status:'confirmed'};
const excluded={...row,id:'lb3',batch_no:'LOG-3',has_wac_history:0,exclusion_reason:'saved reason'};
const meta={batch_no:'LOG-2',ci_no:'CI-1',local_currency:'IDR',ci_currency:'RMB',transport_basis:'kg',already_confirmed:true};
const item={sku_code:'SKU-1',batch_qty:10,gross_weight:2,old_qty:5,original_avg_cost:100,original_inventory_value:500,new_wac:80,weighted_purchase_unit_price:2,product_cost_local:500,unit_landing_cost:70,total_landing_cost_local:700};
async function run(lang){
  const boxes={};
  const title={};let modalBody=null,modalOpen=false;
  const overlay={classList:{contains:k=>k==='show'&&modalOpen}};
  const document={documentElement:{},querySelectorAll:()=>[],querySelector:q=>q==='#modal-content>.modal-body'?modalBody:title,getElementById:id=>id==='modal-overlay'?overlay:boxes[id]||(boxes[id]={value:'',querySelector:()=>null})};
  const window={};
  vm.runInNewContext(i18n,{window,document,localStorage:{getItem:()=>null}});
  window.I18N.lang=lang;
  let modal='', costs=[], notices=[], requests=[];
  const api=async (url,method,body)=>{
    requests.push([url,method||'GET',body||null]);
    if(url.endsWith('/pending-batches'))return [row];
    if(url.endsWith('/confirmed-batches'))return [confirmed];
    if(url.endsWith('/excluded-batches'))return [excluded];
    if(url.endsWith('/exclude'))return {excluded_count:1};
    if(url.includes('/preview/'))return {meta,items:[item],blockers:[],warnings:[]};
    return {};
  };
  const ctx={window,document,currentPage:'inbound',t:window.t,getLang:window.getLang,esc:v=>String(v??''),api,
    b64EncodeUnicode:String,b64DecodeUnicode:String,fmtDate:v=>String(v||'—'),fmtMoney:(v,c)=>String(v||0)+' '+(c||''),
    openModal:(...args)=>{if(modalBody)modalBody.isConnected=false;modal=args.join(' ');modalBody={isConnected:true};modalOpen=true;},closeModal:()=>{modalOpen=false;},showToast:(...args)=>notices.push(args),
    wacCalcFmtMoney:v=>String(v),wacCalcHover:v=>{costs.push(v);return v;},wacCalcBuildTips:()=>({}),
    wacValidateInputs:()=>{},renderWacNotificationHistory:()=>'',userChecklist:()=>''};
  vm.createContext(ctx);
  vm.runInContext(countrySource+listSource+previewSource,ctx);
  await ctx.loadWacBatches();
  assert.match(boxes['wac-filter-country'].innerHTML,/value="印度尼西亚"/);
  if(lang!=='zh')assert.match(boxes['wac-filter-country'].innerHTML,/>Indonesia<\/option>/);
  boxes['wac-filter-country'].value='印度尼西亚';
  assert.equal(ctx.getFilteredWacBatchRows().length,2);
  boxes['wac-filter-brand'].value='wrong brand';
  assert.equal(ctx.getFilteredWacBatchRows().length,0);
  boxes['wac-filter-brand'].value='';
  ctx.toggleWacBatchSelectAll(true);
  assert.deepEqual(Array.from(window._wacSelectedBatchIds),['lb1']);
  if(lang!=='zh')assert.doesNotMatch(boxes['wac-table'].innerHTML,/[\u4e00-\u9fff]/);
  ctx.openWacBatchExcludeConfirm(['lb1','lb2']);
  assert.match(modal,/历史批次已人工核算，无需再次计算/,'preserve saved default reason');
  assert.deepEqual(Array.from(window._wacExcludePendingIds),['lb1']);
  await ctx.submitWacBatchExclusion();
  ctx.showExcludedWacBatches();
  ctx.openWacBatchRestoreConfirm('lb3');
  if(lang!=='zh')assert.doesNotMatch(modal,/[\u4e00-\u9fff]/);
  await ctx.submitWacBatchRestore();
  await ctx.wacConfirm('lb2');
  assert.match(modal,/80/);
  assert.match(modal,/-20\.00%/);
  assert.match(modal,new RegExp(window.t('wac.detail.new_wac','新加权平均成本')));
  assert.ok(!notices.some(x=>x[1]==='danger'),JSON.stringify(notices));
  const writes=requests.filter(x=>x[1]==='POST');
  assert.equal(JSON.stringify(writes),JSON.stringify([
    ['/api/wac/batches/exclude','POST',{batch_ids:['lb1'],reason:'历史批次已人工核算，无需再次计算'}],
    ['/api/wac/batches/lb3/restore-exclusion','POST',{}]
  ]));
  return JSON.stringify({costs,writes});
}

async function runRemaining(lang){
  const window={},boxes={};
  const document={documentElement:{},querySelectorAll:()=>[{checked:true,value:'u2'}],getElementById:id=>boxes[id]||(boxes[id]={value:'',style:{}}),querySelector:()=>({})};
  vm.runInNewContext(i18n,{window,document,localStorage:{getItem:()=>null}});
  window.I18N.lang=lang;
  const requests=[],notices=[];
  let modal='';
  const logs=[{recipient_name:'User 1',recipient_user_id:'u1',status:'failed',part_no:1,part_count:2,attempt_count:1}];
  const api=async(url,method,body)=>{
    requests.push([url,method||'GET',body||null]);
    if(url.endsWith('/cc-candidates'))return [{id:'u1'},{id:'u2'}];
    if(url.endsWith('/retry'))return {retried_count:1};
    if(url.endsWith('/cc'))return {added_recipient_count:1,notification_count:2};
    return {logs};
  };
  const ctx={window,document,t:window.t,getLang:window.getLang,esc:v=>String(v??''),fmtDate:String,api,
    openModal:(...args)=>{modal=args.join(' ');},closeModal:()=>{},showToast:(...args)=>notices.push(args),
    userChecklist:(users)=>{assert.equal(JSON.stringify(users),JSON.stringify([{id:'u2'}]));return 'User 2';},
    b64EncodeUnicode:String,wacConfirm:async()=>{}};
  vm.createContext(ctx);
  vm.runInContext(slice('function wacCalcFmtMoney','function clearWacCalcHideTimer')+
    slice('function renderWacNotificationHistory(data,batchId)','// 读取某行 old_qty 输入')+
    slice('function renderWacZhisuDerivedPanel()','function applyWacZhisuOriginalStock'),ctx);
  const tips=ctx.wacCalcBuildTips({...item,current_wac:100,ci_goods_amount:20,ci_shipped_qty:10,product_fx_rate:25,freight_cost_local:100,customs_cost_local:50,inspection_cost_local:25,other_cost_local:25},meta,5,100,500,80);
  assert.ok(tips.fobOriginal.includes(window.t('wac.calc.formula_fob_original','CI商品金额 ÷ CI发货数量')));
  if(lang!=='zh')assert.doesNotMatch(JSON.stringify(tips),/[\u4e00-\u9fff]/);
  const numbers=Object.values(tips).map(html=>Array.from((html||'').matchAll(/<td>([\d,.]+)<\/td>/g),m=>m[1]));
  window._wacPreview={items:[{...item,current_wac:100}],meta,warnings:[]};
  ctx.recalcWacRow(0);
  assert.equal(boxes['wac-new-0'].innerHTML,window.t('wac.detail.await_input','待填写'));
  boxes['wac-old-0'].value='5';
  ctx.recalcWacRow(0);
  assert.match(boxes['wac-new-0'].innerHTML,/>80\.00<\/span>/);
  assert.equal(boxes['wac-change-0'].textContent,'-20.00%');
  window._wacZhisuContext={result:{countryMismatch:true,sourceWarehouses:['TH'],expectedSourceWarehouse:'MY',missingSnapshotSkus:['SKU-1']}};
  ctx.renderWacZhisuDerivedPanel();
  const panel=boxes['wac-zhisu-derived-panel'].innerHTML;
  assert.ok(panel.includes('SKU-1')&&panel.includes('TH')&&panel.includes('MY'));
  if(lang!=='zh')assert.doesNotMatch(panel,/[\u4e00-\u9fff]/);
  const history=ctx.renderWacNotificationHistory({logs},'lb2');
  assert.ok(history.includes(window.t('wac.notify.failed','发送失败')));
  assert.ok(history.includes(window.t('wac.notify.retry_count','重试失败通知 ({count})',{count:1})));
  if(lang!=='zh')assert.doesNotMatch(history,/[\u4e00-\u9fff]/);
  await ctx.openWacCcModal('lb2');
  if(lang!=='zh')assert.doesNotMatch(modal,/[\u4e00-\u9fff]/);
  await ctx.retryWacNotifications('lb2');
  await ctx.submitWacCc('lb2');
  const writes=requests.filter(r=>r[1]==='POST');
  assert.equal(JSON.stringify(writes),JSON.stringify([
    ['/api/wac/notifications/lb2/retry','POST',{}],
    ['/api/wac/notifications/lb2/cc','POST',{cc_user_ids:['u2']}]
  ]));
  assert.ok(!notices.some(n=>n[1]==='danger'));
  if(lang!=='zh')assert.doesNotMatch(JSON.stringify(notices),/[\u4e00-\u9fff]/);
  return JSON.stringify({numbers,writes,change:boxes['wac-change-0'].textContent});
}

(async()=>{
  const remaining=[];
  for(const lang of ['zh','en','id'])remaining.push(await runRemaining(lang));
  assert.equal(new Set(remaining).size,1,'WAC tooltip numeric values and notification payloads must not change with locale');
  const results=[];
  for(const lang of ['zh','en','id'])results.push(await run(lang));
  assert.equal(new Set(results).size,1,'language must not affect cost values or submitted API payloads');
  console.log('WAC confirmation i18n: three locales, filtering, selection, costs and API payloads passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
