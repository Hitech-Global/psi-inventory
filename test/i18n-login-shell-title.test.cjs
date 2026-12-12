'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const source = fs.readFileSync(path.join(root, 'i18n.js'), 'utf8');

assert.match(index, /<title id="page-title" data-i18n="page\.doc_title">/);
assert.ok(index.includes('<span data-i18n="auth.boot_loading">正在进入 PSI…</span>'));
assert.ok(index.includes('<span data-i18n="auth.login_loading">验证中…</span>'));

const title = {
  textContent: '进销存管理系统',
  getAttribute: name => name === 'data-i18n' ? 'page.doc_title' : null
};
const badge = { textContent: 'v1.0.17 8e0be01 2026-12-12' };
const document = {
  documentElement: { lang: 'zh-CN' },
  querySelectorAll: () => [],
  querySelector: selector => selector === 'title[data-i18n]' ? title : null,
  getElementById: id => id === 'version-badge' ? badge : null
};
const window = {};
const localStorage = { getItem: () => 'zh', setItem: () => {} };
vm.runInNewContext(source, { window, document, localStorage, console }, { timeout: 3000 });

window.setLang('en', { skipSave: true });
assert.equal(document.title, 'Inventory Management System v1.0.17');
window.setLang('id', { skipSave: true });
assert.equal(document.title, 'Sistem Manajemen Persediaan v1.0.17');
window.setLang('zh', { skipSave: true });
assert.equal(document.title, '进销存管理系统 v1.0.17');

const dict = window.I18N.dict;
assert.equal(dict.en['auth.boot_loading'], 'Starting PSI…');
assert.equal(dict.id['auth.boot_loading'], 'Memulai PSI…');
assert.equal(dict.en['auth.login_loading'], 'Verifying…');
assert.equal(dict.id['auth.login_loading'], 'Memverifikasi…');
console.log('Login boot/loading and language-aware versioned document title: PASS');
