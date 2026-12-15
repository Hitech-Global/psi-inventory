'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
const initial=src.slice(src.indexOf('async function psLoadInitialData(){'),src.indexOf('window.renderPriceSystem='));
const preview=src.slice(src.indexOf('window.psReferenceFieldChanged=async function(){'),src.indexOf('window.psSaveField=async function(id){'));
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
test('initial metadata and scheme list start together, and render receives the loaded scheme list only after both finish',async()=>{
 const m=deferred(),s=deferred(),events=[],schemes=[{id:'A'}];
 const ctx={meta(){events.push('meta');return m.promise;},api(url){events.push(url);return s.promise;},loadSchemes(preferred,list){events.push('render');assert.equal(preferred,undefined);assert.equal(list,schemes);}};
 vm.runInNewContext(initial,ctx);
 const p=ctx.psLoadInitialData();assert.deepEqual(events,['meta','/api/price-system/schemes']);
 s.resolve(schemes);await Promise.resolve();assert.equal(events.length,2);
 m.resolve();await p;assert.deepEqual(events,['meta','/api/price-system/schemes','render']);
});
function setup(){
 const nodes={'ps-reference-scheme':{value:'S'},'ps-reference-field':{value:'F'},'ps-reference-preview':{innerHTML:'',textContent:''}};
 const requests=[];
 const ctx={window:{},document:{getElementById:id=>nodes[id]||null},state:{rows:[{sku_code:'A'},{sku_code:'B'},{sku_code:'C'},{sku_code:'D'}]},tr:k=>k,esc:v=>String(v),fieldText:v=>String(v),psFetchSchemeData(id,force){const d=deferred();requests.push({id,force,...d});return d.promise;}};
 vm.runInNewContext(preview,ctx);
 const data={scheme:{sales_channel:'Shop'},fields:[{field_key:'F',field_name:'Fee'},{field_key:'G',field_name:'Other'}],rows:[{sku_code:'A',values:{F:1,G:10}},{sku_code:'D',values:{F:4}},{sku_code:'A',values:{F:8,G:80}},{sku_code:'B',values:{F:2,G:20}}]};
 return {nodes,requests,ctx,data,run:()=>ctx.window.psReferenceFieldChanged()};
}
test('reference preview uses scoped cached loader, samples only three target SKUs and preserves last duplicate match',async()=>{
 const h=setup();const p=h.run();assert.equal(h.requests[0].id,'S');assert.equal(h.requests[0].force,false);
 h.requests[0].resolve(h.data);await p;
 const html=h.nodes['ps-reference-preview'].innerHTML;
 assert.match(html,/<td>A<\/td><td>8<\/td>/);assert.match(html,/<td>B<\/td><td>2<\/td>/);assert.match(html,/<td>C<\/td><td>—<\/td>/);assert.doesNotMatch(html,/<td>D<\/td>/);
});
test('late preview success or failure cannot overwrite the latest selection or a reopened modal',async()=>{
 const h=setup();const first=h.run();h.nodes['ps-reference-field'].value='G';const second=h.run();
 h.requests[1].resolve(h.data);await second;const html=h.nodes['ps-reference-preview'].innerHTML;
 assert.match(html,/<td>A<\/td><td>80<\/td>/);
 h.requests[0].reject(new Error('old failure'));await first;assert.equal(h.nodes['ps-reference-preview'].innerHTML,html);assert.notEqual(h.nodes['ps-reference-preview'].textContent,'old failure');
 const third=h.run();const old=h.nodes['ps-reference-preview'];h.nodes['ps-reference-preview']={innerHTML:'new modal',textContent:''};h.requests[2].resolve(h.data);await third;
 assert.equal(h.nodes['ps-reference-preview'].innerHTML,'new modal');assert.equal(old.innerHTML,html);
});
