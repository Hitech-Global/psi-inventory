'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
const start=app.indexOf('function renderSupplierPIPreview(records){');
const end=app.indexOf('\nasync function submitSupplierPIImport()',start);

test('supplier PI preview aligns all source, EAN, SKU and quantity columns to the left',()=>{
  assert.notEqual(start,-1,'supplier PI preview renderer exists');
  assert.notEqual(end,-1,'supplier PI preview renderer has a clear boundary');
  const renderer=app.slice(start,end);
  assert.ok(renderer.includes('#sup-pi-preview .supplier-pi-preview-table th,#sup-pi-preview .supplier-pi-preview-table td{text-align:left!important}'));
  assert.ok(renderer.includes('<table class="data-table supplier-pi-preview-table">'));
  assert.ok(!renderer.includes('class="text-right"'),'numeric cells must not override left alignment');
  assert.equal((renderer.match(/<th>/g)||[]).length,8,'all eight source and import columns remain present');
  assert.ok(renderer.includes("t('procurement.supplier_model','供应商型号')"));
  assert.ok(renderer.includes('<th>EAN</th>'));
  assert.ok(renderer.includes("t('procurement.pi_confirmed_qty','PI确认数量')"));
  assert.ok(renderer.includes("t('procurement.pi_unit_price','PI确认单价')"));
  assert.ok(renderer.includes("t('procurement.pi_discount','PI折扣')"));
  assert.ok(renderer.includes("t('procurement.system_sku','系统SKU')"));
  assert.ok(renderer.includes('record.pi_confirmed_qty'));
  assert.ok(renderer.includes('record.unit_price'));
  assert.ok(renderer.includes('record.discount'));
});

test('supplier PI importer selects the matching source currency and maps invoice quantity and unit price',()=>{
  const handlerStart=app.indexOf('async function handleSupplierPIFile(file){');
  const handlerEnd=app.indexOf('\nfunction updateSupplierPIManualSku',handlerStart);
  const handler=app.slice(handlerStart,handlerEnd);
  assert.ok(handlerStart>=0&&handlerEnd>handlerStart);
  assert.ok(handler.includes('parseSupplierInvoiceWorkbook'));
  assert.ok(handler.includes("api('/api/skus')"));
  assert.ok(handler.includes("document.getElementById('npi-brand')?.value"));
  assert.ok(handler.includes('row.brand||\'\''));
  assert.ok(handler.includes('mapSupplierInvoiceItemsToSkus'));
  assert.ok(handler.includes('pi_confirmed_qty:Number(item.total_qty)'));
  assert.ok(handler.includes('selectSupplierInvoicePrice'));
  assert.ok(handler.includes('unit_price:Number(selectedPrice.unit_price)||0'));
  assert.ok(handler.includes('currencySelect.value=targetCurrency'));
  assert.ok(handler.includes('currencyOptions.includes(targetCurrency)'));
  assert.ok(app.includes('function refreshSupplierPICurrencyValidation()'));
  assert.ok(app.includes('selectSupplierInvoicePrice'));
  assert.ok(app.includes('recomputeCmpFooter();refreshSupplierPICurrencyValidation()'));
});

test('supplier PI import blocks unresolved EAN rows and exposes manual SKU correction',()=>{
  const manualStart=app.indexOf('function updateSupplierPIManualSku(index,value){');
  const manualEnd=app.indexOf('\nfunction renderSupplierPIPreview',manualStart);
  const manual=app.slice(manualStart,manualEnd);
  assert.ok(manual.includes('window._supplierPiSkuMaster'));
  assert.ok(manual.includes('人工匹配'));
  const submitStart=app.indexOf('async function submitSupplierPIImport(){');
  const submitEnd=app.indexOf('\nfunction downloadSupplierPIImportErrors',submitStart);
  const submit=app.slice(submitStart,submitEnd);
  assert.ok(submit.includes("window._supplierPiImportSource==='supplier_invoice'"));
  assert.ok(submit.includes('records.some(record=>record._errors.length)'));
  assert.ok(submit.includes('不会静默跳过商品'));
  assert.ok(submit.includes('同一内部SKU在供应商IN/CI中出现多行'));
});

test('keeps the existing standard supplier PI template import path intact',()=>{
  const handlerStart=app.indexOf('async function handleSupplierPIFile(file){');
  const handlerEnd=app.indexOf('\nfunction updateSupplierPIManualSku',handlerStart);
  const handler=app.slice(handlerStart,handlerEnd);
  assert.ok(handler.includes("window._supplierPiImportSource='template'"));
  assert.ok(handler.includes('XLSX.utils.sheet_to_json'));
  assert.ok(handler.includes('SUPPLIER_PI_IMPORT_COLUMNS.forEach'));
  assert.ok(handler.includes('records.push(validateSupplierPIImportRecord(record))'));
});
