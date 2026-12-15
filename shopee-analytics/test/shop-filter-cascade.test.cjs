'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');

function section(startMarker, endMarker) {
  const start = app.indexOf(startMarker);
  assert.ok(start >= 0, `${startMarker} exists`);
  const end = app.indexOf(endMarker, start);
  assert.ok(end > start, `${startMarker} is closed`);
  return app.slice(start, end);
}

function run() {
  // Country -> brand -> shop cascade: a brand may only be offered when the
  // selected country actually carries that brand, otherwise combinations like
  // "Malaysia + Netac" yield an empty table.
  const dimension = section('function renderDimensionOptions()', '\nfunction renderShopOptions');
  assert.ok(dimension.includes('const brandsInCountry'), 'brands are scoped to the selected country');
  assert.ok(
    dimension.includes('state.shops.some(shop => shop.countryCode === country && shop.brandCode === row.code)'),
    'the brand list only keeps brands that have a shop in that country'
  );
  assert.ok(
    dimension.includes('brandSelect.innerHTML') && dimension.includes('brandsInCountry.map'),
    'the brand dropdown is rendered from the country-scoped list'
  );
  assert.ok(
    dimension.includes("else brandSelect.value = ''"),
    'a brand that does not belong to the new country falls back to all brands'
  );

  // Shops keep following both country and brand.
  const shops = section('function filteredShops()', '\nfunction selectedShop');
  assert.ok(shops.includes('shop.countryCode === country'), 'shops follow the selected country');
  assert.ok(shops.includes('shop.brandCode === brand'), 'shops follow the selected brand');

  // Changing the country must rebuild the dependent levels in order.
  const handler = section('function onDimensionChanged()', '\nfunction onShopChanged');
  const dimensionAt = handler.indexOf('renderDimensionOptions()');
  const shopsAt = handler.indexOf('renderShopOptions()');
  assert.ok(dimensionAt >= 0, 'the country/brand change handler refreshes the dimension options');
  assert.ok(shopsAt >= 0, 'the country/brand change handler refreshes the shop options');
  assert.ok(dimensionAt < shopsAt, 'brand options are rebuilt before shop options');
  assert.ok(handler.includes('loadCurrentView()'), 'the current view is reloaded after the cascade');

  console.log('shop-filter-cascade: ok');
}

if (require.main === module) {
  run();
}

module.exports = { run };
