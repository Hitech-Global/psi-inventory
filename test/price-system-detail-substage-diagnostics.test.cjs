'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');
test('price-system diagnostics split reference and formula setup costs', () => {
  for (const key of ['categorySetupMs','fieldMappingMs','referenceSetupMs','formulaOptionsMs','formulaFxSummaryMs']) {
    assert.ok(api.includes(key), 'missing timing stage: ' + key);
  }
});
