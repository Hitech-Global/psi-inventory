'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP_MARKER, I18N_MARKER, patchApp, patchI18n } = require('../scripts/ci-pl-locale-extra-hotfix.cjs');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const i18n = fs.readFileSync(path.join(root, 'i18n.js'), 'utf8');

assert.ok(app.includes(APP_MARKER), 'extra CI localization marker must be present');
assert.ok(i18n.includes(I18N_MARKER), 'extra CI localization dictionary marker must be present');
assert.ok(app.includes("t('ci.shared_fee.title'"), 'shared freight modal title must use i18n');
assert.ok(app.includes("t('ci.shared_fee.payee_hint'"), 'shared freight payee hint must use i18n');
assert.ok(app.includes("t('ci.shared_fee.mixed_hint'"), 'mixed freight instructions must use i18n');
assert.ok(app.includes("t('ci.shared_fee.submit'"), 'shared freight submit button must use i18n');
assert.ok(app.includes("t('ci.clearance.filter','Clearance Method')"), 'new CI clearance label must use i18n');
assert.ok(app.includes("t('ci.shared_fee.confirm'"), 'shared freight confirmation must use i18n');
assert.ok(app.includes("t('ci.shared_fee.matched_forwarder'"), 'shared freight dynamic forwarder hint must use i18n');
assert.ok(app.includes("t('ci.shared_fee.created'"), 'shared freight completion toast must use i18n');
assert.ok(!app.includes("window.confirm('这会创建一笔真实的应付费用"), 'shared freight confirmation must not hardcode Chinese');
assert.ok(!app.includes("openModal('新增合并派送费用'"), 'shared freight modal must not hardcode Chinese title');
assert.ok(!app.includes("loading.innerHTML='这张 CI 目前不足两个物流批次"), 'shared freight validation must not hardcode Chinese');
for (const key of [
  'ci.shared_fee.title','ci.shared_fee.title_with_no','ci.shared_fee.loading','ci.shared_fee.min_batches',
  'ci.shared_fee.description','ci.shared_fee.payee','ci.shared_fee.select_batches','ci.shared_fee.currency',
  'ci.shared_fee.amount','ci.shared_fee.amount_placeholder','ci.shared_fee.batch_select','ci.shared_fee.sea',
  'ci.shared_fee.air','ci.shared_fee.by_kg','ci.shared_fee.forwarder','ci.shared_fee.payee_hint',
  'ci.shared_fee.mixed_hint','ci.shared_fee.sea_amount','ci.shared_fee.air_amount',
  'ci.shared_fee.remark_placeholder','ci.shared_fee.submit','ci.shared_fee.load_failed','ci.shared_fee.network_error',
  'ci.shared_fee.batch_invalid','ci.shared_fee.forwarder_missing','ci.shared_fee.forwarder_data_mismatch',
  'ci.shared_fee.different_forwarders','ci.shared_fee.matched_forwarder','ci.shared_fee.same_forwarder_required',
  'ci.shared_fee.confirm','ci.shared_fee.submitting','ci.shared_fee.created','ci.shared_fee.saved_not_submitted',
  'ci.clearance.unknown'
]) {
  assert.ok(i18n.includes('I18N.dict.en["' + key + '"]'), 'missing English translation: ' + key);
  assert.ok(i18n.includes('I18N.dict.id["' + key + '"]'), 'missing Bahasa Indonesia translation: ' + key);
}
assert.equal(patchApp(app), app, 'app localization patch must be idempotent');
assert.equal(patchI18n(i18n), i18n, 'dictionary localization patch must be idempotent');
console.log('CI/PL extra visible-label localization: PASS');

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]