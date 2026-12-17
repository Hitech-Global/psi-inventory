'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
const price=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
function section(src,a,b){const i=src.indexOf(a),j=src.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return src.slice(i,j);}
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
test('route cleanup destroys only transient controls for the departing page',()=>{
 const seen=[],ctx={window:{psReleasePageResources:()=>seen.push('price')},releaseInvLayoutResources:()=>seen.push('inventory'),_salesLoadSeq:0,stopRpRevisionPolling:()=>seen.push('poll'),rpDestroySalesPeriodPicker:()=>seen.push('picker')};
 vm.runInNewContext(section(app,'function releasePageTransientResources(page)','// --- 页面路由 ---'),ctx);
 ctx.releasePageTransientResources('inventory');assert.deepEqual(seen,['inventory']);seen.length=0;
 ctx.releasePageTransientResources('outbound');assert.equal(ctx._salesLoadSeq,1);
 ctx.releasePageTransientResources('replenishment');ctx.releasePageTransientResources('price-system');assert.deepEqual(seen,['poll','picker','price']);
 const p={window:{_psSchemeCache:{prefetchGeneration:2}},psDestroySalesPeriodPicker:()=>seen.push('pspicker'),psHideProjectedWacPopover:()=>seen.push('wac'),psReleaseCalculationPopoverResources:()=>seen.push('calc'),cancelPendingPriceSystemFormulaPreviews:()=>seen.push('preview'),psSchemeLoadSequence:5};
 vm.runInNewContext(section(price,'window.psReleasePageResources=function','function psMountSalesPeriodPicker'),p);
 p.window.psReleasePageResources();assert.deepEqual(seen.slice(-4),['pspicker','wac','calc','preview']);assert.equal(p.psSchemeLoadSequence,6);assert.equal(p.window._psSchemeCache.prefetchGeneration,3);
});
function pollHarness(){
 const requests=[],cleared=[],intervals=[];let table={},reload=0;
 const ctx={window:{_rpDataRevision:'1'},document:{visibilityState:'visible',getElementById:()=>table},
 api(){const d=deferred();requests.push(d);return d.promise;},setInterval(fn){intervals.push(fn);return intervals.length;},clearInterval(id){cleared.push(id);},
 rpDrainAllPending:async()=>true,rpInvalidateWarmViews(){reload++;},rpBootstrapSnapshot:async()=>true,loadRpWithHistorical:async()=>{},loadRpSummary:async()=>{}};
 vm.runInNewContext(section(app,'var _rpRevisionPollTimer=null;','// 读取某渠道某行'),ctx);
 return {ctx,requests,cleared,intervals,replace(){table={};},get reload(){return reload;},tick:()=>new Promise(r=>setImmediate(r))};
}
test('stopping forecast polling immediately clears interval and invalidates outstanding response',async()=>{
 const h=pollHarness();h.ctx.startRpRevisionPolling();assert.equal(h.requests.length,1);
 h.ctx.stopRpRevisionPolling();assert.deepEqual(h.cleared,[1]);
 h.requests[0].resolve({revision:'2'});await h.tick();assert.equal(h.reload,0);assert.equal(h.ctx.window._rpDataRevision,'1');
});
test('returning to forecast with a different table rejects old response and continues polling',async()=>{
 const h=pollHarness();h.ctx.startRpRevisionPolling();h.replace();
 h.requests[0].resolve({revision:'2'});await h.tick();assert.equal(h.reload,0);
 await (async()=>{const p=h.ctx.rpCheckDataRevision();h.requests[1].resolve({revision:'3'});await p;})();
 assert.equal(h.reload,1);assert.equal(h.ctx.window._rpDataRevision,'3');
});
function previewHarness(){
 const created=[],revoked=[],listeners=new Set(),observers=[];let root=null,shown=false,html='';
 const overlay={classList:{contains:()=>shown}},content={};
 function notify(){for(const o of observers)if(!o.dead)o.fn([]);}
 const ctx={normalizeAttachments:files=>files,t:(_k,v)=>v,esc:String,showToast(){},atob:global.atob,Uint8Array,Blob,
 URL:{createObjectURL(){const u='blob:test-'+(created.length+1);created.push(u);return u;},revokeObjectURL:u=>revoked.push(u)},
 document:{getElementById:id=>id==='modal-overlay'?overlay:id==='modal-content'?content:null,querySelector:()=>root,
 addEventListener(_k,fn){listeners.add(fn);},removeEventListener(_k,fn){listeners.delete(fn);}},
 MutationObserver:class{constructor(fn){this.fn=fn;this.dead=false;observers.push(this);}observe(){}disconnect(){this.dead=true;}},
 openModal(_title,body){if(root)root.isConnected=false;root={isConnected:true,textContent:'preview'};shown=true;html=body;},
 closeModal(){shown=false;notify();}};
 vm.runInNewContext(section(app,'function _attFmtSize(b)','// ---- 通用附件上传组件 ----'),ctx);
 return {ctx,created,revoked,listeners,observers,get root(){return root;},get html(){return html;},notify,
 replace(){if(root)root.isConnected=false;root={isConnected:true,textContent:'other modal'};shown=true;notify();}};
}
const pdf=n=>({name:n+'.pdf',type:'application/pdf',dataUrl:'data:application/pdf;base64,AA=='});
test('switching PDF previews releases previous owned Blob URL and closing releases current one',()=>{
 const h=previewHarness();h.ctx.openAttachmentPreview([pdf('A'),pdf('B')]);h.notify();
 assert.deepEqual(h.created,['blob:test-1']);assert.deepEqual(h.revoked,[]);assert.match(h.html,/blob:test-1/);
 h.ctx._attSwitch(1);h.notify();assert.deepEqual(h.revoked,['blob:test-1']);assert.match(h.html,/blob:test-2/);
 const old=h.root;h.ctx.closeModal();assert.deepEqual(h.revoked,['blob:test-1','blob:test-2']);assert.equal(old.textContent,'');assert.equal(h.listeners.size,0);
 h.ctx._attPreviewCleanup();assert.equal(h.revoked.length,2);
});
test('replacement modal cleans previous preview without touching new modal or external Blob URLs',()=>{
 const h=previewHarness();h.ctx.openAttachmentPreview([pdf('A')]);h.notify();h.replace();
 assert.deepEqual(h.revoked,['blob:test-1']);assert.equal(h.root.textContent,'other modal');assert.equal(h.listeners.size,0);
 h.ctx.openAttachmentPreview([{name:'external.pdf',type:'application/pdf',dataUrl:'blob:externally-owned'}]);h.ctx.closeModal();
 assert.deepEqual(h.revoked,['blob:test-1']);
});

test('sales page starts data read before filter metadata resolves',async()=>{
 const calls=[],table={},content={},d=deferred();
 const ctx={currentPage:'outbound',window:{__psiPageRenderEpoch:1,__psiPageContent(epoch){assert.equal(epoch,1);return content;}},document:{getElementById:id=>id==='sr-table'?table:id==='content-inner'?content:null},
 t:(_k,v)=>v,hasPermission:()=>false,api(url){calls.push(url);return d.promise;},
 updateSalesBatchBar(){calls.push('selection');},loadSales(){calls.push('list');},console};
 vm.runInNewContext(section(app,'let salesDataCache = [];','let salesCurrentPage = 1;'),ctx);
 const p=ctx.renderOutbound();
 assert.deepEqual(calls,['selection','list','/api/sales-records/filter-options']);
 d.resolve({});await p;
});
test('older sales responses and responses for departed pages cannot overwrite current table',async()=>{
 const requests=[],table={innerHTML:''},flash=[];
 const ctx={currentPage:'outbound',_salesLoadSeq:0,salesCurrentPage:1,SALES_PAGE_SIZE:500,salesDataCache:[],salesAllFilteredIds:[],salesSelectAllMode:false,
 document:{getElementById:id=>id==='sr-table'?table:null},buildSalesFilterParams:()=>new URLSearchParams(),
 api(){const d=deferred();requests.push(d);return d.promise;},updateSalesBatchBar(){},t:(_k,v)=>v,esc:String,fmtDate:String,showFlash:e=>flash.push(e)};
 vm.runInNewContext(section(app,'async function loadSales(opts)','function salesGotoPage(page)'),ctx);
 const first=ctx.loadSales(),second=ctx.loadSales();
 requests[1].resolve({rows:[{id:'new',order_no:'new'}],total:1});await second;
 assert.equal(ctx.salesDataCache[0].id,'new');
 requests[0].resolve({rows:[{id:'old'}],total:1});await first;
 assert.equal(ctx.salesDataCache[0].id,'new');
 const third=ctx.loadSales();ctx.currentPage='dashboard';
 requests[2].resolve({rows:[{id:'departed'}],total:1});await third;
 assert.equal(ctx.salesDataCache[0].id,'new');assert.equal(flash.length,0);
});
test('inventory resize work is frame-coalesced and observer disconnected on departure',()=>{
 const elements=Object.fromEntries(['inv-table','inv-body-wrap','inv-thead-wrap','inv-body-table','inv-head-table'].map(id=>[id,{}]));
 const frames=new Map(),listeners=new Set();let next=0,layouts=0,observer;
 const ctx={currentPage:'inventory',document:{getElementById:id=>elements[id]},
 window:{addEventListener:(_k,fn)=>listeners.add(fn),removeEventListener:(_k,fn)=>listeners.delete(fn)},
 requestAnimationFrame(fn){frames.set(++next,fn);return next;},cancelAnimationFrame:id=>frames.delete(id),clearTimeout(){},
 ResizeObserver:class{constructor(fn){this.fn=fn;observer=this;}observe(target){this.target=target;}disconnect(){this.disconnected=true;}},
 _syncInvHeaderInternal(){layouts++;}};
 vm.runInNewContext(section(app,'let _invKwTimer = null;','function debouncedInvKeyword()')+section(app,'function scheduleInvHeaderSync()','// P1-2(R4)'),ctx);
 ctx.syncInvHeader();assert.equal(layouts,1);assert.equal(frames.size,1);
 observer.fn([{target:elements['inv-table'],contentRect:{width:800}}]);ctx.scheduleInvHeaderSync();
 assert.equal(frames.size,1);
 const [id,fn]=frames.entries().next().value;frames.delete(id);fn();assert.equal(layouts,2);
 observer.fn([{target:elements['inv-table'],contentRect:{width:800}}]);assert.equal(frames.size,0);
 observer.fn([{target:elements['inv-table'],contentRect:{width:900}}]);assert.equal(frames.size,1);
 ctx.releaseInvLayoutResources();assert.equal(frames.size,0);assert.equal(listeners.size,0);assert.equal(observer.disconnected,true);
});
