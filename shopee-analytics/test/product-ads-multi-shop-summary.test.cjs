'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  requireShopIds,
  convertMoneyFields,
  aggregateDailyRows,
  aggregateHourlyRows,
  aggregateAttribution,
  aggregateExactEvidence,
} = require('../src/product-ads-v2-router');

assert.deepStrictEqual(requireShopIds({ shop_ids: '2, 1,2' }), { shopIds: [2, 1], shopId: null, multi: true });
assert.deepStrictEqual(requireShopIds({ shop_id: '3' }), { shopIds: [3], shopId: 3, multi: false });
assert.throws(() => requireShopIds({ shop_id: '1', shop_ids: '1,2' }), /either/);
assert.throws(() => requireShopIds({ shop_ids: '1,0' }), /positive/);

const rates = { IDR: 2700, MYR: 0.68, THB: 5.09, SGD: 0.19 };
const missing = new Set();
const row1 = convertMoneyFields({
  shopId: 1, eventDate: '2026-12-16', impressions: 100, clicks: 10,
  directOrders: 1, broadOrders: 2, directUnits: 1, broadUnits: 2,
  directGmv: 270000, broadGmv: 540000, expense: 27000,
}, 'IDR', rates, missing);
const row2 = convertMoneyFields({
  shopId: 2, eventDate: '2026-12-16', impressions: 300, clicks: 20,
  directOrders: 3, broadOrders: 4, directUnits: 3, broadUnits: 4,
  directGmv: 68, broadGmv: 136, expense: 6.8,
}, 'MYR', rates, missing);
const near = (actual, expected) => assert(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
assert.strictEqual(missing.size, 0);
near(row1.expense, 10);
near(row2.expense, 10);

const daily = aggregateDailyRows([row1, row2]);
assert.strictEqual(daily.length, 1);
assert.strictEqual(daily[0].impressions, 400);
assert.strictEqual(daily[0].clicks, 30);
near(daily[0].expense, 20);
near(daily[0].broadGmv, 400);
near(daily[0].broadCvr, 6 / 30);
near(daily[0].cpc, 20 / 30);
assert.strictEqual(daily[0].shopCount, 2);

const hourly = aggregateHourlyRows([
  { ...row1, hour: 8 }, { ...row2, hour: 8 },
]);
near(hourly[0].expense, 20);
assert.strictEqual(hourly[0].broadOrders, 6);
near(hourly[0].broadRoas, 20);

const attribution = aggregateAttribution([
  { shopId: 1, campaignType: 'productAds', expense: 27000, impressions: 100, clicks: 10 },
  { shopId: 2, campaignType: 'gms', expense: 6.8, impressions: 50, clicks: 5 },
], new Map([[1, 'IDR'], [2, 'MYR']]), rates, missing);
near(attribution.productAds.expense, 10);
near(attribution.gms.expense, 10);

const exact = aggregateExactEvidence([
  { shop_id: 1, add_to_cart: 2, voucher_amount: 27000, vouchered_sales: 54000, clicks: 10 },
  { shop_id: 2, add_to_cart: 3, voucher_amount: 6.8, vouchered_sales: 13.6, clicks: 20 },
], [1, 2], new Map([[1, 'IDR'], [2, 'MYR']]), rates, missing);
assert.strictEqual(exact.add_to_cart, 5);
assert.strictEqual(exact.add_to_cart_rate, 5 / 30);
near(exact.voucher_amount, 20);
near(exact.vouchered_sales, 40);

const incomplete = aggregateExactEvidence([
  { shop_id: 1, add_to_cart: 2, voucher_amount: 27000, vouchered_sales: 54000, clicks: 10 },
], [1, 2], new Map([[1, 'IDR'], [2, 'MYR']]), rates, missing);
assert.strictEqual(incomplete, null, 'partial exact evidence must not be presented as a complete total');

const ui = fs.readFileSync(path.join(__dirname, '..', 'web', 'product-card-ui-v2.js'), 'utf8');
const channels = fs.readFileSync(path.join(__dirname, '..', 'web', 'ad-channel-ui-v3.js'), 'utf8');
assert(ui.includes("shop_ids: ctx.shopIds.join(',')"), 'Product Card must request all selected shop IDs');
assert(channels.includes("shop_ids: shopIds.join(',')"), 'Shop+ Ads must request all selected shop IDs');
assert(ui.includes('金额按系统汇率折算为人民币'), 'Product Card must disclose cross-currency conversion');
assert(channels.includes('金额已按系统汇率折算为人民币'), 'Shop+ Ads must disclose cross-currency conversion');
assert(ui.includes("ctx.shopIds.join(',')"), 'all-shop ad detail must request every selected shop ID');
assert(ui.includes('shopScopeParams'), 'ad detail loaders must share the shop scope parameter helper');
assert(ui.includes("data-shop-id="), 'ad detail rows must carry their shop ID for detail drill-down');
assert(!ui.includes('当前为全部店铺汇总。请从顶部'), 'all-shop detail must not fall back to a single-shop-only hint');

console.log('multi-shop Product Ads aggregation contract: ok');
