'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const i18nSource = fs.readFileSync(path.join(root, 'i18n.js'), 'utf8');
const review = fs.readFileSync(path.join(root, 'assets', 'rp-review-report.js'), 'utf8');
function decodeQuoted(raw, quote) {
  if (quote === '"') return JSON.parse('"' + raw + '"');
  return raw.replace(/\\'/g, "'").replace(/\\\\/g, '\\').replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t');
}
function parseDictionary(language) {
  const dictionary = Object.create(null);
  const doubleQuoted = new RegExp('I18N\\.dict\\.' + language + '\\["([^"]+)"\\]\\s*=\\s*"((?:\\\\.|[^"\\\\])*)";', 'g');
  const singleQuoted = new RegExp("I18N\\.dict\\." + language + "\\['([^']+)'\\]\\s*=\\s*'((?:\\\\.|[^'\\\\])*)';", 'g');
  for (const match of i18nSource.matchAll(doubleQuoted)) dictionary[match[1]] = decodeQuoted(match[2], '"');
  for (const match of i18nSource.matchAll(singleQuoted)) dictionary[match[1]] = decodeQuoted(match[2], "'");
  return dictionary;
}
const dictionaries = { zh: parseDictionary('zh'), en: parseDictionary('en'), id: parseDictionary('id') };
assert.match(i18nSource, /window\.__rpLanguageChange\s*=\s*true;\s*window\.__saveRpFilterState\(\);\s*showPage\(currentPage\);/);
assert.match(app, /var _rpLanguageChange=window\.__rpLanguageChange===true;\s*window\.__rpLanguageChange=false;\s*var _warm=_rpLanguageChange\?null:rpWarmEntryState\(\);/);
assert.match(app, /if\(!_warm\)\{\s*if\(!_rpLanguageChange\)\s*rpClearDataCache\(\);\s*rpClearAllViews\(\);\s*\}/);
assert.ok(app.includes('esc(countryLabel(c))'));
assert.equal(dictionaries.en['country.印度尼西亚'], 'Indonesia');
assert.equal(dictionaries.en['country.马来西亚'], 'Malaysia');
assert.equal(dictionaries.en['country.泰国'], 'Thailand');
assert.equal(dictionaries.en['country.新加坡'], 'Singapore');
assert.equal(dictionaries.id['country.新加坡'], 'Singapura');
assert.equal(dictionaries.zh['country.新加坡'], undefined);
assert.equal(dictionaries.en['app.110'], 'Sales Assessment');
assert.equal(dictionaries.en['forecast.compact.sales_judgement'], 'Sales Assessment');
assert.equal(dictionaries.id['app.110'], 'Penilaian Aktivitas Penjualan');
assert.equal(dictionaries.en['rp.review.btn'], 'Generate Turnover Review');
assert.equal(dictionaries.id['rp.review.btn'], 'Buat Laporan Perputaran Persediaan');
const relevantKey = key =>
  key.startsWith('rp.review.') || key.startsWith('forecast.') ||
  key === 'common.invalid_date_range' || key === 'common.mode' ||
  /^gen\.L540[0-9]\./.test(key) || /^gen\.L5410\./.test(key);
function auditCallsites(source, sourceName) {
  const pattern = /\bt\(\s*(['"])([^'"]+)\1\s*,\s*(['"])((?:\\.|(?!\3)[\s\S])*)\3/g;
  const missing = [];
  for (const match of source.matchAll(pattern)) {
    const key = match[2];
    if (!relevantKey(key)) continue;
    const fallback = decodeQuoted(match[4], match[3]);
    if (!/[\u3400-\u9fff]/.test(fallback)) continue;
    for (const language of ['en', 'id']) {
      if (dictionaries[language][key] == null) missing.push({ source: sourceName, key, language });
    }
  }
  return missing;
}
const missing = [...auditCallsites(app, 'app.js'), ...auditCallsites(review, 'assets/rp-review-report.js')];
assert.deepEqual(missing, [], 'Sales Forecast and turnover-review callsites must be translated in English and Indonesian');
console.log('Sales Forecast three-language localization audit: PASS');
