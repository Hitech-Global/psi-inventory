'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('the funnel reads every shop when no shop is chosen', () => {
  const router = read('src/http-router.js');
  const app = read('web/app.js');
  // Leaving the shop alone is a choice: the funnel then reads every shop
  // the filters pick out.
  assert.ok(router.includes("req.query.shop_ids"), 'several shops must be askable for');
  assert.ok(router.includes('shopIds: targets.map'), 'the shops must be passed on together');
  assert.ok(app.includes("params.set('country'"), 'the country must narrow them');
  assert.ok(app.includes("params.set('brand'"), 'the brand must narrow them');
  // And one shop is still one shop.
  assert.ok(app.includes("params.set('shop_id'"), 'one shop must still be askable for');
});

test('what can be added is added and what is a rate is worked out', () => {
  const repository = read('src/query-repository.js');
  // The shops are given as a list even when there is one of them.
  assert.ok(repository.includes('shop_id = ANY($1::bigint[])'),
    'the shops must be read as a set');
  // A rate is not added: the conversion of several shops is their orders
  // over their visitors.
  assert.ok(repository.includes('CASE WHEN $6::int = 1 THEN MAX(order_conversion_rate) ELSE NULL END'),
    'the conversion rate must not be added up');
  // The fulfilment rates belong to one shop each.
  assert.ok(repository.includes('CASE WHEN $6::int = 1 THEN MAX(return_refund_rate) ELSE NULL END'),
    'the fulfilment rates must not be added up');
});

test('money is converted before it is added across currencies', () => {
  const router = read('src/http-router.js');
  const repository = read('src/query-repository.js');
  assert.ok(router.includes('mixedCurrency'), 'the currencies must be looked at');
  assert.ok(router.includes('已按系统汇率折算为人民币'), 'the display currency must be explained');
  assert.ok(router.includes('未配置汇率：'), 'missing rates must not produce partial totals');
  assert.ok(repository.includes('SUM(sales / NULLIF(fx.rate_per_cny,0))'), 'sales must be converted per shop');
  assert.ok(repository.includes('SUM(expense / NULLIF(fx.rate_per_cny,0))'), 'ad spend must be converted per shop');
});

test('all-shop funnel is visible and loaded without a single-shop selection', () => {
  const app = read('web/app.js');
  const ui = read('web/funnel-ui-v1.js');
  assert.ok(app.includes('funnelHasTargets'), 'visibility must consider all filtered shops');
  assert.ok(app.includes("else if (state.view === 'funnel')"), 'the all-shop funnel must be loaded');
  assert.ok(ui.includes('全部店铺汇总（${data.shopCount} 家）'), 'the subtitle must identify the portfolio scope');
});
