'use strict';

/**
 * 访客数据的导入 —— 走真实的 HTTP 接口。
 *
 * ★ 为什么要从 HTTP 打 ——
 *   数据库层验过一遍了，
 *   但那一层不管「路由有没有挂上去」「参数对不对」
 *   「认证有没有挡住」「响应长什么样」。
 *   ★ 而这些恰恰是出错的时候最难看的地方 ——
 *   页面只会说「读不到」。
 *
 * ★ 认证 ——
 *   生产开着飞书登录（没登录就是 401），
 *   所以这里把认证关掉，
 *   那是**没开认证时**的正式行为，不是绕过。
 */

const assert = require('assert');
const express = require('express');

const { createShopeeAnalyticsRouter } = require('../src/http-router');
const { buildTrafficReport } = require('./helpers/traffic-report-builder.cjs');
const { normalizeShopName } = require('../src/shop-name-identification');

const DATES = ['2026-11-20', '2026-11-21', '2026-11-22'];
const SHOPS = [
  {
    shopId: 1101364305,
    displayName: 'REDRAGON Indonesia Official Store',
    importSourceShopName: 'REDRAGON Indonesia Official Store',
    operatorLabel: 'Redragon Indonesia Official',
    countryCode: 'ID',
    brandName: 'Redragon',
  },
  {
    shopId: 1760289140,
    displayName: 'Redragon Malaysia Local',
    importSourceShopName: 'Redragon Malaysia Store',
    operatorLabel: null,
    countryCode: 'MY',
    brandName: 'Redragon',
  },
];

async function startApp() {
  const writes = [];
  const history = [];
  const pool = {
    async query(text, params) {
      if (text.includes('FROM shopee_shop_profiles')) {
        return { rows: SHOPS.map(shop => ({
          shop_id: shop.shopId,
          display_name: shop.displayName,
          operator_label: shop.operatorLabel,
          import_source_shop_name: shop.importSourceShopName,
          country_code: shop.countryCode,
          brand_name: shop.brandName,
        })) };
      }
      if (text.includes('FROM shopee_shop_bi_daily')) {
        const dates = params[1] || [];
        return { rows: dates.map(date => ({ event_date: date })) };
      }
      if (text.includes('INSERT INTO shopee_shop_bi_daily')) {
        writes.push({ shopId: params[0], date: params[1] });
        return { rows: [] };
      }
      if (text.includes('INSERT INTO shopee_traffic_import_history')) {
        history.push(params);
        return { rows: [{ id: String(history.length), created_at: '2026-12-04T00:00:00.000Z' }] };
      }
      if (text.includes('FROM shopee_traffic_import_history')) {
        return { rows: history.map((entry, index) => ({
          id: String(index + 1),
          shop_id: entry[0],
          filename: entry[1],
          source_shop_name: entry[2],
          recognised_by_filename: entry[3],
          recognition_confidence: entry[4],
          period_start: entry[5],
          period_end: entry[6],
          day_count: entry[7],
          overwritten_days: entry[8],
          added_days: entry[9],
          imported_by: entry[10],
          created_at: '2026-12-04T00:00:00.000Z',
          display_name: 'REDRAGON Indonesia Official Store',
          country_code: 'ID',
          brand_name: 'Redragon',
        })) };
      }
      throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
    },
  };
  const queryRepository = {
    async listShops() {
      return SHOPS.map(shop => ({
        shopId: shop.shopId,
        displayName: shop.displayName,
        operatorLabel: shop.operatorLabel,
        importSourceShopName: shop.importSourceShopName,
        countryCode: shop.countryCode,
        brandName: shop.brandName,
      }));
    },
  };
  // ★ 这里**不传** pool ——
  //   生产装配里也没有传，它靠的是从 queryRepository 拿。
  //   ★ 传了就是在测一条生产上不存在的路 ——
  //   上一次就是这么错的：生产上 500，测试却全绿。
  const app = express();
  app.use('/api', createShopeeAnalyticsRouter({
    repository: {},
    strategyRepository: {},
    queryRepository: { ...queryRepository, pool },
    adPromotionRepository: {},
    shopScopeRepository: {},
  }));
  app.use((error, req, res, next) => {
    // ★ 不打日志 ——
    //   下面有两个负例，它们本来就会走到这里，
    //   打了看着像出错。
    res.status(error.status || 500).json({ error: error.code || 'INTERNAL_ERROR', message: error.message });
  });
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  return {
    base: `http://127.0.0.1:${server.address().port}/api`,
    writes,
    history,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

function report() {
  return buildTrafficReport({ dates: DATES, sheetName: 'Paid Order', seed: 9000 });
}

(async () => {
  const runtime = await startApp();
  try {
    // ── 不指定店：按文件名认 ──
    const fileName = `${normalizeShopName(SHOPS[0].importSourceShopName)}.shop-stats.20261120-20261122.xlsx`;
    const previewResponse = await fetch(`${runtime.base}/shop-traffic/import?filename=${encodeURIComponent(fileName)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: report(),
    });
    const preview = await previewResponse.json();
    assert.strictEqual(previewResponse.status, 200, 'the preview must answer');
    assert.strictEqual(preview.targetShopId, 1101364305, 'the shop comes from the file name');
    assert.strictEqual(preview.persisted, false, 'a preview writes nothing');
    assert.strictEqual(preview.dayCount, 3, 'and it says how many days');
    assert.strictEqual(preview.recognition.byFileName, true, 'and how the shop was decided');
    assert.strictEqual(runtime.writes.length, 0, 'a preview must never write');

    // ── 确认导入 ──
    const importResponse = await fetch(`${runtime.base}/shop-traffic/import?filename=${encodeURIComponent(fileName)}&confirm=YES`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: report(),
    });
    const imported = await importResponse.json();
    assert.strictEqual(importResponse.status, 200, 'the import must answer');
    assert.strictEqual(imported.persisted, true, 'and it wrote');
    assert.strictEqual(imported.writtenDays, 3, 'three days');
    assert(runtime.writes.length === 3, 'three rows went in');

    // ── 历史记下了 ──
    assert.strictEqual(runtime.history.length, 1, 'one note was left');
    const note = runtime.history[0];
    assert.strictEqual(note[0], 1101364305, 'the shop');
    assert.strictEqual(note[1], fileName, 'the file');
    assert.strictEqual(note[3], true, 'recognised from the name');
    assert.strictEqual(note[7], 3, 'three days');
    assert(imported.historyEntry && imported.historyEntry.id, 'and the import says it left a note');

    // ── 历史读得回来 ──
    const historyResponse = await fetch(`${runtime.base}/shop-traffic/imports?limit=10`);
    const history = await historyResponse.json();
    assert.strictEqual(historyResponse.status, 200, 'the history must answer');
    assert.strictEqual(history.entries.length, 1, 'one entry');
    assert.strictEqual(history.entries[0].filename, fileName, 'the file is in it');
    assert.strictEqual(history.entries[0].recognisedByFilename, true, 'and how the shop was decided');
    assert.strictEqual(history.entries[0].dayCount, 3, 'and the days');

    // ── 显式指定了店，就用它 ──
    const forcedResponse = await fetch(`${runtime.base}/shop-traffic/import?target_shop_id=1760289140`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: report(),
    });
    const forced = await forcedResponse.json();
    assert.strictEqual(forced.targetShopId, 1760289140, 'the shop the reader chose wins');
    assert.strictEqual(forced.recognition.byFileName, false, 'and it is not passed off as recognised');

    // ── 认不出的：说清楚 ──
    const unknownResponse = await fetch(`${runtime.base}/shop-traffic/import?filename=someothershop.shop-stats.20261120-20261122.xlsx`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: report(),
    });
    const unknown = await unknownResponse.json();
    assert.strictEqual(unknownResponse.status, 422, 'it must not guess');
    assert.strictEqual(unknown.error, 'SHOP_NOT_RECOGNISED', 'and say so');
    assert(/认不出/.test(unknown.message), 'in words a reader can act on');

    // ── 不是访客报表的：说清楚 ──
    const wrongResponse = await fetch(`${runtime.base}/shop-traffic/import?target_shop_id=1101364305`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from('not a spreadsheet at all'),
    });
    const wrong = await wrongResponse.json();
    assert.strictEqual(wrongResponse.status, 422, 'a file that opens but says nothing must be refused');
    assert(
      ['REPORT_NOT_READABLE', 'REPORT_HAS_NO_TRAFFIC_SHEET', 'REPORT_HAS_NO_TRAFFIC'].includes(wrong.error),
      'and say which way it is wrong',
    );

    // ★ 装配的方式要跟生产一样 ——
    //   生产里 createShopeeAnalyticsRouter **没有**传 pool，
    //   它靠的是从 queryRepository 拿。
    //   ★ 上一次就是这里错的：
    //   生产上 500，而测试传了 pool，所以全绿。
    //   这个测试特意不传 pool，就是为了让那种错露出来。
    assert(
    !/createShopeeAnalyticsRouter\(\{[^}]*\bpool\b/.test(
      require('fs').readFileSync(__filename, 'utf8'),
    ),
    'this test must not pass a pool — the production wiring does not',
    );

    console.log('The import answers over HTTP, and leaves a trail: ok');
  } finally {
    await runtime.close();
  }
})().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
