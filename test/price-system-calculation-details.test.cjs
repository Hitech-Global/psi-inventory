'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');
const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('price system API exposes actual formula, input values and substituted expression', () => {
  assert.ok(api.includes('calculation_details: collectCalculationDetails ? calculationDetails : undefined'));
  assert.ok(api.includes('readable_formula: readableFormula'));
  assert.ok(api.includes('substituted_formula: substitutedFormula'));
  assert.ok(api.includes('is_percent: percentSet.has(dep)'));
  assert.ok(api.includes('source_warehouse: landingCost && landingCost.warehouse || \'\''));
  assert.ok(api.includes('source_version: landingCost && landingCost.version_no != null'));
  assert.ok(api.includes('error: missingDependencies.length ?'));
  assert.ok(api.includes("kind: 'sync_wac'"));
  assert.ok(api.includes("'SKU 主数据'"));
  assert.ok(api.includes("dependencyField.display_format === 'percent'"));
});

test('calculation details are generated only for the requested SKU and returned by a dedicated endpoint', () => {
  assert.ok(api.includes("app.get('/api/price-system/schemes/:id/calculation-detail'"));
  assert.ok(api.includes('buildSchemeData(req, res, scheme, [], cache, fxRates, detailSku, sharedReads)'));
  assert.ok(api.includes("const detailSkuFilter = detailSku ? ' AND s.sku_code = ?' : ''"), 'detail requests only load the requested SKU row');
  assert.ok(api.includes("const collectCalculationDetails = !!detailSku && String(sku.sku_code || '').trim() === String(detailSku).trim()"));
  assert.ok(api.includes('calculation_details: collectCalculationDetails ? calculationDetails : undefined'), 'normal scheme payload omits per-cell calculation detail');
  assert.ok(ui.includes('window._psCalculationDetailCache'));
  assert.ok(ui.includes('/calculation-detail?sku='));
  assert.ok(ui.includes('Loading calculation details'));
});

test('price system calculation popover supports formula, reference, synced and manual fields', () => {
  assert.ok(ui.includes('function psCalculationPopoverHtml'));
  assert.ok(ui.includes("actualKind === 'formula'"));
  assert.ok(ui.includes("actualKind === 'reference'"));
  assert.ok(ui.includes("actualKind === 'sync_wac'"));
  assert.ok(ui.includes("actualKind === 'sync_quotation'"));
  assert.ok(ui.includes("psCalcText('manual')"));
  assert.ok(ui.includes('function psCalcNestedFormulaHtml(detail, depth)'));
  assert.ok(ui.includes("if (kind === 'formula')"));
  assert.ok(ui.includes('if (detail.source_ci)'));
  assert.ok(ui.includes('if (detail.source_scheme)'));
  assert.ok(ui.includes('psCalcNestedFormulaHtml(input.nested, 1)'));
  assert.ok(ui.includes("psCalcText('warehouse')"));
  assert.ok(ui.includes("psCalcText('version')"));
});

test('formula and synchronized value cells expose click targets with SKU and field identity', () => {
  assert.ok(ui.includes('data-calc-hover="1"'));
  assert.ok(ui.includes('data-calc-kind="sync_wac"'));
  assert.ok(ui.includes('data-calc-kind="sync_quotation"'));
  assert.ok(ui.includes('psBindCalculationPopover();'));
  assert.ok(ui.includes("document.addEventListener('click',function(event)"));
  assert.ok(ui.includes('#ps-root .ps-calc-hover{cursor:pointer}'));
  assert.ok(ui.includes('#ps-root .ps-projected-wac{cursor:pointer;'));
  assert.ok(ui.includes('#ps-calculation-popover{'));
});