'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { TYPE_CODES, buildShopType } = require('../src/shop-type');

const srcDir = path.join(__dirname, '..', 'src');
const webDir = path.join(__dirname, '..', 'web');

test('a cross-border shop is marked as one', () => {
  const type = buildShopType({ isCb: 'true', fulfillmentFlag: 'Pure - 3PF Shop' });
  assert.equal(type.code, TYPE_CODES.CROSS_BORDER);
  assert.equal(type.label, '跨境店-3PF');
});

test('a local shop is marked as one', () => {
  const type = buildShopType({ isCb: 'false', fulfillmentFlag: 'Others' });
  assert.equal(type.code, TYPE_CODES.LOCAL);
  assert.equal(type.label, '本土店');
});

test('the platform flag comes back as the platform said it', () => {
  const type = buildShopType({ isCb: 'true', fulfillmentFlag: 'LFF Hybrid Shop', isSip: 'false' });
  assert.equal(type.platformFulfillment, 'LFF Hybrid Shop');
  assert.equal(type.platformIsSip, false);
});

test('a shop the platform has not described yet is not guessed', () => {
  // ★ 读不到 is_cb 时不能拿店名里的 "3PF" 反推 ——
  //   名字是我们自己起的，不是平台的判定。
  const type = buildShopType({ fulfillmentFlag: null });
  assert.equal(type.code, TYPE_CODES.UNKNOWN);
  assert.equal(type.label, '类型未同步');
  assert.ok(type.reason && type.reason.length > 0, '要说清楚为什么读不到');
});

test('missing arguments behave like missing data', () => {
  for (const input of [undefined, null, {}, { isCb: null }, { isCb: '' }, { isCb: 'maybe' }]) {
    const type = buildShopType(input);
    assert.equal(type.code, TYPE_CODES.UNKNOWN, `输入 ${JSON.stringify(input)} 不该被判成本土/跨境`);
    assert.equal(type.label, '类型未同步');
  }
});

test('real booleans work as well as the strings the database gives', () => {
  assert.equal(buildShopType({ isCb: true }).code, TYPE_CODES.CROSS_BORDER);
  assert.equal(buildShopType({ isCb: false }).code, TYPE_CODES.LOCAL);
});

test('the shop list reads the platform fields, not the shop name', () => {
  const repository = fs.readFileSync(path.join(srcDir, 'query-repository.js'), 'utf8');
  assert.match(repository, /raw_json->>'is_cb'/, '要从平台原始字段里取跨境标记');
  assert.match(repository, /raw_json->>'shop_fulfillment_flag'/, '要带上平台的履约标记');
  assert.match(repository, /buildShopType\(/, '店铺类型要走统一的判定');
  // ★ 判定不能挂在店名上。
  assert.doesNotMatch(repository, /shopType[^\n]*display_name/, '不能用店名反推店铺类型');
});

test('the shop dropdown shows the type next to the platform tag', () => {
  const app = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
  assert.match(app, /shopType/, '下拉要读店铺类型');
  assert.match(app, /\[Shopee\]/, '平台标记还要在');
});
