'use strict';

/**
 * 品牌显示名大小写一致性：同一个 brand_code 不能以 REDRAGON / Redragon
 * 两种形态出现在同一张表里。后端读路径与前端授权台共用同一条规范化规则：
 * brand_name 与 brand_code 只差大小写时，以 brand_code 为准。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const { canonicalBrandName } = require(path.join(root, 'src/query-repository.js'));

test('canonicalBrandName: case-only differences collapse to the canonical brand code', () => {
  assert.equal(canonicalBrandName('REDRAGON', 'Redragon'), 'REDRAGON');
  assert.equal(canonicalBrandName('NETAC', 'Netac'), 'NETAC');
  assert.equal(canonicalBrandName('REDRAGON', '  redragon  '), 'REDRAGON');
  assert.equal(canonicalBrandName('REDRAGON', null), null);
  assert.equal(canonicalBrandName('REDRAGON', ''), null);
  assert.equal(canonicalBrandName(null, 'Redragon'), 'Redragon');
  assert.equal(canonicalBrandName('REDRAGON', 'Redragon Official'), 'Redragon Official');
});

const uiSource = fs.readFileSync(path.join(root, 'web/platform-connections-ui-v1.js'), 'utf8');
const fnStart = uiSource.indexOf('  function brandLabelOf(shop, fallback');
assert(fnStart > 0, 'brandLabelOf must exist in the auth console');
const fnEnd = uiSource.indexOf('\n  }', fnStart) + 4;
const brandLabelOf = vm.runInNewContext(`(() => { ${uiSource.slice(fnStart, fnEnd)}; return brandLabelOf; })()`, {});

test('brandLabelOf: matches the backend canonical rule', () => {
  assert.equal(brandLabelOf({ brandCode: 'REDRAGON', brandName: 'Redragon' }), 'REDRAGON');
  assert.equal(brandLabelOf({ brandCode: 'REDRAGON', brandName: '' }), 'REDRAGON');
  assert.equal(brandLabelOf({ brandCode: 'NETAC', brandName: 'Netac' }), 'NETAC');
  assert.equal(brandLabelOf({ brandCode: 'REDRAGON', brandName: 'Redragon Official' }), 'Redragon Official');
  assert.equal(brandLabelOf({}, '—'), '—');
});

test('every brand display path in the auth console uses brandLabelOf', () => {
  assert.match(uiSource, /<td class="auth-brand">\$\{esc\(brandLabelOf\(shop\)\)\}/);
  assert.match(uiSource, /map\.set\(code, brandLabelOf\(row\.shop, code\)\)/);
  assert.match(uiSource, /\? brandLabelOf\(members\[0\]\.shop, key\)/);
  assert.match(uiSource, /countryLabelOf\(shop\), brandLabelOf\(shop, ''\), shop\.shopId/);
  assert(!/shop\.brandName \|\| shop\.brandCode/.test(uiSource), 'no raw brandName || brandCode fallback left');
});
