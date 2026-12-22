'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'ci-list-inline-logistics.js'), 'utf8');
const { summarizeBatches } = require('../ci-list-inline-logistics.js');
const batches = [
  {id:'a', total_cartons:199, total_cbm:18.18, cargo_value:246078, ci_currency:'RMB'},
  {id:'b', total_cartons:'313', total_cbm:99, pls:[{total_cbm:11.48}], cargo_value:194848.79, ci_currency:'RMB'},
  {id:'c', total_cartons:76, total_cbm:3.55, cargo_value:181168.60, ci_currency:'CNY'}
];
const summary = {ci_currency:'RMB', batch_totals_display:{
 a:{display_totals:{RMB:39098.80}}, b:{display_totals:{RMB:0}}, c:{display_totals:{RMB:0}}
}};
test('totals use the same CBM fallback and weighted freight ratio as the visible rows', () => {
 const totals = summarizeBatches(batches, true, summary);
 assert.equal(totals.cartons, 588);
 assert.equal(totals.cbm.toFixed(2), '33.21');
 assert.equal(totals.cargo.RMB.toFixed(2), '622095.39');
 assert.equal(totals.freight.RMB.toFixed(2), '39098.80');
 assert.equal(totals.ratio.toFixed(2), '6.29');
});
test('mixed currency never produces a misleading ratio', () => {
 const mixed = structuredClone(summary);
 mixed.batch_totals_display.c.display_totals = {IDR:15000};
 const result = summarizeBatches(batches, true, mixed);
 assert.equal(result.freight.IDR, 15000);
 assert.equal(result.freight.RMB, 39098.8);
 assert.equal(result.ratio, null);
});
test('missing or pending allocation is not treated as zero freight', () => {
 const missing = structuredClone(summary);
 delete missing.batch_totals_display.c;
 assert.equal(summarizeBatches(batches, true, missing).freightComplete, false);
 const pending = structuredClone(summary);
 pending.batch_totals_display.c.pending_fx = true;
 const result = summarizeBatches(batches, true, pending);
 assert.equal(result.freightComplete, false);
 assert.equal(result.pendingFx, true);
 assert.equal(result.ratio, null);
});
test('restricted user summary does not aggregate amounts', () => {
 const totals = summarizeBatches(batches, false, summary);
 assert.equal(totals.cartons, 588);
 assert.equal(Object.keys(totals.cargo).length, 0);
 assert.equal(Object.keys(totals.freight).length, 0);
 assert.equal(totals.ratio, null);
});
test('footer is inside table, respects amount permission and column alignment', () => {
 const start = source.indexOf('  function renderBatchTotals(');
 const end = source.indexOf('  function renderPanel(', start);
 const context = {summarizeBatches,esc:String,freightUiText:()=> 'Total',formatCurrencyTotals:()=> 'RMB 622095.39'};
 vm.runInNewContext(source.slice(start,end),context);
 const allowed = context.renderBatchTotals(batches,true);
 const restricted = context.renderBatchTotals(batches,false);
 assert.match(allowed, /<tfoot><tr[^>]*><td colspan="6">Total \(3\)/);
 assert.match(allowed, /<td>588<\/td><td>33\.21<\/td>/);
 assert.match(allowed, /data-ci-logi-total-freight/);
 assert.doesNotMatch(restricted,/data-ci-logi-total-freight|RMB/);
 assert.match(allowed, /<td colspan="5"><\/td><\/tr><\/tfoot>/);
 assert.match(source, /renderBatchTotals\(list, showAmounts\) \+ '<\/table>/);
});
