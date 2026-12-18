'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ShopeeQueryRepository } = require('../src/query-repository');

const root = path.join(__dirname, '..');

test('订单卡片统计只发两次查询，并正确拆分筛选计数与全量售后计数', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (calls.length === 1) return { rows: [] };
      return { rows: [{
        statuses: [{ status: 'COMPLETED', n: 4 }],
        total: 4, all_count: 10, with_returns: 3, without_returns: 7,
      }] };
    },
  };
  const result = await new ShopeeQueryRepository({ pool }).listOrderCards({
    shopIds: [1], startDate: '2026-12-11', endDate: '2026-12-17', timezone: 'Asia/Jakarta',
    status: 'COMPLETED', q: 'mouse', returnFilter: 'with_returns', limit: 20, offset: 0,
  });
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /WITH scoped AS MATERIALIZED/);
  assert.match(calls[1].sql, /json_agg/);
  assert.equal(result.total, 4);
  assert.deepEqual(result.returnCounts, { all: 10, withReturns: 3, withoutReturns: 7 });
});

test('性能索引迁移已接入且可重复执行', () => {
  const sql = fs.readFileSync(path.join(root, 'schema-performance-indexes.sql'), 'utf8');
  const apply = fs.readFileSync(path.join(root, 'scripts/apply-schema.cjs'), 'utf8');
  assert.equal((sql.match(/CREATE INDEX IF NOT EXISTS/g) || []).length, 3);
  assert.match(sql, /shopee_returns \(shop_id, order_sn\)/);
  assert.match(sql, /shopee_orders \(shop_id, create_time DESC\)/);
  assert.match(apply, /'schema-performance-indexes\.sql'/);
});

test('退货商品聚合只处理当前页，避免全表预聚合', () => {
  const source = fs.readFileSync(path.join(root, 'src/return-repository.js'), 'utf8');
  assert.match(source, /WITH page AS MATERIALIZED/);
  assert.match(source, /SELECT p\.\* FROM shopee_returns p/);
  assert.match(source, /where\.replace\(\/\\br\\\.\/g, 'p\.'\)/);
  assert.match(source, /LEFT JOIN LATERAL/);
  assert.doesNotMatch(source, /FROM shopee_return_items GROUP BY shop_id, return_sn/);
});
