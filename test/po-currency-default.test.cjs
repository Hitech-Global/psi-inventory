'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const server=fs.readFileSync(path.join(root,'server.js'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
const createStart=server.indexOf("app.post('/api/purchase-orders'");
const createEnd=server.indexOf("function poHasNoncancelledPI",createStart);
const createRoute=server.slice(createStart,createEnd);
const createUiStart=app.indexOf('async function createPO(){');
const createUiEnd=app.indexOf('function addPORow()',createUiStart);
const createUi=app.slice(createUiStart,createUiEnd);

test('PO currency defaults expose only brand currency settings to logged-in users',()=>{
  assert.match(server,/app\.get\('\/api\/po-currency-defaults', requireLogin/);
  assert.match(server,/SELECT brand, default_quote_currency FROM brand_settings/);
});
test('new PO defaults to brand currency first, then supplier currency',()=>{
  assert.match(createUi,/api\('\/api\/po-currency-defaults'\)/);
  assert.match(createUi,/data-currency=.*default_currency/);
  assert.match(createUi,/brandCurrency\|\|supplierCurrency\|\|'USD'/);
  assert.match(createUi,/option value="IDR"/);
  assert.match(app,/IDR采购单价暂未接入SKU主数据/);
});
test('PO API accepts IDR without incorrectly reading RMB or USD SKU prices',()=>{
  assert.match(createRoute,/\['RMB', 'USD', 'IDR'\]/);
  assert.match(createRoute,/currency === 'RMB' \? 'purchase_price_rmb' : \(currency === 'USD' \? 'purchase_price_usd' : null\)/);
  assert.match(createRoute,/IDR 采购价暂未接入 SKU 主数据/);
});
test('editing an IDR PO does not fall back to a foreign-currency SKU price',()=>{
  const editStart=server.indexOf("app.put('/api/purchase-orders/:id'");
  const editEnd=server.indexOf("app.delete('/api/purchase-orders/:id'",editStart);
  const editRoute=server.slice(editStart,editEnd);
  assert.match(editRoute,/const priceCol = poCurrency === 'RMB' \? 'purchase_price_rmb' : \(poCurrency === 'USD' \? 'purchase_price_usd' : null\)/);
  assert.match(editRoute,/const price = priceCol \? Number\(sku\[priceCol\]\) : 0/);
});
