'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
const router = fs.readFileSync(path.join(root, 'src', 'http-router.js'), 'utf8');

function run() {
  // Switching the country or brand must re-read the current view. Before this
  // guard the change handler only repainted the dropdowns, so the table kept
  // showing every shop even after picking a country.
  const handlerStart = app.indexOf('function onDimensionChanged()');
  assert.ok(handlerStart >= 0, 'the country/brand change handler exists');
  const handlerEnd = app.indexOf('\n}', handlerStart);
  assert.ok(handlerEnd > handlerStart, 'the change handler is a complete function');
  const handler = app.slice(handlerStart, handlerEnd);
  assert.ok(handler.includes('renderShopOptions()'), 'the shop dropdown is rebuilt first');
  assert.ok(handler.includes('updateSingleShopPrompts()'), 'single-shop prompts stay in sync');
  assert.ok(handler.includes('loadCurrentView()'), 'the current view is reloaded with the new filters');
  assert.ok(handler.includes('isTikTokView(state.view)'), 'TikTok tabs are not reloaded by Shopee filters');

  // Both dropdowns still feed the same handler.
  assert.ok(
    app.includes("$('#countryFilter').addEventListener('change', onDimensionChanged)"),
    'the country dropdown triggers the reload'
  );
  assert.ok(
    app.includes("$('#brandFilter').addEventListener('change', onDimensionChanged)"),
    'the brand dropdown triggers the reload'
  );

  // The reload actually carries the filters to the health endpoint.
  const loaderStart = app.indexOf('async function loadShopHealth()');
  assert.ok(loaderStart >= 0, 'the shop health loader exists');
  const loader = app.slice(loaderStart, app.indexOf('\n}', loaderStart));
  assert.ok(loader.includes("params.set('country', filters.country)"), 'the country filter is sent');
  assert.ok(loader.includes("params.set('brand', filters.brand)"), 'the brand filter is sent');
  assert.ok(loader.includes("params.set('shop_id', filters.shopId)"), 'the selected shop filter is sent');

  // And the endpoint filters shops by the same fields.
  assert.ok(router.includes('req.query.country && row.countryCode !== req.query.country'), 'the health endpoint filters by country');
  assert.ok(router.includes('req.query.brand && row.brandCode !== req.query.brand'), 'the health endpoint filters by brand');
  assert.ok(router.includes('req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)'), 'the health endpoint filters by the selected shop');

  console.log('shop-health-filter-reload: ok');
}

if (require.main === module) {
  run();
}

module.exports = { run };
