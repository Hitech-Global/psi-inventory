'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8'),i18n=fs.readFileSync(path.join(__dirname,'..','i18n.js'),'utf8');
function slice(start,end){const a=app.indexOf(start),b=app.indexOf(end,a+start.length);assert.ok(a>=0&&b>a,start);return app.slice(a,b);}
async function run(lang){
  const window={},boxes={},requests=[],notices=[];
  const document={documentElement:{},getElementById:id=>boxes[id]||(boxes[id]={id,value:'',style:{},options:[{value:''}],appendChild(o){this.options.push(o);},remove(n){this.options.splice(n,1);}}),createElement:()=>({}),querySelectorAll:()=>[]};
  vm.runInNewContext(i18n,{window,document,localStorage:{getItem:()=>null}});
  window.I18N.lang=lang;
  let modal='',allowed=true,blocked=false;
  const data={id:'s1',source_system:'BigSeller',order_no:'O-1',order_date:'2026-12-01',country:'印度尼西亚',shop_platform:'Shopee',brand:'Netac',sku_code:'SKU-1',quantity:12,is_valid_order:1,original_order_status:'Shipped'};
  const record={...data,_rowNum:2,_sourceFile:'sales.xlsx',_fileRowNum:4,_errors:[],_multiFileDuplicate:true};
  const api=async(url,method,body)=>{
    requests.push([url,method||'GET',body||null]);
    if(url.endsWith('/filter-options'))return {source_systems:['BigSeller'],shop_platforms:['Shopee'],brands:['Netac'],countries:['印度尼西亚']};
    if(url.includes('/bulk-import-preview'))return {preview:[{row:2,action:'insert',errors:[]}],blocking:blocked?[{row:2,sku_code:'SKU-1',reason:'Brand mismatch'}]:[],warnings:[]};
    return {rows:[data],total:501};
  };
  const ctx={window,document,t:window.t,esc:v=>String(v??''),URLSearchParams,console,api,hasPermission:()=>allowed,fmtDate:String,showFlash:(...a)=>notices.push(a),showToast:(...a)=>notices.push(a),openModal:(...a)=>{modal=a.join(' ');},sessionStorage:{removeItem:()=>{}},clearTimeout:()=>{},setTimeout:()=>0,
    salesDataCache:[],salesAllFilteredIds:[],salesSelectAllMode:false,SALES_IMPORT_COLUMNS:Object.keys(data).filter(k=>k!=='id').map(key=>({key}))};
  vm.createContext(ctx);
  vm.runInContext(slice('function countryLabel(','// ==================== CI 入库状态展示层派生')+
    slice('async function renderOutbound(){','// ==================== SKU动销与订单预测')+
    slice('function openSalesBatchImport(){','function parseSalesImportRows(rows)')+
    slice('function salesImportRowSource(rowNo)','async function handleSalesFiles')+
    slice('async function requestSalesPreview(){','function downloadSalesTemplate()'),ctx);
  await ctx.renderOutbound();
  const shell=boxes['content-inner'].innerHTML;
  for(const required of ['id="sr-co"','id="sr-sk"','salesResetPage();loadSales()','openSalesBatchImport()','salesDeleteSelected()'])assert.ok(shell.includes(required),required);
  assert.equal(boxes['sr-co'].options[1].value,'印度尼西亚');
  assert.equal(boxes['sr-co'].options[1].textContent,lang==='zh'?'印度尼西亚':'Indonesia');
  allowed=false;await ctx.renderOutbound();
  assert.doesNotMatch(boxes['content-inner'].innerHTML,/openSalesBatchImport\(\)|salesDeleteSelected\(\)/);
  boxes['sr-co'].value='印度尼西亚';boxes['sr-sk'].value='SKU-1';boxes['sr-iv'].value='1';boxes['sr-sp'].value='Shopee';
  const query=ctx.buildSalesFilterParams().toString();
  await ctx.loadSales();
  const table=boxes['sr-table'].innerHTML;
  assert.ok(table.includes('12')&&table.includes('O-1')&&table.includes('Shipped'));
  assert.ok(table.includes('salesGotoPage(2)'));
  ctx.openSalesBatchImport();
  window._salesImportData=[record];
  const oldPreview=ctx.requestSalesPreview;ctx.requestSalesPreview=()=>{};
  ctx.renderSalesPreview([record]);ctx.requestSalesPreview=oldPreview;
  const preview=boxes['sales-preview-stats'].innerHTML;
  assert.ok(preview.includes('sales.xlsx')&&preview.includes('SKU-1')&&preview.includes('12'));
  await ctx.requestSalesPreview();
  assert.equal(window._salesImportPreviewReady,true);
  assert.equal(boxes['sales-import-btn'].disabled,false);
  const post=requests.filter(r=>r[1]==='POST').at(-1);
  blocked=true;await ctx.requestSalesPreview();
  assert.equal(window._salesImportPreviewReady,false);
  assert.equal(boxes['sales-import-btn'].disabled,true);
  const report=boxes['sales-preview-stats'].innerHTML;
  const progress={status:'running',phase:'writing',percent:42,processed_count:7,total_count:12};
  const result={status:'sales_committed_recalc_failed',total:12,inserted:7,updated:3,skipped:2,failed:0};
  ctx.renderSalesImportProgress(progress);
  assert.equal(ctx.renderSalesImportResult(result),'sales_committed_recalc_failed');
  assert.ok(boxes['sales-progress'].innerHTML.includes('42%'));
  assert.ok(boxes['sales-result'].innerHTML.includes(window.t('sales.progress.sales_committed_recalc_failed','销售数据已导入，库存重算失败')));
  if(lang!=='zh')for(const html of [shell,table,modal,preview,report,boxes['sales-progress'].innerHTML,boxes['sales-result'].innerHTML])assert.doesNotMatch(html,/[\u4e00-\u9fff]/,lang);
  return JSON.stringify({query,post,progress,result,data,handlers:Array.from(shell.matchAll(/on(?:click|change|input)="[^"]+"/g),m=>m[0])});
}
(async()=>{const results=[];for(const lang of ['zh','en','id'])results.push(await run(lang));assert.equal(new Set(results).size,1,'language must not change sales queries, preview payloads, status codes, counts, or handlers');console.log('Sales overview i18n: three languages, permissions, filters, preview and import states passed');})().catch(e=>{console.error(e);process.exitCode=1;});
