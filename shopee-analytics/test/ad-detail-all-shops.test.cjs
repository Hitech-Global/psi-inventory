'use strict';

/**
 * 广告明细接口：支持全部店铺 / 多店汇总。
 *
 * 覆盖：
 *   1. /product-ads、/campaigns、/ad-promotions 传 shop_ids 时逐店查询并合并；
 *   2. 同 campaign_id 在两店出现时，商品搜索映射不串店；
 *   3. 不传 shop_id / shop_ids 时自动取全部已登记店铺；
 *   4. 广告组当前周期无数据时返回最近导入日期，供空态提示。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const http = require('http');
const { createShopeeAnalyticsRouter } = require('../src/http-router');
const { createProductAdsSourceRouter } = require('../src/product-ads-source-router');

const DATES = 'start_date=2026-12-17&end_date=2026-12-23';

function campaign(shopId, campaignId, type, expense) {
  return {
    campaignId,
    adType: type === 'GMS' ? null : 'manual',
    campaignTypeRaw: type === 'GMS' ? 'GMS' : 'PRODUCT_AD',
    campaignTypeNormalized: type === 'GMS' ? 'GMS' : 'MANUAL_PRODUCT_AD',
    adName: `${type} ${shopId}`,
    status: 'ongoing',
    campaignBudget: 100,
    targetRoas: 2,
    campaignPlacement: 'all',
    biddingMethod: 'manual',
    performance: {
      expense, broadGmv: expense * 3, broadRoas: 3, impressions: 100, clicks: 10, ctr: 0.1,
      broadOrders: 1, broadCvr: 0.1, broadUnits: 1, directOrders: 1, directCvr: 0.1, directUnits: 1,
      directGmv: expense * 2, directRoas: 2, directAcos: 0.5, broadAcos: 0.33,
      addToCart: 1, addToCartRate: 0.1, costPerConversion: expense, costPerDirectConversion: expense,
      voucherAmount: 0, voucheredSales: 0,
    },
  };
}

function buildApp() {
  const pool = {
    async query(sql, params) {
      if (sql.includes('FROM shopee_shops ORDER BY shop_id')) {
        return { rows: [{ shop_id: 101 }, { shop_id: 202 }] };
      }
      if (sql.includes('MAX(event_date)')) {
        return { rows: [{ latest_date: '2026-09-27' }] };
      }
      return { rows: [] };
    },
  };
  const calls = [];
  const queryRepository = {
    async listProductAdsOverview({ shopId, adType }) {
      calls.push(['product-ads', shopId]);
      if (adType !== 'manual') return [];
      return [campaign(shopId, 9, 'MANUAL_PRODUCT_AD', shopId === 101 ? 50 : 30)];
    },
    async listCampaignOverview({ shopId, campaignTypeNormalized }) {
      calls.push(['campaigns', shopId, campaignTypeNormalized]);
      if (campaignTypeNormalized !== 'GMS') return [];
      return [campaign(shopId, 77, 'GMS', shopId === 101 ? 20 : 10)];
    },
    async listCampaignSearchItems({ shopId, campaignTypeNormalized }) {
      return new Map([[campaignTypeNormalized === 'GMS' ? 77 : 9, [{ itemId: shopId * 10 + 1, itemName: `Item ${shopId}` }]]]);
    },
  };
  const adPromotionRepository = {
    async list({ shopId, promotionType }) {
      calls.push(['ad-promotions', shopId, promotionType]);
      return [];
    },
  };
  const app = express();
  app.use('/api/shopee-analytics', createShopeeAnalyticsRouter({
    pool,
    queryRepository,
    adPromotionRepository,
    repository: {},
    strategyRepository: {},
    shopScopeRepository: {},
  }));
  app.use((error, req, res, next) => {
    res.status(400).json({ error: 'BAD_REQUEST', message: error.message });
  });
  return { app, calls };
}

function start(app) {
  return new Promise(resolve => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function getJson(port, path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: `/api/shopee-analytics${path}` }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(body) }));
    }).on('error', reject);
  });
}

test('产品广告：shop_ids 多店合并，同 campaignId 的商品映射按店隔离', async () => {
  const { app, calls } = buildApp();
  const { server, port } = await start(app);
  try {
    const { status, json } = await getJson(port, `/product-ads?shop_ids=101,202&ad_type=manual&${DATES}`);
    assert.equal(status, 200);
    assert.deepEqual(json.shopIds, [101, 202]);
    assert.equal(json.campaigns.length, 2);
    assert.deepEqual(json.campaigns.map(row => row.shopId).sort((a, b) => a - b), [101, 202]);
    for (const row of json.campaigns) {
      assert.equal(row.searchItems.length, 1);
      assert.equal(row.searchItems[0].itemName, `Item ${row.shopId}`);
    }
    assert.deepEqual(calls.filter(call => call[0] === 'product-ads').map(call => call[1]).sort((a, b) => a - b), [101, 202]);
  } finally {
    server.close();
  }
});

test('全店推：shop_ids 多店合并，每店带自己的 searchItems', async () => {
  const { app } = buildApp();
  const { server, port } = await start(app);
  try {
    const { status, json } = await getJson(port, `/campaigns?shop_ids=101,202&${DATES}`);
    assert.equal(status, 200);
    assert.equal(json.campaigns.length, 2);
    for (const row of json.campaigns) {
      assert.equal(row.searchItems[0].itemName, `Item ${row.shopId}`);
    }
  } finally {
    server.close();
  }
});

test('省略店铺参数时自动汇总全部已登记店铺', async () => {
  const { app } = buildApp();
  const { server, port } = await start(app);
  try {
    const { status, json } = await getJson(port, `/product-ads?ad_type=manual&${DATES}`);
    assert.equal(status, 200);
    assert.deepEqual(json.shopIds, [101, 202]);
    assert.equal(json.campaigns.length, 2);
  } finally {
    server.close();
  }
});

test('广告组：无数据时返回最近导入日期，并支持多店查询', async () => {
  const { app, calls } = buildApp();
  const { server, port } = await start(app);
  try {
    const { status, json } = await getJson(port, `/ad-promotions?shop_ids=101,202&promotion_type=AD_GROUP&data_source=MANUAL_IMPORT&${DATES}`);
    assert.equal(status, 200);
    assert.deepEqual(json.promotions, []);
    assert.equal(json.latestEventDate, '2026-09-27');
    assert.deepEqual(calls.filter(call => call[0] === 'ad-promotions').map(call => call[1]).sort((a, b) => a - b), [101, 202]);
  } finally {
    server.close();
  }
});

test('非法 shop_ids 被拒绝', async () => {
  const { app } = buildApp();
  const { server, port } = await start(app);
  try {
    const { status } = await getJson(port, `/product-ads?shop_ids=101,abc&ad_type=manual&${DATES}`);
    assert.equal(status, 400);
  } finally {
    server.close();
  }
});

test('线上实际命中的 source-accurate 产品广告路由支持 shop_ids 与默认全部店铺', async () => {
  const queriedShopIds = [];
  let listedAllShops = false;
  const pool = {
    async query(sql, params = []) {
      if (sql.includes('FROM shopee_shops ORDER BY shop_id')) {
        listedAllShops = true;
        return { rows: [{ shop_id: 101 }, { shop_id: 202 }] };
      }
      if (sql.includes('FROM shopee_ad_campaigns c')) {
        queriedShopIds.push(Number(params[0]));
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const app = express();
  app.use('/api/shopee-analytics', createProductAdsSourceRouter({ pool }));
  app.use((error, req, res, next) => {
    res.status(400).json({ error: 'BAD_REQUEST', message: error.message });
  });
  const { server, port } = await start(app);
  try {
    const multi = await getJson(port, `/product-ads?shop_ids=101,202&ad_type=manual&${DATES}`);
    assert.equal(multi.status, 200);
    assert.deepEqual(multi.json.shopIds, [101, 202]);
    assert.equal(multi.json.shopId, null);
    assert.deepEqual(queriedShopIds.sort((a, b) => a - b), [101, 202]);

    queriedShopIds.length = 0;
    const all = await getJson(port, `/product-ads?ad_type=manual&${DATES}`);
    assert.equal(all.status, 200);
    assert.equal(listedAllShops, true);
    assert.deepEqual(all.json.shopIds, [101, 202]);
    assert.deepEqual(queriedShopIds.sort((a, b) => a - b), [101, 202]);

    queriedShopIds.length = 0;
    const single = await getJson(port, `/product-ads?shop_id=101&ad_type=manual&${DATES}`);
    assert.equal(single.status, 200);
    assert.equal(single.json.shopId, 101);
    assert.deepEqual(queriedShopIds, [101]);
  } finally {
    server.close();
  }
});
