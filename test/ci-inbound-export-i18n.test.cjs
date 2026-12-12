'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const moduleSource = fs.readFileSync(path.join(root, 'assets', 'ci-inbound-export.js'), 'utf8');
const i18nSource = fs.readFileSync(path.join(root, 'i18n.js'), 'utf8');
const window = {};
const document = {
  documentElement: {},
  querySelectorAll: () => [],
  querySelector: () => null
};

vm.runInNewContext(i18nSource, {
  window,
  document,
  localStorage: { getItem: () => null, setItem: () => {} },
  console
}, { timeout: 3000 });

const keys = new Set(
  [...moduleSource.matchAll(/ci\.inbound_export_[A-Za-z0-9_]+/g)]
    .map(match => match[0])
);

assert.ok(keys.size >= 17, 'CI inbound-export audit must inspect all visible and error message keys');

for (const language of ['en', 'id']) {
  const missing = [];
  const untranslated = [];
  for (const key of keys) {
    const value = window.I18N.dict[language][key];
    if (value == null) {
      missing.push(key);
      continue;
    }
    if (/[\u3400-\u9fff]/.test(String(value))) untranslated.push(key);
  }
  assert.deepEqual(missing, [], language + ' CI inbound-export keys must all be translated');
  assert.deepEqual(untranslated, [], language + ' CI inbound-export values must not fall back to Chinese');
}

console.log('CI inbound-export EN/ID localization: PASS (' + keys.size + ' keys)');
