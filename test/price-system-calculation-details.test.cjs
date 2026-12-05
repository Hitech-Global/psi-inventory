'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');
const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('price system API exposes actual formula, input values and substituted expression', () => {
  assert.ok(api.includes('calculation_details: calculationDetails'));
  assert.ok(api.includes('readable_formula: readableFormula'));
  assert.ok(api.includes('substituted_formula: substitutedFormula'));
  assert.ok(api.includes('is_percent: percentSet.has(dep)'));
  assert.ok(api.includes('source_warehouse: landingCost && landingCost.warehouse || \'\''));
  assert.ok(api.includes('source_version: landingCost && landingCost.version_no != null'));
  assert.ok(api.includes('error: missingDependencies.length ?'));
  assert.ok(api.includes("kind: 'sync_wac'"));
  assert.ok(api.includes("source: 'SKU 主数据'"));
  assert.ok(api.includes("dependencyField.display_format === 'percent'"));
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

test('formula and synchronized value cells expose hover targets with SKU and field identity', () => {
  assert.ok(ui.includes('data-calc-hover="1"'));
  assert.ok(ui.includes('data-calc-kind="sync_wac"'));
  assert.ok(ui.includes('data-calc-kind="sync_quotation"'));
  assert.ok(ui.includes('psBindCalculationPopover();'));
  assert.ok(ui.includes('psScheduleCalculationPopoverShow(cell)'));
  assert.ok(ui.includes('setTimeout(function(){'));
  assert.ok(ui.includes('},650);'));
  assert.ok(ui.includes('#ps-root .ps-calc-hover{cursor:default}'));
  assert.ok(ui.includes('#ps-calculation-popover{'));
});
