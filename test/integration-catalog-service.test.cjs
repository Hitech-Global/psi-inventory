'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createCatalogService} = require('../integrations/catalog-service');
const grant = {scopes:['sku:read'], brands:['Redragon']};
const row = {id:'sku-1',sku_code:'RDM724',product_name:'Mouse',model:'M724',barcode:'01234',brand:'Redragon',category:'Mouse',status:'active',lifecycle_status:'active',purchase_price_rmb:123,secret:'hidden'};
test('fails closed before database access for missing scope or brand', async () => {
  const service = createCatalogService({read: async () => assert.fail('unexpected query')});
  for (const invalid of [null, {}, {scopes:['sku:read'],brands:[]}, {scopes:[],brands:['Redragon']}]) {
    await assert.rejects(service.searchSku(invalid,{keyword:'M724'}),{code:'FORBIDDEN'});
  }
  await assert.rejects(service.getSkuDetail(grant,{brand:'Netac',sku_code:'RDM724'}),{code:'FORBIDDEN'});
});
test('search uses scoped parameterized SQL, literal wildcards and bounded results', async () => {
  const service = createCatalogService({read: async (sql,params) => {
    assert.match(sql,/LOWER\(TRIM\(brand\)\) IN \(\?\)/);
    assert.match(sql,/LIMIT \? OFFSET \?/);
    assert.ok(!sql.includes('SELECT *'));
    assert.deepEqual(params,['redragon','%m!%!_!!%','%m!%!_!!%','%m!%!_!!%','%m!%!_!!%','m%_!',2,0]);
    return [row,row];
  }});
  const result = await service.searchSku(grant,{keyword:'M%_!',limit:1});
  assert.equal(result.items.length,1);
  assert.equal(result.has_more,true);
  assert.equal(result.next_offset,1);
  assert.equal(result.items[0].barcode,'01234');
  assert.ok(!('purchase_price_rmb' in result.items[0]));
  assert.ok(!('secret' in result.items[0]));
});
test('detail is scoped, exact, and returns no purchase prices', async () => {
  const service = createCatalogService({read: async (sql,params) => {
    assert.match(sql,/sku_code = \? LIMIT 2/);
    assert.deepEqual(params,['redragon','RDM724']);
    return [row];
  }});
  const result = await service.getSkuDetail(grant,{sku_code:'RDM724'});
  assert.equal(result.sku_code,'RDM724');
  assert.ok(!('purchase_price_rmb' in result));
});
test('rejects invalid input before database access and does not guess SKU matches', async () => {
  const service = createCatalogService({read: async () => assert.fail('unexpected query')});
  for (const args of [{keyword:''},{keyword:'x',limit:51},{keyword:'x',offset:-1},{keyword:123}]) {
    await assert.rejects(service.searchSku(grant,args),{code:'INVALID_INPUT'});
  }
  await assert.rejects(createCatalogService({read:async()=>[]}).getSkuDetail(grant,{sku_code:'unknown'}),{code:'NOT_FOUND'});
  await assert.rejects(createCatalogService({read:async()=>[row,row]}).getSkuDetail(grant,{sku_code:'RDM724'}),{code:'AMBIGUOUS_SKU'});
});
