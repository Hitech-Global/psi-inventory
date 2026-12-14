'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
const i18n=fs.readFileSync(path.join(__dirname,'..','i18n.js'),'utf8');
function slice(start,end){const a=app.indexOf(start),b=app.indexOf(end,a);assert.ok(a>=0&&b>a,start);return app.slice(a,b);}
async function run(lang){
  const window={},boxes={};
  const document={documentElement:{},getElementById:id=>boxes[id]||(boxes[id]={id,value:'',options:[],appendChild(o){this.options.push(o);}}),createElement:()=>({})};
  const saved={c:'印度尼西亚',w:'Bekasi',b:'Netac',k:'SKU-1'};
  const localStorage={getItem:key=>key==='psi_inv_filters_v1'?JSON.stringify(saved):null};
  vm.runInNewContext(i18n,{window,document,localStorage});
  window.I18N.lang=lang;
  const requests=[],loads=[];
  const ctx={window,document,localStorage,t:window.t,esc:v=>String(v??''),hasPermission:p=>p==='inventory_import',
    loadInv:async filters=>loads.push(filters),api:async(url,method,body,opts)=>{requests.push([url,method,body,opts]);return {countries:['印度尼西亚'],warehouses:['Bekasi'],brands:['Netac']};},
    fmtInvCnyAmount:(v)=>String(v),fmtMoney:String,fmtDate:v=>v||'-',invStatusBadge:()=>'',console,invDataCache:[],invAllFilteredIds:[],invSelectAllMode:false};
  vm.createContext(ctx);
  vm.runInContext(slice('function countryLabel(','// ==================== CI 入库状态展示层派生')+
    slice('async function renderInventory(){','async function loadInv(filterOverride)')+
    slice('function buildInvTableHTML(','// 同步库存表头与表体')+
    slice('async function refreshInvFilterOptions(){','function syncInvHeader()'),ctx);
  await ctx.renderInventory();
  const shell=boxes['content-inner'].innerHTML;
  const handlers=Array.from(shell.matchAll(/on(?:change|input|click)="[^"]+"/g),m=>m[0]);
  for(const expected of ["onInvFilterChange('country')","onInvFilterChange('warehouse')","onInvFilterChange('brand')","debouncedInvKeyword()","resetInvFilters()","openInvBatchImport()"])assert.ok(shell.includes(expected),lang+': '+expected);
  if(lang!=='zh')assert.doesNotMatch(shell,/[\u4e00-\u9fff]/);
  assert.equal(boxes['inv-c'].options[0].value,saved.c);
  assert.equal(boxes['inv-c'].value,saved.c);
  assert.equal(boxes['inv-c'].options[0].textContent,lang==='zh'?saved.c:'Indonesia');
  assert.equal(boxes['inv-w'].value,saved.w);
  assert.equal(boxes['inv-b'].value,saved.b);
  assert.equal(boxes['inv-k'].value,saved.k);
  const values=[];
  const data=[{id:'1',sku_code:'SKU-1',country:saved.c,warehouse:saved.w,brand:saved.b,available_qty:12,weighted_avg_cost:50,in_transit_qty:3,pi_confirmed_unshipped_qty:2,in_transit_amount_cny:90,pi_unshipped_amount_cny:60}];
  const html=ctx.buildInvTableHTML(data,['SKU','Country','Warehouse'],1,(value,country)=>{values.push([value,country]);return String(value);},(value,country)=>{values.push([value,country]);return String(value/2);});
  assert.equal(JSON.stringify(values),JSON.stringify([[600,saved.c],[600,saved.c]]));
  assert.ok(html.includes(window.t('inv.select_all_count','全选全部({count})',{count:1})));
  if(lang!=='zh')assert.doesNotMatch(html,/[\u4e00-\u9fff]/);
  return JSON.stringify({handlers,requests,loads,values});
}
(async()=>{const results=[];for(const lang of ['zh','en','id'])results.push(await run(lang));assert.equal(new Set(results).size,1,'inventory handlers, filter requests and numeric calculations must be identical across languages');console.log('Inventory overview i18n: three languages, handlers, raw filters and calculations passed');})().catch(e=>{console.error(e);process.exitCode=1;});
