'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
function section(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return src.slice(i,j);}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function setup(){
 const calls=[],win={_rpCache:{data:new Map(),pending:new Map()},_rpSnapshot:{status:'idle'},RP_MAX_DATA_ENTRIES:2,RP_PERF:false,performance:{now:()=>0},console,
 api(url){const d=deferred();calls.push({url,...d});return d.promise;},
 rpLoadingShow(){},rpLoadingHide(){},rpLoadingError(){},rpMonthColRange:()=>({start:'1',end:'2'}),rpMonthlySalesFilterKey:()=> 'total',rpMonthlySalesUrl:()=>'/monthly',rpDeriveCountriesFallback:()=>[],rpPerfLogSnapshot(){}};
 const sandbox={...win,window:win};
 vm.runInNewContext([section('async function rpFetchCached(url)','function rpGetViewNode'),section('function rpClearDataCache()','// ==================== RP SNAPSHOT'),section('function rpInvalidateSnapshot()','// 显式重载入口')].join('\n'),sandbox);
 return {win,calls,ctx:sandbox};
}
test('forecast data cache promotes recently used filters rather than evicting them',async()=>{
 const h=setup();for(const url of ['A','B']){const p=h.ctx.rpFetchCached(url);h.calls.at(-1).resolve({data:url});await p;}
 assert.equal((await h.ctx.rpFetchCached('A')).data,'A');const c=h.ctx.rpFetchCached('C');h.calls.at(-1).resolve({data:'C'});await c;
 assert.deepEqual([...h.win._rpCache.data.keys()],['A','C']);assert.equal(h.calls.length,3);
});
test('invalidation rejects stale cache writes and old completion cannot delete the newer pending request',async()=>{
 const h=setup(),a=h.ctx.rpFetchCached('A');h.ctx.rpClearDataCache();const b=h.ctx.rpFetchCached('A');
 h.calls[0].resolve({data:'old'});await a;assert.equal(h.win._rpCache.data.size,0);assert.equal(h.win._rpCache.pending.size,1);
 const c=h.ctx.rpFetchCached('A');assert.equal(h.calls.length,2);h.calls[1].resolve({data:'new'});await b;await c;
 assert.equal(h.win._rpCache.data.get('A').data,'new');assert.equal(h.win._rpCache.pending.size,0);
});
test('failed forecast response is not retained as a successful cache hit',async()=>{
 const h=setup(),a=h.ctx.rpFetchCached('A');h.calls[0].resolve({success:false});await a;
 const b=h.ctx.rpFetchCached('A');assert.equal(h.calls.length,2);h.calls[1].resolve({success:true,data:[]});await b;
 assert.equal(h.win._rpCache.data.get('A').success,true);
});
function complete(h,offset,sku){h.calls[offset].resolve([{sku_code:sku}]);h.calls[offset+1].resolve({success:true,data:{[sku]:1}});h.calls[offset+2].resolve([]);h.calls[offset+3].resolve([]);}
test('old snapshot cannot replace new snapshot or clear its loading promise',async()=>{
 const h=setup(),a=h.ctx.rpBootstrapSnapshot();h.ctx.rpInvalidateSnapshot();const b=h.ctx.rpBootstrapSnapshot();
 complete(h,0,'OLD');assert.equal(await a,false);assert.equal(h.win._rpSnapshot.status,'loading');assert.ok(h.win._rpSnapshot._promise);
 complete(h,4,'NEW');assert.equal(await b,true);assert.equal(h.win._rpSnapshot.rows[0].sku_code,'NEW');
});
test('old snapshot failure does not interrupt new snapshot after invalidation',async()=>{
 const h=setup(),a=h.ctx.rpBootstrapSnapshot();h.ctx.rpInvalidateSnapshot();const b=h.ctx.rpBootstrapSnapshot();
 h.calls[0].reject(new Error('old'));assert.equal(await a,false);assert.equal(h.win._rpSnapshot.status,'loading');
 complete(h,4,'NEW');assert.equal(await b,true);
});
test('tab and mode cache hits use common context restore and save the leaving view scroll',async()=>{
 const seen=[],win={_rpSnapshot:{status:'ready'},_rpCache:{views:{}}};const ctx={window:win,rpTab:'total',rpMode:'monthly',performance:{now:()=>0},
 rpEnsurePendingSavesBeforeViewChange:async()=>true,rpCurrentViewKey:()=>ctx.rpTab+'-'+ctx.rpMode,rpSaveScroll:k=>seen.push('save:'+k),
 document:{querySelectorAll:()=>[],getElementById:()=>({style:{}})},t:(_k,v)=>v,saveRpPreferences(){},rpGetViewNode:()=>({node:{}}),
 rpShowCachedViewOrLoad:async()=>seen.push('restore:'+ctx.rpCurrentViewKey()),updateRpFieldConfigBtn(){},loadRp(){throw Error('cache hit must not load');}};
 vm.runInNewContext(section('async function switchRpTab(tab)','// 销量统计周期'),ctx);
 await ctx.switchRpTab('online');await ctx.switchRpMode('daily');
 assert.deepEqual(seen,['save:total-monthly','restore:online-monthly','save:online-monthly','restore:online-daily']);
});

function viewHarness(){
 const views={},viewOrder=[],manual={online:{sku1:12}},saveState={online:{sku1:{pending:12}}};
 const win={_rpCache:{views,viewOrder,data:new Map([['raw',{rows:[1]}]]),pending:new Map()},_rpManualStock:manual,_rpSaveState:saveState};
 const ctx={window:win,RP_MAX_DOM_VIEWS:12,RP_MAX_DOM_VIEW_CELLS:120000};
 vm.runInNewContext(section('function rpViewCellWeight(container)','function rpStoreViewNode')+section('function rpEvictOldViews(protectedKey)','function rpClearAllViews()'),ctx);
 function add(key,weight,visible=false){
  const node={isConnected:true,style:{display:visible?'block':'none'},removed:false,remove(){this.removed=true;this.isConnected=false;}};
  views[key]={node,cellWeight:weight};viewOrder.push(key);return node;
 }
 return {ctx,win,views,viewOrder,manual,saveState,add};
}
test('forecast budget keeps latest and visible view until switch, then evicts old hidden view',()=>{
 const h=viewHarness();const a=h.add('a',70000,true),b=h.add('b',10000),c=h.add('c',70000);
 h.ctx.rpEvictOldViews('c');
 assert.equal(a.removed,false);assert.equal(b.removed,true);assert.equal(c.removed,false);
 a.style.display='none';c.style.display='block';h.ctx.rpEvictOldViews('c');
 assert.equal(a.removed,true);assert.equal(c.removed,false);assert.deepEqual(h.viewOrder,['c']);
 assert.equal(h.win._rpCache.data.size,1);assert.equal(h.manual.online.sku1,12);assert.equal(h.saveState.online.sku1.pending,12);
});
test('forecast budget keeps 12 small views, evicts least recent hidden views and preserves oversized active view',()=>{
 const h=viewHarness();const nodes=[];
 for(let i=0;i<13;i++)nodes.push(h.add(String(i),100));
 h.ctx.rpEvictOldViews('12');assert.equal(h.viewOrder.length,12);assert.equal(nodes[0].removed,true);
 const giant=h.add('giant',200000,true);h.ctx.rpEvictOldViews('giant');
 assert.deepEqual(h.viewOrder,['giant']);assert.equal(giant.removed,false);
});
test('forecast cell estimate includes grouped daily headers and never reads layout geometry',()=>{
 const h=viewHarness();const row=(...spans)=>({cells:spans.map(colSpan=>({colSpan}))});
 const rows={length:1002,0:row(2,30,1),1:row(1,1,30,1),1001:row(1,1,1)};
 assert.equal(h.ctx.rpViewCellWeight({querySelector:()=>({rows})}),33066);
 assert.equal(h.ctx.rpViewCellWeight({querySelector:()=>null}),1);
});

test('forecast sort reads each live value once, batches moves, and preserves original order and ties',()=>{
 const rows=[{v:2},{v:1},{v:2},{v:null}].map(({v},i)=>({id:i,dataset:{},children:[{v}]}));
 let reads=0,writes=0;
 const tbody={querySelectorAll:()=>rows.slice(),appendChild(fragment){writes++;rows.splice(0,rows.length,...fragment.children);}};
 const ctx={rpSortCellValue:cell=>{reads++;return cell.v;},document:{createDocumentFragment:()=>({children:[],appendChild(row){this.children.push(row);}})}};
 vm.runInNewContext(section('function rpCompareSortValue','function initRpTableSort'),ctx);
 const table={tBodies:[tbody]};
 ctx.rpApplyTableSort(table,0,'asc');assert.equal(reads,4);assert.equal(writes,1);assert.deepEqual(rows.map(r=>r.id),[1,0,2,3]);
 ctx.rpApplyTableSort(table,0,'asc');assert.equal(reads,8);assert.equal(writes,1);
 ctx.rpApplyTableSort(table,0,'desc');assert.deepEqual(rows.map(r=>r.id),[0,2,1,3]);assert.equal(writes,2);
 ctx.rpApplyTableSort(table,0,'none');assert.deepEqual(rows.map(r=>r.id),[0,1,2,3]);assert.equal(reads,12);
});
test('forecast freeze scroll skips vertical events and detached lines, with no repeated selectors',()=>{
 let reads=0,writes=0,left='';
 const line={style:{set left(v){writes++;left=v;}},parentNode:null};
 const container={scrollLeft:10,querySelectorAll(){reads++;return [];},appendChild(el){el.parentNode=this;},addEventListener(){},removeEventListener(){}};
 const ctx={document:{createElement:()=>line},t:(_k,v)=>v,initFreezeLineDrag(){}};
 vm.runInNewContext(section('function renderFreezeLine','// 冻结线拖拽逻辑'),ctx);
 ctx.renderFreezeLine(container,'online',['sku'],0,[100],[0]);assert.equal(left,'90px');
 for(let i=0;i<20;i++)container._rpFreezeScrollHandler();
 assert.equal(writes,1);assert.equal(reads,1);
 container.scrollLeft=30;container._rpFreezeScrollHandler();assert.equal(left,'70px');assert.equal(writes,2);
 line.parentNode=null;container.scrollLeft=40;container._rpFreezeScrollHandler();assert.equal(writes,2);
});
test('forecast drag retry stops when detached or when retry limit is reached',()=>{
 const queue=[];const container={isConnected:true,querySelector:()=>null};
 const ctx={window:{},currentPage:'replenishment',setTimeout:fn=>queue.push(fn)};
 vm.runInNewContext(section('function initRpTableDrag','async function renderReplenishment'),ctx);
 ctx.initRpTableDrag('total',container);let calls=0;
 while(queue.length){queue.shift()();calls++;assert.ok(calls<=10);}
 assert.equal(calls,10);
 ctx.initRpTableDrag('total',container);container.isConnected=false;queue.shift()();assert.equal(queue.length,0);
});
