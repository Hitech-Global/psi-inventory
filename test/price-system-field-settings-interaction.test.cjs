'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('field editor opens from active scheme state without a blocking catalog request', () => {
  const start = source.indexOf('window.psOpenFieldEditor=async function');
  const end = source.indexOf('window.psSaveField=async function', start);
  assert.ok(start >= 0 && end > start);
  const editor = source.slice(start, end);
  assert.ok(editor.includes('state.fields.find('));
  assert.ok(editor.includes("api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields')"));
  assert.ok(editor.includes('const latestFields=catalog.fields'));
});

test('field visibility changes update the manager immediately and defer the table rebuild until close', () => {
  const start = source.indexOf('window.psSetFieldVisibility=function');
  const end = source.indexOf('window.psSetFreezeField=async function', start);
  assert.ok(start >= 0 && end > start);
  const handlers = source.slice(start, end);
  assert.ok(handlers.includes('psUpdateFieldVisibilityUI()'));
  assert.ok(!handlers.includes('main()'));
  assert.ok(handlers.includes('window.__psFieldVisibilityNeedsTableRefresh=true'));
  assert.ok(source.includes('window.psCloseFieldsModal=function()'));
});
