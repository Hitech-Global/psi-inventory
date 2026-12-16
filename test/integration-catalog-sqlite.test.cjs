'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createCatalogService}=require('../integrations/catalog-service');
test('catalog queries work against the repository SQLite SKU schema', async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../db-sqlite.js'),'utf8');
  const ddl=source.match(/CREATE TABLE IF NOT EXISTS skus\s*\([\s\S]*?\n\s{4}\)/);
  assert.ok(ddl,'SKU schema not found');
  const db=new DatabaseSync(':memory:');
  try {
    db.exec(ddl[0]);
    const insert=db.prepare('INSERT INTO skus (id,sku_code,brand,model,barcode,product_name,purchase_price_rmb) VALUES (?,?,?,?,?,?,?)');
    insert.run('a','RDM724','Redragon','M724','001234','Gaming mouse',123);
    insert.run('b','NTM724','Netac','M724','009999','Other brand',999);
    insert.run('c','RD%_!','Redragon','literal','001111','Literal wildcard',12);
    const grant={scopes:['sku:read'],brands:['Redragon']};
    const service=createCatalogService({read:async(sql,args)=>db.prepare(sql).all(...args)});
    const result=await service.searchSku(grant,{keyword:'m724'});
    assert.deepEqual(result.items.map(r=>r.sku_code),['RDM724']);
    assert.equal(result.items[0].barcode,'001234');
    assert.equal('purchase_price_rmb' in result.items[0],false);
    assert.deepEqual((await service.searchSku(grant,{keyword:'%_!'})).items.map(r=>r.sku_code),['RD%_!']);
    assert.equal((await service.getSkuDetail(grant,{sku_code:'RDM724'})).id,'a');
    await assert.rejects(service.getSkuDetail(grant,{sku_code:'NTM724'}),{code:'NOT_FOUND'});
  } finally {db.close()}
});
