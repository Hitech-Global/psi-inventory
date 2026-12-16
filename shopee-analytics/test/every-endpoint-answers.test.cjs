'use strict';

/**
 * 每个接口都要能被叫到，不许只在某一个页面上是好的。
 *
 * ★ 漏斗页坏过一次 ——
 *   改「这一组数是导入的还是同步的」那段判定时，
 *   把按**天**的算法换成了按**店**的，
 *   却漏了一处引用 —— 页面直接 500。
 *   ★ 而那次改动的意图是对的，测试也全绿：
 *     绿的是**改的那个接口**，
 *     坏的是**顺带改坏的那个**。
 *
 * ★ 所以这里不查逻辑，只查一件事 ——
 *   每个注册了的接口，能不能真的叫到。
 *   ★ 用的办法是**实际实例化**那个 Express 应用，
 *     把真的路由装上去，
 *     然后逐个打一遍。
 *   ★ 只做静态检查是不够的 ——
 *     少一个变量，静态检查看不出来，
 *     真叫一次就知道了。
 */

const assert = require('assert');
const express = require('express');
const http = require('http');
const path = require('path');

const { createShopeeAnalyticsRouter } = require('../src/http-router');

// ★ 一个不出错也不出数的 pool ——
//   这里要验的是「接口能不能被叫到」，
//   不是「它算得对不对」。
const pool = {
  async query() { return { rows: [] }; },
};

async function startApp() {
  const app = express();
  app.use('/api/shopee-analytics', createShopeeAnalyticsRouter({
    pool,
    repository: {},
    strategyRepository: {},
    // ★ 缺的方法一律返回空 ——
    //   这里的问的是「接口能不能被叫到」，
    //   不是「它算得对不对」。
    //   ★ 用一个兜底，而不是一个个列 ——
    //     列出来就总会漏，而漏了就会变成
    //     「这个接口答 500」，
    //     跟真坏了分不开。
    //   ★ 而且**形状要跟真的一样** ——
    //     少一个字段，接口就会读到 undefined，
    //     而那是这个 mock 的毛病，不是接口的。
    queryRepository: new Proxy({
      // ★ 得有一家店 ——
      //   没有店的话，接口会提前答 404，
      //   后面那些代码根本没执行 ——
      //   ★ 而 bug 就藏在后面。
      //   → 那样这个测试就白测了。
      async listShops() {
        return [{
          shopId: 1, displayName: 'Fixture Shop', countryName: 'Indonesia',
          countryCode: 'ID', brandName: 'Fixture', brandCode: 'FX',
          currency: 'IDR', timezone: 'Asia/Jakarta', active: true,
        }];
      },
      async getShopFunnelDaily() { return { days: [], sources: {} }; },
      async getPortfolioOverview() {
        return {
          shops: [],
          businessGroups: [],
          currencyGroups: [],
          dimensions: { countries: [], brands: [], currencies: [], multiCurrency: false },
          totals: { shopCount: 0, orders: 0, unitsSold: 0 },
        };
      },
      async getShopConnectionCoverage() { return []; },
      async getShopBiCoverage() { return []; },
    }, {
      get(target, name) {
        if (name in target) return target[name];
        if (typeof name !== 'string') return undefined;
        return async () => [];
      },
    }),
    // ★ 同样给个兜底 ——
    //   缺的方法返回空列表，
    //   免得「这个 mock 没写那个方法」跟「接口坏了」分不开。
    adPromotionRepository: new Proxy({ pool }, {
      get(target, name) {
        if (name in target) return target[name];
        if (typeof name !== 'string') return undefined;
        return async () => [];
      },
    }),
    shopScopeRepository: {},
  }));
  app.use((error, req, res, next) => {
    res.status(error.status || 500).json({ error: error.code || 'INTERNAL_ERROR', message: error.message });
  });
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/shopee-analytics`;
  return { base, close: () => new Promise(resolve => server.close(resolve)) };
}

/**
 * 逐个打一遍，看回答是不是「路由不存在」。
 * ★ Express 对没注册的路径答的是
 *   「Cannot GET /xxx」那段 HTML，
 *   而应用自己的错误答的是 JSON。
 *   → 用这个差别分辨「没注册」与「里面出错」。
 */
async function call(base, method, path) {
  const response = await fetch(`${base}${path}`, { method });
  const text = await response.text();
  const missingRoute = text.includes('Cannot ') && text.includes('</pre>');
  return { status: response.status, missingRoute, text };
}

(async () => {
  const runtime = await startApp();
  try {
    // ★ 每个页面都会叫的这些 ——
    //   漏斗、店铺详情、组合总览、平台接入，
    //   加上访客导入与导入历史。
    // ★ 每个要日期的都要给日期 ——
    //   不给的话它会答「start_date must be YYYY-MM-DD」，
    //   那是参数没给，不是里面坏了 —— 两者得分开。
    const DATES = 'start_date=2026-01-01&end_date=2026-01-07';
    const PATHS = [
      ['GET', `/funnel?shop_id=1&${DATES}`],
      ['GET', `/shops/1/detail?${DATES}`],
      [`GET`, `/overview?${DATES}`],
      ['GET', '/shop-connections'],
      ['GET', '/shops'],
      ['GET', '/erp-capability'],
      ['GET', '/app/status-all'],
      ['GET', '/shop-traffic/imports?limit=5'],
      ['GET', '/shop-livestream/imports?limit=5'],
      ['GET', `/shop-content?shop_id=1&${DATES}`],
      ['GET', `/shop-health?shop_id=1&${DATES}`],
      ['GET', `/campaigns?shop_id=1&${DATES}`],
      ['GET', `/product-ads?shop_id=1&ad_type=manual&${DATES}`],
      ['GET', '/tiktok/status'],
      ['GET', '/orders/detail?shop_id=1&order_sn=2612077X6S57YQ'],
    ];
    for (const [method, path] of PATHS) {
      const result = await call(runtime.base, method, path);
      assert(!result.missingRoute, `${method} ${path} must be registered`);
      // ★ 「里面出错」也是要查出来的 ——
      //   变量没定义、SQL 写错，都是这样冒出来的。
      //   ★ 错误会被中间件转成 {error,message}，
      //     消息里不一定带 "ReferenceError" 这类字样 ——
      //     所以看**状态码**：500 就是里面抛了东西。
      //   ★ 没有数据不是错（那是 4xx 或者空结果），
      //     抛了东西才是。
      assert(
        result.status !== 500,
        `${method} ${path} answered 500 — ${result.text.slice(0, 200)}`,
      );
    }
    console.log('Every endpoint answers, and none of them throws on the way: ok');
  } finally {
    await runtime.close();
  }
})().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
