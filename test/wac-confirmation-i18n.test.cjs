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
  const title={};
  const document={documentElement:{},querySelectorAll:()=>[],querySelector:()=>title,getElementById:id=>boxes[id]||(boxes[id]={value:''})};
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
  const ctx={window,document,t:window.t,getLang:window.getLang,esc:v=>String(v??''),api,
    b64EncodeUnicode:String,b64DecodeUnicode:String,fmtDate:v=>String(v||'—'),fmtMoney:(v,c)=>String(v||0)+' '+(c||''),
    openModal:(...args)=>{modal=args.join(' ');},closeModal:()=>{},showToast:(...args)=>notices.push(args),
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
(async()=>{
  const results=[];
  for(const lang of ['zh','en','id'])results.push(await run(lang));
  assert.equal(new Set(results).size,1,'language must not affect cost values or submitted API payloads');
  console.log('WAC confirmation i18n: three locales, filtering, selection, costs and API payloads passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
