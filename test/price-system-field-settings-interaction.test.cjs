'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('field editor opens immediately from a fresh scheme cache and only fetches catalog when stale', () => {
  const start = source.indexOf('window.psOpenFieldEditor=async function');
  const end = source.indexOf('window.psSaveField=async function', start);
  assert.ok(start >= 0 && end > start);
  const editor = source.slice(start, end);
  assert.ok(editor.includes('state.fields.find('));
  assert.ok(editor.includes('const cachedCatalog=psGetSchemeData(schemeId)'));
  assert.ok(editor.includes('Date.now()-cachedCatalog.fetchedAt<PS_SCHEME_DATA_TTL'));
  assert.ok(editor.includes('if(hasFreshCachedCatalog)'));
  assert.ok(editor.includes("api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields')"));
  assert.ok(editor.includes('const latestFields=catalog.fields'));
  assert.ok(editor.indexOf('if(hasFreshCachedCatalog)') < editor.indexOf("api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields')"));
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
