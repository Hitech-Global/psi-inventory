'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const moduleSource = fs.readFileSync(path.join(root, 'assets', 'ci-wac-integration.js'), 'utf8');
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

const keys = new Set();
for (const match of moduleSource.matchAll(/\btr\(\s*(['"])([^'"]+)\1\s*,\s*(['"])((?:\\.|(?!\3)[\s\S])*)\3/g)) {
  if (/[\u3400-\u9fff]/.test(match[4])) keys.add(match[2]);
}

assert.ok(keys.size >= 20, 'CI WAC integration audit must inspect modal labels and asynchronous feedback');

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
  assert.deepEqual(missing, [], language + ' CI WAC integration keys must all be translated');
  assert.deepEqual(untranslated, [], language + ' CI WAC integration values must not fall back to Chinese');
}

console.log('CI WAC integration EN/ID localization: PASS (' + keys.size + ' keys)');
