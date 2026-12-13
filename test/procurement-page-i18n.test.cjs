'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const app = fs.readFileSync('app.js', 'utf8');
const i18n = fs.readFileSync('i18n.js', 'utf8');
assert.doesNotThrow(() => new Function(app), 'app.js must remain valid JavaScript');

const procurementKeys = [...new Set(
  [...app.matchAll(/t\(['"]((?:procurement)\.[^'"]+)['"]/g)].map(match => match[1])
)];
assert.ok(procurementKeys.length >= 40, 'Procurement UI should use the shared translation dictionary');

for (const key of procurementKeys) {
  const escaped = key.replaceAll('.', '\\.');
  const english = new RegExp("I18N\\.dict\\.en\\[['\"]" + escaped + "['\"]\\]\\s*=|['\"]" + escaped + "['\"]\\s*:");
  const indonesian = new RegExp("I18N\\.dict\\.id\\[['\"]" + escaped + "['\"]\\]\\s*=|['\"]" + escaped + "['\"]\\s*:");
  assert.ok(english.test(i18n), 'Missing English procurement translation: ' + key);
  assert.ok(indonesian.test(i18n), 'Missing Indonesian procurement translation: ' + key);
}

const required = [
  'procurement.po_number','procurement.pi_confirmed_qty','procurement.supplier_pi.import_hint',
  'procurement.create_logistics_batch','procurement.pl_import_preview',
  'procurement.select_ci_first','procurement.pl_qty_over_remaining',
  'procurement.weight_or_volume_required','procurement.logistics_created',
  'procurement.shared_fees_title','procurement.pl_preview_counts','procurement.add_shared_delivery_fee','procurement.shared_fee_added','procurement.shared_fee_ratio_missing'
];
for (const key of required) {
  assert.ok(procurementKeys.includes(key), 'Expected procurement UI translation usage: ' + key);
}
console.log('Procurement page EN/ID translation coverage: PASS (' + procurementKeys.length + ' keys)');