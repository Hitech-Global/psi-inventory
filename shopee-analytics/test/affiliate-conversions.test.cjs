'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { fetchAmsConversionRange } = require('../src/sync-ams');
const { ShopeeAffiliateConversionRepository } = require('../src/affiliate-conversion-repository');
const { parseSources } = require('../src/backfill-utils');

const root = path.join(__dirname, '..');

test('AMS conversion range follows has_more and rejects truncation', async () => {
  const queries = [];
  const client = {
    async shopRequest({ query }) {
      queries.push(query);
      return { response: { list: [{ order_sn: `o${query.page_no}` }], total_count: 2, has_more: query.page_no < 2 } };
    },
  };
  const result = await fetchAmsConversionRange({
    client, shopId: 1, accessToken: 'token', startDate: 100, endDate: 200,
  });
  assert.equal(result.rows.length, 2);
  assert.equal(queries.length, 2);
  assert.equal(queries[0].page_size, 100);
  assert.equal(queries[0].place_order_time_start, 100);
  assert.equal(queries[0].place_order_time_end, 200);
});

test('conversion repository upserts raw rows without deleting existing history', async () => {
  const calls = [];
  const repo = new ShopeeAffiliateConversionRepository({
    pool: { async query(sql, params) { calls.push({ sql, params }); return { rows: [] }; } },
  });
  const written = await repo.upsertRange({
    shopId: 1,
    startDate: '2026-12-01',
    endDate: '2026-12-07',
    rows: [{
      eventDate: '2026-12-02', order_sn: 'o1', affiliate_id: 9,
      affiliate_name: 'Budi', affiliate_username: 'budi', channel: 'Facebook',
      place_order_time: 1800000000, order_brand_commission: '12.5', items: [{ item_id: 1 }],
    }],
  });
  assert.equal(written, 1);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].sql, /DELETE FROM/);
  assert.match(calls[0].sql, /ON CONFLICT \(shop_id, order_sn, affiliate_id\)/);
  assert.equal(calls[0].params[3], '9');
  assert.equal(calls[0].params[14], 12.5);
  assert.equal(calls[0].params[17], '[{"item_id":1}]');
});

test('conversion schema is applied and affiliate backfill sources are supported', () => {
  const schema = fs.readFileSync(path.join(root, 'schema-affiliate-conversions.sql'), 'utf8');
  const apply = fs.readFileSync(path.join(root, 'scripts/apply-schema.cjs'), 'utf8');
  assert.match(schema, /CREATE TABLE IF NOT EXISTS shopee_affiliate_conversion/);
  assert.match(schema, /PRIMARY KEY \(shop_id, order_sn, affiliate_id\)/);
  assert.ok(apply.includes("'schema-affiliate-conversions.sql'"));
  assert.deepEqual(parseSources('affiliate,affiliate-conversions'), ['affiliate', 'affiliate-conversions']);
});
