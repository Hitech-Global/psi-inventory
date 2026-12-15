'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
function slice(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return src.slice(i,j);}
const catalog=slice('const PS_SCHEME_DATA_TTL=','function psFetchSchemeData(id,force)');
const ref=slice('window.psReferenceSourceChanged=async function','window.psReferenceFieldChanged=async function');
const copy=slice('window.psLoadFieldCopySource=async function','window.psFieldCopySourceChanged=function');
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function setup(){
 const calls=[],win={currentUser:{id:'u1',permissions:['ci_amount_view']},tr:k=>k,api(url){const d=deferred();calls.push({url,...d});return d.promise;}};
 win.window=win;
 vm.runInNewContext(catalog,win);
 return {win,calls,load:id=>win.psFetchSchemeFieldCatalog(id),invalidate:()=>win.psInvalidateAllSchemeCaches()};
}
const payload=(id,key='FOB')=>({scheme:{id,currency:'USD'},fields:[{id:'f',field_key:key,field_name:key,field_type:'amount',unit:'USD',display_format:'amount',decimal_places:2}]});
test('simultaneous field catalog reads share one request, without caching completed results',async()=>{
 const h=setup(),a=h.load('S'),b=h.load('S');assert.equal(a,b);assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'/api/price-system/schemes/S/fields');
 h.calls[0].resolve(payload('S'));assert.equal((await a).fields[0].field_key,'FOB');await b;
 const c=h.load('S');assert.equal(h.calls.length,2);h.calls[1].resolve(payload('S','SRP'));assert.equal((await c).fields[0].field_key,'SRP');
});
test('different schemes do not share requests; failed reads allow retry',async()=>{
 const h=setup(),a=h.load('A'),b=h.load('B');assert.equal(h.calls.length,2);const failure=assert.rejects(a,/network/);
 h.calls[0].reject(new Error('network'));h.calls[1].resolve(payload('B'));await failure;assert.equal((await b).scheme.id,'B');
 const c=h.load('A');assert.equal(h.calls.length,3);h.calls[2].resolve(payload('A'));await c;
});
test('mutation invalidation rejects stale catalog data and retries with current generation',async()=>{
 const h=setup(),a=h.load('A');h.invalidate();const b=h.load('A');assert.equal(h.calls.length,2);
 h.calls[0].resolve(payload('A','OLD'));await Promise.resolve();
 h.calls[1].resolve(payload('A','NEW'));assert.equal((await a).fields[0].field_key,'NEW');assert.equal((await b).fields[0].field_key,'NEW');assert.equal(h.calls.length,2);
});
test('scope change prevents old account data from being returned',async()=>{
 const h=setup(),a=h.load('A');const rejection=assert.rejects(a,/saveFailed/);h.win.currentUser={id:'u2',permissions:[]};
 const b=h.load('A');h.calls[0].resolve(payload('A','PRIVATE'));h.calls[1].resolve(payload('A','PUBLIC'));await rejection;assert.equal((await b).fields[0].field_key,'PUBLIC');
});
function modalHarness(){
 const h=setup(),w=h.win,nodes={'ps-reference-scheme':{value:'A'},'ps-reference-field':{value:'',disabled:false,innerHTML:''},'ps-reference-preview':{textContent:''},'ps-field-unit':{value:''},'ps-field-display-format':{value:''},'ps-field-decimal-places':{value:''},'modal-content':{classList:{contains:()=>true}}};
 w.document={getElementById:id=>nodes[id]||null};w.state={schemeId:'TARGET',fieldCopySourceId:'A'};w.esc=String;w.psReferenceFieldChanged=async()=>{};w.psRenderFieldCopyModal=()=>{};w.psFieldCopyExistsInTarget=()=>false;
 vm.runInNewContext(ref+'\n'+copy,w);return {...h,nodes};
}
test('reference source late failure cannot disable current source fields',async()=>{
 const h=modalHarness(),w=h.win;const a=w.psReferenceSourceChanged(false);h.nodes['ps-reference-scheme'].value='B';const b=w.psReferenceSourceChanged(false);
 h.calls[1].resolve(payload('B','NEW'));await b;assert.equal(h.nodes['ps-reference-field'].disabled,false);assert.equal(h.nodes['ps-reference-field'].value,'NEW');
 h.calls[0].reject(new Error('old failure'));await a;assert.equal(h.nodes['ps-reference-field'].disabled,false);assert.notEqual(h.nodes['ps-reference-preview'].textContent,'old failure');
});
test('reopened reference modal and replaced target scheme ignore obsolete responses',async()=>{
 const h=modalHarness(),w=h.win;const a=w.psReferenceSourceChanged(false);
 h.nodes['ps-reference-field']={value:'fresh',disabled:false,innerHTML:'fresh'};h.calls[0].resolve(payload('A','OLD'));await a;
 assert.equal(h.nodes['ps-reference-field'].value,'fresh');
 const b=w.psReferenceSourceChanged(false);w.state.schemeId='OTHER';h.calls[1].resolve(payload('A','OLD'));await b;assert.notEqual(h.nodes['ps-reference-field'].value,'OLD');
});
test('field copy source switching keeps latest field list and selection',async()=>{
 const h=modalHarness(),w=h.win;const a=w.psLoadFieldCopySource('A');w.state.fieldCopySourceId='B';const b=w.psLoadFieldCopySource('B');
 h.calls[1].resolve(payload('B','NEW'));await b;assert.equal(w.state.fieldCopyFields[0].field_key,'NEW');
 h.calls[0].resolve(payload('A','OLD'));await a;assert.equal(w.state.fieldCopyFields[0].field_key,'NEW');assert.equal(w.state.fieldCopyLoading,false);
});

test('category formula preview ignores older responses, changed formulas and replaced editor nodes',async()=>{
 const calls=[],updates=[],preview={textContent:''},rule={formula:'fob*2',categories:['Mouse']};
 const nodes={'ps-formula-rule-preview-0':preview,'ps-field-key':{value:'profit'}};
 const w={state:{schemeId:'S',scheme:{currency:'IDR'}},__psFieldEditorOpenRequest:1,__psFormulaRulesDraft:[rule],document:{getElementById:id=>nodes[id]||null},formulaPreviewRow:()=>null,formulaPreviewRequest(){const d=deferred();calls.push(d);return d.promise;},psUpdateFormulaFxPanel(...args){updates.push(args);},tr:k=>k,fmt:String,formulaExchangeRateLabel:()=> 'rate'};
 w.window=w;vm.runInNewContext(slice('const psRulePreviewRequests=','let psFieldEditorCategoryCache='),w);
 const a=w.psPreviewFormulaRule(0),b=w.psPreviewFormulaRule(0);
 calls[1].resolve({result:20,exchange_rate_meta:{rate:2}});await b;
 const label=preview.textContent;assert.match(label,/20/);assert.equal(updates.length,1);
 calls[0].resolve({result:10,exchange_rate_meta:{rate:1}});await a;assert.equal(preview.textContent,label);assert.equal(updates.length,1);
 const c=w.psPreviewFormulaRule(0);rule.formula='fob*3';preview.textContent='edited';calls[2].resolve({result:30,exchange_rate_meta:{rate:3}});await c;assert.equal(preview.textContent,'edited');assert.equal(updates.length,1);
 const d=w.psPreviewFormulaRule(0);nodes['ps-formula-rule-preview-0']={textContent:'new modal'};calls[3].reject(Error('old error'));await d;assert.equal(nodes['ps-formula-rule-preview-0'].textContent,'new modal');
 const e=w.psPreviewFormulaRule(0);w.__psFieldEditorOpenRequest++;nodes['ps-formula-rule-preview-0'].textContent='left';calls[4].resolve({result:40,exchange_rate_meta:{rate:4}});await e;assert.equal(nodes['ps-formula-rule-preview-0'].textContent,'left');assert.equal(updates.length,1);
});
test('route release clears editor timers, retained DOM range and pending request identities',()=>{
 const cancelled=[],w={__psFormulaPreviewTimer:42,__psFormulaPreviewSeq:4,__psFieldEditorOpenRequest:6,__psFormulaTargetInput:{},__psFormulaTargetRange:{},_psSchemeCache:{prefetchGeneration:2},clearTimeout:id=>cancelled.push(id),psDestroySalesPeriodPicker(){},psHideProjectedWacPopover(){},psReleaseCalculationPopoverResources(){},cancelPendingPriceSystemFormulaPreviews(){},psSchemeLoadSequence:9};
 w.window=w;vm.runInNewContext(slice('window.psReleasePageResources=function(){','function psMountSalesPeriodPicker'),w);
 w.psReleasePageResources();assert.deepEqual(cancelled,[42]);assert.equal(w.__psFormulaPreviewTimer,null);assert.equal(w.__psFormulaTargetInput,null);assert.equal(w.__psFormulaTargetRange,null);assert.equal(w.__psFormulaPreviewSeq,5);assert.equal(w.__psFieldEditorOpenRequest,7);assert.equal(w.psSchemeLoadSequence,10);assert.equal(w._psSchemeCache.prefetchGeneration,3);
});
