'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('unsaved cell count is cached and read in constant time', () => {
  assert.match(ui, /dirty:\{\},dirtyCount:0/);
  assert.match(ui, /function psSetDirtyState\(next\)[\s\S]*state\.dirtyCount=Object\.keys\(state\.dirty\)\.reduce/);
  const start = ui.indexOf('function psDirtyCount(){');
  const end = ui.indexOf('\n}', start);
  const body = ui.slice(start, end);
  assert.match(body, /return Number\(state\.dirtyCount\)\|\|0/);
  assert.doesNotMatch(body, /Object\.keys|\.reduce/);
});

test('editing an existing cell does not increment the dirty counter twice', () => {
  const start = ui.indexOf('window.psMarkDirty=function(input){');
  const end = ui.indexOf('\n};', start);
  const body = ui.slice(start, end);
  assert.match(body, /if\(!Object\.prototype\.hasOwnProperty\.call\(state\.dirty\[sku\],key\)\)state\.dirtyCount\+\+/);
  assert.match(body, /state\.dirty\[sku\]\[key\]=raw/);
  assert.match(body, /const n=psDirtyCount\(\)/);
});

test('all dirty-state resets and restored snapshots recalculate the cached count', () => {
  assert.match(ui, /state\.schemeId=id\|\|'';psSetDirtyState\(\{\}\)/);
  assert.match(ui, /const dirty=state\.dirty;[\s\S]*psSetDirtyState\(dirty\)/);
  assert.match(ui, /window\.psSaveChanges=async function\(\)[\s\S]*psSetDirtyState\(\{\}\)/);
  assert.doesNotMatch(ui, /state\.dirty\s*=\s*\{\}/);
});

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]