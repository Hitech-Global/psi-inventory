'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','app-perf.js'),'utf8');
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function setup(){const sandbox={location:{search:''},localStorage:{getItem:()=>null},console,setTimeout,clearTimeout,currentPage:'inventory'};sandbox.window=sandbox;vm.runInNewContext(src,sandbox);return sandbox.AppStore;}
test('same cache entry shares one background network request and redraws once',async()=>{
 const s=setup(),d=deferred();let calls=0,draws=0;s.page.set('inventory','ID',{v:1});s.page.onRefresh('inventory',()=>draws++);
 const fetch=()=>{calls++;return d.promise;};
 const first=s.page.background('inventory','ID',fetch,30000),second=s.page.background('inventory','ID',fetch,30000);
 assert.equal(first,second);await Promise.resolve();assert.equal(calls,1);d.resolve({v:2});await first;assert.equal(draws,1);assert.equal(s.page.get('inventory').data.v,2);
});
test('mutation invalidation blocks stale response and preserves dirty state; later refresh still succeeds',async()=>{
 const s=setup(),d=deferred();s.page.set('inventory','ID',{v:1});
 const p=s.page.background('inventory','ID',()=>d.promise,30000);await Promise.resolve();
 s.onMutation('PUT','/api/inventory/row-1',{});d.resolve({v:2});await p;
 assert.equal(s.page.get('inventory').dirty,true);assert.equal(s.page.get('inventory').data.v,1);
 await s.page.background('inventory','ID',async()=>({v:3}),30000);assert.equal(s.page.get('inventory').dirty,false);assert.equal(s.page.get('inventory').data.v,3);
});
test('new foreground data, filter replacement, eviction and logout each reject old refresh responses',async()=>{
 for(const action of ['replace','filter','evict','logout','dirty-all']){
  const s=setup(),d=deferred();let draws=0;s.page.set('inventory','ID',{v:1});s.page.onRefresh('inventory',()=>draws++);
  const p=s.page.background('inventory','ID',()=>d.promise,30000);await Promise.resolve();
  if(action==='replace')s.page.set('inventory','ID',{v:3});
  if(action==='filter')s.page.set('inventory','MY',{v:3});
  if(action==='evict'){for(let i=0;i<6;i++)s.page.set('p'+i,'x',{v:i});}
  if(action==='logout'){s.clearSession();s.page.set('inventory','ID',{v:3});}
  if(action==='dirty-all')s.page.markDirty();
  d.resolve({v:2});await p;
  assert.equal(draws,0);
  if(action==='evict')assert.equal(s.page.get('inventory'),null);
  else if(action==='dirty-all'){assert.equal(s.page.get('inventory').dirty,true);assert.equal(s.page.get('inventory').data.v,1);}
  else assert.equal(s.page.get('inventory').data.v,3);
 }
});
test('failed background request releases dedupe token without replacing data',async()=>{
 const s=setup();s.page.set('inventory','ID',{v:1});
 await s.page.background('inventory','ID',async()=>{throw Error('network');},30000);
 assert.equal(s.page.get('inventory').data.v,1);
 await s.page.background('inventory','ID',async()=>({error:'bad'}),30000);assert.equal(s.page.get('inventory').data.v,1);
 await s.page.background('inventory','ID',async()=>({v:2}),30000);assert.equal(s.page.get('inventory').data.v,2);
});

test('shared snapshot size budget evicts least recent entry without copying payload',()=>{
 const s=setup(),large='x'.repeat(1500000),a={large},b={large},c={large};
 s.page.set('a','a',a);s.page.set('b','b',b);assert.equal(s.page.hit('a','a',30000),a);
 s.page.set('c','c',c);
 assert.equal(s.page.get('b'),null);assert.equal(s.page.get('a').data,a);assert.equal(s.page.get('c').data,c);
 const stats=s.page.stats();assert.equal(stats.entries,2);assert.ok(stats.estimatedBytes<=stats.budgetBytes);
});
test('size eviction invalidates outstanding background request without affecting active consumer',async()=>{
 const s=setup(),d=deferred();s.page.set('inventory','ID',{large:'x'.repeat(1500000)});
 let draws=0;s.page.onRefresh('inventory',()=>draws++);
 const p=s.page.background('inventory','ID',()=>d.promise,30000);await Promise.resolve();
 s.page.set('b','b',{large:'b'.repeat(1500000)});s.page.set('c','c',{large:'c'.repeat(1500000)});
 assert.equal(s.page.get('inventory'),null);d.resolve({v:2});await p;
 assert.equal(s.page.get('inventory'),null);assert.equal(draws,0);
});
test('oversized newest response remains intact and bounded estimation handles complex data',()=>{
 const s=setup();s.page.set('small','a',{v:1});const large={value:'x'.repeat(5000000)};
 s.page.set('large','b',large);assert.equal(s.page.get('large').data,large);assert.equal(s.page.stats().entries,1);
 assert.ok(s.page.stats().estimatedBytes>s.page.stats().budgetBytes);
 const complex={rows:Array.from({length:60000},()=>1)};s.page.set('complex','c',complex);
 assert.equal(s.page.stats().entries,1);assert.equal(s.page.get('complex').data,complex);
 s.clearSession();assert.equal(s.page.stats().entries,0);assert.equal(s.page.stats().estimatedBytes,0);
});
