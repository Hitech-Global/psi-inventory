'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const server = read('src/standalone-server.js');
const router = read('src/manual-data-sync-router.js');
const backfill = read('src/backfill-runner.js');
const index = read('web/index.html');
const app = read('web/app.js');
const adGroupImport = read('web/ad-group-import-async.js');
const productCard = read('web/product-card-ui-v2.js');
const coverage = read('web/product-card-coverage-v4.js');
const picker = read('web/date-range-picker-v2.js');
const httpRouter = read('src/http-router.js');

assert(server.includes("createManualDataSyncRouter({ pool })"));
assert(router.includes("router.post('/data/sync-range'"));
assert(router.includes("router.post('/data/sync-jobs'"));
assert(router.includes("router.get('/data/sync-jobs/:jobId'"));
assert(router.includes('forceRefresh: true'));
assert(router.includes('全店推历史数据（Campaign #'));
assert(backfill.includes('resume = true'));
assert(backfill.includes('resume: !forceRefresh'));
assert(backfill.includes("type: 'chunk-complete'"));
assert(index.includes('id="loadBtn" class="primary" type="button">读取数据</button>'));
assert(app.includes("postJson('/api/shopee-analytics/data/sync-jobs'"));
assert(app.includes("/api/shopee-analytics/data/sync-jobs/${encodeURIComponent(jobId)}"));
assert(app.includes('正在读取数据 ${percent}%'));
assert(app.includes('失败日期：'));
assert(app.includes('影响：仅 Shop+ Ads / 全店推'));
// ★ 在哪一页取哪一页的数 ——
//   ERP 页面只取 ERP 的数（退货、店铺评分），
//   经营数据归 Marketing，不在这一个应用里。
assert(app.includes('function dataSourcesForView()'));
assert(app.includes("if (state.view === 'erp') return ['returns', 'shop-health'];"),
  'the ERP page must ask for the ERP figures only');
assert(app.includes("if (state.view === 'health') return ['shop-health'];"),
  'the health page must ask for the shop score only');
assert(app.includes("return ['product-ads', 'gms'];"),
  'the other pages keep asking for the advertising figures');
// ★ 逐个来源看 —— 没接的那个来源跳过，不该把整次读取挡在门外。
assert(app.includes('function availableSourcesFor(sources, shop)'),
  'each source must be checked against its own application');
assert(app.includes('if (!available.length)'),
  'the reading must only be refused when no source at all is available');
assert(app.includes('shop.erpAuthorized'), 'the ERP authorization must be read for the ERP page');
assert(app.includes('shop.storeOpsBrainAuthorized'),
  'the authorization of the application that provides the business figures must be read');
assert(router.includes('SOURCE_APPLICATIONS'), 'the server must check each source against its own application');
assert(router.includes("'shop-health': 'ERP'"), 'the shop score comes from the ERP application');
// ★ 店铺流量归后台的 Marketing 应用 ——
//   系统里那个角色叫 STORE_OPS_BRAIN（后台 Live 2041936）。
//   系统的 MARKETING 是 Affiliate 类（2045585），拿不到 BI。
assert(router.includes("'shop-bi': 'STORE_OPS_BRAIN'"),
  'the business figures come from the application that can actually provide them');
assert(router.includes('if (!available.length)'),
  'the server must only refuse when no source at all is available');
assert(!router.includes("error.code = 'ADS_TOKEN_REQUIRED'"),
  'a shop without the advertising authorization must still be able to read its ERP figures');
assert(app.includes("$('#loadBtn').addEventListener('click', readSelectedData)"));
assert(coverage.includes('缺失日期：'));
assert(coverage.includes('【读取数据】'));
assert(!picker.includes('disabled='), 'calendar must not disable days based on stored data');
assert(picker.includes('data-range-day="${iso}"'), 'calendar must render selectable calendar days');
assert(picker.includes("field = document.createElement('div')"), 'calendar v2 must own creation of the date field');
assert(!adGroupImport.includes('\n  enhanceDateRangeFilter();\n'), 'legacy date picker must not initialize alongside calendar v2');
assert(picker.includes("$('#dateRangeText').textContent = `${formatDate(draftStart)} – ${formatDate(draftEnd)}`"), 'calendar day clicks must give immediate visible draft feedback');
assert(picker.includes('event.stopPropagation();'), 'calendar internal clicks must not bubble into the outside-click reset handler');
assert(productCard.includes('data-generate-skill-analysis'));
assert(productCard.includes('/skill-jobs/campaigns/${campaignId}?shop_id=${ctx.shopId}'));
assert(productCard.includes('chooseSkillReportLanguage'));
assert(productCard.includes('skill-progress-track'));
assert(productCard.includes('/skill-jobs/${encodeURIComponent(jobId)}?shop_id=${shopId}'));
assert(productCard.includes("reason:'MANUAL_UI'"));
assert(productCard.includes('data-generate-ad-group-skill'));
assert(productCard.includes('/skill-jobs/ad-groups?shop_id=${ctx.shopId}'));
assert(httpRouter.includes("router.post('/skill-jobs/ad-groups'"));
assert(httpRouter.includes("router.post('/skill-jobs/campaigns/:campaignId'"));
assert(httpRouter.includes("router.get('/skill-jobs/:jobId'"));
assert(picker.includes('draftStart = value;\n      draftEnd = value;\n      awaitingRangeEnd = true;'), 'first calendar click must form a valid single-day range');
assert(picker.includes('已选单日；可直接应用'), 'single-day selection must be visible to the user');
assert(!productCard.includes("$('#loadBtn')?.addEventListener('click'"), 'Product Card must not race the manual API sync button');
assert(picker.includes("shopee-date-range-changed"), 'picker must emit committed date changes');
assert(picker.includes("shopee-date-range-sync"), 'picker must resync after restored UI state');
assert(app.includes("window.dispatchEvent(new CustomEvent('shopee-date-range-sync'))"), 'restored date state must refresh picker text/calendar');
assert(productCard.includes("shopee-date-range-changed"), 'ads view must refresh after date selection');
assert(coverage.includes("shopee-date-range-changed"), 'coverage warning must refresh after date selection');
console.log('manual date-range data sync and Skill UI contract: ok');
