'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
function section(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return src.slice(i,j);}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function setup(){
 const state={schemeId:'S',scheme:{id:'S'},fields:[{id:'old'}],rows:[{sku_code:'A'}],dirty:{},salesPeriodAvailable:true};
 let scope='u1',renders=0,opened=0,closed=0,root,scroller,view,empty,editor=true;
 const requests=[],writes=[],errors=[],toasts=[];
 const button={isConnected:true,dataset:{},textContent:'Save',getAttribute:()=> 'psSaveField("old")'};
 function makeRoot(){
  scroller={scrollTop:120,scrollLeft:440};
  view={inert:false,querySelector:()=>scroller};
  empty={textContent:'',children:[],appendChild(node){this.children.push(node);}};
  return {querySelector(sel){return sel==='.ps-scheme-view'?view:sel==='.ps-table-wrap'?scroller:empty;}};
 }
 root=makeRoot();
 const modal={classList:{contains:()=>editor}};
 const ctx={state,document:{getElementById(id){return id==='ps-main'?root:id==='modal-content'?modal:null;},querySelectorAll:()=>[button],createElement:()=>({addEventListener(_event,fn){this.click=fn;}})},
 psCurrentCacheScope:()=>scope,psEnsureCacheScope(){},cancelPendingPriceSystemFormulaPreviews(){},
 psSetDirtyState(d){state.dirty=d;},psDirtyCount:()=>Object.keys(state.dirty).length,psGetSchemeData:()=>null,
 psApplySchemeData(d){state.scheme=d.scheme;state.fields=d.fields;state.rows=d.rows;},
 psFetchSchemeData(id,force){const d=deferred();requests.push({id,force,...d});return d.promise;},
 main(){renders++;root= root;scroller={scrollTop:0,scrollLeft:0};view={inert:false,querySelector:()=>scroller};empty={textContent:'',children:[],appendChild(node){this.children.push(node);}};},
 psScheduleSchemePrefetch(){},collectFieldEditorValues:()=>({field_type:'formula',formula:'srp*2'}),
 api(url,method,body){const d=deferred();writes.push({url,method,body,...d});return d.promise;},tr:k=>k,err:e=>errors.push(e.message),
 showToast:(...args)=>toasts.push(args),closeModal(){closed++;editor=false;button.isConnected=false;}};
 ctx.window=ctx;ctx.__psFieldEditorOpenRequest=1;ctx.__psFieldEditorDirty=true;ctx.psOpenFieldsModal=()=>opened++;
 vm.runInNewContext(section('let psSchemeLoadSequence=','async function refreshDataPreservingDirty')+'\n'+section('window.psSaveField=async function(id)','window.psApplyPercentToSkus='),ctx);
 return {ctx,state,requests,writes,errors,toasts,button,get renders(){return renders;},get opened(){return opened;},get closed(){return closed;},get view(){return view;},get scroller(){return scroller;},get empty(){return empty;},changeScope(){scope='u2';},replaceRoot(){root=makeRoot();},closeEditor(){editor=false;button.isConnected=false;},tick:()=>new Promise(r=>setImmediate(r))};
}
const payload=(id='S')=>({scheme:{id},fields:[{id:'new'}],rows:[{sku_code:'A',values:{profit:3}}]});
test('field save keeps table mounted until authoritative data returns and restores scroll',async()=>{
 const h=setup(),old=h.view,p=h.ctx.psSaveField('old');
 assert.equal(h.writes.length,1);assert.equal(h.renders,0);
 h.writes[0].resolve({id:'old'});await h.tick();
 assert.equal(h.requests.length,1);assert.equal(h.requests[0].force,true);
 assert.equal(h.renders,0);assert.equal(h.view,old);assert.equal(old.inert,true);
 h.requests[0].resolve(payload());await p;
 assert.equal(h.renders,1);assert.equal(h.state.fields[0].id,'new');assert.equal(h.scroller.scrollTop,120);assert.equal(h.scroller.scrollLeft,440);
 assert.equal(h.opened,1);assert.equal(old.inert,false);assert.equal(h.writes.length,1);assert.equal(h.toasts.length,1);
});
test('failed refresh clearly distinguishes committed save and offers read-only retry',async()=>{
 const h=setup(),p=h.ctx.psSaveField('old');h.writes[0].resolve({});await h.tick();
 h.requests[0].reject(Error('network unavailable'));await p;
 assert.equal(h.state.scheme,null);assert.match(h.empty.textContent,/fieldSaved.*network unavailable/);assert.equal(h.closed,1);assert.equal(h.toasts.length,0);
 const retry=h.empty.children[0].click();assert.equal(h.requests.length,2);h.requests[1].resolve(payload());await retry;
 assert.equal(h.state.fields[0].id,'new');assert.equal(h.writes.length,1);
});
test('navigation or account switch prevents old refresh from applying data or reopening editor',async()=>{
 for(const action of ['root','scope','scheme']){
  const h=setup(),p=h.ctx.psSaveField('old');h.writes[0].resolve({});await h.tick();h.closeEditor();
  if(action==='root')h.replaceRoot();if(action==='scope')h.changeScope();if(action==='scheme')h.state.schemeId='OTHER';
  h.requests[0].resolve(payload());await p;assert.equal(h.renders,0);assert.equal(h.opened,0);
 }
});
test('newer load supersedes older same-scheme refresh',async()=>{
 const h=setup(),a=h.ctx.psRefreshSavedField('S','u1'),b=h.ctx.loadData('S',{useCache:false});
 assert.equal(h.requests.length,2);h.requests[0].resolve(payload());assert.equal(await a,false);
 h.requests[1].resolve({scheme:{id:'S'},fields:[{id:'latest'}],rows:[]});await b;
 assert.equal(h.state.fields[0].id,'latest');
});
test('dirty values created during save are not discarded, closed modal is not reopened',async()=>{
 const h=setup(),p=h.ctx.psSaveField('old');h.closeEditor();h.state.dirty={A:{srp:123}};
 h.writes[0].resolve({});await h.tick();h.requests[0].resolve(payload());await p;
 assert.equal(h.state.dirty.A.srp,123);assert.equal(h.opened,0);
});
test('failed mutation leaves editor and original table intact',async()=>{
 const h=setup(),p=h.ctx.psSaveField('old');h.writes[0].reject(Error('save rejected'));await p;
 assert.equal(h.requests.length,0);assert.equal(h.renders,0);assert.equal(h.closed,0);assert.equal(h.errors[0],'save rejected');
});
