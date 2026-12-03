'use strict';

/**
 * Which application is responsible for which figures.
 *
 * Shopee's App Category table says what each kind of application may read.
 * It is worth writing down, because getting it wrong is quiet: the endpoint
 * path is right, the request is well formed, and the platform still answers
 * "error_not_found". Nothing in the response says "you are the wrong kind
 * of application", so the reader is left thinking the endpoint is broken.
 *
 * The table this follows:
 *
 *   Ads Service          付费广告计划、组、关键词、花费、曝光、点击、ROAS
 *   ERP System           订单、商品、库存、物流、退款退货、payout
 *                        —— 但**不能**获取 Business Insights 流量
 *   Marketing            店铺营销大盘（Business Insights）：UV/PV、曝光、
 *                        点击率、转化率、流量来源、店铺活动
 *   Affiliate Marketing  联盟活动、达人、佣金、联盟报表
 *   Livestream           直播管理、场次、基础观看点击成交
 *   Shopee Video         短视频上传、列表、播放数据
 *   Brand Portal         品牌旗舰店权限、品牌物料、品牌活动
 *
 * The one that caught us out: the shop's own traffic is **Marketing**, not
 * ERP. An ERP System application is refused it, and the refusal reads like
 * a missing endpoint.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const catalog = read('src/catalog.js');
const syncService = read('src/sync-service.js');
const runner = read('src/shop-sync-runner.js');
const syncRouter = read('src/manual-data-sync-router.js');
const app = read('web/app.js');

const { ENDPOINTS } = require('../src/catalog');

// ── Business Insights 归 Marketing，不归 ERP ──
assert(
  ENDPOINTS.marketingOverview.app === 'STORE_OPS_BRAIN',
  'the shop traffic endpoint belongs to the Marketing application, not the ERP one',
);
assert(
  ENDPOINTS.marketingHotListing.app === 'STORE_OPS_BRAIN',
  'the per-product traffic endpoint belongs to the Marketing application',
);
assert(
  syncService.includes("resolveRole(this.roleClients, 'STORE_OPS_BRAIN', this.shopId)"),
  'the shop traffic must be read with the Marketing token',
);
assert(
  !syncService.includes("resolveRole(this.roleClients, 'ERP', this.shopId);\n    const result = await fetchShopTraffic"),
  'the shop traffic must not be read with the ERP token — that is refused',
);

// ── 退货与店铺评分归 ERP ──
assert(
  ENDPOINTS.returns.app === 'ERP',
  'the returns belong to the ERP application',
);
assert(
  ENDPOINTS.accountHealth.app === 'ERP',
  'the shop score belongs to the ERP application',
);
assert(
  ENDPOINTS.penaltyPointHistory.app === 'ERP',
  'the penalty points belong to the ERP application',
);

// ── 广告归 Ads Service ──
for (const key of ['adsCampaignSettings', 'adsGmsCampaignPerformance', 'orders', 'products']) {
  assert(ENDPOINTS[key].app === 'ADS', `${key} belongs to the Ads Service application`);
}

// ── 联盟归 Affiliate Marketing ──
assert(
  ENDPOINTS.amsShopPerformance.app === 'MARKETING',
  'the affiliate figures belong to the affiliate application',
);

// ── 直播归 Livestream，短视频归 Video —— 两个不同的应用 ──
assert(
  ENDPOINTS.liveSessionList.app === 'ONLINE',
  'the live sessions belong to the livestream application',
);
assert(
  ENDPOINTS.videoList.app === 'VIDEO',
  'the videos belong to the video application',
);

// ── 目录里不能有重名的键 ──
// 后写的会盖掉先写的，于是直播的端点悄悄变成了短视频的。
const body = catalog.slice(
  catalog.indexOf('const ENDPOINTS'),
  catalog.indexOf('const SYNC_POLICY'),
);
const keys = [...body.matchAll(/^\s{2}([A-Za-z][A-Za-z0-9]*):\s*\{/gm)].map(match => match[1]);
const duplicates = [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
assert(
  duplicates.length === 0,
  `the endpoint list must not name the same endpoint twice: ${duplicates.join(', ')}`,
);

// ── 同步时按应用分别把关 ──
// 一步要用哪个应用，就看哪个应用的令牌；没接就跳过，不是失败。
assert(
  runner.includes("role: 'STORE_OPS_BRAIN'"),
  'the shop traffic step must ask about the Marketing token',
);
assert(
  runner.includes('NO_MARKETING_CLIENT'),
  'a shop without the Marketing application must be skipped, not failed',
);

// ── 手动同步按来源分别校验授权 ──
assert(
  syncRouter.includes("'shop-bi': 'STORE_OPS_BRAIN'"),
  'the business figures must be checked against the Marketing authorization',
);
assert(
  syncRouter.includes("'shop-health': 'ERP'"),
  'the shop score must be checked against the ERP authorization',
);
assert(
  app.includes("'shop-bi': 'STORE_OPS_BRAIN'"),
  'the page must know which application each source needs',
);

console.log('Shopee application categories and endpoint ownership: ok');
