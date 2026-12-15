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
