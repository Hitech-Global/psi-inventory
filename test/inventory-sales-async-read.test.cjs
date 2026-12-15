'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
function section(a,b){const start=src.indexOf(a),end=src.indexOf(b,start+a.length);assert.ok(start>=0&&end>start);return src.slice(start,end);}
const code=[
 section('function withInventorySalesRead(', '// 库存总表金额扩展'),
 section("app.get('/api/inventory/filter-options'",'// ==================== 寄售库存'),
 section("app.get('/api/sales-records', requireApiPermission",'// 销售明细 ID 列表'),
 section("app.get('/api/sales-records/filter-options'",'// 销售明细导入预览')
].join('\n');
const plain=x=>JSON.parse(JSON.stringify(x));
function setup(driver,delay){
 const routes=new Map(),calls=[],scopes=[];let pools=0,syncReads=0;
 function rows(sql,params){
  calls.push({sql,params:plain(params)});
  if(sql.includes('COUNT(*)'))return [{total:'12'}];
  if(sql.includes('SELECT i.*'))return [{id:'inv1',sku_code:'A',available_qty:2}];
  if(sql.includes('SELECT sr.*'))return [{id:'sale1',sku_code:'A',qty:3}];
  if(sql.includes('SELECT DISTINCT source_system'))return [{source_system:'BigSeller'}];
  if(sql.includes('SELECT DISTINCT shop_platform'))return [{shop_platform:'Shopee'}];
  if(sql.includes('SELECT DISTINCT s.brand'))return [{brand:'Netac'}];
  if(sql.includes('SELECT DISTINCT w.name'))return [{name:'W2'}];
  if(sql.includes('SELECT DISTINCT country'))return [{country:'MY'}];
  throw new Error('unexpected SQL '+sql);
 }
 const ctx={app:{get(url,perm,fn){routes.set(url,{perm,fn});}},requireApiPermission:p=>p,asyncHandler:f=>f,
 process:{env:{DB_DRIVER:driver}},query(sql,params){syncReads++;if(driver==='pg')throw new Error('PG read must not use sync query');return {rows:rows(sql,params)};},
 withAsyncPoolClient:async fn=>{pools++;return fn(async(sql,params)=>{if(delay)await delay;return rows(sql,params);});},
 buildSalesRecordsWhere(req){assert.equal(req.query.brand,'Netac');return {sql:' AND sr.sku_code LIKE ? AND sr.country IN (?)',params:['%A%','ID']};},
 buildSalesDataScopeFilter(_req,prefix){scopes.push(prefix);return {sql:' AND '+(prefix?prefix+'.':'')+'country IN (?)',params:['ID']};}};
 vm.runInNewContext(code,ctx);
 return {calls,scopes,get pools(){return pools;},get syncReads(){return syncReads;},async get(url,query){const route=routes.get(url);let payload;await route.fn({query},{json(v){payload=plain(v);}});return {payload,perm:route.perm};}};
}
test('inventory list and cascading filter options retain SQL, parameters, selected values and permissions in PG and SQLite',async()=>{
 const pg=setup('pg'),sq=setup('sqlite');
 for(const [route,query] of [['/api/inventory',{country:'ID',warehouse:'W1',brand:'Redragon',keyword:'A'}],['/api/inventory/filter-options',{country:'ID',warehouse:'W1',brand:'Redragon'}]]){
  const p=await pg.get(route,query),s=await sq.get(route,query);assert.deepEqual(p,s);assert.equal(p.perm,'inventory_view');
  if(route.endsWith('filter-options'))assert.deepEqual(p.payload,{countries:['ID','MY'],warehouses:['W1','W2'],brands:['Redragon','Netac']});
 }
 assert.deepEqual(pg.calls,sq.calls);assert.equal(pg.pools,2);assert.equal(pg.syncReads,0);assert.equal(sq.syncReads,4);
 assert.deepEqual(pg.calls[0].params,['ID','W1','Redragon','%A%','%A%']);assert.match(pg.calls[0].sql,/ORDER BY i.sku_code$/);
 assert.match(pg.calls[2].sql,/w.status = 'active'/);assert.deepEqual(pg.calls[2].params,['ID','Redragon']);
});
test('sales list retains scope predicate, count order, pagination and response types; filters keep SKU master brand',async()=>{
 const pg=setup('pg'),sq=setup('sqlite');
 for(const route of ['/api/sales-records','/api/sales-records/filter-options']){
  const q={brand:'Netac',limit:'25',offset:'2'};const p=await pg.get(route,q),s=await sq.get(route,q);assert.deepEqual(p,s);assert.equal(p.perm,'outbound_view');
  if(route==='/api/sales-records')assert.deepEqual(p.payload,{rows:[{id:'sale1',sku_code:'A',qty:3}],total:'12',limit:25,offset:2});
 }
 assert.deepEqual(pg.calls,sq.calls);assert.equal(pg.pools,2);assert.equal(pg.syncReads,0);assert.equal(sq.syncReads,6);
 assert.match(pg.calls[0].sql,/SELECT COUNT\(\*\).*sr.country IN/);assert.doesNotMatch(pg.calls[0].sql,/LEFT JOIN/);
 assert.match(pg.calls[1].sql,/ORDER BY sr.order_date DESC, sr.created_at DESC LIMIT 25 OFFSET 2$/);
 assert.deepEqual(pg.calls[1].params,['%A%','ID']);assert.deepEqual(pg.scopes,['','sr']);
 assert.match(pg.calls[4].sql,/JOIN skus s ON s.sku_code = sr.sku_code.*sr.country IN/);
});
test('PG route yields while a database read is pending',async()=>{
 let release;const delay=new Promise(r=>{release=r;});const h=setup('pg',delay);
 let completed=false;const p=h.get('/api/inventory',{}).then(()=>{completed=true;});
 await new Promise(r=>setImmediate(r));assert.equal(completed,false);assert.equal(h.syncReads,0);
 release();await p;assert.equal(completed,true);
});
