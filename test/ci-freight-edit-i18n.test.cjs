'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const freight=fs.readFileSync(path.join(root,'assets','ci-list-freight.js'),'utf8');
const edit=fs.readFileSync(path.join(root,'assets','ci-edit-save-handler-fix.js'),'utf8');
const i18n=fs.readFileSync(path.join(root,'i18n.js'),'utf8');
const inboundExport=fs.readFileSync(path.join(root,'assets','ci-inbound-export.js'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
const historicalEdit=app.slice(app.indexOf('async function editHistoricalCI(id){'),app.indexOf('async function saveHistoricalCIEdit(id){'));
for(const token of ['function localeText','function localizedCountryLabel','function localizeFreightMessage','CI Operasional','Pending FX','Menunggu kurs'])
 assert.ok(freight.includes(token),'missing CI freight locale support: '+token);
for(const token of ['The logistics batch has unknown or multiple freight currencies','Freight and CI amount use different currencies','Ongkir yang telah dibayar dikonversi ke RMB'])
 assert.ok(freight.includes(token),'missing freight tooltip translation: '+token);
for(const token of ['ci.edit.cancelled','ci.edit.post_pl_note','ci.edit.ci_no','ci.edit.save','ci.edit.title','ci.edit.empty_no','ci.edit.saving','ci.edit.updated'])
 assert.ok(edit.includes(token),'CI edit modal must use i18n key '+token);
for(const key of ['ci.edit.cancelled','ci.edit.post_pl_note','ci.edit.ci_no','ci.edit.save','ci.edit.title','ci.edit.empty_no','ci.edit.saving','ci.edit.updated']){
 for(const lang of ['en','id']) assert.ok(i18n.includes('I18N.dict.'+lang+'["'+key+'"]'),'missing '+lang+' translation '+key);
}
assert.ok(!edit.includes("showToast('CI号不能为空'"));
assert.ok(!edit.includes("textContent = '保存中…'"));
for(const key of ['ci.inbound_export_exceljs_unavailable','ci.inbound_export_no_pl_items','ci.inbound_export_exceljs_load_failed','ci.inbound_export_exceljs_file_failed','ci.inbound_export_api_not_ready']){
 assert.ok(inboundExport.includes(key),'inbound export must use i18n key '+key);
 for(const lang of ['en','id']) assert.ok(i18n.includes('I18N.dict.'+lang+'[\"'+key+'\"]'),'missing '+lang+' translation '+key);
}
assert.ok(inboundExport.includes("'Package NO./箱子序号'"),'warehouse workbook template headers must remain bilingual');
for(const key of ['hci.edit.clearance_unset','hci.edit.note','hci.edit.ci_no','hci.edit.supplier_snapshot','hci.edit.ci_date','hci.edit.payment_terms','hci.edit.balance_due','hci.edit.gross_amount','hci.edit.historical_paid_readonly','hci.edit.locked_note','hci.edit.unlocked_note','hci.edit.goods_and_payments','hci.edit.logistics_and_duty','hci.edit.freight_currency','hci.edit.amounts_hidden','hci.edit.items_readonly_note','hci.edit.title','hci.edit.save','hci.freight_amount','hci.customs_duty_idr','hci.customs_duty_rmb']){
 assert.ok(historicalEdit.includes(key),'historical CI edit must use '+key);
 for(const lang of ['en','id']) assert.ok(i18n.includes('I18N.dict.'+lang+'[\"'+key+'\"]'),'missing '+lang+' translation '+key);
}
console.log('CI freight, operational/historical CI edit, and inbound export EN/ID localization: PASS');

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]