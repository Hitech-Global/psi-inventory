'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');

test('price-system row build diagnostics split projected WAC, field resolution and row assembly', () => {
  for (const key of ['projectedWacBuildMs', 'fieldResolutionMs', 'rowAssemblyMs']) {
    assert.ok(api.includes(key), 'missing row timing: ' + key);
  }
  assert.ok(api.includes('projectedWacBuildMs += Date.now() - rowStartedAt'));
  assert.ok(api.includes('fieldResolutionMs += Date.now() - fieldResolutionStartedAt'));
  assert.ok(api.includes('rowAssemblyMs += Date.now() - rowAssemblyStartedAt'));
});
