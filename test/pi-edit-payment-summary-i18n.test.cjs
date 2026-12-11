'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync('app.js', 'utf8');
const i18n = fs.readFileSync('i18n.js', 'utf8');
const editStart = app.indexOf('async function editPI(id){');
const editEnd = app.indexOf('async function saveEditPI(id){', editStart);
assert.ok(editStart >= 0 && editEnd > editStart, 'Edit PI renderer must exist');
const edit = app.slice(editStart, editEnd);
const paymentStart = app.indexOf('async function viewPayment(id, mode, backCtx){');
const paymentEnd = app.indexOf('\nasync function ', paymentStart + 20);
assert.ok(paymentStart >= 0 && paymentEnd > paymentStart, 'View Payment renderer must exist');
const payment = app.slice(paymentStart, paymentEnd);
for (const key of ['pi.number_locked','pi.supplier_locked','pi.select_warehouse','pi.select_brand','pi.currency.locked_hint','pi.multi_po_dimension_locked','pi.edit.saving_status','pi.edit.save_failed','gen.L5468.2']) {
  for (const lang of ['en','id']) assert.ok(i18n.includes(`I18N.dict.${lang}[${JSON.stringify(key)}]`), `${lang} translation missing: ${key}`);
}
assert.ok(edit.includes('esc(countryLabel(c.name))'), 'Edit PI country options must use localized country labels');
assert.ok(edit.includes("t('col.pi_no','PI No.')"), 'PI number label must be localized');
assert.ok(edit.includes("t('field.related_po_no','Related PO')"), 'Related PO label must be localized');
assert.ok(edit.includes("t('pi.supplier_locked','Supplier (Locked)')"), 'Locked supplier label must be localized');
assert.ok(edit.includes("t('pi.select_warehouse','Select warehouse')"), 'Warehouse placeholder must be localized');
assert.ok(edit.includes("t('pi.select_brand','Select brand')"), 'Brand placeholder must be localized');
assert.ok(edit.includes("t('pi.edit.saving_status','Saving. Please do not submit again…')"), 'Saving status must be localized');
assert.ok(app.includes("t('pi.edit.save_failed','Save failed. Check the error message and try again.')"), 'Save failure status must be localized');
for (const country of ['pi.country','ci.country','h.country']) assert.ok(payment.includes(`countryLabel(${country})`), `Payment source summary must localize ${country}`);
for (const key of ['payment.rel_pi_summary','payment.rel_ci_summary','payment.rel_his_ci_summary']) {
  assert.ok(i18n.includes(`I18N.dict.en['${key}']`), `English summary heading missing: ${key}`);
  assert.ok(i18n.includes(`I18N.dict.id['${key}']`), `Indonesian summary heading missing: ${key}`);
}
console.log('Edit PI and View Payment related PI/CI summary EN/ID localization: PASS');

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]