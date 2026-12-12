'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'i18n.js'), 'utf8');
const window = {};
const document = {
  documentElement: {},
  querySelectorAll: () => [],
  querySelector: () => null
};

vm.runInNewContext(source, {
  window,
  document,
  localStorage: { getItem: () => null, setItem: () => {} },
  console
}, { timeout: 3000 });

assert.match(window.I18N.dict.en['modal.body.createCustomsDutyPay'], /id="dut-payee" value="Customs"/);
assert.match(window.I18N.dict.id['modal.body.createCustomsDutyPay'], /id="dut-payee" value="Bea Cukai"/);
for (const language of ['en', 'id']) {
  assert.doesNotMatch(window.I18N.dict[language]['modal.body.createCustomsDutyPay'], /value="海关"/);
}

console.log('Customs duty payee default EN/ID localization: PASS');
