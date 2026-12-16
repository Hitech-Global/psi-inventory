'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createStockCostService}=require('../integrations/stock-cost-service');
const args={sku_code:'RDM724',brand:'Redragon',country:'Indonesia',warehouse:'Bekasi'};
const grant={scopes:['inventory:read','wac:read'],brands:['redragon'],locations:[{country:'Indonesia',warehouse:'Bekasi'},{country:'Thailand',warehouse:'Bangkok'}]};
function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const source=fs.readFileSync(path.join(__dirname,'../db-sqlite.js'),'utf8');
 for(const name of ['skus','inventory','wac_history']){
  const ddl=source.match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+'\\s*\\([\\s\\S]*?\\n\\s{4}\\)'));
  assert.ok(ddl,name);db.exec(ddl[0]);
 }
 db.prepare('INSERT INTO skus (id,sku_code,brand) VALUES (?,?,?)').run('s1','RDM724','Redragon');
 db.prepare('INSERT INTO skus (id,sku_code,brand) VALUES (?,?,?)').run('s2','NT1','Netac');
 const inv=db.prepare('INSERT INTO inventory (id,sku_code,country,warehouse,available_qty,in_transit_qty,weighted_avg_cost,inventory_value) VALUES (?,?,?,?,?,?,?,?)');
 inv.run('i1','RDM724','Indonesia','Bekasi',30,12,123,3690);
 inv.run('i2','RDM724','Indonesia','Bangkok',99,1,900,90000);
 inv.run('i3','NT1','Indonesia','Bekasi',42,2,500,21000);
 const wac=db.prepare('INSERT INTO wac_history (id,version_no,sku_code,brand,country,warehouse,new_avg_cost,local_currency,confirmation_status,is_locked,confirmed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
 for(const row of [
 ['a',1,'RDM724','Redragon','Indonesia','Bekasi',123.25,'IDR','confirmed',1,'2026-12-01'],
 ['b',2,'RDM724','','Indonesia','Bekasi',110,'IDR','confirmed',1,'2026-12-02'],
 ['c',3,'RDM724','Redragon','Indonesia','Bekasi',999,'IDR','reversed',1,'2026-12-03'],
 ['d',4,'RDM724','Redragon','Indonesia','Bekasi',888,'IDR','confirmed',0,'2026-12-04'],
 ['e',5,'RDM724','Netac','Indonesia','Bekasi',777,'IDR','confirmed',1,'2026-12-05'],
 ['f',6,'RDM724','Redragon','Indonesia','Bangkok',666,'THB','confirmed',1,'2026-12-06'],
 ['g',7,'RDM724','Redragon','Indonesia','Bekasi',555,'IDR','confirmed',1,''],
 ['h',8,'RDM724','Redragon','Indonesia','Bekasi',0,'','confirmed',1,'2026-12-07']
 ])wac.run(...row);
 return {db,service:createStockCostService({read:async(sql,p)=>db.prepare(sql).all(...p)})};
}
test('inventory returns exact authoritative quantities and excludes monetary fields',async t=>{
 const {service}=setup(t);
 const r=await service.getInventory(grant,args);
 assert.equal(r.available_qty,30);assert.equal(r.in_transit_qty,12);
 assert.ok(!('weighted_avg_cost' in r));assert.ok(!('inventory_value' in r));
 assert.equal(await service.getInventory(grant,{...args,sku_code:'missing'}),null);
});
test('separate scopes, brand and paired country/warehouse permissions fail closed',async()=>{
 const service=createStockCostService({read:async()=>assert.fail('unexpected database access')});
 for(const g of [null,{...grant,scopes:['wac:read']},{...grant,locations:[]},{...grant,brands:['Netac']}]){
  await assert.rejects(service.getInventory(g,args),{code:'FORBIDDEN'});
 }
 await assert.rejects(service.getInventory(grant,{...args,warehouse:'Bangkok'}),{code:'FORBIDDEN'});
 await assert.rejects(service.getConfirmedWacHistory({...grant,scopes:['inventory:read']},args),{code:'FORBIDDEN'});
 await assert.rejects(service.getConfirmedWacHistory(grant,{...args,limit:51}),{code:'INVALID_INPUT'});
});
test('WAC returns only scoped confirmed records, retains zero and missing currency, no recalculation',async t=>{
 const {service}=setup(t);
 const first=await service.getConfirmedWacHistory(grant,{...args,limit:2});
 assert.deepEqual(first.items.map(r=>r.wac_history_id),['h','b']);
 assert.equal(first.items[0].new_avg_cost,'0');assert.equal(first.items[0].local_currency,null);
 assert.equal(first.items[1].new_avg_cost,'110');assert.equal(first.next_offset,2);
 const next=await service.getConfirmedWacHistory(grant,{...args,offset:2});
 assert.deepEqual(next.items.map(r=>r.wac_history_id),['a']);assert.equal(next.items[0].new_avg_cost,'123.25');
 assert.equal(next.has_more,false);
 assert.deepEqual((await service.getConfirmedWacHistory(grant,{...args,sku_code:'missing'})).items,[]);
});
test('duplicate inventory is flagged, never guessed or summed',async t=>{
 const {db,service}=setup(t);
 db.prepare('INSERT INTO inventory (id,sku_code,country,warehouse,available_qty) VALUES (?,?,?,?,?)').run('dup','RDM724','Indonesia','Bekasi',5);
 await assert.rejects(service.getInventory(grant,args),{code:'AMBIGUOUS_INVENTORY'});
});
