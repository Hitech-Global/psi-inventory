'use strict';

/**
 * 商品明细：多规格商品的每个子 SKU 价格都要能看到。
 *
 * ★ 价格列以前只显示 min ~ max 区间 —— 读者看不出「哪个规格卖多少钱」。
 *   现在 listItems 每个商品带 models（规格名/SKU/价格/库存），
 *   前端在区间下挂「N 个规格价格」折叠，点开逐个列出。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const { ProductManagementRepository } = require('../src/product-management-repository');

const repoSource = read('src/product-management-repository.js');
const ui = read('web/product-management-ui-v1.js');
const styles = read('web/styles.css');

test('listItems 的 SQL 按商品聚合出每个规格的价格/库存', () => {
  assert.match(repoSource, /jsonb_agg\(jsonb_build_object\(/);
  assert.match(repoSource, /'currentPrice', mm\.current_price/);
  assert.match(repoSource, /FROM shopee_product_models mm/);
  assert.match(repoSource, /mm\.shop_id = p\.shop_id AND mm\.item_id = p\.item_id/);
});

test('listItems 把 models 映射成数字价格/库存（DB 的 numeric 回来是字符串）', () => {
  assert.match(repoSource, /models: \(Array\.isArray\(row\.models\) \? row\.models : \[\]\)\.map\(/);
  assert.match(repoSource, /currentPrice: model\.currentPrice === null \|\| model\.currentPrice === undefined \? null : Number\(model\.currentPrice\)/);
});

test('页面价格列：多规格时挂可展开的价格清单，单规格只显示一个价', () => {
  assert.match(ui, /function priceCell\(row, currency\)/);
  assert.match(ui, /models\.length <= 1\) return `<td class="num">\$\{range\}<\/td>`/);
  assert.match(ui, /<details class="sku-prices">/);
  assert.match(ui, /\$\{models\.length\} 个规格价格/);
  assert.match(ui, /\$\{priceCell\(row, currency\)\}/);
  assert.doesNotMatch(ui, /<td class="num">\$\{priceRange\(/);
});

test('点空白处 / 按 Esc 收起价格浮层（点浮层内部不收起）', () => {
  assert.match(ui, /document\.addEventListener\('click', event => \{/);
  assert.match(ui, /details\.sku-prices\[open\]/);
  assert.match(ui, /if \(!node\.contains\(event\.target\)\) node\.removeAttribute\('open'\)/);
  assert.match(ui, /event\.key !== 'Escape'/);
});

test('价格清单的样式在位（浮层、可滚动、长规格名可换行）', () => {
  assert.match(styles, /#view-products \.sku-price-list\{/);
  assert.match(styles, /max-height:220px;overflow:auto/);
  assert.match(styles, /#view-products \.sku-price-list li\{/);
});

test('真实查询：models 聚合返回每个规格的价格（fake pool 断言 SQL 含 models 列）', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('AS total')) return { rows: [{ total: 1 }] };
      // 经营指标查询：本测试聚焦 models 聚合，返回空集即可。
      if (sql.includes('shopee_product_performance_daily')) return { rows: [] };
      // 商品评价查询：同样返回空集。
      if (sql.includes('shopee_product_reviews')) return { rows: [] };
      return {
        rows: [{
          shop_id: 1763801092, item_id: 55416564974, item_name: 'K617', item_sku: 'K617Series',
          item_status: 'NORMAL', category_id: 100017, category_name: null, image_urls: [],
          update_time: null, synced_at: new Date('2026-12-17T00:00:00Z'),
          sku_count: 4, stock_total: 244, out_of_stock_sku_count: 0,
          price_min: '789', price_max: '1269',
          models: [
            { modelId: 1, modelName: 'Black', modelSku: 'RDK617RGB', currentPrice: 789, stock: 45 },
            { modelId: 2, modelName: 'Gray', modelSku: 'RDK617RGBGW', currentPrice: 929, stock: 84 },
          ],
        }],
      };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const result = await repo.listItems({ shopIds: [1763801092], limit: 20, offset: 0 });
  assert.ok(calls.length >= 2, '至少含列表聚合 + 总数两次查询');
  assert.match(calls[0].sql, /AS models/);
  const item = result.rows[0];
  assert.equal(item.models.length, 2);
  assert.equal(item.models[0].currentPrice, 789);
  assert.equal(item.models[1].modelSku, 'RDK617RGBGW');
  assert.equal(item.models[0].stock, 45);
});
