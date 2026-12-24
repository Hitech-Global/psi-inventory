'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const {
  productPageUrl,
  firstImageUrl,
  productMediaFields,
  REGION_DOMAINS,
} = require('../src/shopee-product-media');
const { ShopeeQueryRepository } = require('../src/query-repository');
const { ShopeeAnalyticsRepository } = require('../src/repository');
const { ShopeeAdPromotionRepository } = require('../src/ad-promotion-repository');

const ui = read('web/product-card-ui-v2.js');
const labels = read('web/shopee-metric-labels.js');
const router = read('src/http-router.js');
const adPromoTpl = read('src/ad-promotion-repository.js');

(async () => {
  // ── 1. 商品链接与主图提取 ─────────────────────────────────────
  assert.strictEqual(productPageUrl({ region: 'ID', shopId: 1, itemId: 2 }), 'https://shopee.co.id/product/1/2');
  assert.strictEqual(productPageUrl({ region: 'MY', shopId: 1760289140, itemId: 9001 }), 'https://shopee.com.my/product/1760289140/9001');
  assert.strictEqual(productPageUrl({ region: 'TH', shopId: 1, itemId: 2 }), 'https://shopee.co.th/product/1/2');
  assert.strictEqual(productPageUrl({ region: 'SG', shopId: 1, itemId: 2 }), 'https://shopee.sg/product/1/2');
  assert.strictEqual(productPageUrl({ region: 'UNKNOWN', shopId: 1, itemId: 2 }), 'https://shopee.co.id/product/1/2');
  assert.strictEqual(productPageUrl({ region: 'ID', shopId: 0, itemId: 2 }), null);
  assert.strictEqual(productPageUrl({ region: 'ID', shopId: 1, itemId: 'abc' }), null);
  assert(REGION_DOMAINS.MY === 'shopee.com.my', 'region domain map must cover MY');

  assert.strictEqual(firstImageUrl(['', 'javascript:alert(1)', 'https://cf.shopee.co.id/file/a']), 'https://cf.shopee.co.id/file/a');
  assert.strictEqual(firstImageUrl('["https://cf.shopee.com.my/file/b"]'), 'https://cf.shopee.com.my/file/b');
  assert.strictEqual(firstImageUrl([]), null);
  assert.strictEqual(firstImageUrl(null), null);
  assert.deepStrictEqual(
    productMediaFields({ region: 'MY', shopId: 1, itemId: 2, imageUrls: ['https://cf.shopee.com.my/file/b'] }),
    { imageUrl: 'https://cf.shopee.com.my/file/b', productUrl: 'https://shopee.com.my/product/1/2' },
  );

  // ── 2. 列表搜索商品带 imageUrl / productUrl（图片列 + 链接） ──
  {
    let captured = null;
    const repo = new ShopeeQueryRepository({
      pool: {
        async query(sql, params) {
          captured = { sql: String(sql), params };
          return {
            rows: [{
              campaign_id: '101', item_id: '9001', item_name: 'Wireless Mouse', item_sku: 'M724-BK',
              image_urls: ['https://cf.shopee.com.my/file/thumb-a'], shop_region: 'MY',
            }],
          };
        },
      },
    });
    const map = await repo.listCampaignSearchItems({ shopId: 1760289140, endDate: '2026-12-17', campaignTypeNormalized: 'MANUAL_PRODUCT_AD' });
    assert(captured.sql.includes('p.image_urls'), 'search index must select product image_urls');
    assert(captured.sql.includes('LEFT JOIN shopee_shops'), 'search index must resolve shop region for product links');
    assert.deepStrictEqual(map.get(101), [{
      itemId: 9001, itemName: 'Wireless Mouse', itemSku: 'M724-BK',
      imageUrl: 'https://cf.shopee.com.my/file/thumb-a',
      productUrl: 'https://shopee.com.my/product/1760289140/9001',
    }]);
  }

  // ── 2b. 全店推列表商品预览（GMS 商品来自 SHOP_GMV_MAX 明细） ──
  {
    let captured = null;
    const repo = new ShopeeQueryRepository({
      pool: {
        async query(sql, params) {
          captured = { sql: String(sql), params };
          return {
            rows: [{
              campaign_id: '428009157', item_id: '24187752611', item_name: 'P500 ECO 128GB',
              item_sku: 'P500-128', image_urls: ['https://cf.shopee.co.id/file/gms-a'], shop_region: 'ID',
            }],
          };
        },
      },
    });
    const map = await repo.listCampaignSearchItems({ shopId: 1326456001, endDate: '2026-12-18', campaignTypeNormalized: 'GMS' });
    assert(captured.sql.includes("promotion_type='SHOP_GMV_MAX'"), 'GMS preview items must read SHOP_GMV_MAX promotions');
    assert(captured.sql.includes('ROW_NUMBER() OVER'), 'GMS preview items must be capped per campaign');
    assert.strictEqual(captured.params[2], 3, 'GMS preview should only fetch a few thumbnails per campaign');
    assert.deepStrictEqual(map.get(428009157), [{
      itemId: 24187752611, itemName: 'P500 ECO 128GB', itemSku: 'P500-128',
      imageUrl: 'https://cf.shopee.co.id/file/gms-a',
      productUrl: 'https://shopee.co.id/product/1326456001/24187752611',
    }]);
  }
  const sourceRouter = read('src/product-ads-source-router.js');
  assert(sourceRouter.includes('listCampaignSearchItems'), 'source-accurate /product-ads must expose item search metadata');
  assert(sourceRouter.includes('searchItems: searchItems.get(`${campaign.shopId}:${Number(campaign.campaignId)}`) || []'), 'source-accurate campaign list must carry product thumbnail metadata per shop');

  // ── 3. 单项关联商品表 ────────────────────────────────────────
  {
    let captured = null;
    const repo = new ShopeeQueryRepository({
      pool: {
        async query(sql, params) {
          captured = { sql: String(sql), params };
          return {
            rows: [{
              item_id: '42434387913', item_name: 'MC35W Microphone', item_sku: 'MC35W',
              membership_state: 'NORMAL', event_date: '2026-12-17',
              image_urls: ['https://cf.shopee.co.id/file/thumb-b'], shop_region: 'ID',
            }],
          };
        },
      },
    });
    const items = await repo.listProductAdItems({ shopId: 1200242732, campaignId: 55, endDate: '2026-12-17' });
    assert(captured.sql.includes('p.image_urls'), 'manual ad items must select product image_urls');
    assert(captured.sql.includes('LEFT JOIN shopee_shops'), 'manual ad items must resolve shop region');
    assert.strictEqual(items[0].imageUrl, 'https://cf.shopee.co.id/file/thumb-b');
    assert.strictEqual(items[0].productUrl, 'https://shopee.co.id/product/1200242732/42434387913');
    assert.strictEqual(items[0].membershipState, 'NORMAL');
  }

  // ── 4. 全店推分析商品（getCampaignItemNames） ────────────────
  {
    const repo = new ShopeeQueryRepository({
      pool: {
        async query(sql) {
          assert(String(sql).includes('p.image_urls'), 'GMS analysis item names must select image_urls');
          return {
            rows: [{
              item_id: '7001', item_name: 'Camera', item_sku: 'CAM-1',
              image_urls: ['https://cf.shopee.co.th/file/thumb-c'], shop_region: 'TH',
            }],
          };
        },
      },
    });
    const map = await repo.getCampaignItemNames({ shopId: 1763801092, itemIds: [7001] });
    assert.deepStrictEqual(map.get('7001'), {
      itemName: 'Camera', itemSku: 'CAM-1',
      imageUrl: 'https://cf.shopee.co.th/file/thumb-c',
      productUrl: 'https://shopee.co.th/product/1763801092/7001',
    });
  }

  // ── 5. 已删除商品表 ──────────────────────────────────────────
  {
    const repo = new ShopeeAnalyticsRepository({
      pool: {
        async query(sql) {
          assert(String(sql).includes('p.image_urls'), 'GMS deleted items must select image_urls');
          assert(String(sql).includes('LEFT JOIN shopee_shops'), 'GMS deleted items must resolve shop region');
          return {
            rows: [{
              item_id: '8001', campaign_id: '66', synced_at: '2026-12-17T00:00:00Z',
              item_name: 'Cable', item_sku: 'CBL', image_urls: ['https://cf.shopee.sg/file/thumb-d'], shop_region: 'SG',
            }],
          };
        },
      },
    });
    const items = await repo.loadGmsDeletedItems({ shopId: 1937548746 });
    assert.strictEqual(items[0].imageUrl, 'https://cf.shopee.sg/file/thumb-d');
    assert.strictEqual(items[0].productUrl, 'https://shopee.sg/product/1937548746/8001');
    assert.strictEqual(items[0].campaignId, 66);
  }

  // ── 6. 广告组商品表（ad_promotion_repository） ────────────────
  {
    let captured = null;
    const repo = new ShopeeAdPromotionRepository({
      pool: {
        async query(sql) {
          captured = String(sql);
          return {
            rows: [{
              shop_id: '1760289140', promotion_key: 'pk', promotion_type: 'AD_GROUP',
              campaign_name: 'Group A', period_start: '2026-12-16', period_end: '2026-12-16',
              shop_region: 'MY', raw_json: { parent: {} },
              items: [{
                itemId: 555, itemSku: 'SKU-A', productName: 'Webcam',
                imageUrl: 'https://cf.shopee.com.my/file/thumb-e',
                rawJson: { child: {}, sourceMetrics: {} },
              }],
            }],
          };
        },
      },
    });
    const rows = await repo.list({ shopId: 1760289140, startDate: '2026-12-16', endDate: '2026-12-17', promotionType: 'AD_GROUP' });
    assert(captured.includes("'imageUrl', p.image_urls->>0"), 'ad group items must read first product image from image_urls');
    assert(captured.includes('LEFT JOIN shopee_products p'), 'ad group items must join shopee_products for images');
    assert(captured.includes('shop_region'), 'ad group list must resolve shop region for product links');
    assert.strictEqual(rows[0].items[0].imageUrl, 'https://cf.shopee.com.my/file/thumb-e');
    assert.strictEqual(rows[0].items[0].productUrl, 'https://shopee.com.my/product/1760289140/555');
    assert.strictEqual(rows[0].items[0].productName, 'Webcam');
    assert.strictEqual(rows[0].items[0].rawJson, undefined, 'rawJson must still be stripped');
  }
  assert(adPromoTpl.includes("imageUrl: firstImageUrl([item.imageUrl])"), 'ad group media fields must validate image URL');

  // ── 7. 前端契约：表格缩略图 + 商品页链接 ─────────────────────
  for (const token of [
    'productUrlOf', 'productImageOf', 'productThumbHtml', 'productNameHtml', 'adRowThumbs',
    'ad-product-thumb-link', 'ad-product-name-link', 'ad-row-thumbs', 'ad-thumb-cell',
    'target="_blank" rel="noopener noreferrer"',
    "if (event.target.closest?.('a[href]')) return;",
  ]) {
    assert(ui.includes(token), `ad UI must render product image/link token ${token}`);
  }
  assert((ui.match(/adRowThumbs\(row\.searchItems\)/g) || []).length >= 2, 'manual and shop-wide campaign lists must show product thumbnails');
  assert(ui.includes('adRowThumbs(row.items)'), 'ad group list must show product thumbnails');
  assert((ui.match(/class="ad-thumb-cell"/g) || []).length >= 3, 'item tables must show a product image column');
  assert(ui.includes("sl('productImage')"), 'item tables must label the product image column');
  assert(ui.includes('data-export-value'), 'CSV export must support product image/link cell values');
  assert(ui.includes("if (td.dataset.exportValue !== undefined) return String(td.dataset.exportValue);"), 'CSV export must honor data-export-value');
  assert(!ui.includes("esc(item.itemName || '—')") || ui.includes('productNameHtml(item)'), 'product names in ad item tables must be links');
  assert(labels.includes("productImage: { zh: '图片', en: 'Image' }"), 'metric labels must define productImage');
  // 商品详情接口把 imageUrl / productUrl 透传给前端（数据由上面的查询给出）。
  assert(router.includes('listProductAdItems({ shopId, campaignId, endDate })'), 'detail route must return enriched items');
  assert(router.includes('getCampaignItemNames({ shopId, itemIds: ids })'), 'analysis route must return enriched item names');

  console.log('ad product media (image + product link) tests: ok');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
