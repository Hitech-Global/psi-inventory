'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const app = read('app.js');
const inline = read('ci-list-inline-logistics.js');
const amount = read('ci-amount-permission.js');
const i18n = read('i18n.js');
const freight = read('assets/ci-list-freight.js');

['app.js', 'ci-list-inline-logistics.js', 'ci-amount-permission.js', 'i18n.js', 'assets/ci-list-freight.js'].forEach(file => {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
});

[
  'html.renderCI', 'ci.detail.total_qty', 'ci.item.actual_customs_rate',
  'pl.item.qty_per_carton', 'export.pl.qty_per_carton', 'export.ci.field',
  'export.ci.original_unit_price'
].forEach(key => assert.match(i18n, new RegExp('I18N\\.dict\\.en\\["' + key.replace(/\./g, '\\.') + '"\\]'), key + ' English translation missing'));

assert.match(inline, /logisticsDisplayStatusValue\(batch\)/, 'inline logistics status must normalize raw values before display');
assert.match(inline, /logisticsStatusLabel\(value\)/, 'inline logistics status must use the localized display label');
assert.match(inline, /tr\('logistics\.mode\.'/, 'inline transport must use display mapping');
assert.match(inline, /tr\('logistics\.listing_status\.'/, 'inline listing status must use display mapping');
assert.match(inline, /data-ci-logi-export-pl="' \+ esc\(b\.id\)/, 'PL export must bind each batch id');
assert.match(inline, /canViewAmounts\(\) \? '<button class="btn btn-secondary btn-sm" data-ci-logi-export-ci-pl=/, 'CI&PL export button must require amount-view permission');
assert.match(app, /amountViewAllowed = !!\(data && data\.amount_view_allowed === true\)/, 'CI&PL workbook must honor backend amount visibility');
assert.match(app, /if \(amountViewAllowed\) \{[\s\S]*export\.ci\.original_unit_price/, 'CI workbook monetary columns must be hidden without amount permission');
assert.doesNotMatch(inline, /data-ci-logi-export="/, 'legacy export-menu trigger must be removed');

assert.match(amount, /tr\('export\.pl\.qty_per_carton'/, 'PL-only workbook headers must be localized');
assert.match(app, /t\('export\.ci\.field'/, 'CI workbook metadata labels must be localized');
assert.match(app, /t\('export\.ci\.original_unit_price'/, 'CI workbook column headers must be localized');

assert.match(i18n, /I18N\.dict\.en\["ci\.col\.total_freight"\]="Total Freight"/, 'CI total freight English label missing');
assert.match(i18n, /I18N\.dict\.en\["ci\.col\.freight_ratio"\]="Freight\/Value"/, 'CI freight ratio English label missing');
assert.match(i18n, /I18N\.dict\.en\["logistics\.col\.cargo_value"\]="Cargo Value"/, 'cargo value English label missing');
assert.match(freight, /global\.t\('ci\.col\.total_freight'/, 'runtime freight header must use i18n');
assert.match(freight, /global\.t\('ci\.col\.freight_ratio'/, 'runtime freight ratio header must use i18n');
assert.match(app, /id="ci-country"[^;]+t\('common\.all','全部'\)/, 'CI filter All option must use i18n');
assert.match(app, /sel\.innerHTML='<option value="">'\+t\('common\.all','全部'\)/, 'dynamic CI filter All option must use i18n');

assert.match(freight, /'印度尼西亚': localeText\('印度尼西亚', 'Indonesia', 'Indonesia'\)/, 'Indonesia display mapping missing');
assert.match(freight, /'泰国': localeText\('泰国', 'Thailand', 'Thailand'\)/, 'Thailand display mapping missing');
assert.match(freight, /'马来西亚': localeText\('马来西亚', 'Malaysia', 'Malaysia'\)/, 'Malaysia display mapping missing');
assert.match(freight, /typeText === '运营CI'\) cells\[1\]\.textContent = localeText\('运营CI', 'Operations CI', 'CI Operasional'\)/, 'Operations CI display mapping missing');
assert.match(freight, /lang !== 'en' && lang !== 'id'/, 'country/type display mapping must apply in English and Indonesian modes');

assert.match(app, /else if\(f==='country'\)\{var cv=ci\[f\];v=esc\(countryLabel\(cv\)\);\}/, 'CI Details country must use locale dictionary mapping');
assert.match(app, /var moneyFields=\{goods_amount:1,vat_amount:1,ci_total_amount:1,pi_total_amount:1,amount_difference:1,actual_deducted_deposit:1,balance_gross_amount:1,balance_paid_amount:1,balance_unpaid_amount:1,import_duty_total:1\}/, 'CI Details money field set missing');
assert.match(app, /else if\(moneyFields\[f\]\)\{v=fmtCIMoney\(ci\[f\],ci\.currency\);\}/, 'CI Details monetary values must use currency-aware formatter');
assert.match(app, /balance_gross_amount:t\('ci\.detail\.payable_amount','应付金额'\)/, 'CI Details must show gross payable balance');
assert.match(app, /balance_unpaid_amount:t\('ci\.detail\.bal_unpaid','剩余未付金额'\)/, 'CI Details must show remaining unpaid amount');
assert.match(i18n, /I18N\.dict\.en\["ci\.detail\.bal_unpaid"\]="Remaining Unpaid Amount"/, 'remaining unpaid English i18n missing');

assert.match(app, /function formatQuantityDisplay\(value\)\{var n=Number\(value\|\|0\);return Math\.round\(n\)\.toLocaleString\('en-US'\)\}/, 'quantity display formatter must add thousands separators');
assert.match(app, /else if\(f==='ci_total_qty'\)\{v=formatQuantityDisplay\(/, 'CI total quantity must use quantity display formatter');

console.log('ci-pl-i18n-export-ui: PASS');

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]