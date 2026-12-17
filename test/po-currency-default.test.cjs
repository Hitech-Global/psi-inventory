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
  assert.match(createUi,/resolveNewPOCurrency\(/);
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

test('all PO entry points use the shared brand-first currency resolution',()=>{
  const vm=require('node:vm');
  const source=app.slice(app.indexOf('function resolveNewPOCurrency('),app.indexOf('async function continueGenPO(){'));
  const ctx={};vm.createContext(ctx);vm.runInContext(source,ctx);
  const rows=[{brand:' GoPro ',currency:'idr'},{brand:'Redragon',currency:'RMB'}];
  assert.equal(ctx.resolveNewPOCurrency(['gopro'],rows,'RMB'),'IDR');
  assert.equal(ctx.resolveNewPOCurrency(['Netac'],rows,'USD'),'USD');
  assert.equal(ctx.resolveNewPOCurrency(['GoPro','Redragon'],rows,'RMB'),'');
  assert.equal(ctx.resolveNewPOCurrency(['GoPro'],[{brand:'GoPro',currency:'THB'}],'RMB'),'');
  assert.match(app.slice(app.indexOf('async function continueGenPO(){'),app.indexOf('function updateGenPOSummary()')),/resolveNewPOCurrency\(brands,brandCurrencyRows,supplier.default_currency\)/);
  const ui=fs.readFileSync(path.join(root,'po-plan-ui.js'),'utf8');
  assert.match(ui,/global.resolveNewPOCurrency/);
  assert.match(ui,/<option value="IDR">IDR<\/option>/);
});

test('English manual PO template also exposes IDR',()=>{const i=fs.readFileSync(path.join(root,'i18n.js'),'utf8').split('\n').find(l=>l.includes('modal.body.createPO')&&l.includes('npo-cur'));assert.ok(i&&i.includes('IDR'));});
