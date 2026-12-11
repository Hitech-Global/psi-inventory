'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const ui=fs.readFileSync(path.join(root,'po-plan-ui.js'),'utf8');
const i18n=fs.readFileSync(path.join(root,'i18n.js'),'utf8');
const boot=fs.readFileSync(path.join(root,'scripts','po-plan-bootstrap.cjs'),'utf8');
const pricingTest=fs.readFileSync(path.join(root,'test','po-plan-quotation-pricing.test.cjs'),'utf8');

const literalKeys=[...new Set([...ui.matchAll(/\bL\(\s*'([^']+)'/g)].map(m=>m[1]).filter(k=>!k.endsWith('.')))];
const required=[
  'status.open','status.partial','status.completed','status.closed',
  'filter.brand','filter.country','filter.status','filter.all',
  'table.po_no','table.supplier','table.brand','table.country','table.warehouse',
  'table.po_date','table.details','table.planned_qty','table.transferred_pi',
  'table.remaining_transfer','table.status','table.actions',
  'page.title','page.description','empty.no_po',
  'modal.create_title','modal.view_title','modal.edit_title',
  'hint.create','edit.hint','confirm.close','confirm.delete',
  'export.sheet.info','export.sheet.items','pi.filter_note','pi.remaining_header',
  'warehouse.zhisu'
];
const has=(language,key)=>i18n.includes('I18N.dict.'+language+'["po.plan.'+key+'"] = ');
for(const key of [...literalKeys,...required]){
  assert.ok(has('en',key),'Missing English PO translation: '+key);
  assert.ok(has('id',key),'Missing Indonesian PO translation: '+key);
}
assert.match(ui,/global\.t\('po\.plan\.'\+key/,'PO page must use the shared i18n engine');
assert.match(ui,/displayCountry\(p\.country\)/,'PO list must display localized country names');
assert.match(ui,/displayWarehouse\(p\.target_warehouse\)/,'PO list must display localized Zhisu warehouse name');
assert.match(ui,/preserveLocalizedInput\(countryInput,displayCountry\)/,'Editing must preserve canonical country values');
assert.match(ui,/preserveLocalizedInput\(warehouseInput,displayWarehouse\)/,'Editing must preserve canonical warehouse values');
assert.match(ui,/XLSX\.utils\.book_append_sheet/,'Excel export must remain available');
assert.match(ui,/apiCall\('\/api\/po-plans\/price-preview','POST'/,'Price preview API flow must remain available');
assert.match(ui,/apiCall\('\/api\/po-plans','POST',body\)/,'PO creation API flow must remain available');
assert.match(ui,/apiCall\('\/api\/po-plans\/'\+p\.id,'PUT'/,'PO edit API flow must remain available');
assert.match(ui,/apiCall\('\/api\/po-plans\/'\+id,'DELETE'/,'PO deletion API flow must remain available');
assert.match(boot,/ASSET_VERSION='20261211-po-export-layout-1'/,'PO UI asset cache version must be bumped');
assert.match(pricingTest,/ASSET_VERSION='20261211-po-export-layout-1'/,'Existing PO bootstrap test must assert the new asset version');
console.log('po-plan-i18n: PASS ('+literalKeys.length+' literal translation keys)');
