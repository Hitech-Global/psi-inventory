'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('saving price edits no longer reloads schemes or rebuilds the whole table', () => {
  const start = ui.indexOf('window.psSaveChanges=async function(){');
  const end = ui.indexOf('\n};', start);
  const body = ui.slice(start, end);
  assert.match(body, /api\('\/api\/price-system\/schemes\/'\+encodeURIComponent\(schemeId\)\+'\/values','POST'/);
  assert.match(body, /psApplySavedDirtySnapshot\(snapshot,schemeId\)/);
  assert.match(body, /schedulePriceSystemFormulaPreview\(sku\)/);
  assert.doesNotMatch(body, /loadSchemes\(|main\(\)/);
});

test('save preserves edits made while the save request is in flight', () => {
  const start = ui.indexOf('window.psSaveChanges=async function(){');
  const end = ui.indexOf('\n};', start);
  const body = ui.slice(start, end);
  assert.match(body, /Object\.is\(current\[key\],snapshot\[sku\]\[key\]\)/);
  assert.match(body, /if\(!Object\.keys\(current\)\.length\)delete state\.dirty\[sku\]/);
  assert.match(body, /state\.saveSaving\)return/);
});

test('saved cells are patched in place and only the saved cells lose dirty styling', () => {
  const start = ui.indexOf('function psApplySavedDirtySnapshot(snapshot,schemeId){');
  const end = ui.indexOf('\n}', start);
  const body = ui.slice(start, end);
  assert.match(body, /psGetFormulaPreviewDomRow\(sku\)/);
  assert.match(body, /input\.classList\.toggle\('dirty',stillDirty\)/);
  assert.match(body, /row\.values=Object\.assign\(\{\},row\.values\|\|\{\}\)/);
  assert.match(body, /row\.srp_source=saved\[key\]==null\?'formula':'manual'/);
});

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]