'use strict';

/**
 * 商品价格/库存归一化测试。
 *
 * 背景（2026-12-17 排查）：
 *  1) 平台 stock_info_v2 实际是**对象**（{ seller_stock: [{ stock }], summary_info: { total_available_stock } }），
 *     旧代码当数组 reduce → stock 永远是 null，页面库存全「—」。
 *  2) 单规格商品 has_model=false，get_model_list 返回空数组，价格/库存在 item 级；
 *     不合成 model 行 → SKU 数 0、价格「—」、库存「—」。
 */

const assert = require('node:assert/strict');
const test = require('node:test');

const { summarizeStock, normalizeModel, normalizeBaseInfo } = require('../src/sync-product');
const { normalizeListingItem } = require('../src/sync-product-management');

test('summarizeStock: stock_info_v2 对象形状（seller_stock 求和）', () => {
  const stockInfo = {
    seller_stock: [{ stock: 18, location_id: 'THZ' }, { stock: 2, location_id: 'B' }],
    shopee_stock: [{ stock: 0 }],
    summary_info: { total_available_stock: 20 },
  };
  assert.equal(summarizeStock(stockInfo), 20);
});

test('summarizeStock: 没有 seller_stock 时退回 summary_info.total_available_stock', () => {
  assert.equal(summarizeStock({ summary_info: { total_available_stock: 7 } }), 7);
});

test('summarizeStock: 旧数组形状也能认', () => {
  assert.equal(summarizeStock([{ current_stock: 3 }, { normal_stock: 4 }]), 7);
});

test('summarizeStock: 认不出来返回 null（不知道 ≠ 0）', () => {
  assert.equal(summarizeStock(null), null);
  assert.equal(summarizeStock({}), null);
  assert.equal(summarizeStock({ seller_stock: [], shopee_stock: [] }), null);
  // 真的是 0 时必须是 0
  assert.equal(summarizeStock({ seller_stock: [{ stock: 0 }] }), 0);
});

test('normalizeModel: 真实平台返回（对象 stock_info_v2）解析出库存与价格', () => {
  const model = normalizeModel({
    model_id: 371724180820,
    model_name: 'มีสาย',
    model_sku: 'RDM612RGB',
    price_info: [{ currency: 'THB', current_price: 439, original_price: 878 }],
    stock_info_v2: { seller_stock: [{ stock: 18 }], summary_info: { total_available_stock: 18 } },
  });
  assert.equal(model.stock, 18);
  assert.equal(model.currentPrice, 439);
  assert.equal(model.originalPrice, 878);
});

test('normalizeBaseInfo: 单规格商品带出 item 级价格与库存', () => {
  const base = normalizeBaseInfo({
    item_id: 42983835018,
    item_sku: 'RDM908',
    has_model: false,
    price_info: [{ current_price: 759, original_price: 1498 }],
    stock_info_v2: { seller_stock: [{ stock: 12 }], summary_info: { total_available_stock: 12 } },
  });
  assert.equal(base.hasModel, false);
  assert.equal(base.currentPrice, 759);
  assert.equal(base.originalPrice, 1498);
  assert.equal(base.stock, 12);
});

test('normalizeListingItem: 没有 models 时用 item 级字段合成 model_id=0', () => {
  const item = normalizeListingItem({
    item_id: 111,
    item_sku: 'SKU-A',
    item_status: 'NORMAL',
    price_info: [{ current_price: 100, original_price: 200 }],
    stock_info_v2: { seller_stock: [{ stock: 5 }] },
  });
  assert.equal(item.models.length, 1);
  assert.equal(item.models[0].modelId, 0);
  assert.equal(item.models[0].currentPrice, 100);
  assert.equal(item.models[0].stock, 5);
});

test('normalizeListingItem: 有 models 时不额外合成', () => {
  const item = normalizeListingItem({
    item_id: 222,
    models: [
      { model_id: 1, price_info: [{ current_price: 10 }], stock_info_v2: { seller_stock: [{ stock: 2 }] } },
      { model_id: 2, price_info: [{ current_price: 20 }], stock_info_v2: { seller_stock: [{ stock: 3 }] } },
    ],
    price_info: [{ current_price: 10 }],
  });
  assert.equal(item.models.length, 2);
  assert.deepEqual(item.models.map(m => m.stock), [2, 3]);
});
