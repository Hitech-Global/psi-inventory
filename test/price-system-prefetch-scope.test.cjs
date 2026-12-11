'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ui = fs.readFileSync(path.join(__dirname, '..', 'assets', 'price-system.js'), 'utf8');

test('price-system prefetch is limited to schemes in the same country and brand', () => {
  const start = ui.indexOf('function psScheduleSchemePrefetch(currentId)');
  const end = ui.indexOf('function psPriceSystemMutationAffectsCache', start);
  assert.ok(start >= 0 && end > start, 'prefetch function boundaries must exist');
  const prefetch = ui.slice(start, end);

  assert.match(prefetch, /const related=state\.schemes\.filter\(item=>String\(item\.id\)!==String\(currentId\)&&String\(item\.country\|\|'\'\)===String\(current\.country\|\|'\'\)&&String\(item\.brand\|\|'\'\)===String\(current\.brand\|\|'\'\)\)/);
  assert.match(prefetch, /const ids=related\.slice\(0,PS_MAX_SCHEME_PREFETCH\)\.map\(item=>String\(item\.id\)\)/);
  assert.doesNotMatch(prefetch, /const others=/);
  assert.doesNotMatch(prefetch, /related\.concat\(others\)/);
});
