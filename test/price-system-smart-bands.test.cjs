'use strict';
const assert = require('node:assert/strict');
const { recommendPriceBands, classifyPriceBand, validatePriceBands, recommendCategoryPriceBands, buildPriceBandGroups } = require('../price-system-smart-bands');
const sample = [99000,129000,149000,179000,199000,249000,299000,329000,359000,429000,499000,599000];
const result = recommendPriceBands(sample);
assert.equal(result.count, sample.length);
assert.ok(validatePriceBands(result.boundaries));
assert.ok(result.boundaries.length > 0);
assert.equal(classifyPriceBand(null, result.boundaries), -1);
assert.equal(classifyPriceBand('', result.boundaries), -1);
assert.equal(classifyPriceBand(0, result.boundaries), -1);
assert.equal(classifyPriceBand(100000000, result.boundaries), result.boundaries.length);
assert.deepEqual(recommendPriceBands([100,100,100]).boundaries, []);
assert.equal(validatePriceBands([200,100]), false);
assert.equal(validatePriceBands([200,350,500]), true);
assert.deepEqual(recommendPriceBands(sample.slice().reverse()).boundaries, result.boundaries);
const scoped = [
  { sku_code: 'M1', category: 'Mouse', srp: 100 },
  { sku_code: 'M2', category: 'Mouse', srp: 200 },
  { sku_code: 'M3', category: 'Mouse', srp: 300 },
  { sku_code: 'M4', category: 'Mouse', srp: 400 },
  { sku_code: 'K1', category: 'Keyboard', srp: 999999 },
  { sku_code: 'M5', category: 'Mouse', srp: null }
];
const mouseBands = recommendCategoryPriceBands(scoped, 'Mouse');
assert.equal(mouseBands.count, 4);
assert.deepEqual(mouseBands.boundaries, recommendPriceBands([100,200,300,400]).boundaries);
const grouped = buildPriceBandGroups(scoped.filter(row => row.category === 'Mouse'), [250]);
assert.deepEqual(grouped.groups[0].map(row => row.sku_code), ['M1','M2']);
assert.deepEqual(grouped.groups[1].map(row => row.sku_code), ['M3','M4']);
assert.deepEqual(grouped.unpriced.map(row => row.sku_code), ['M5']);
assert.deepEqual(scoped.map(row => row.sku_code), ['M1','M2','M3','M4','K1','M5']);
console.log('price-system-smart-bands: OK');
