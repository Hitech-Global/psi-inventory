'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),storeSrc=fs.readFileSync(path.join(root,'app-perf.js'),'utf8'),app=fs.readFileSync(path.join(root,'app.js'),'utf8');
const start=app.indexOf('function _refKeyForUrl('),end=app.indexOf('// --- 登录',start);assert.ok(start>=0&&end>start);
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function setup(){
 let lang='zh';const calls=[];
 const win={location:{search:''},localStorage:{getItem:()=>null},console,setTimeout,clearTimeout,getLang:()=>lang,currentPage:'inventory',
 apiRaw(url,method,body){const d=deferred();calls.push({url,method,body,...d});return d.promise;},rpWarmInvalidateForMutation(){}};
 win.window=win;vm.runInNewContext(storeSrc,win);vm.runInNewContext(app.slice(start,end),win);
 return {win,calls,store:win.AppStore,lang(v){lang=v;},get(url,key='inventory',signature=url){return win.api(url,'GET',null,{cacheKey:key,signature,ttl:30000});}};
}
test('identical opted-in cold GETs share network and warm read hits cache',async()=>{
 const h=setup(),a=h.get('/api/inventory?country=ID'),b=h.get('/api/inventory?country=ID');
 await Promise.resolve();assert.equal(h.calls.length,1);h.calls[0].resolve({v:1});assert.equal((await a).v,1);assert.equal((await b).v,1);
 assert.equal((await h.get('/api/inventory?country=ID')).v,1);assert.equal(h.calls.length,1);
});
test('distinct filters or URL with same signature do not share; later request owns cache',async()=>{
 const h=setup(),a=h.get('/api/inventory?country=ID','inventory','shared'),b=h.get('/api/inventory?country=MY','inventory','shared');
 await Promise.resolve();assert.equal(h.calls.length,2);
 h.calls[1].resolve({v:'MY'});await b;h.calls[0].resolve({v:'ID'});await a;
 assert.equal(h.store.page.get('inventory').data.v,'MY');
});
test('mutation, explicit replacement, logout or global invalidation blocks older foreground cache writes',async()=>{
 for(const mode of ['mutation','replacement','logout','all']){
  const h=setup(),a=h.get('/api/inventory');await Promise.resolve();
  if(mode==='mutation')h.store.onMutation('PUT','/api/inventory/1',{});
  if(mode==='replacement')h.store.page.set('inventory','/api/inventory',{v:9});
  if(mode==='logout')h.store.clearSession();
  if(mode==='all')h.store.page.markDirty();
  h.calls[0].resolve({v:1});await a;
  if(mode==='replacement')assert.equal(h.store.page.get('inventory').data.v,9);
  else assert.equal(h.store.page.get('inventory'),null);
 }
});
test('language change starts a distinct pending request and rejects previous language cache write',async()=>{
 const h=setup(),a=h.get('/api/inventory');await Promise.resolve();h.lang('en');const b=h.get('/api/inventory');await Promise.resolve();
 assert.equal(h.calls.length,2);h.calls[0].resolve({v:'zh'});await a;assert.equal(h.store.page.get('inventory'),null);
 h.calls[1].resolve({v:'en'});await b;assert.equal(h.store.page.get('inventory').data.v,'en');
});
test('shared rejection propagates once without raw fallback, subsequent request retries',async()=>{
 const h=setup(),a=h.get('/api/inventory'),b=h.get('/api/inventory');await Promise.resolve();assert.equal(h.calls.length,1);
 const ra=assert.rejects(a,/HTTP 403/),rb=assert.rejects(b,/HTTP 403/);h.calls[0].reject(new Error('HTTP 403'));await Promise.all([ra,rb]);
 assert.equal(h.calls.length,1);assert.equal(h.store.page.get('inventory'),null);
 const c=h.get('/api/inventory');await Promise.resolve();assert.equal(h.calls.length,2);h.calls[1].resolve({v:2});assert.equal((await c).v,2);
});
test('unopted GETs and mutations do not use foreground cache dedupe',async()=>{
 const h=setup(),a=h.win.api('/api/replenishment-suggestions/revision'),b=h.win.api('/api/replenishment-suggestions/revision'),c=h.win.api('/api/inventory/1','PUT',{qty:1});
 assert.equal(h.calls.length,3);for(const x of h.calls)x.resolve({ok:true});await Promise.all([a,b,c]);
 assert.equal(h.store.page.get('inventory'),null);
});
test('old background refresh cannot override a later foreground load',async()=>{
 const h=setup(),d=deferred();h.store.page.set('inventory','old',{v:'old'});
 const background=h.store.page.background('inventory','old',()=>d.promise,30000);await Promise.resolve();
 const newer=h.get('/api/inventory?country=ID');await Promise.resolve();d.resolve({v:'old-bg'});await background;
 h.calls[0].resolve({v:'new'});await newer;assert.equal(h.store.page.get('inventory').data.v,'new');
});
