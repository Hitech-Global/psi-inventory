'use strict';

/**
 * 联盟营销 · 下架商品主图补全。
 *
 * 覆盖：裸 image_id 按站点拼 CDN 地址、缺失商品筛选、批量补全落库、缺图跳过。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const {
  CHUNK_SIZE,
  firstImageUrl,
  listMissingItemRefs,
  saveMedia,
  backfillAffiliateItemMedia,
} = require('../src/affiliate-item-media');

const root = path.join(__dirname, '..');
const schema = fs.readFileSync(path.join(root, 'schema-affiliate-item-media.sql'), 'utf8');
const media = fs.readFileSync(path.join(root, 'src/shopee-product-media.js'), 'utf8');
const applySchema = fs.readFileSync(path.join(root, 'scripts/apply-schema.cjs'), 'utf8');

test('schema：独立商品媒体表与索引已登记', () => {
  assert.match(schema, /CREATE TABLE IF NOT EXISTS shopee_affiliate_item_media/);
  assert.match(schema, /PRIMARY KEY \(shop_id, item_id\)/);
  assert.match(schema, /idx_affiliate_item_media_shop/);
  assert.match(applySchema, /schema-affiliate-item-media\.sql/);
});

test('firstImageUrl：优先 image_url_list，裸 image_id 按站点拼 CDN', () => {
  assert.equal(
    firstImageUrl({ image: { image_url_list: ['https://cf.shopee.co.id/file/id-a', 'bad'] } }, 'ID'),
    'https://cf.shopee.co.id/file/id-a',
  );
  assert.equal(
    firstImageUrl({ image: { image_id_list: ['id-11134207-7r98r-lv4d9esrxnpzf6'] } }, 'ID'),
    'https://cf.shopee.co.id/file/id-11134207-7r98r-lv4d9esrxnpzf6',
  );
  assert.equal(
    firstImageUrl({ image: { image_id_list: ['id-11134207-abc123'] } }, 'MY'),
    'https://cf.shopee.com.my/file/id-11134207-abc123',
  );
  assert.equal(firstImageUrl({ image: {} }, 'ID'), null);
  assert.equal(firstImageUrl({}, 'ID'), null);
});

test('loadProductMediaMap：shopee_products 无图时回退到独立媒体表', () => {
  assert.match(media, /shopee_affiliate_item_media/);
  assert.match(media, /missingIds/);
  assert.match(media, /image_url/);
});

test('listMissingItemRefs：筛选联盟各表在 shopee_products 无图的商品', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [{ shop_id: '1101364305', item_id: '24112750603', item_name: '[Hitech Mall] BOYA', shop_region: 'ID' }] };
    },
  };
  const refs = await listMissingItemRefs(pool, { shopIds: [1101364305], limit: 50 });
  assert.equal(refs.length, 1);
  assert.equal(refs[0].shopId, 1101364305);
  assert.equal(refs[0].itemId, 24112750603);
  assert.equal(refs[0].region, 'ID');
  assert.match(calls[0].sql, /shopee_affiliate_targeted_campaign_item/);
  assert.match(calls[0].sql, /shopee_affiliate_product_suggested_rate/);
  assert.match(calls[0].sql, /p\.image_urls::text IN \('\[\]','null'\)/);
  assert.deepEqual(calls[0].params, [[1101364305], 50]);
});

test('saveMedia：只写有图的行，upsert 不覆盖已有链接', async () => {
  const writes = [];
  const pool = { async query(sql, params) { writes.push({ sql, params }); return { rows: [] }; } };
  const saved = await saveMedia(pool, [
    { shopId: 1, itemId: 10, imageUrl: 'https://cf.shopee.co.id/file/id-x', productUrl: 'https://shopee.co.id/product/1/10', itemName: 'A' },
    { shopId: 1, itemId: 11, imageUrl: null },
    { shopId: 0, itemId: 12, imageUrl: 'https://x/y' },
  ]);
  assert.equal(saved, 1, '只落有图且引用合法的一行');
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /ON CONFLICT \(shop_id, item_id\) DO UPDATE/);
  assert.equal(writes[0].params[1], 10);
});

test('backfillAffiliateItemMedia：按店批量取图并落库（含缺图与失败）', async () => {
  const queries = [];
  const pool = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes('WITH refs AS')) {
        return { rows: [
          { shop_id: '1101364305', item_id: '24112750603', item_name: 'BOYA V1', shop_region: 'ID' },
          { shop_id: '1101364305', item_id: '999', item_name: 'no image', shop_region: 'ID' },
        ] };
      }
      return { rows: [] };
    },
  };
  const fetches = [];
  const fakeFetch = async ({ shopId, itemIds }) => {
    fetches.push({ shopId, itemIds });
    return [
      { item_id: 24112750603, item_name: 'BOYA V1', image: { image_url_list: ['https://cf.shopee.co.id/file/id-real'] } },
      { item_id: 999, item_name: 'no image', image: {} },
    ];
  };
  const results = [];
  const summary = await backfillAffiliateItemMedia({
    pool,
    roleClients: { ADS: { client: {}, accessToken: 't' } },
    shopIds: [1101364305],
    fetchBaseInfo: fakeFetch,
    onResult: item => results.push(item),
  });
  assert.equal(CHUNK_SIZE, 50, '平台批量上限 50');
  assert.equal(summary.refs, 2);
  assert.equal(summary.shops, 1);
  assert.equal(summary.resolved, 1);
  assert.equal(summary.saved, 1);
  assert.equal(fetches[0].shopId, 1101364305);
  assert.deepEqual(fetches[0].itemIds, [24112750603, 999]);
  assert.equal(results.filter(r => r.status === 'resolved').length, 1);
  assert.equal(results.filter(r => r.status === 'not_found').length, 1);
  assert.ok(queries.some(q => q.sql.includes('INSERT INTO shopee_affiliate_item_media')));
});

test('backfillAffiliateItemMedia：无 ADS 凭证时记 failed，不抛错', async () => {
  const pool = {
    async query(sql) {
      if (sql.includes('WITH refs AS')) return { rows: [{ shop_id: '1', item_id: '2', item_name: 'X', shop_region: 'ID' }] };
      return { rows: [] };
    },
  };
  const summary = await backfillAffiliateItemMedia({ pool, roleClients: {}, shopIds: [1] });
  assert.equal(summary.refs, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.saved, 0);
  assert.equal(summary.skipped, null);
});
