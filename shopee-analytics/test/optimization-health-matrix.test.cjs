'use strict';

/**
 * P0-① 数据健康度矩阵契约。
 *
 * 一个「—」不该替所有情况背锅：
 *   - 有行 = 有数据
 *   - Brand Portal 域没行 = 需 Brand Portal（授权问题）
 *   - 普通域没行 = 无数据
 * 这里验的是这个分类逻辑，以及接口能被真的叫到。
 */

const assert = require('assert');
const express = require('express');
const http = require('http');
const {
  createOptimizationRouter,
  DATA_DOMAINS,
  STATUS,
  buildHealthMatrix,
} = require('../src/optimization-router');

function startApp(pool, queryRepository) {
  const app = express();
  app.use('/api/shopee-analytics', createOptimizationRouter({ pool, queryRepository }));
  return new Promise((resolve) => {
    const server = http.createServer(app).listen(0, () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function get(port, path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (res) => {
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    }).on('error', reject);
  });
}

const test = async () => {
  // ── 域定义覆盖全部关键数据域 ────────────────────────────────
  const keys = DATA_DOMAINS.map(d => d.key);
  for (const key of ['orders', 'orderFees', 'gms', 'productAds', 'shopBi', 'traffic', 'health', 'affiliate', 'livestream']) {
    assert(keys.includes(key), `health matrix missing domain ${key}`);
  }
  // 每域都带来源等级 A，且列名来自常量白名单
  assert(DATA_DOMAINS.every(d => d.grade === 'A'), 'every domain must be grade A');
  assert(DATA_DOMAINS.every(d => d.table.startsWith('shopee_')), 'domain table must be shopee table');

  // ── 分类逻辑 ────────────────────────────────────────────────
  // 造一个 pool：orders 有数据，shopBi（需 Brand Portal）无数据，livestream 无数据
  const pool = {
    async query(sql) {
      if (sql.includes('shopee_orders')) return { rows: [{ cnt: 1200, last_sync: '2026-12-15T08:00:00Z' }] };
      if (sql.includes('shopee_ad_campaign_daily')) return { rows: [{ cnt: 500, last_sync: '2026-12-15T08:00:00Z', last_date: '2026-12-14' }] };
      return { rows: [{ cnt: 0 }] };
    },
  };
  const shop = { shopId: 1, displayName: 'ID · JOYPEER', countryCode: 'ID', brandCode: 'JOY' };
  const matrix = await buildHealthMatrix({ pool, shop });
  const byKey = Object.fromEntries(matrix.cells.map(c => [c.key, c]));
  assert.strictEqual(byKey.orders.status, STATUS.OK, 'orders with rows = ok');
  assert.strictEqual(byKey.orders.rows, 1200, 'orders row count carried through');
  assert.strictEqual(byKey.shopBi.status, STATUS.NEEDS_BRAND_PORTAL, 'empty BI = needs Brand Portal');
  assert(byKey.shopBi.hint.includes('Brand Portal'), 'BI hint explains Brand Portal');
  assert.strictEqual(byKey.livestream.status, STATUS.NEEDS_BRAND_PORTAL, 'empty livestream = needs Brand Portal');
  assert.strictEqual(byKey.orderFees.status, STATUS.EMPTY, 'empty order fees = empty (not brand portal)');
  assert.strictEqual(byKey.gms.lastDate, '2026-12-14', 'event_date carried as lastDate');
  assert.strictEqual(matrix.okCount, 2, 'two domains have data');
  assert(matrix.gapCount > 0, 'gaps counted');

  // ── 某张表查询报错时降级，不影响其他域 ──────────────────────
  const brokenPool = {
    async query(sql) {
      if (sql.includes('shopee_orders')) throw new Error('relation does not exist');
      return { rows: [{ cnt: 10 }] };
    },
  };
  const degraded = await buildHealthMatrix({ pool: brokenPool, shop });
  const dOrders = degraded.cells.find(c => c.key === 'orders');
  const dGms = degraded.cells.find(c => c.key === 'gms');
  assert.strictEqual(dOrders.unavailable, true, 'broken table flagged unavailable');
  assert.strictEqual(dOrders.status, STATUS.EMPTY, 'broken table treated as empty');
  assert.strictEqual(dGms.status, STATUS.OK, 'other domains still work');

  // ── 接口能被真的叫到 ────────────────────────────────────────
  const queryRepository = {
    async listShops() { return [shop]; },
  };
  const { server, port } = await startApp(pool, queryRepository);
  try {
    const res = await get(port, '/api/shopee-analytics/optimization/health-matrix');
    assert.strictEqual(res.status, 200, 'health-matrix returns 200');
    assert.strictEqual(res.body.grade, 'A', 'response carries grade A');
    assert.strictEqual(res.body.shopCount, 1, 'one shop in matrix');
    assert.strictEqual(res.body.shops[0].cells.length, DATA_DOMAINS.length, 'all cells returned');
    assert(Array.isArray(res.body.limitations), 'limitations disclosed');
  } finally {
    server.close();
  }
};

module.exports = test;
