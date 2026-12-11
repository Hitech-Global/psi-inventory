'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const i18n = fs.readFileSync(path.join(root, 'i18n.js'), 'utf8');
const dateFilter = fs.readFileSync(path.join(root, 'assets', 'ci-single-date-filter.js'), 'utf8');

const start = app.indexOf('// ==================== CI/PL管理 ====================');
const end = app.indexOf('async function viewCICost', start);
assert.ok(start >= 0 && end > start, 'CI/PL renderer block must exist');
const block = app.slice(start, end);

const keys = new Set();
for (const match of block.matchAll(/\bt\(\s*(['"])([A-Za-z][A-Za-z0-9_.-]*)\1/g)) { if (!match[2].endsWith('.')) keys.add(match[2]); }

for (const lang of ['en', 'id']) {
  const missing = [];
  const untranslated = [];
  for (const key of keys) {
    const escaped = key.replace(/\./g, '\\.');
    const assignment = new RegExp('I18N\\.dict\\.' + lang + '\\s*\\[\\s*["\\\']' + escaped + '["\\\']\\s*\\]\\s*=\\s*(["\\\'])(.*?)\\1', 's');
    const match = i18n.match(assignment);
    if (!match) missing.push(key);
    else if (/[\u4e00-\u9fff]/.test(match[2])) untranslated.push(key);
  }
  assert.deepEqual(missing, [], lang + ' CI/PL translation keys must be complete');
  assert.deepEqual(untranslated, [], lang + ' CI/PL translation values must not fall back to Chinese');
}

assert.match(i18n, /I18N\.dict\.id\["html\.renderCI"\]\s*=\s*'[^']*\{v3\}/, 'Bahasa CI page template must include the current dynamic filters');
assert.match(i18n, /I18N\.dict\.id\["country\.印度尼西亚"\]\s*=\s*"Indonesia"/);
assert.match(i18n, /I18N\.dict\.id\["country\.泰国"\]\s*=\s*"Thailand"/);
assert.match(i18n, /I18N\.dict\.id\["country\.马来西亚"\]\s*=\s*"Malaysia"/);
assert.match(i18n, /I18N\.dict\.id\["gen\.L5764\.2"\]\s*=\s*hciSourceHeader/, 'historical CI source header must preserve the hidden table cell mapping');
assert.match(i18n, /<th>Historical CI No<\/th><th>CI Type<\/th><th>Brand<\/th>/, 'historical CI hidden header must align with all 15 row cells');
assert.ok(app.includes('historicalPaymentStatusCell.textContent=ciPaymentStatusLabel(h.payment_status)') || app.includes('textCell(ciPaymentStatusLabel(h.payment_status))'), 'historical payment status must be localized');
assert.match(app, /else if\(f==='country'\)\{var cv=ci\[f\];v=esc\(countryLabel\(cv\)\);\}/, 'CI detail country must use the selected locale');
assert.doesNotMatch(block, /showToast\(\s*['"][\u4e00-\u9fff]/, 'CI/PL feedback messages must use translations');
assert.match(dateFilter, /lang === 'zh' \? ' 至 ' : ' – '/, 'CI date range title must use a non-Chinese separator outside Chinese locale');

console.log('CI/PL Bahasa Indonesia translation audit: PASS (' + keys.size + ' keys)');

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]