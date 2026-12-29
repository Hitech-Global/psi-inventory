'use strict';

/**
 * P1–P3 优化接口契约测试。
 * 验证：广告决策分类逻辑、费用覆盖率纪律（不能把缺失当 0）、
 * 直播分层、新鲜度阈值，以及所有接口能被真的叫到（不是只在代码里存在）。
 */

const assert = require('assert');
const express = require('express');
const http = require('http');
const {
  createOptimizationRouter,
  buildAdDecisionBoard,
  buildSettingChanges,
  buildFeeClosure,
  buildLivestreamLayers,
  buildFreshness,
} = require('../src/optimization-router');

function startApp(pool) {
  const app = express();
  app.use('/api/shopee-analytics', createOptimizationRouter({ pool, queryRepository: {} }));
  return new Promise(resolve => {
    const server = http.createServer(app).listen(0, () => resolve({ server, port: server.address().port }));
  });
}
function get(port, path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, res => {
      let b = ''; res.on('data', c => { b += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(b) }));
    }).on('error', reject);
  });
}

const test = async () => {
  // ── P1-① 广告决策台：浪费花费（0订单）与放量（ROAS≥3）────────
  const adPool = {
    async query() {
      return { rows: [
        { shop_id: 1, item_id: 101, impressions: 1000, clicks: 50, expense: 500, orders: 0, gmv: 0 },
        { shop_id: 1, item_id: 102, impressions: 200, clicks: 20, expense: 100, orders: 5, gmv: 500 },
        { shop_id: 2, item_id: 201, impressions: 10, clicks: 1, expense: 10, orders: 0, gmv: 0 },
      ] };
    },
  };
  const board = await buildAdDecisionBoard({ pool: adPool, days: 7, shopIds: [] });
  assert.strictEqual(board.windowDays, 7, 'window days applied');
  assert.strictEqual(board.waste.length, 2, 'two zero-order items flagged as waste');
  assert.strictEqual(board.waste[0].itemId, 101, 'waste sorted by expense desc');
  assert.strictEqual(board.scale.length, 1, 'one scale candidate (ROAS=5)');
  assert(board.scale[0].roas >= 3, 'scale candidate meets ROAS threshold');
  assert(board.limitations.some(l => l.includes('宽归因')), 'broad attribution disclosed');

  // shop_ids 过滤：SQL 应带 ANY($2)
  let capturedSql = '';
  const spyPool = { async query(sql) { capturedSql = sql; return { rows: [] }; } };
  await buildAdDecisionBoard({ pool: spyPool, days: 30, shopIds: [1, 2] });
  assert(capturedSql.includes('ANY($2::bigint[])'), 'shop filter uses ANY($2)');

  // ── P1-① 设置变更回溯 ──────────────────────────────────────
  const settingPool = { async query() { return { rows: [{ shop_id: 1, campaign_id: 9, changes: 12, first_change: '2026-12-01T00:00:00Z', last_change: '2026-12-14T00:00:00Z' }] }; } };
  const settings = await buildSettingChanges({ pool: settingPool, days: 30 });
  assert.strictEqual(settings.campaigns[0].changes, 12, 'change count carried');
  assert(settings.hint.includes('口径'), 'warning about before/after comparison');

  // ── P1-② 费用闭环：覆盖率纪律 ──────────────────────────────
  const feePool = {
    async query(sql) {
      if (sql.includes('FROM shopee_orders')) return { rows: [{ cnt: 100 }] };
      if (sql.includes('FROM shopee_order_fees')) return { rows: [{ cnt: 30, escrow: 3000, commission: 150 }] };
      return { rows: [] };
    },
  };
  const closure = await buildFeeClosure({ pool: feePool, shopIds: [] });
  assert.strictEqual(closure.ordersCount, 100, 'orders count');
  assert.strictEqual(closure.feeCount, 30, 'fee count');
  assert.strictEqual(closure.coverage, 0.3, 'coverage = fee/orders');
  assert(closure.hint.includes('0 成本'), 'discipline: missing fee is not zero cost');

  // ── P2-① 直播分层 ──────────────────────────────────────────
  const emptyLivePool = { async query() { return { rows: [{ cnt: 0, last_date: null }] }; } };
  const liveNone = await buildLivestreamLayers({ pool: emptyLivePool });
  assert.strictEqual(liveNone.layer, 'none', 'empty live data -> none layer');
  assert(liveNone.statusHint.includes('不能断定'), 'does not claim never livestreamed');
  const hasLivePool = { async query(sql) { return { rows: sql.includes('livestream_daily') ? [{ cnt: 8, last_date: '2026-12-14' }] : [{ cnt: 0 }] }; } };
  const liveHas = await buildLivestreamLayers({ pool: hasLivePool });
  assert.strictEqual(liveHas.layer, 'has_data', 'data present -> has_data layer');

  // ── P3-② 新鲜度阈值 ────────────────────────────────────────
  const now = Date.now();
  const hoursAgo = h => new Date(now - h * 3600000).toISOString();
  const freshPool = {
    async query(sql) {
      if (sql.includes('shopee_shop_profiles')) return { rows: [{ cnt: 10 }] };
      if (sql.includes('shopee_orders')) return { rows: [{ last_sync: hoursAgo(5), shops_covered: 8, last_date: '2026-09-18' }] };
      if (sql.includes('shopee_ad_campaign_daily')) return { rows: [{ last_sync: hoursAgo(50), shops_covered: 10 }] };
      if (sql.includes('shopee_ad_item_daily')) return { rows: [{ last_sync: hoursAgo(150), shops_covered: 9 }] };
      return { rows: [{ last_sync: null, shops_covered: 0 }] };
    },
  };
  const freshness = await buildFreshness({ pool: freshPool });
  const byKey = Object.fromEntries(freshness.items.map(i => [i.key, i]));
  assert.strictEqual(byKey.orders.state, 'fresh', '5h = fresh');
  assert.strictEqual(byKey.gms.state, 'stale', '50h = stale');
  assert.strictEqual(byKey.productAds.state, 'old', '150h = old');
  assert(freshness.staleCount >= 2, 'stale/old counted');
  assert.strictEqual(freshness.shopsTotal, 10, 'active shop total reported');
  assert.strictEqual(byKey.orders.shopsCovered, 8, 'per-domain shop coverage reported');
  assert.strictEqual(byKey.orders.lastDate, '2026-09-18', 'data cutoff date reported');
  assert(freshness.neverCount >= 1, 'never-synced domains counted');
  assert.strictEqual(
    freshness.attentionCount,
    freshness.staleCount + freshness.neverCount + freshness.items.filter(i => i.state === 'unavailable').length,
    'attentionCount includes never-synced and unavailable domains',
  );
  assert.strictEqual(byKey.shopBi.action, 'import_traffic', 'Brand Portal BI domain points to visitor import');
  assert.strictEqual(byKey.livestream.action, 'import_livestream', 'Brand Portal livestream domain points to livestream import');
  assert(byKey.productAds.reason.includes('自动'), 'stale API domain explains auto backfill');

  // ── 所有接口都能被真的叫到 ─────────────────────────────────
  const allPool = {
    async query(sql) {
      if (sql.includes('shopee_orders') && sql.includes('count')) return { rows: [{ cnt: 10 }] };
      if (sql.includes('shopee_order_fees')) return { rows: [{ cnt: 5, escrow: 100, commission: 10 }] };
      if (sql.includes('shop_id')) return { rows: [{ shop_id: 1, display_name: 'S', country_code: 'ID', brand_code: 'B' }] };
      return { rows: [] };
    },
  };
  const { server, port } = await startApp(allPool);
  const endpoints = [
    '/optimization/health-matrix',
    '/optimization/ad-decision/waste-scale',
    '/optimization/ad-decision/settings',
    '/optimization/fee-closure',
    '/optimization/livestream-layers',
    '/optimization/freshness',
  ];
  try {
    for (const path of endpoints) {
      const res = await get(port, `/api/shopee-analytics${path}`);
      assert.strictEqual(res.status, 200, `${path} returns 200 (got ${res.status})`);
    }
  } finally {
    server.close();
  }
};

module.exports = test;
