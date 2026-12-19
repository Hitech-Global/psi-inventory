'use strict';

/**
 * 全系统商品列缩略图：后端补图助手 + 各页面商品列接入约束。
 *
 * 图源只有 shopee_products.image_urls；每个页面只拿 itemId 的地方
 * 统一由 attachProductMedia 补 imageUrl / productUrl。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  productMediaFields,
  loadProductMediaMap,
  attachProductMedia,
} = require('../src/shopee-product-media');
const { findAddToCartDropoffs } = require('../src/shop-health-evaluation');

const webDir = path.join(__dirname, '..', 'web');
const read = name => fs.readFileSync(path.join(webDir, name), 'utf8');
const routerSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'http-router.js'), 'utf8');

function fakePool(rowsByShop = {}) {
  return {
    async query(sql, params) {
      const shopId = Number(params && params[0]);
      const rows = rowsByShop[shopId] || [];
      return { rows };
    },
  };
}

test('attachProductMedia 按店铺批量补图与商品页链接，并可用商品档案名补 itemName', async () => {
  const pool = fakePool({
    11: [{ item_id: '1001', item_name: '商品 A', image_urls: ['https://cf.shopee.co.id/a.jpg'], shop_region: 'ID' }],
  });
  const rows = [
    { shopId: 11, itemId: 1001, itemName: null },
    { shopId: 11, itemId: 9999, itemName: '已有名字' },
  ];
  await attachProductMedia(pool, rows, { fillName: true });
  assert.equal(rows[0].imageUrl, 'https://cf.shopee.co.id/a.jpg');
  assert.equal(rows[0].productUrl, 'https://shopee.co.id/product/11/1001');
  assert.equal(rows[0].itemName, '商品 A');
  assert.equal(rows[1].imageUrl, undefined);
  assert.equal(rows[1].itemName, '已有名字');
});

test('attachProductMedia 支持固定 shopId 与字符串 itemId（转化 / 券 / 折扣明细）', async () => {
  const pool = fakePool({
    22: [{ item_id: '2002', item_name: 'B', image_urls: ['https://cf.shopee.com.my/b.jpg'], shop_region: 'MY' }],
  });
  const rows = [{ itemId: '2002', itemName: 'B' }];
  await attachProductMedia(pool, rows, { shopId: 22 });
  assert.equal(rows[0].imageUrl, 'https://cf.shopee.com.my/b.jpg');
  assert.equal(rows[0].productUrl, 'https://shopee.com.my/product/22/2002');
});

test('attachProductMedia 无可用池 / 查询报错时静默跳过（图片只是增强）', async () => {
  const rows = [{ shopId: 1, itemId: 2 }];
  await attachProductMedia(null, rows);
  assert.equal(rows[0].imageUrl, undefined);
  const broken = { async query() { throw new Error('db down'); } };
  await attachProductMedia(broken, rows);
  assert.deepEqual(rows, [{ shopId: 1, itemId: 2 }]);
});

test('loadProductMediaMap 不覆盖已有 imageUrl 且校验非法 id', async () => {
  let called = 0;
  const pool = { async query() { called += 1; return { rows: [] }; } };
  const map = await loadProductMediaMap(pool, [{ shopId: 0, itemId: 1 }, { shopId: 1, itemId: null }]);
  assert.equal(map.size, 0);
  assert.equal(called, 0);

  const fields = productMediaFields({ region: 'MY', shopId: 3, itemId: 4, imageUrls: ['not-a-url', 'https://img/4.jpg'] });
  assert.deepEqual(fields, { imageUrl: 'https://img/4.jpg', productUrl: 'https://shopee.com.my/product/3/4' });
});

test('加购未成交榜单原样透传商品图与商品页链接', () => {
  const found = findAddToCartDropoffs([
    {
      itemId: 1, itemName: 'X', addToCartVisitors: 500, buyers: 10,
      imageUrl: 'https://img/x.jpg', productUrl: 'https://shopee.co.id/product/1/1',
    },
  ], { minAddToCartVisitors: 100, maxBuyerRate: 0.4 });
  assert.equal(found.length, 1);
  assert.equal(found[0].imageUrl, 'https://img/x.jpg');
  assert.equal(found[0].productUrl, 'https://shopee.co.id/product/1/1');
});

test('前端 app.js 提供全局缩略图助手并接入店铺 SKU / 贡献榜 / ERP 面板 / 广告选品与诊断 / 事件', () => {
  const app = read('app.js');
  assert.match(app, /function productThumbHtml/);
  assert.match(app, /function productCellHtml/);
  assert.match(app, /window\.productThumbHtml = productThumbHtml/);
  // 店铺诊断 SKU 表与贡献榜
  assert.match(app, /store-contribution-item.*productThumbHtml/);
  assert.match(app, /productCellHtml\(item, `<div class="item-name">/);
  // ERP 优惠券/折扣适用商品与折扣示例
  assert.match(app, /erp-item-row">\$\{productThumbHtml\(item\)\}/);
  assert.match(app, /erp-return-item">\$\{productThumbHtml\(item\)\}/);
  // 自动选品与广告诊断 SKU 赛马
  assert.match(app, /product-ad-item">\$\{productThumbHtml\(item\)\}/);
  assert.match(app, /data-item="\$\{item\.itemId\}">\s*<td>\$\{productCellHtml\(item,/);
  // 绩效与违规事件商品列
  assert.match(app, /event\.itemId\s*\?\s*productCellHtml\(event,/);
});

test('漏斗页商品表现与加购未成交、优化决策台商品列接入缩略图', () => {
  const funnel = read('funnel-ui-v1.js');
  assert.match(funnel, /<th scope="row">\s*<span class="product-cell">\$\{thumb\}/);
  assert.match(funnel, /window\.productThumbHtml\(row\)/);
  const opt = read('optimization-ui.js');
  assert.match(opt, /const productCell = r =>/);
  assert.match(opt, /wasteList\.map\(r =>\s*`<tr><td>\$\{esc\(r\.shopId\)\}<\/td>\$\{productCell\(r\)\}/);
  assert.match(opt, /scaleList\.map\(r =>\s*`<tr><td>\$\{esc\(r\.shopId\)\}<\/td>\$\{productCell\(r\)\}/);
});

test('联盟营销页所有商品列与转化商品明细弹窗接入缩略图', () => {
  const ui = read('shop-content-ui-v1.js');
  assert.match(ui, /function itemNameCell\(row\)/);
  assert.ok((ui.match(/cell: row => itemNameCell\(row\)/g) || []).length >= 7, '7 个标准商品列走 itemNameCell');
  assert.match(ui, /function conversionItemRowHtml[\s\S]*product-cell product-cell-top[\s\S]*productThumb\(item\)/);
  assert.match(ui, /key: 'item', label: '商品'[\s\S]*productThumb\(row\)/);
  // 达人历史弹窗「成交订单明细」商品列同样带缩略图
  assert.match(ui, /function renderPartnerHistory[\s\S]*conversion-order-item[\s\S]*productThumb\(item\)/);
});

test('TikTok 商品表 / 商品档案 / 订单商品明细接入统一缩略图（无图时占位）', () => {
  const ui = read('tiktok-ui-v1.js');
  assert.match(ui, /window\.productThumbHtml\(row\)[\s\S]{0,200}row\.productName/);
  assert.match(ui, /tiktok-product-title">\$\{[^}]*productThumbHtml\(row/);
  assert.match(ui, /window\.productThumbHtml\(item\)[\s\S]{0,120}escapeHtml\(name\)/);
});

test('后端路由给所有只存 itemId 的商品列表补图', () => {
  for (const call of [
    'attachProductMedia(db, affiliateOpenCampaignPerformance)',
    'attachProductMedia(db, affiliateOpenCampaignProducts)',
    'attachProductMedia(db, affiliateTargetedCampaignItems)',
    'attachProductMedia(db, affiliateOpenCampaignNotAddedProducts)',
    'attachProductMedia(db, affiliateTargetedCampaignAddableProducts)',
    'attachProductMedia(db, affiliateOptimizationSuggestions)',
    'attachProductMedia(db, affiliateProductSuggestedRates)',
    'attachProductMedia(db, row.items || [], { shopId: row.shopId, fillName: true })',
    'attachProductMedia(db, rows);',
    'attachProductMedia(db, row.sample || [], { shopId: row.shopId, fillName: true })',
    'attachProductMedia(db, items, { shopId, fillName: true })',
    'attachProductMedia(db, rowsRaw, { fillName: true })',
    'history.orders || []',
  ]) {
    assert.ok(routerSource.includes(call), `http-router 缺少补图调用：${call}`);
  }
});

test('styles.css 定义统一商品缩略图样式与空图占位', () => {
  const css = read('styles.css');
  assert.match(css, /\.product-thumb\{/);
  assert.match(css, /span\.product-thumb\.is-empty::after/);
  assert.match(css, /\.product-cell\{/);
});
