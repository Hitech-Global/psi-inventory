'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
const read=src.slice(src.indexOf('function readPOCreationSkuPrices('),src.indexOf('function insertPOCreationItems('));
const edit=src.slice(src.indexOf('function writePOExistingRows('),src.indexOf("app.delete('/api/purchase-orders/:id'"));
function harness({existing=[],currency='USD',linked=false,fromSuggestion=0,driver='sqlite'}={}){
 let handler,seq=0,status=200,response,reads=[],writes=[],sync=[],transit=0;
 const ctx={process:{env:{DB_DRIVER:driver}},app:{put(_url,_perm,fn){handler=fn;}},requireApiPermission:()=>()=>{},asyncHandler:f=>f,
 genId:p=>p+(++seq),
 queryOne(sql,params){
   if(sql.includes('FROM purchase_orders'))return {id:params[0],currency,from_suggestion:fromSuggestion,supplier_id:'S',supplier_name:'Supplier',brand:'Brand',country:'ID',target_warehouse:'W'};
   if(sql.includes('FROM proforma_invoices'))return linked?{ok:1}:null;
   throw Error('unexpected single-row query '+sql);
 },
 query(sql,params){
   if(sql.includes('FROM purchase_order_items'))return {rows:existing};
   if(sql.includes('FROM skus')){reads.push({sql,params});return {rows:params.filter(s=>s!=='missing').map(sku_code=>({sku_code,purchase_price_usd:7,purchase_price_rmb:42}))};}
   throw Error('unexpected query '+sql);
 },
 run(sql,params){writes.push({sql,params});},collectPOForecastKeys:()=>[{sku_code:'A',country:'ID'}],
 refreshForecastAfterProcurementMutationBestEffort:async(keys,source)=>{sync.push({keys,source});return {success:true};},
 updateInventoryTransitDataAsync:async()=>{transit++;},console};
 vm.runInNewContext(read+'\n'+edit,ctx);
 return {reads,writes,sync,get transit(){return transit;},async put(body){await handler({params:{id:'PO'},body},{status(c){status=c;return this;},json(v){response=v;return this;}});return {status,response};}};
}
test('PO edit reads current prices once for 50 new lines and keeps historical price and transferred PI quantity',async()=>{
 const h=harness({linked:true,existing:[{id:'old',sku_code:'A',unit_price:2,transferred_pi_qty:3}],fromSuggestion:1});
 const items=[{id:'old',sku_code:'A',po_qty:5,remark:'keep',forecast_turnover_months:2},...Array.from({length:50},(_,i)=>({sku_code:'new'+i,po_qty:2}))];
 const r=await h.put({po_no:'P1',currency:'USD',items});
 assert.equal(r.status,200);assert.equal(h.reads.length,1);assert.equal(h.reads[0].params.length,50);
 assert.ok(!h.reads[0].params.includes('A'));
 const old=h.writes.find(w=>w.sql.startsWith('UPDATE purchase_order_items'));
 assert.deepEqual(Array.from(old.params),[5,2,10,2,2,'keep','old']);
 const inserted=h.writes.filter(w=>w.sql.startsWith('INSERT INTO purchase_order_items'));
 assert.equal(inserted.length,1);assert.equal(inserted[0].params.length,550);assert.equal(inserted[0].params[5],7);
 assert.equal(inserted[0].params[49*11+3],'new49');
 assert.equal(h.writes.at(-1).params[0],710);
 assert.equal(h.sync[0].source,'PO-PUT');assert.equal(h.sync[0].keys.length,2);
});
test('existing-only edit skips price query; IDR new item uses zero without reading foreign price',async()=>{
 const existing=[{id:'old',sku_code:'A',unit_price:8,transferred_pi_qty:0}];
 const h=harness({existing});assert.equal((await h.put({items:[{id:'old',sku_code:'A',po_qty:3}]})).status,200);
 assert.equal(h.reads.length,0);assert.equal(h.writes.at(-1).params[0],24);assert.equal(h.transit,1);
 const idr=harness({currency:'IDR'});assert.equal((await idr.put({items:[{sku_code:'B',po_qty:4}]})).status,200);
 assert.doesNotMatch(idr.reads[0].sql,/purchase_price_/);assert.equal(idr.writes.at(-1).params[0],0);
});
test('linked PI and currency protections reject before writing; missing SKU prevents detail writes',async()=>{
 const existing=[{id:'old',sku_code:'A',unit_price:2,transferred_pi_qty:3}];
 for(const body of [{country:'MY'},{items:[]},{items:[{id:'old',sku_code:'B',po_qty:5}]},{items:[{id:'old',sku_code:'A',po_qty:2}]},{currency:'RMB'}]){
   const h=harness({existing,linked:true});assert.equal((await h.put(body)).status,400);assert.equal(h.writes.length,0);assert.equal(h.reads.length,0);
 }
 const h=harness();const r=await h.put({items:[{sku_code:'missing',po_qty:1}]});assert.equal(r.status,400);
 assert.equal(h.writes.filter(w=>w.sql.includes('purchase_order_items')).length,0);
});
test('replacement reads locked currency and large lookup is bounded; duplicate linked id retains first-match protection',async()=>{
 const h=harness({currency:'RMB',existing:[{id:'old',sku_code:'A',unit_price:2,transferred_pi_qty:0}]});
 const items=[{id:'old',sku_code:'B',po_qty:1},...Array.from({length:200},(_,i)=>({sku_code:'new'+i,po_qty:1}))];
 assert.equal((await h.put({items})).status,200);assert.deepEqual(h.reads.map(x=>x.params.length),[200,1]);assert.equal(h.writes.at(-1).params[0],201*42);
 assert.deepEqual(h.writes.filter(w=>w.sql.startsWith('INSERT INTO purchase_order_items')).map(w=>w.params.length),[880,880,451]);
 const guarded=harness({existing:[{id:'old',sku_code:'A',unit_price:2,transferred_pi_qty:3}],linked:true});
 assert.equal((await guarded.put({items:[{id:'old',sku_code:'A',po_qty:2},{id:'old',sku_code:'A',po_qty:5}]})).status,400);
 assert.equal(guarded.writes.length,0);
});

test('PO edit flushes new rows before updating existing rows and preserves historical values and input totals',async()=>{
 const h=harness({existing:[{id:'old',sku_code:'A',unit_price:2.5,transferred_pi_qty:3}],linked:true});
 const items=[{sku_code:'B',po_qty:2},{sku_code:'C',po_qty:4},{id:'old',sku_code:'A',po_qty:5,forecast_turnover_months:3,remark:'keep'},{sku_code:'D',po_qty:6}];
 assert.equal((await h.put({po_no:'P2',items})).status,200);
 const writes=h.writes.filter(w=>/^(INSERT INTO|UPDATE) purchase_order_items/.test(w.sql));
 assert.equal(writes.length,3);
 assert.match(writes[0].sql,/^INSERT INTO/);assert.match(writes[1].sql,/^UPDATE/);assert.match(writes[2].sql,/^INSERT INTO/);
 assert.deepEqual(Array.from(writes[0].params),['poi1','PO','P2','B',2,7,14,0,2,0,'','poi2','PO','P2','C',4,7,28,0,4,0,'']);
 assert.deepEqual(Array.from(writes[1].params),[5,2.5,12.5,2,3,'keep','old']);
 assert.deepEqual(Array.from(writes[2].params),['poi3','PO','P2','D',6,7,42,0,6,0,'']);
 assert.equal(h.writes.at(-1).params[0],96.5);
});

test('PostgreSQL batches 201 ordinary existing rows without changing historical totals or PI facts',async()=>{
 const existing=Array.from({length:201},(_,i)=>({id:'r'+i,sku_code:'SKU'+i,unit_price:2.125,transferred_pi_qty:3}));
 const h=harness({existing,linked:true,driver:'pg'});
 const items=existing.map(r=>({id:r.id,sku_code:r.sku_code,po_qty:5,forecast_turnover_months:2.5,remark:'keep'}));
 assert.equal((await h.put({items})).status,200);
 assert.equal(h.reads.length,0);
 const updates=h.writes.filter(w=>w.sql.startsWith('UPDATE purchase_order_items'));
 assert.deepEqual(updates.map(w=>w.params.length),[560,560,287]);
 assert.ok(updates.every(w=>w.sql.includes('FROM (VALUES ')));
 assert.deepEqual(Array.from(updates[0].params.slice(0,7)),[5,2.125,10.625,2,2.5,'keep','r0']);
 assert.deepEqual(Array.from(updates[2].params.slice(-7)),[5,2.125,10.625,2,2.5,'keep','r200']);
 assert.equal(h.writes.at(-1).params[0],201*10.625);
});
test('duplicate update IDs, unusual input and new rows preserve sequential execution boundaries',async()=>{
 const existing=['A','B','C','D','E'].map(sku_code=>({id:sku_code,sku_code,unit_price:2,transferred_pi_qty:0}));
 const h=harness({existing,driver:'pg'});
 const items=[{id:'A',sku_code:'A',po_qty:3},{id:'B',sku_code:'B',po_qty:4},{id:'A',sku_code:'A',po_qty:5},
 {id:'C',sku_code:'C',po_qty:'6'},{sku_code:'NEW',po_qty:1},{id:'D',sku_code:'D',po_qty:7},{id:'E',sku_code:'E',po_qty:8}];
 assert.equal((await h.put({items})).status,200);
 const writes=h.writes.filter(w=>/^(INSERT INTO|UPDATE) purchase_order_items/.test(w.sql));
 assert.equal(writes.length,5);
 assert.deepEqual(writes.map(w=>w.params.length),[14,7,7,11,14]);
 assert.equal(writes[1].params[6],'A');assert.equal(writes[1].params[0],5);
 assert.equal(writes[2].params[0],'6');assert.equal(writes[2].params[6],'C');
 assert.match(writes[3].sql,/^INSERT INTO/);
 assert.equal(h.writes.at(-1).params[0],73);
});
test('SQLite keeps original update statements',async()=>{
 const existing=['A','B'].map(sku_code=>({id:sku_code,sku_code,unit_price:2,transferred_pi_qty:0}));
 const h=harness({existing});
 assert.equal((await h.put({items:existing.map(r=>({id:r.id,sku_code:r.sku_code,po_qty:3}))})).status,200);
 assert.deepEqual(h.writes.filter(w=>w.sql.startsWith('UPDATE purchase_order_items')).map(w=>w.params.length),[7,7]);
});
