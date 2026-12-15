'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
function section(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return src.slice(i,j);}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function harness(){
 let timerId=0;
 const timers=new Map(),calls=[],updates=[],errors=[];
 const state={schemeId:'S1',fields:[{field_type:'formula'}],dirty:{},rows:[]};
 const ctx={state,setTimeout(fn){const id=++timerId;timers.set(id,fn);return id;},clearTimeout(id){timers.delete(id);},
 psGetCalculationRowBySku:sku=>({sku_code:sku,values:{base:10},srp_source:'manual',srp:20,value_currencies:{base:'USD'}}),
 api(url,method,body){const d=deferred();calls.push({url,method,body,...d});return d.promise;},
 updatePriceSystemFormulaPreview:(sku,preview)=>updates.push({sku,preview}),err:e=>errors.push(e.message)};
 vm.runInNewContext([section('const psFormulaPreviewTimers =','function psGetFormulaPreviewDomRow'),section('function cancelPendingPriceSystemFormulaPreviews()','function updatePriceSystemFormulaPreview'),section('async function runPriceSystemFormulaPreview','window.psMarkDirty=function')].join('\n'),ctx);
 const flush=()=>{for(const [id,fn] of [...timers]){timers.delete(id);fn();}};
 const tick=()=>new Promise(r=>setImmediate(r));
 return {state,ctx,calls,updates,errors,flush,tick,counts:()=>vm.runInNewContext('[psFormulaPreviewActive.size,psFormulaPreviewQueue.size,psFormulaPreviewInteractiveQueue.size,psFormulaPreviewSequences.size]',ctx)};
}
test('bulk previews never exceed four active requests and new interactive edit takes priority',async()=>{
 const h=harness();
 for(let i=0;i<9;i++)h.ctx.schedulePriceSystemFormulaPreview('B'+i,false);
 h.flush();assert.equal(h.calls.length,4);
 h.state.dirty.X={base:99};h.ctx.schedulePriceSystemFormulaPreview('X');h.flush();assert.equal(h.calls.length,4);
 h.calls[0].resolve({values:{x:1}});await h.tick();assert.equal(h.calls.length,5);assert.equal(h.calls[4].body.sku_code,'X');assert.equal(h.calls[4].body.context.base,99);assert.equal(h.calls[4].body.manual_srp,20);assert.equal(h.calls[4].body.value_currencies.base,'USD');
 assert.equal(h.calls[4].method,'POST');assert.match(h.calls[4].url,/\/S1\/formula\/recalculate-preview$/);
 for(let i=1;i<10;i++){assert.ok(h.calls[i]);h.calls[i].resolve({values:{x:i}});await h.tick();}
 assert.deepEqual(Array.from(h.counts()),[0,0,0,0]);assert.equal(h.updates.length,10);
});
test('new edits supersede queued tasks and in-flight results for the same SKU',async()=>{
 const h=harness();h.state.dirty.A={base:1};h.ctx.schedulePriceSystemFormulaPreview('A');h.flush();
 h.state.dirty.A={base:2};h.ctx.schedulePriceSystemFormulaPreview('A');h.flush();
 h.state.dirty.A={base:3};h.ctx.schedulePriceSystemFormulaPreview('A');h.flush();
 assert.equal(h.calls.length,1);
 h.calls[0].resolve({values:{old:true}});await h.tick();assert.equal(h.updates.length,0);assert.equal(h.calls.length,2);assert.equal(h.calls[1].body.context.base,3);
 h.calls[1].resolve({values:{new:true}});await h.tick();assert.equal(h.updates.length,1);assert.equal(h.updates[0].preview.values.new,true);assert.deepEqual(Array.from(h.counts()),[0,0,0,0]);
});
test('scheme reload cancels queued previews and discards old responses even after returning to same scheme',async()=>{
 const h=harness();for(let i=0;i<5;i++)h.ctx.schedulePriceSystemFormulaPreview('A'+i,false);
 h.flush();h.ctx.cancelPendingPriceSystemFormulaPreviews();h.ctx.schedulePriceSystemFormulaPreview('A0');h.flush();
 h.calls[0].resolve({values:{old:true}});await h.tick();assert.equal(h.calls.length,5);assert.equal(h.calls[4].body.sku_code,'A0');assert.equal(h.updates.length,0);
 for(let i=1;i<5;i++){h.calls[i].resolve({values:{new:true}});await h.tick();}
 assert.equal(h.updates.length,1);assert.deepEqual(Array.from(h.counts()),[0,0,0,0]);
});
test('preview errors release slots and stale errors are suppressed',async()=>{
 const h=harness();h.ctx.schedulePriceSystemFormulaPreview('A');h.flush();h.ctx.schedulePriceSystemFormulaPreview('A');h.flush();
 h.calls[0].reject(new Error('obsolete'));await h.tick();assert.equal(h.errors.length,0);
 h.calls[1].reject(new Error('current'));await h.tick();assert.deepEqual(h.errors,['current']);assert.deepEqual(Array.from(h.counts()),[0,0,0,0]);
 h.ctx.schedulePriceSystemFormulaPreview('A');h.flush();h.calls[2].resolve({values:{ok:true}});await h.tick();assert.equal(h.updates.length,1);
});
test('saved snapshot reuses row and field indexes while keeping detached field handling',()=>{
 const saved=section('function psApplySavedDirtySnapshot(snapshot,schemeId)','window.psSaveChanges=async function');
 assert.match(saved,/psGetCalculationRowBySku\(sku\)/);assert.doesNotMatch(saved,/state\.rows\.find|state\.fields\.find/);
 assert.equal((saved.match(/tableRow\.querySelectorAll\('input\.ps-input\[data-field\]'\)/g)||[]).length,1);
 assert.match(saved,/detached&&detached\.querySelector/);
});
