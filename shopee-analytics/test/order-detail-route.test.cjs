'use strict';

/**
 * /orders/detail 的路由契约。
 *
 * ★ 关键不是「接口存在」，而是「服务没配好时它不装作有数据」：
 *   没注入取数服务、或订单号不合法，都要给明确的、不含金额的答复。
 *   否则前端会把一个空壳当成「这笔订单没有费用」。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const http = require('http');
const { createShopeeAnalyticsRouter } = require('../src/http-router');

const pool = { async query() { return { rows: [] }; } };
const queryRepository = new Proxy({
  async listShops() {
    return [{
      shopId: 1, displayName: 'Fixture Shop', countryName: 'Indonesia',
      countryCode: 'ID', brandName: 'Fixture', brandCode: 'FX',
      currency: 'IDR', timezone: 'Asia/Jakarta', active: true,
    }];
  },
  async getShopFunnelDaily() { return { days: [], sources: {} }; },
}, {
  get(target, name) {
    if (name in target) return target[name];
    if (typeof name !== 'string') return undefined;
    return async () => [];
  },
});

async function startApp(extra = {}) {
  const app = express();
  app.use('/api/shopee-analytics', createShopeeAnalyticsRouter({
    pool,
    repository: {},
    strategyRepository: {},
    queryRepository,
    adPromotionRepository: new Proxy({ pool }, {
      get(target, name) {
        if (name in target) return target[name];
        if (typeof name !== 'string') return undefined;
        return async () => [];
      },
    }),
    shopScopeRepository: {},
    ...extra,
  }));
  app.use((error, req, res, next) => {
    res.status(error.status || 500).json({ error: error.code || 'INTERNAL_ERROR', message: error.message });
  });
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  return {
    base: `http://127.0.0.1:${server.address().port}/api/shopee-analytics`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

const DETAIL = {
  orderSn: '2612077X6S57YQ', shopId: 1, currency: 'IDR',
  orderStatus: 'READY_TO_SHIP', totalAmount: 283535,
  items: [], feeGroups: [{ key: 'fees', label: '平台费用与佣金', rows: [
    { key: 'commission_fee', label: '平台佣金', kind: 'money', value: 32.15 },
  ] }],
  feeStatus: {
    ok: true, reason: null,
    source: '/api/v2/payment/get_escrow_detail',
    fetchedAt: '2026-12-07T01:36:00.000Z',
  },
};

test('注入取数服务时，接口原样下发平台费用数据', async () => {
  let seen = null;
  const runtime = await startApp({
    orderDetailService: {
      async loadOrder(args) { seen = args; return DETAIL; },
    },
  });
  try {
    const response = await fetch(`${runtime.base}/orders/detail?shop_id=1&order_sn=2612077X6S57YQ`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(seen, { shopId: 1, orderSn: '2612077X6S57YQ' });
    assert.equal(body.feeStatus.ok, true);
    assert.equal(body.feeGroups[0].rows[0].value, 32.15, '金额不能在这里被改写');
  } finally {
    await runtime.close();
  }
});

test('取数服务返回 null 时答 404，而不是给一份空明细', async () => {
  const runtime = await startApp({
    orderDetailService: { async loadOrder() { return null; } },
  });
  try {
    const response = await fetch(`${runtime.base}/orders/detail?shop_id=1&order_sn=NOTFOUND1`);
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.equal(body.error, 'ORDER_NOT_FOUND');
  } finally {
    await runtime.close();
  }
});

test('没注入取数服务时如实说「未启用」，不带任何金额', async () => {
  const runtime = await startApp();
  try {
    const response = await fetch(`${runtime.base}/orders/detail?shop_id=1&order_sn=2612077X6S57YQ`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.feeStatus.ok, false);
    assert.match(body.feeStatus.reason, /未启用/);
    assert.deepEqual(body.feeGroups, []);
    assert.equal(JSON.stringify(body).includes('32.15'), false);
  } finally {
    await runtime.close();
  }
});

test('订单号格式不合法时答 400，不拿去查库', async () => {
  let called = false;
  const runtime = await startApp({
    orderDetailService: { async loadOrder() { called = true; return DETAIL; } },
  });
  try {
    const response = await fetch(`${runtime.base}/orders/detail?shop_id=1&order_sn=bad%27OR%201%3D1`);
    assert.equal(response.status, 400);
    assert.equal(called, false);
  } finally {
    await runtime.close();
  }
});

test('服务端装配里确实把取数服务接到了路由上', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const server = fs.readFileSync(path.join(__dirname, '..', 'src/standalone-server.js'), 'utf8');
  const router = fs.readFileSync(path.join(__dirname, '..', 'src/http-router.js'), 'utf8');
  assert.match(server, /new ShopeeOrderDetailService\(/);
  assert.match(server, /orderDetailService,/);
  assert.match(router, /orderDetailService = null/);
  assert.match(router, /router\.get\('\/orders\/detail'/);
  assert.match(router, /assertShopAccess\(req, shopId\)/);
});
