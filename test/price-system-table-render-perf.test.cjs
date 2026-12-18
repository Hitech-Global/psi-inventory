'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
function section(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return src.slice(i,j);}
test('reusable formatters match original number rendering for every precision, including fractional inputs',()=>{
 const ctx={};vm.runInNewContext([section('const psNumberFormatters=','function forecastAverageLabel'),section('function formatAmountInput','const _psFieldCategoriesCache')].join('\n'),ctx);
 for(const p of [0,1,2,3,4,5,6,2.5,undefined,'',-1,7]){
  const places=Number.isFinite(Number(p))?Math.max(0,Math.min(6,Number(p))):2;
  for(const v of [0,-0,1.005,-12345.6789,123456789,0.00001,'12345.678',null,'','bad',Infinity]){
   const n=Number(v);const valid=v!=null&&v!==''&&Number.isFinite(n);
   assert.equal(ctx.formatAmountInput(v,p),valid?n.toLocaleString('en-US',{maximumFractionDigits:places}):'');
   assert.equal(ctx.fmt(v),valid?n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—');
   if(valid)assert.equal(ctx.psFormatNumber(n,places,places),n.toLocaleString('en-US',{minimumFractionDigits:places,maximumFractionDigits:places}));
  }
 }
 assert.ok(vm.runInNewContext('psNumberFormatters.size',ctx)<=14);
});
function setup(){
 const rows=[[1,20,3],[2,10,2],[3,30,1]].map(vals=>({dataset:{},children:vals.map(v=>({getAttribute:()=>String(v)}))}));
 let moves=0;
 const tbody={querySelectorAll:()=>rows.slice(),appendChild(fragment){moves+=fragment.rows.length;rows.splice(0,rows.length,...fragment.rows);}};
 const head={cells:[]};
 function header(){
  const th={classList:{contains:()=>false,add(){}},style:{},title:'',querySelector(sel){return sel==='.ps-sort-indicator'?this.indicator:null;},appendChild(node){this.indicator=node;},setAttribute(k,v){this[k]=v;},addEventListener(_name,fn){this.click=fn;}};
  Object.defineProperty(th,'cellIndex',{get:()=>head.cells.indexOf(th)});return th;
 }
 head.cells.push(header(),header(),header());
 const table={tBodies:[tbody],tHead:{rows:[head]}},container={querySelector:()=>table};
 const ctx={document:{createDocumentFragment:()=>({rows:[],appendChild(row){this.rows.push(row);}}),createElement:()=>({style:{}})},tr:k=>k};
 vm.runInNewContext("var _psTableSort=new WeakMap(); const psSortCollator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});\n"+section('function psSortCellValue(td)','function psDirtyCount()'),ctx);
 ctx.initPriceSystemTableSort(container);
 return {ctx,head,rows,table,get moves(){return moves;}};
}
test('already sorted rows and default order avoid DOM writes; changed order is stable',()=>{
 const h=setup();h.ctx.psApplyTableSort(h.table,0,'asc');assert.equal(h.moves,0);
 h.ctx.psApplyTableSort(h.table,0,'desc');assert.equal(h.moves,3);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['3','2','1']);
 h.ctx.psApplyTableSort(h.table,0,'desc');assert.equal(h.moves,3);
 h.ctx.psApplyTableSort(h.table,0,'none');assert.equal(h.moves,6);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['1','2','3']);
});
test('header uses its current cell index after another column is hidden or restored',()=>{
 const h=setup();const [first,second,third]=h.head.cells;
 const event={target:{closest:()=>null}};
 h.head.cells.splice(0,1);h.rows.forEach(r=>{r.hidden=r.children.shift();});
 second.click(event);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['30','20','10']);assert.equal(second['aria-sort'],'descending');
 second.click(event);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['10','20','30']);
 second.click(event);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['20','10','30']);
 h.head.cells.unshift(first);h.rows.forEach(r=>r.children.unshift(r.hidden));
 third.click(event);assert.deepEqual(h.rows.map(r=>r.children[2].getAttribute()),['3','2','1']);
});

function cacheHarness(){
 const ctx={window:{},state:{rows:[],fields:[],scheme:null},getLang:()=> 'en'};
 vm.runInNewContext(section(' const PS_SCHEME_DATA_TTL=',' function psApplySchemeData(data)'),ctx);
 const cache=ctx.window._psSchemeCache;
 function node(rows,cols){
  const scroller={scrollTop:0,scrollLeft:0};
  const table={rows:{length:rows,0:{cells:{length:cols}}}};
  return {isConnected:true,removed:false,scroller,querySelector(sel){return sel==='.ps-table-wrap table'?table:scroller;},remove(){this.removed=true;this.isConnected=false;}};
 }
 function store(id,rows,cols){
  if(!cache.data.has(id))ctx.psSetSchemeData(id,{rows:[],fields:[]},cache.generation);
  const n=node(rows,cols);ctx.psStoreSchemeView(id,n);return n;
 }
 return {ctx,cache,store};
}
test('price DOM budget evicts least recent detached heavy views but retains their data and scroll',()=>{
 const {ctx,cache,store}=cacheHarness();
 const a=store('a',1000,30);a.scroller.scrollTop=240;a.scroller.scrollLeft=50;ctx.psCaptureSchemeView('a');a.isConnected=false;
 const b=store('b',1000,30);b.isConnected=false;
 ctx.psTouchSchemeView('a');
 const c=store('c',1000,30);
 assert.equal(b.removed,true);assert.equal(a.removed,false);assert.equal(c.removed,false);
 assert.equal(cache.views.size,2);assert.equal(cache.data.size,3);
 c.isConnected=false;
 const d=store('d',1000,30);
 assert.equal(a.removed,true);assert.equal(d.removed,false);
 assert.equal(cache.data.get('a').viewScroll.top,240);
 assert.equal(cache.data.get('a').viewScroll.left,50);
 d.isConnected=false;
 const restored=store('a',1000,30);
 assert.equal(restored.scroller.scrollTop,240);assert.equal(restored.scroller.scrollLeft,50);
});
test('small views keep the original six-entry limit and an oversized current table is never removed',()=>{
 const {cache,store}=cacheHarness();const nodes=[];
 for(let i=0;i<7;i++){if(i)nodes[i-1].isConnected=false;nodes.push(store(String(i),10,10));}
 assert.equal(cache.views.size,6);assert.equal(nodes[0].removed,true);
 nodes[6].isConnected=false;
 const large=store('large',5000,50);
 assert.equal(cache.views.size,1);assert.equal(cache.data.size,8);assert.equal(large.removed,false);
});
test('view weight is based on table dimensions without measuring geometry or serializing DOM',()=>{
 const {ctx}=cacheHarness();
 assert.equal(ctx.psSchemeViewCellWeight({querySelector:()=>({rows:{length:501,0:{cells:{length:24}}}})}),12024);
 assert.equal(ctx.psSchemeViewCellWeight({querySelector:()=>null}),1);
});

function salesPeriodHarness(){
 let clock=1000,applied=[],requests=[];
 const ctx={window:{_psSalesPeriodCache:new Map(),_psSalesPeriodPending:new Map(),_psSchemeCache:{generation:0},RPSalesPeriod:{}},state:{schemeId:'a'},PS_MAX_SALES_PERIOD_CACHE:24,PS_SALES_PERIOD_TTL:45000,Date:{now:()=>clock},psEnsureCacheScope(){},psSalesPeriodRangeValid:()=>true,psApplySalesPeriodMetrics:(id,range,data)=>applied.push(data),psGetSalesPeriodRange:()=>({from:'2026-12-01',to:'2026-12-10'}),api(){let resolve,reject;const p=new Promise((a,b)=>{resolve=a;reject=b;});requests.push({resolve,reject});return p;},console:{warn(){}},tr:k=>k};
 vm.runInNewContext(section('function psSalesPeriodCacheKey','function psApplySalesPeriodMetrics')+section('function psGetCachedSalesPeriod','async function psApplySalesPeriodRange'),ctx);
 return {ctx,applied,requests,range:ctx.psGetSalesPeriodRange(),advance(ms){clock+=ms;}};
}
test('price period cache uses LRU and expiry and applies fresh data without a new network call',async()=>{
 const h=salesPeriodHarness(),c=h.ctx;
 for(let i=0;i<24;i++)c.psStoreSalesPeriod(String(i),{i});
 assert.equal(c.psGetCachedSalesPeriod('0').data.i,0);
 c.psStoreSalesPeriod('24',{i:24});assert.equal(c.psGetCachedSalesPeriod('1'),null);
 const key=c.psSalesPeriodCacheKey('a',h.range);c.psStoreSalesPeriod(key,{current:10});
 await c.psRefreshSalesPeriodMetrics('a',h.range,null);
 assert.equal(h.requests.length,0);assert.equal(h.applied[0].current,10);
 h.advance(45000);assert.equal(c.psGetCachedSalesPeriod(key),null);
});
test('invalidated sales period requests cannot refill cache, apply old results, or remove replacement requests',async()=>{
 const h=salesPeriodHarness(),c=h.ctx,w=c.window;
 const old=c.psRefreshSalesPeriodMetrics('a',h.range,null);
 w._psSchemeCache.generation++;w._psSalesPeriodCache.clear();w._psSalesPeriodPending.clear();
 const next=c.psRefreshSalesPeriodMetrics('a',h.range,null);
 assert.equal(h.requests.length,2);
 h.requests[0].resolve({success:true,data:{current:1}});await old;
 assert.equal(w._psSalesPeriodCache.size,0);assert.equal(w._psSalesPeriodPending.size,1);assert.equal(h.applied.length,0);
 h.requests[1].resolve({success:true,data:{current:2}});await next;
 assert.equal(h.applied.length,1);assert.equal(h.applied[0].current,2);assert.equal(w._psSalesPeriodPending.size,0);
});
test('warm cached price view skips placeholder repaint when period snapshot is fresh',()=>{
 assert.match(src,/if\(!psGetCachedSalesPeriod\(psSalesPeriodCacheKey\(scheme\.id,range\)\)\)psUpdateSalesPeriodCells\(cachedView\.node,null,false\)/);
});

test('formula previews patch only changed cell content, error title and exact sort value',()=>{
 const writes={html:0,title:0,sort:0,input:0,srpSort:0};
 function formulaCell(){
  let html='',title='',sort='';
  return {get innerHTML(){return html;},set innerHTML(v){html=v;writes.html++;},get title(){return title;},set title(v){title=v;writes.title++;},getAttribute(){return sort;},setAttribute(_key,v){sort=v;writes.sort++;}};
 }
 const profit=formulaCell(),fee=formulaCell();
 let srpValue='100',srpSort='100';
 const srpCell={getAttribute:()=>srpSort,setAttribute(_k,v){srpSort=v;writes.srpSort++;}};
 const srpInput={get value(){return srpValue;},set value(v){srpValue=v;writes.input++;},closest:()=>srpCell};
 const row={values:{},srp:100};
 const tableRow={querySelector:()=>srpInput};
 const ctx={state:{fields:[{field_type:'formula',field_key:'profit',formula:'srp-fee'},{field_type:'formula',field_key:'fee',formula:'srp*0.1'}],dirty:{}},psGetCalculationRowBySku:()=>row,psGetFormulaPreviewDomRow:()=>tableRow,psGetFormulaPreviewDomCell:(_r,k)=>k==='profit'?profit:fee,isMissingConfirmedWacError:()=>false,formulaErrorStatusText:()=>'',esc:String,tr:k=>k,fieldText:v=>v==null?'—':Number(v).toFixed(2),formatAmountInput:v=>String(v),document:{activeElement:null}};
 vm.runInNewContext(section('function updatePriceSystemFormulaPreview','async function runPriceSystemFormulaPreview'),ctx);
 const preview={values:{profit:90,fee:10},srp:100,srp_source:'formula',formula_errors:{}};
 ctx.updatePriceSystemFormulaPreview('sku',preview);
 assert.deepEqual(writes,{html:2,title:2,sort:2,input:0,srpSort:0});
 ctx.updatePriceSystemFormulaPreview('sku',preview);
 assert.deepEqual(writes,{html:2,title:2,sort:2,input:0,srpSort:0});
 ctx.updatePriceSystemFormulaPreview('sku',{...preview,values:{profit:90.001,fee:10}});
 assert.equal(profit.innerHTML,'90.00');assert.equal(profit.getAttribute(),'90.001');
 assert.deepEqual(writes,{html:2,title:2,sort:3,input:0,srpSort:0});
 ctx.updatePriceSystemFormulaPreview('sku',{...preview,values:{profit:null,fee:10},formula_errors:{profit:'missing WAC'}});
 assert.match(profit.innerHTML,/!/);assert.equal(profit.title,'missing WAC');assert.equal(profit.getAttribute(),'');
 ctx.updatePriceSystemFormulaPreview('sku',preview);assert.equal(profit.innerHTML,'90.00');assert.equal(profit.title,'srp-fee');
 assert.equal(fee.innerHTML,'10.00');assert.equal(writes.input,0);
});
test('save label does not replace the button content when dirty count is unchanged',()=>{
 let disabled=true,html='',writes=0;let count=1;
 const attributes={};
 const button={get disabled(){return disabled;},set disabled(v){disabled=v;},get textContent(){return html;},set textContent(v){html=v;writes++;},setAttribute(k,v){attributes[k]=v;}};
 const state={saveSaving:false};
 const ctx={document:{getElementById:()=>button},state,psDirtyCount:()=>count,tr:key=>key==='saving'?'Saving…':'Save'};
 vm.runInNewContext(section('function updateSave()','window.psSelectScheme='),ctx);
 ctx.updateSave();ctx.updateSave();assert.equal(writes,1);assert.equal(disabled,false);
 count=2;ctx.updateSave();assert.equal(writes,2);assert.match(html,/\(2\)/);
 count=0;ctx.updateSave();assert.equal(disabled,true);assert.equal(writes,3);
 count=2;state.saveSaving=true;ctx.updateSave();assert.equal(disabled,true);assert.equal(html,'Saving…');assert.equal(attributes['aria-busy'],'true');
 state.saveSaving=false;ctx.updateSave();assert.equal(disabled,false);assert.match(html,/\(2\)/);assert.equal(attributes['aria-busy'],'false');
});

test('frozen cell patch avoids unchanged writes and clears stale styles after columns move',()=>{
 let writes=0,hidden=new Set(),selected='b';
 function makeCell(){
  const classes=new Set();let left='';
  return {classes,style:{get left(){return left;},set left(v){left=v;writes++;}},classList:{contains:k=>classes.has(k),add(k){classes.add(k);writes++;},remove(...ks){ks.forEach(k=>classes.delete(k));writes++;},toggle(k,on){if(on)classes.add(k);else classes.delete(k);writes++;}},getBoundingClientRect:()=>({width:100})};
 }
 const keys=['a','b','c','d','e'];
 const original=Array.from({length:3},()=>keys.map(makeCell));
 const rows=original.map(cells=>({cells:cells.slice()}));
 const table={rows,tHead:{rows:[rows[0]]}};
 const ctx={psFreezeColumnOptions:()=>[{key:'none'},...keys.map(key=>({key,hidden:hidden.has(key)}))],psCurrentFreezeFieldKey:()=>selected};
 vm.runInNewContext(section('const psFrozenCellsByTable','let psProjectedWacActiveCell'),ctx);
 const root={querySelector:()=>table};
 function apply(){ctx.psApplyFrozenColumns(root);}
 function visibility(){rows.forEach((r,i)=>{r.cells=original[i].filter((_,j)=>!hidden.has(keys[j]));});}
 apply();assert.equal(original[1][0].style.left,'0px');assert.equal(original[1][1].style.left,'100px');
 const initialWrites=writes;apply();assert.equal(writes,initialWrites);
 hidden.add('a');visibility();apply();
 assert.equal(original[1][0].classes.has('ps-frozen-cell'),false);assert.equal(original[1][0].style.left,'');
 assert.equal(original[1][1].style.left,'0px');assert.equal(original[1][1].classes.has('ps-frozen-last'),true);
 hidden.clear();visibility();selected='a';apply();
 assert.equal(original[1][0].classes.has('ps-frozen-last'),true);assert.equal(original[1][1].classes.has('ps-frozen-cell'),false);
 assert.equal(original[1][1].style.left,'');
 selected='none';apply();for(const row of original)for(const cell of row){assert.equal(cell.classes.size,0);assert.equal(cell.style.left,'');}
});
test('unchanged field visibility returns before scanning SKU rows',()=>{
 const table={tHead:{rows:[{}]},tBodies:[{get rows(){throw Error('unexpected row scan');}}]};
 const ctx={state:{fields:[]},psGetVisibleSystemColumns:()=>[{key:'a'}],psGetVisibleFields:()=>[{id:'b'}]};
 vm.runInNewContext(section('const psTableColumnCache','function psSortValueAttr'),ctx);
 ctx.table=table;
 vm.runInNewContext("psTableColumnCache.set(table,{keys:['a','b']})",ctx);
 assert.equal(ctx.psApplyTableColumnVisibility({querySelector:()=>table}),true);
});

test('sales period patch reuses date context, skips unchanged writes and addresses live visible column positions',()=>{
 let writes=0,rangeReads=0,scans=0,sorts=0;
 function cell(){let html='',sort='';return {get innerHTML(){return html;},set innerHTML(v){html=v;writes++;},getAttribute(){return sort;},setAttribute(_k,v){sort=v;writes++;}};}
 const sales=cell(),contribution=cell(),other=cell();
 const row={cells:[other,sales,contribution],getAttribute:()=> 'SKU',querySelector(){throw Error('unnecessary per-row selector');}};
 const table={},columnKeys=['other','__sales_period','__sales_contribution'],range={from:'2026-12-01',to:'2026-12-10'};
 const cache={keys:columnKeys};
 const ctx={state:{scheme:{country:'ID'}},psTableColumnCache:new Map([[table,cache]]),_psTableSort:new Map([[table,{col:1,dir:'desc'}]]),psGetSalesPeriodRange(){rangeReads++;return range;},getLang:()=> 'en',psSalesPeriodCellInner(m,a,r,l){assert.equal(r,a?range:null);assert.equal(l,'en');return a?String(m?.current||0):'—';},psSalesContributionCellInner:(m,a)=>a?String(m?.contribution||0):'—',psApplyTableSort(){sorts++;}};
 vm.runInNewContext(section('function psUpdateSalesPeriodCells','function psDestroySalesPeriodPicker'),ctx);
 const root={querySelector:()=>table,querySelectorAll(){scans++;return [row];}};
 const metrics={byKey:{'SKU|ID':{current:100,contribution:2.5,sortValue:2.5}}};
 ctx.psUpdateSalesPeriodCells(root,metrics,true);
 assert.equal(writes,4);assert.equal(rangeReads,1);assert.equal(sorts,1);
 ctx.psUpdateSalesPeriodCells(root,metrics,true);
 assert.equal(writes,4);assert.equal(rangeReads,2);assert.equal(sorts,2);
 metrics.byKey['SKU|ID'].current=101;
 ctx.psUpdateSalesPeriodCells(root,metrics,true);
 assert.equal(writes,6);assert.equal(sales.innerHTML,'101');
 cache.keys=['other','__sales_contribution'];row.cells=[other,contribution];
 ctx.psUpdateSalesPeriodCells(root,null,false);
 assert.equal(contribution.innerHTML,'—');assert.equal(sales.innerHTML,'101');
 cache.keys=['other'];row.cells=[other];
 const previousScans=scans,previousWrites=writes;
 ctx.psUpdateSalesPeriodCells(root,metrics,true);
 assert.equal(scans,previousScans);assert.equal(writes,previousWrites);
});

test('currency symbols reuse formatter results with bounded capacity and unchanged output',()=>{
 const original=section('function psComputeCurrencySymbol(code)','function formatAmountInput');
 const ctx={Intl};vm.runInNewContext(section('const psCurrencySymbols=','function formatAmountInput'),ctx);
 for(const code of ['IDR','USD','RMB','CNY','MYR','THB','SGD','EUR','JPY','bad','',null,' usd ']){
  assert.equal(ctx.currencySymbol(code),ctx.psComputeCurrencySymbol(code));
  assert.equal(ctx.currencySymbol(code),ctx.psComputeCurrencySymbol(code));
 }
 for(let i=0;i<100;i++)ctx.currencySymbol('x'+i);
 assert.ok(vm.runInNewContext('psCurrencySymbols.size',ctx)<=32);
 assert.equal(ctx.currencySymbol('USD'),ctx.psComputeCurrencySymbol('USD'));
});
test('initial render avoids formatting invisible system columns while preserving visible markup',()=>{
 const render=section('function main(){','function updateSave()');
 assert.match(render,/const visibleSystemKeys=new Set\(visibleSystemColumns.map/);
 assert.match(render,/!showForecast \|\| forecastAvg == null/);
 assert.match(render,/!showTurnover \|\| availableTurnover == null/);
 assert.match(render,/showProjectedWac \? \(r.projected_wac_meta \|\| \{\}\) : \{\}/);
 assert.match(render,/const projectedWacCell = !showProjectedWac\?'':/);
 assert.match(render,/const inboundMeta = !showStock \? '' :/);
 assert.match(render,/const salesMetric=showSales\?psSalesPeriodMetricForRow\(r\):null/);
 const ctx={};vm.runInNewContext(section('const psNumberFormatters=','function forecastAverageLabel'),ctx);
 for(const v of [0,1,1234.56789,-1234.56789,NaN,Infinity]){
  assert.equal(ctx.psFormatNumber(Math.round(v||0),0,0),Math.round(v||0).toLocaleString('en-US'));
  assert.equal(ctx.psFormatNumber(v,0,3),v.toLocaleString('en-US'));
  for(const p of [1,2])assert.equal(ctx.psFormatNumber(v,p,p),v.toLocaleString('en-US',{minimumFractionDigits:p,maximumFractionDigits:p}));
 }
});

test('render category applicability matches original cell-by-cell checks for all row and field types',()=>{
 const ctx={};vm.runInNewContext(section('const _psFieldCategoriesCache','function currency()'),ctx);
 const fields=[{},null,{applicable_categories:[]},{applicable_categories:'[]'},{applicable_categories:'invalid'},{applicable_categories:['Mouse','Keyboard']},{applicable_categories:'["Mouse",""]'},{applicable_categories:[0,null,false]},{applicable_categories:[' Mouse','mouse']}];
 const plan=ctx.psBuildRenderCategoryPlan(fields);
 for(const category of ['Mouse',' Mouse ','Keyboard','mouse','',null,undefined,'Unknown',0,12]){
  const row={category},specific=plan.byCategory.get(String(category||'').trim());
  for(const field of fields)assert.equal(plan.unrestricted.has(field)||!!(specific&&specific.has(field)),ctx.applies(field,row));
 }
 fields[5].applicable_categories=['Other'];
 const next=ctx.psBuildRenderCategoryPlan(fields);
 assert.equal(next.byCategory.get('Other').has(fields[5]),true);
 assert.equal(next.byCategory.get('Mouse')?.has(fields[5])||false,false);
});
test('render applicability preparation reads categories once per field rather than per SKU cell',()=>{
 let reads=0;
 const ctx={cats(field){reads++;return field.categories;}};
 vm.runInNewContext(section('function psBuildRenderCategoryPlan','function currency()'),ctx);
 const fields=Array.from({length:40},(_,i)=>({categories:i%2?['Mouse']:[]}));
 const plan=ctx.psBuildRenderCategoryPlan(fields);
 let applicable=0;
 for(let i=0;i<1000;i++){const specific=plan.byCategory.get(i%2?'Mouse':'Keyboard');for(const f of fields)if(plan.unrestricted.has(f)||(specific&&specific.has(f)))applicable++;}
 assert.equal(reads,40);assert.equal(applicable,30000);
 assert.match(section('function main(){','function updateSave()'),/const categoryPlan=psBuildRenderCategoryPlan\(visibleFields\)/);
});

test('optional category grouping keeps SKU row identities, sorts within groups and restores the ungrouped order',()=>{
 const h=setup();
 const original=h.rows.slice();
 original[0].dataset.psCategory='B';
 original[1].dataset.psCategory='A';
 original[2].dataset.psCategory='A';
 h.table.dataset={psWorkspaceGrouping:'category'};
 h.ctx.psApplyTableSort(h.table,1,'desc');
 assert.deepEqual(h.rows,[original[2],original[1],original[0]]);
 assert.equal(original[2].dataset.psGroupLabel,'A');
 assert.equal(original[1].dataset.psGroupLabel,undefined);
 assert.equal(original[0].dataset.psGroupLabel,'B');
 h.ctx.psApplyTableSort(h.table,1,'asc');
 assert.deepEqual(h.rows,[original[1],original[2],original[0]]);
 assert.equal(original[2].dataset.psGroupLabel,undefined);
 assert.equal(original[1].dataset.psGroupLabel,'A');
 h.table.dataset.psWorkspaceGrouping='none';
 h.ctx.psApplyTableSort(h.table,-1,'none');
 assert.deepEqual(h.rows,original);
 assert.ok(original.every(r=>r.dataset.psGroupLabel===undefined));
});
test('uncategorized SKUs remain visible at the end of a grouped table',()=>{
 const h=setup();
 const original=h.rows.slice();
 original[0].dataset.psCategory='未分类';
 original[1].dataset.psCategory='B';
 original[2].dataset.psCategory='A';
 h.table.dataset={psWorkspaceGrouping:'category'};
 h.ctx.psApplyTableSort(h.table,-1,'none');
 assert.deepEqual(h.rows,[original[2],original[1],original[0]]);
 assert.equal(original[0].dataset.psGroupLabel,'未分类');
});

test('band boundaries are strictly increasing, positive and not comma formatted',()=>{
 const h=setup(),parse=h.ctx.psParseWorkspaceBandThresholds;
 assert.deepEqual(Array.from(parse('100000 200000;350000')),[100000,200000,350000]);
 assert.deepEqual(Array.from(parse('')),[]);
 for(const value of ['200000 100000','100000 100000','0 100','1,500','100K','Infinity','-1','1.2.3'])assert.equal(parse(value),null,value);
});
test('band classification uses inclusive lower and exclusive upper bounds and keeps missing prices distinct',()=>{
 const h=setup(),band=h.ctx.psWorkspaceBandForPrice;
 for(const [price,rank] of [[99999,0],[100000,1],[199999,1],[200000,2],[350000,3],[null,1000],['',1000],[0,1000],[-1,1000],['bad',1000]])assert.equal(band(price,[100000,200000,350000]).rank,rank);
 assert.equal(band(100000,[]).rank,999);
});
test('category and price band grouping preserves row nodes and only sorts within a band',()=>{
 const h=setup(),original=h.rows.slice();
 for(const [i,rank] of [[0,2],[1,1],[2,1]]){
  original[i].dataset.psCategory='A';
  original[i].dataset.psBandRank=String(rank);
  original[i].dataset.psBandLabel='Band '+rank;
 }
 h.table.dataset={psWorkspaceGrouping:'band'};
 h.ctx.psApplyTableSort(h.table,1,'desc');
 assert.deepEqual(h.rows,[original[2],original[1],original[0]]);
 assert.equal(original[2].dataset.psGroupLabel,'A · Band 1');
 assert.equal(original[0].dataset.psGroupLabel,'A · Band 2');
 h.table.dataset.psWorkspaceGrouping='none';h.ctx.psApplyTableSort(h.table,-1,'none');
 assert.deepEqual(h.rows,original);
 assert.ok(original.every(r=>r.dataset.psGroupLabel===undefined));
});

test('grouping preference survives a fresh workspace and is isolated by user, scheme and currency',()=>{
 const storage=new Map(),localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
 const first=setup(),second=setup();
 const scheme={id:'redragon-shopee',currency:'IDR'};
 for(const h of [first,second]){h.ctx.localStorage=localStorage;h.ctx.psCurrentCacheScope=()=> 'user-a';}
 assert.equal(first.ctx.psWorkspaceGroupingPreference(scheme),'none');
 first.ctx.psRememberWorkspaceGrouping(scheme,'band');
 assert.equal(second.ctx.psWorkspaceGroupingPreference(scheme),'band');
 assert.equal(second.ctx.psWorkspaceGroupingPreference({...scheme,id:'netac-shopee'}),'none');
 assert.equal(second.ctx.psWorkspaceGroupingPreference({...scheme,currency:'THB'}),'none');
 second.ctx.psCurrentCacheScope=()=> 'user-b';
 assert.equal(second.ctx.psWorkspaceGroupingPreference(scheme),'none');
 second.ctx.psRememberWorkspaceGrouping(scheme,'invalid');
 assert.equal(second.ctx.psWorkspaceGroupingPreference(scheme),'none');
});
test('grouping preference works in memory if browser storage is unavailable',()=>{
 const h=setup();h.ctx.psCurrentCacheScope=()=> 'user-a';
 h.ctx.localStorage={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}};
 const scheme={id:'test',currency:'IDR'};
 assert.equal(h.ctx.psWorkspaceGroupingPreference(scheme),'none');
 h.ctx.psRememberWorkspaceGrouping(scheme,'category');
 assert.equal(h.ctx.psWorkspaceGroupingPreference(scheme),'category');
});

test('remembered price band falls back while SRP is hidden and restores without changing preference',()=>{
 const h=setup(),c=h.ctx,scheme={id:'a',currency:'IDR'};
 c.psCurrentCacheScope=()=> 'user-a';c.state={scheme,rows:[{}],fields:[]};c.esc=String;
 let allowed=true,dirty=0;
 c.psWorkspaceBandAllowed=()=>allowed;c.psDirtyCount=()=>dirty;
 c.psRememberWorkspaceGrouping(scheme,'band');h.table.dataset={psWorkspaceGrouping:'band'};
 assert.equal(c.psWorkspaceGroupingMode(scheme,h.table),'band');
 allowed=false;assert.equal(c.psWorkspaceGroupingMode(scheme,h.table),'category');
 assert.equal(c.psWorkspaceGroupingPreference(scheme),'band');
 assert.doesNotMatch(c.psWorkspaceGroupingControl(scheme,h.table),/value="band"/);
 h.table.dataset.psWorkspaceGrouping='category';allowed=true;
 assert.equal(c.psWorkspaceGroupingMode(scheme,h.table),'band');
 dirty=1;assert.equal(c.psWorkspaceGroupingMode(scheme,h.table),'category');
 const control=c.psWorkspaceGroupingControl(scheme,h.table);
 assert.match(control,/value="category" selected/);assert.match(control,/ps-band-refresh/);
 h.table.dataset.psWorkspaceGrouping='band';
 assert.equal(c.psWorkspaceGroupingMode(scheme,h.table),'band');
 dirty=0;c.state.saveSaving=true;h.table.dataset.psWorkspaceGrouping='category';
 assert.equal(c.psWorkspaceGroupingMode(scheme,h.table),'category');
 c.state.saveSaving=false;
 c.psFormulaPreviewSequences=new Map([['sku',1]]);
 assert.equal(c.psWorkspaceGroupingMode(scheme,h.table),'category');
 c.psFormulaPreviewSequences.clear();
 assert.equal(c.psWorkspaceGroupingMode(scheme,h.table),'band');
 c.psRememberWorkspaceGrouping(scheme,'none');
 assert.equal(c.psWorkspaceGroupingMode(scheme,h.table),'none');
});
test('column changes synchronize the effective grouping and controls without rewriting saved preference',()=>{
 const code=section('function psApplyTableColumnVisibility','function psSortValueAttr');
 assert.match(code,/psWorkspaceGroupingMode\(state.scheme,table\)\)psApplyWorkspaceGrouping\(root\)/);
 assert.match(code,/psWorkspaceRefreshControls\(\)/);
 assert.doesNotMatch(code,/psRememberWorkspaceGrouping/);
});

test('SKU compare selection resets on scheme or permission scope change',()=>{
 const h=setup(),c=h.ctx,scheme={id:'a',currency:'IDR'};
 c.psCurrentCacheScope=()=> 'user-a';
 const one=c.psCompareGetSession(scheme);
 one.active=true;one.selected.add('A');
 assert.equal(c.psCompareGetSession(scheme),one);
 const two=c.psCompareGetSession({...scheme,id:'b'});
 assert.equal(two.active,false);assert.equal(two.selected.size,0);
 assert.equal(c.psCompareGetSession(scheme).selected.size,0);
 c.psCompareGetSession(scheme).selected.add('A');
 c.psCurrentCacheScope=()=> 'user-b';
 assert.equal(c.psCompareGetSession(scheme).selected.size,0);
});
test('SKU comparison uses only live visible cells and display text, not stored or hidden values',()=>{
 const h=setup(),c=h.ctx;
 c.psTableColumnCache=new Map();c.esc=v=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;');
 const node=textContent=>({textContent});
 const cell=(text,selector={})=>({childNodes:[node(text)],querySelector:key=>selector[key]||null});
 const price=value=>cell('ignored',{'input.ps-input':{value},'.ps-unit':{textContent:'IDR'}});
 const header=cell('SRP');header.childNodes.push({textContent:'↕',classList:{contains:key=>key==='ps-sort-indicator'}});
 const a={dataset:{sku:'A'},cells:[cell('A'),price('200,000'),cell('0'),cell('Keyboard')]};
 const b={dataset:{sku:'B'},cells:[cell('B'),price('100,000'),cell('0'),cell('Keyboard')]};
 const table={tHead:{rows:[{cells:[cell('SKU'),header,cell('Stock'),cell('Category')]}]}};
 c.psTableColumnCache.set(table,{keys:['__sku','srp','__stock_qty','__category']});
 c.table2=table;c.inputs2=new Map([['A',{closest:()=>a}],['B',{closest:()=>b}]]);
 vm.runInNewContext('psCompareInputs.set(table2,inputs2)',c);
 const snapshot=c.psCompareSnapshot(table,{selected:new Set(['B','A'])});
 assert.deepEqual(Array.from(snapshot.skus),['B','A']);
 assert.deepEqual(Array.from(snapshot.metrics,m=>m.label),['SRP','Stock','Category']);
 assert.deepEqual(Array.from(snapshot.metrics[0].values),['100,000 IDR','200,000 IDR']);
 assert.equal(snapshot.metrics[0].equal,false);
 assert.equal(snapshot.metrics[1].equal,true);
 assert.equal(c.psCompareCellDisplay(price('')).value,'—');
 const matrix=c.psCompareMatrixHtml({skus:['<A>','B'],metrics:[{label:'Stock',values:['0','0'],equal:true}]});
 assert.match(matrix,/data-ps-compare-equal="1"/);assert.match(matrix,/&lt;A>/);
 a.dataset.psFocusHidden='1';
 assert.equal(c.psCompareSnapshot(table,{selected:new Set(['A','B'])}),null);
 delete a.dataset.psFocusHidden;
 c.psTableColumnCache.set(table,{keys:['__sku','srp']});
 assert.equal(c.psCompareSnapshot(table,{selected:new Set(['A','B'])}),null);
});

test('comparison separates visible stock and WAC metadata from the primary number',()=>{
 const h=setup(),c=h.ctx;
 const meta={textContent:'12 days'};
 const stock={childNodes:[{textContent:'120'},meta],querySelector:selector=>selector==='.ps-stock-meta,.ps-landing-meta'?meta:null};
 const shown=c.psCompareCellDisplay(stock);
 assert.equal(shown.value,'120');assert.equal(shown.detail,'12 days');
 const cost={textContent:'50,000 IDR'},date={textContent:'2026-12-12'};
 const wac={childNodes:[cost,date],querySelector:selector=>selector==='.ps-landing-value,.ps-sales-period-current'?cost:null};
 const displayed=c.psCompareCellDisplay(wac);
 assert.equal(displayed.value,'50,000 IDR');assert.equal(displayed.detail,'2026-12-12');
});

test('personal focus marks survive reload without crossing account, scheme or currency scope',()=>{
 const one=setup(),two=setup(),storage=new Map(),scheme={id:'redragon-shopee',currency:'IDR'};
 const localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
 for(const h of [one,two]){h.ctx.psCurrentCacheScope=()=> 'user-a';h.ctx.localStorage=localStorage;}
 const session=one.ctx.psFocusGetSession(scheme);
 session.active=true;session.only=true;session.marks.add('M724');
 assert.equal(one.ctx.psFocusSave(session),true);
 const reloaded=two.ctx.psFocusGetSession(scheme);
 assert.deepEqual(Array.from(reloaded.marks),['M724']);
 assert.equal(reloaded.active,false);assert.equal(reloaded.only,false);
 assert.equal(two.ctx.psFocusGetSession({...scheme,id:'netac-shopee'}).marks.size,0);
 assert.equal(two.ctx.psFocusGetSession({...scheme,currency:'THB'}).marks.size,0);
 two.ctx.psCurrentCacheScope=()=> 'user-b';
 assert.equal(two.ctx.psFocusGetSession(scheme).marks.size,0);
 two.ctx.psCurrentCacheScope=()=> 'user-a';
 assert.deepEqual(Array.from(two.ctx.psFocusGetSession(scheme).marks),['M724']);
});
test('focus markers fall back to session memory when browser storage is unavailable',()=>{
 const h=setup(),c=h.ctx,scheme={id:'x',currency:'IDR'};
 c.psCurrentCacheScope=()=> 'user-a';
 c.localStorage={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}};
 const session=c.psFocusGetSession(scheme);
 session.marks.add('A');assert.equal(c.psFocusSave(session),false);
 assert.equal(c.psFocusGetSession(scheme).marks.has('A'),true);
});
test('focus filtering assigns group caption to next visible SKU without moving rows or editing values',()=>{
 const h=setup(),c=h.ctx;
 const original=h.rows.slice();h.table.dataset={psWorkspaceGrouping:'band'};
 original.forEach((row,i)=>{row.dataset.psCategory='Mouse';row.dataset.psBandRank=i===2?'1':'0';row.dataset.psBandLabel=i===2?'High':'Low';});
 c.psApplyTableSort(h.table,-1,'none');
 assert.equal(original[0].dataset.psGroupLabel,'Mouse · Low');
 original[0].dataset.psFocusHidden='1';
 c.psUpdateWorkspaceGroupHeadings(h.rows,'band');
 assert.equal(original[0].dataset.psGroupLabel,undefined);
 assert.equal(original[1].dataset.psGroupLabel,'Mouse · Low');
 assert.equal(original[2].dataset.psGroupLabel,'Mouse · High');
 assert.equal(h.moves,0);assert.deepEqual(h.rows,original);
 c.psApplyTableSort(h.table,0,'desc');
 assert.equal(original[0].dataset.psGroupLabel,undefined);
 delete original[0].dataset.psFocusHidden;
 c.psUpdateWorkspaceGroupHeadings(h.rows,'band');
 assert.equal(h.rows.length,3);
});
test('compare availability follows the visible focus count instead of the full scheme size',()=>{
 const h=setup(),c=h.ctx;
 c.state={scheme:{id:'a'},rows:[{},{},{}]};
 c.psTableColumnCache=new Map([[h.table,{keys:['__sku','srp']}]]);
 h.table.dataset={psFocusVisibleCount:'1'};
 assert.equal(c.psCompareAvailable(h.table),false);
 h.table.dataset.psFocusVisibleCount='2';
 assert.equal(c.psCompareAvailable(h.table),true);
 delete h.table.dataset.psFocusVisibleCount;
 assert.equal(c.psCompareAvailable(h.table),true);
});

test('category-only grouping avoids duplicating the label on an already visible category cell',()=>{
 const h=setup(),c=h.ctx,cell={dataset:{},classList:{contains:k=>k==='ps-category'}};
 const row={dataset:{psCategory:'Mouse',psCategoryLabel:'Mouse',psGroupLabel:'Mouse'},cells:[cell]};
 c.psUpdateWorkspaceGroupHeading(row);
 assert.equal(cell.dataset.psGroupHeading,undefined);
 row.dataset.psGroupLabel='Mouse · Low';
 c.psUpdateWorkspaceGroupHeading(row);
 assert.equal(cell.dataset.psGroupHeading,'Mouse · Low');
 row.dataset.psGroupLabel='Mouse';
 c.psUpdateWorkspaceGroupHeading(row);
 assert.equal(cell.dataset.psGroupHeading,undefined);
});
