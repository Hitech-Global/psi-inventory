'use strict';

/**
 * 商品详情：点商品标题查看完整档案（图片/视频/描述/属性/规格价格库存）。
 *
 * ★ 只读已入库的 raw_json.base_info 与 shopee_product_models，不额外调平台。
 * ★ 权限口径与商品列表一致：不在可见店铺里的商品当「不存在」。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const { ProductManagementRepository } = require('../src/product-management-repository');

const router = read('src/http-router.js');
const repoSource = read('src/product-management-repository.js');
const ui = read('web/product-management-ui-v1.js');
const html = read('web/index.html');
const styles = read('web/styles.css');

function fakePool(row, models) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM shopee_product_models')) return { rows: models || [] };
      return { rows: row ? [row] : [] };
    },
  };
}

test('路由：/product-management/item-detail 存在且校验参数、按可见店铺过滤', () => {
  assert.match(router, /router\.get\('\/product-management\/item-detail'/);
  assert.match(router, /INVALID_ITEM_REF/);
  assert.match(router, /ITEM_NOT_FOUND/);
  assert.match(router, /repo\.getItemDetail\(\{ shopIds: allowed, shopId, itemId \}\)/);
});

test('仓储：解析 base_info —— 图片、视频、描述、属性、品牌、尺寸、预购、物流', async () => {
  const baseInfo = {
    item_name: 'K617', item_sku: 'K617Series', has_model: true,
    brand: { brand_id: 1, original_brand_name: 'Redragon' },
    condition: 'NEW', weight: '0.85',
    dimension: { package_length: 30, package_width: 20, package_height: 10 },
    pre_order: { is_pre_order: true, days_to_ship: 7 },
    has_promotion: true, create_time: 1700000000, update_time: 1700000999,
    image: { image_url_list: ['https://cf.shopee.co.th/file/a', 'https://cf.shopee.co.th/file/b'] },
    video_info: [{ video_url: 'https://cvf.shopee.co.th/x.mp4', thumbnail_url: 'https://cf.shopee.co.th/file/t', duration: 47 }],
    description_info: {
      description_type: 'extended',
      extended_description: { field_list: [{ text: '第一段' }, { text: '  ' }, { text: '第二段' }] },
    },
    attribute_list: [
      { original_attribute_name: 'Warranty', attribute_value_list: [{ original_value_name: '24', value_unit: 'Months' }, { original_value_name: 'Official' }] },
      { original_attribute_name: 'Empty', attribute_value_list: [] },
    ],
    logistic_info: [{ logistic_name: 'SPX Express' }, { logistic_name: 'Flash Express' }],
  };
  const pool = fakePool({
    shop_id: '1763801092', item_id: '55416564974', item_name: 'K617', item_sku: 'K617Series',
    item_status: 'NORMAL', category_id: '101998', category_name: 'Mice', image_urls: [],
    raw_json: { base_info: baseInfo }, update_time: '1700001234', synced_at: new Date('2026-12-17T00:00:00Z'),
  }, [
    { model_id: '1', model_name: 'Black', model_sku: 'RDK617RGB', current_price: '789.000000', original_price: '999.000000', stock: 45 },
    { model_id: '2', model_name: 'White', model_sku: 'RDK617RGBGW', current_price: '929.000000', original_price: null, stock: 0 },
  ]);
  const repo = new ProductManagementRepository({ pool });
  const item = await repo.getItemDetail({ shopIds: [1763801092], shopId: 1763801092, itemId: 55416564974 });

  assert.equal(item.itemName, 'K617');
  assert.equal(item.brandName, 'Redragon');
  assert.equal(item.condition, 'NEW');
  assert.equal(item.weight, 0.85);
  assert.deepEqual(item.dimension, { length: 30, width: 20, height: 10 });
  assert.equal(item.preOrder, true);
  assert.equal(item.daysToShip, 7);
  assert.equal(item.hasPromotion, true);
  assert.deepEqual(item.images, ['https://cf.shopee.co.th/file/a', 'https://cf.shopee.co.th/file/b']);
  assert.equal(item.video.url, 'https://cvf.shopee.co.th/x.mp4');
  assert.equal(item.video.duration, 47);
  assert.equal(item.description, '第一段\n\n第二段');
  assert.deepEqual(item.attributes, [{ name: 'Warranty', value: '24 Months, Official' }]);
  assert.deepEqual(item.logistics, ['SPX Express', 'Flash Express']);
  assert.equal(item.models.length, 2);
  assert.equal(item.models[0].currentPrice, 789);
  assert.equal(item.models[1].originalPrice, null);
  assert.equal(item.priceMin, 789);
  assert.equal(item.priceMax, 929);
  assert.equal(item.stockTotal, 45);
  assert.equal(item.updateTime, 1700001234);
});

test('仓储：老版描述（纯文本）与缺字段时返回 null 而不是编造', async () => {
  const pool = fakePool({
    shop_id: 1, item_id: 2, item_name: '老商品', item_sku: null, item_status: 'NORMAL',
    category_id: null, category_name: null, image_urls: ['https://cf.shopee.co.id/file/legacy'],
    raw_json: { base_info: { description_info: { description: '  纯文本描述  ' } } },
    update_time: null, synced_at: null,
  }, []);
  const repo = new ProductManagementRepository({ pool });
  const item = await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  assert.equal(item.description, '纯文本描述');
  assert.deepEqual(item.images, ['https://cf.shopee.co.id/file/legacy']);
  assert.equal(item.video, null);
  assert.equal(item.brandName, null);
  assert.equal(item.weight, null);
  assert.equal(item.preOrder, false);
  assert.equal(item.hasPromotion, null);
  assert.equal(item.priceMin, null);
  assert.equal(item.stockTotal, null);
  assert.equal(item.attributes.length, 0);
});

test('仓储：不在可见店铺里的商品直接返回 null（不查库）', async () => {
  const pool = fakePool({ shop_id: 9, item_id: 9 }, []);
  const repo = new ProductManagementRepository({ pool });
  const item = await repo.getItemDetail({ shopIds: [1, 2], shopId: 9, itemId: 9 });
  assert.equal(item, null);
  assert.equal(pool.calls.length, 0);
});

test('前端：标题可点开详情，弹窗 HTML/样式/关闭事件齐全，文本全部转义', () => {
  assert.match(html, /id="productDetailModal"/);
  assert.match(html, /id="productDetailBody"/);
  assert.match(html, /id="productDetailCloseBtn"/);
  assert.match(ui, /data-product-detail="\$\{escapeHtml\(row\.shopId\)\}:\$\{escapeHtml\(row\.itemId\)\}"/);
  assert.match(ui, /function openProductDetail\(shopId, itemId\)/);
  assert.match(ui, /\/product-management\/item-detail\?shop_id=/);
  assert.match(ui, /function renderProductDetail\(data\)/);
  assert.match(ui, /if \(event\.target === detailModal\) closeProductDetail\(\)/);
  assert.match(ui, /closeProductDetail\(\);/);
  assert.match(styles, /\.product-detail-modal\{/);
  assert.match(styles, /#view-products \.product-detail-link\{/);
});
