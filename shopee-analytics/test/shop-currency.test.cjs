'use strict';

/**
 * 店铺币种：档案没填时按国家推断。
 *
 * ★ 回归的是这个线上现象 ——
 *   系统设置里 IDR / MYR / THB / SGD 的汇率都配好了，视频与直播页
 *   （短视频 / 直播 / 联盟营销）仍显示「未配置汇率」。
 *   原因：按店铺登记的店只写了国家，shopee_shop_profiles.currency 是空的；
 *   /shop-content 把空币种交给折算函数，折人民币一律算不出来，
 *   而页面按国家推出了 IDR / MYR —— 有币种、没换算值，于是被判成「没配汇率」。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

const {
  COUNTRY_CURRENCIES,
  describeShopCurrency,
  resolveShopCurrency,
} = require('../src/shop-currency');
const { ShopeeQueryRepository } = require('../src/query-repository');
const { attachShopContentCny, buildRateMap } = require('../src/exchange-rate-service');

const query = read('src/query-repository.js');
const router = read('src/http-router.js');
const fxPage = read('web/currency-format-v1.js');

test('档案里填了币种就照用，不被国家覆盖', () => {
  assert.equal(resolveShopCurrency({ currency: 'MYR', countryCode: 'ID' }), 'MYR');
  assert.equal(describeShopCurrency({ currency: 'myr', country_code: 'ID' }).source, 'profile');
});

test('档案没填币种就按国家定，来源标成 country_code', () => {
  const id = describeShopCurrency({ currency: '', countryCode: 'ID' });
  assert.equal(id.currency, 'IDR');
  assert.equal(id.source, 'country_code');

  assert.equal(resolveShopCurrency({ currency: null, countryCode: 'MY' }), 'MYR');
  assert.equal(resolveShopCurrency({ country_code: 'TH' }), 'THB');
  assert.equal(resolveShopCurrency({ countryCode: 'SG' }), 'SGD');
  assert.equal(resolveShopCurrency({ countryCode: 'id' }), 'IDR');
});

test('国家和币种都推不出来时为 null，不拿别的币种顶', () => {
  assert.equal(resolveShopCurrency({ currency: '', countryCode: 'ZZ' }), null);
  assert.equal(resolveShopCurrency({}), null);
  assert.equal(resolveShopCurrency(null), null);
  assert.equal(describeShopCurrency({ countryCode: 'ZZ' }).source, 'unresolved');
});

test('前端认得的每个国家币种，后端都认得（两边不能各推各的）', () => {
  const block = fxPage.match(/COUNTRY_CURRENCY = Object\.freeze\(\{([\s\S]*?)\}\)/);
  assert.ok(block, '没找到前端的 COUNTRY_CURRENCY');
  const pairs = [...block[1].matchAll(/([A-Z]{2}):\s*'([A-Z]{3})'/g)].map(m => [m[1], m[2]]);
  assert.ok(pairs.length >= 7, '前端国家币种映射不应少于 7 个市场');
  for (const [country, currency] of pairs) {
    assert.equal(resolveShopCurrency({ countryCode: country }), currency,
      `${country} 币种两边必须一致`);
    assert.equal(COUNTRY_CURRENCIES[country], currency);
  }
});

test('listShops：没填币种的店读出来就带国家币种，填了的原样保留', async () => {
  const rows = [
    { shop_id: 1, display_name: 'A', country_code: 'ID', currency: null, brand_code: 'RD', video_user_id: 1, livestream_user_id: 1 },
    { shop_id: 2, display_name: 'B', country_code: 'MY', currency: 'MYR', brand_code: 'RD' },
    { shop_id: 3, display_name: 'C', country_code: 'TH', currency: '', brand_code: 'RD' },
  ];
  const repo = new ShopeeQueryRepository({ pool: { query: async () => ({ rows }) } });
  const shops = await repo.listShops({ activeOnly: false });
  const byId = new Map(shops.map(shop => [shop.shopId, shop]));
  assert.equal(byId.get(1).currency, 'IDR');
  assert.equal(byId.get(1).currencySource, 'country_code');
  assert.equal(byId.get(2).currency, 'MYR');
  assert.equal(byId.get(2).currencySource, 'profile');
  assert.equal(byId.get(3).currency, 'THB');
});

test('视频与直播：空币种的店按国家推币种后，折人民币算得出来，不再报缺汇率', () => {
  const rateMap = buildRateMap([
    { currency: 'IDR', ratePerCny: '2700' },
    { currency: 'MYR', ratePerCny: '0.68' },
    { currency: 'THB', ratePerCny: '5.09' },
    { currency: 'SGD', ratePerCny: '0.19' },
  ]);
  // 复刻 /shop-content 的拼装：每行币种取自店铺（现在读出来已经按国家补齐）
  const shop = { shopId: 10, countryCode: 'ID', currency: resolveShopCurrency({ countryCode: 'ID' }) };
  const withShop = row => ({ ...row, countryCode: shop.countryCode, currency: shop.currency || null });
  const payload = {
    shops: [shop],
    videos: [withShop({ shopId: 10, sales: 270000 })],
    videoDaily: [withShop({ shopId: 10, sales: 540000 })],
    sessions: [withShop({ shopId: 10, sales: 270001 })],
    shopLivestreamDaily: [withShop({ shopId: 10, confirmedSales: 270002 })],
    affiliateDaily: [withShop({ shopId: 10, gmv: 270003, commission: 27000 })],
  };
  const out = attachShopContentCny(payload, rateMap);
  assert.deepEqual(out.fx.missingCurrencies, []);
  assert.equal(out.videos[0].currency, 'IDR');
  assert.ok(Math.abs(out.videos[0].salesCny - 100) < 0.01);
  assert.ok(Math.abs(out.sessions[0].salesCny - 100.00037) < 0.01);
  assert.ok(Math.abs(out.affiliateDaily[0].gmvCny - 100.0011) < 0.01);
  assert.ok(Math.abs(out.affiliateDaily[0].commissionCny - 10) < 0.01);
});

test('查询层：listShops 走推断；经营概览仍按原始档案币种分桶（缺的单独一桶）', () => {
  assert.ok(query.includes("require('./shop-currency')"), 'query-repository 要引推断模块');
  const mapped = query.match(/currency: resolveShopCurrency\(row\)/g) || [];
  assert.equal(mapped.length, 1, 'listShops 的店铺币种要推断');
  assert.ok(query.includes('currencySource: describeShopCurrency(row).source'), '要如实标出币种来源');
  // getPortfolioOverview 的 dimensions.currencies 靠原始 row.currency 里的 null 说明「有店没填币种」，
  // postgres.integration.cjs 也锁着这个口径 —— 那里不能改成推断值。
  const overview = query.match(/getPortfolioOverview[\s\S]*?\n  \}\n/)[0];
  assert.ok(overview.includes('currency: row.currency,'), '经营概览的币种分组保持原始值');
});

test('接口：/shop-content 仍按店铺币种带出并折算', () => {
  const route = router.match(/router\.get\('\/shop-content'[\s\S]*?\n  \}\);?/)[0];
  assert.ok(route.includes('currency: shop.currency || null'));
  assert.ok(route.includes('currency: row.currency || null'));
  assert.ok(route.includes('attachShopContentCny(payload, await rateMapForOrders())'));
});
