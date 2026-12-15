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
  const ctx={window,document,localStorage,currentPage:'inventory',t:window.t,esc:v=>String(v??''),hasPermission:p=>p==='inventory_import',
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

async function runImportAndBatch(){
  const window={},boxes={};
  const document={documentElement:{},getElementById:id=>boxes[id]||(boxes[id]={value:''})};
  vm.runInNewContext(i18n,{window,document,localStorage:{getItem:()=>null}});
  let modal='';
  const requests=[],notices=[];
  const ctx={window,document,t:window.t,esc:v=>String(v??''),openModal:(...args)=>{modal=args.join(' ');},closeModal:()=>{},
    invGetSelectedIds:()=>['inv1'],api:async(url,method,body)=>{requests.push([url,method,body]);return {success:1};},
    showFlash:(...args)=>notices.push(args),showToast:(...args)=>notices.push(args),showBatchResultModal:()=>{},invClearSelection:()=>{},loadInv:()=>{},
    invImportRulesReady:()=>true,InvImportRules:{computeInvImportFingerprint:()=> 'same'},renderInvStatus:()=>{}};
  vm.createContext(ctx);
  vm.runInContext(slice('function countryLabel(','// ==================== CI 入库状态展示层派生')+
    slice('const INV_STATUS_OPTS = [','async function renderInventory(){')+
    slice('function invBuildBatchModal(action, preview)','async function invBatchExport')+
    slice('function openInvBatchImport(){','function readSalesImportWorkbook')+
    slice('function renderMultiFileImportSummary(','function parseInvImportRows(')+
    slice('function invImportRowSource','function resetInventoryImportAdapterState')+
    slice('function invImportFailureLabel','function inventoryImportFail')+
    slice('function renderInvPreview(records){','// 状态摘要')+
    slice('function updateInvImportBtnState(){','function downloadInvTemplate')+
    slice('function invImportPhaseLabel(phase)','async function pollInvImportStatus'),ctx);
  const preview={total_records:1,sku_count:1,total_available_qty:12,countries:['印度尼西亚'],warehouses:['Bekasi']};
  const files=[{name:'a.xlsx',rowCount:12},{name:'b.xlsx',rowCount:3}];
  const results=[];
  for(const lang of ['zh','en','id']){
    window.I18N.lang=lang;
    assert.equal(ctx.invStatusLabel('normal'),window.t('inventory.005','正常'));
    const batch=ctx.invBuildBatchModal('set_status',preview);
    const statusValues=Array.from(batch.matchAll(/<option value="([^"]+)"/g),m=>m[1]);
    assert.deepEqual(statusValues,['normal','out_of_stock_risk','high_stock','slow_moving','clearance','abnormal']);
    assert.ok(batch.includes(window.t('inventory.005','正常')));
    const adjust=ctx.invBuildBatchModal('inventory_adjust',preview);
    assert.ok(adjust.includes('placeholder="'+window.t('modal.batch_adj_reason_ph','请说明调整原因')+'" required'));
    assert.doesNotMatch(adjust,/placeholder=t\(/);
    ctx.openInvBatchImport();
    assert.ok(modal.includes('multiple style='));
    if(lang!=='zh')assert.doesNotMatch(modal,/[\u4e00-\u9fff]/);
    const data=[{sku_code:'SKU-1',brand:'Netac',country:'印度尼西亚',warehouse:'Bekasi',available_qty:12,weighted_avg_cost:50,_rowNum:2,_sourceFile:'a.xlsx',_fileRowNum:2,_errors:[]}];
    window._invImportData=data;
    ctx.renderInvPreview(data);
    assert.ok(boxes['inv-preview'].innerHTML.includes('SKU-1'));
    ctx.renderMultiFileImportSummary('inv-files-summary',files,{duplicateMode:'block',duplicateGroups:[{sku_code:'SKU-1',country:'ID',warehouse:'Bekasi',files:['a.xlsx','b.xlsx']}]});
    const run={status:'running',phase:'validating_rows',percent:42,processed_count:7,total_count:15,message:'正在校验 7 / 15 条（已跳过 2 条）'};
    const before=JSON.stringify(run);
    ctx.renderInvImportProgress(run);
    assert.equal(JSON.stringify(run),before);
    assert.equal(boxes['inv-import-btn'].disabled,true);
    assert.ok(boxes['inv-result'].innerHTML.includes('42%'));
    assert.ok(boxes['inv-result'].innerHTML.includes(window.t('inv.progress.validating_detail','正在校验 {done} / {total} 条（已跳过 {skipped} 条）',{done:7,total:15,skipped:2})));
    assert.equal(ctx.invImportProgressMessage({message:'raw diagnostic'}),'raw diagnostic');
    const mismatch=ctx.invImportFailureLabel('所选库存文件的快照日期不一致（2026-12-01、2026-12-02）。库存快照必须使用同一截止日期，请分开导入。');
    assert.ok(mismatch.includes('2026-12-01')&&mismatch.includes('2026-12-02'));
    if(lang!=='zh'){
      for(const html of [batch,adjust,boxes['inv-preview'].innerHTML,boxes['inv-files-summary'].innerHTML,boxes['inv-result'].innerHTML,ctx.invImportRowSource(2),mismatch])assert.doesNotMatch(html,/[\u4e00-\u9fff]/,lang);
    }
    ctx.renderInvImportProgress({status:'blocked',phase:'blocked',percent:5});
    assert.equal(boxes['inv-import-btn'].disabled,false);
    window._invImportParsing=true;
    ctx.updateInvImportBtnState();
    assert.equal(boxes['inv-import-btn'].disabled,true);
    window._invImportParsing=false;window._invImportFileErrors=[];window._invSnapshotDate='2026-12-01';
    window._invPrecheck={ok:true,can_import:true,importable_count:1};window._invPassedFingerprint='same';
    ctx.updateInvImportBtnState();
    assert.equal(boxes['inv-import-btn'].disabled,false);
    boxes['batch-val']={value:'high_stock'};boxes['batch-reason']={value:'manual review'};
    await ctx.invBatchExecute('set_status');
    assert.deepEqual(JSON.parse(JSON.stringify(requests.at(-1))),['/api/inventory/batch-set-status','POST',{ids:['inv1'],status:'high_stock',reason:'manual review'}]);
    results.push(JSON.stringify({statusValues,data,files,request:requests.at(-1)}));
  }
  assert.equal(new Set(results).size,1,'Locale must not change raw data, status options or API payloads');
}


function runAdapterDisplay(){
  const big=fs.readFileSync(path.join(__dirname,'..','assets','bigseller-inventory-import.js'),'utf8');
  const zhisu=fs.readFileSync(path.join(__dirname,'..','assets','zhisu-inventory-import.js'),'utf8');
  function cut(source,start,end){const a=source.indexOf(start),b=source.indexOf(end,a+start.length);assert.ok(a>=0&&b>a,start);return source.slice(a,b);}
  const document={documentElement:{}},win={};
  vm.runInNewContext(i18n,{window:win,document,localStorage:{getItem:()=>null}});
  const countryCtx={t:win.t};
  vm.createContext(countryCtx);
  vm.runInContext(slice('function countryLabel(','// ==================== CI 入库状态展示层派生'),countryCtx);
  win.countryLabel=countryCtx.countryLabel;
  const box={innerHTML:'',querySelector:()=>null};
  const bigBuilt={duplicateGroups:[{sku_code:'SKU-1',country:'印度尼西亚',warehouse:'Bekasi Warehouse',items:[{_sourceWarehouse:'A',available_qty:12},{_sourceWarehouse:'B',available_qty:5}]}]};
  const zhisuBuilt={duplicateGroups:[{sku_code:'SKU-2',country:'泰国',warehouse:'TH Warehouse',items:[{_sourceFile:'a.xlsx',_fileRowNum:4,_rowNum:2,_sourceWarehouse:'TH',available_qty:7}]}]};
  Object.assign(win,{_invBigSellerSourceWarehouses:['A','B'],_invBigSellerWarehouseTarget:{country_name:'印度尼西亚',name:'Bekasi Warehouse'},
    _invBigSellerSourceWarehouseCounts:{A:1,B:1},_invBigSellerRawRecords:[{sku_code:'SKU-1'}],_invBigSellerMappingReady:true,
    _invZhisuState:{sourceWarehouses:['TH'],sourceWarehouseCounts:{TH:2},destinations:{TH:{country_name:'泰国',name:'TH Warehouse'}},
      rawRecords:[{sku_code:'SKU-2'}],excludedRows:[{rowNum:3,sourceWarehouse:'TH',available_qty:99}],sheetName:'Stock',totalRows:2}});
  const bctx={win,ensureMappingBox:()=>box},zctx={win,ensurePanel:()=>box,normalizeText:v=>String(v||'')};
  vm.createContext(bctx);vm.createContext(zctx);
  vm.runInContext(cut(big,'function escapeHtml(value)','function install(win)')+cut(big,'function renderMapping(parsedResult)','function applyMappings()'),bctx);
  vm.runInContext(cut(zhisu,'function escapeHtml(value)','function ensurePanel(win)')+cut(zhisu,'function renderPanel(win, built)','function applyZhisuRecords(win)'),zctx);
  const before=JSON.stringify({bigBuilt,zhisuBuilt,state:win._invZhisuState,bigRaw:win._invBigSellerRawRecords});
  for(const lang of ['zh','en','id']){
    win.I18N.lang=lang;
    bctx.installTranslations(win);zctx.installTranslations(win);
    bctx.renderMapping(bigBuilt);
    const b=box.innerHTML;
    zctx.renderPanel(win,zhisuBuilt);
    const z=box.innerHTML;
    assert.ok(b.includes('SKU-1')&&b.includes('12')&&b.includes('Bekasi Warehouse'));
    assert.ok(z.includes('SKU-2')&&z.includes('99')&&z.includes('FO')&&z.includes('a.xlsx'));
    assert.ok(b.includes('inv-bigseller-merge-duplicates')&&z.includes('inv-zhisu-merge-duplicates'));
    if(lang!=='zh'){assert.doesNotMatch(b,/[\u4e00-\u9fff]/);assert.doesNotMatch(z,/[\u4e00-\u9fff]/);}
    assert.equal(JSON.stringify({bigBuilt,zhisuBuilt,state:win._invZhisuState,bigRaw:win._invBigSellerRawRecords}),before);
  }
}

(async()=>{runAdapterDisplay();await runImportAndBatch();const results=[];for(const lang of ['zh','en','id'])results.push(await run(lang));assert.equal(new Set(results).size,1,'inventory handlers, filter requests and numeric calculations must be identical across languages');console.log('Inventory overview i18n: three languages, handlers, raw filters and calculations passed');})().catch(e=>{console.error(e);process.exitCode=1;});
