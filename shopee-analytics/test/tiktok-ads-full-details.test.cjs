'use strict';

/**
 * TikTok 广告诊断「全量广告数据」测试：
 *   - 同步器拉取账户级 21 指标 / 计划级 21 指标 / GMV Max 计划级 / 计划元数据 / 账户信息，
 *     落四张明细表，且不重复计入 tiktok_shop_daily；
 *   - 聚合纯函数口径隔离（纯付费与平台归因绝不相加）、比率重算、null 与 0 区分；
 *   - 汇率换算只换金额不换比值；
 *   - 前端与路由接线。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  TikTokMarketingSyncRunner,
  INTEGRATED_METRICS,
  INTEGRATED_CAMPAIGN_DIMENSIONS,
  readIntegratedMetricColumns,
} = require('../src/tiktok-marketing-sync-runner');
const {
  PAID_FIELDS,
  aggregatePaid,
  aggregateGmvMax,
  buildAdsDetails,
} = require('../src/tiktok-ads-details');
const { attachTikTokAdsDetailsCny } = require('../src/exchange-rate-service');

const root = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const router = read('src/http-router.js');
const html = read('web/index.html');
const tiktokUi = read('web/tiktok-ui-v1.js');

function fullIntegratedMetrics(spend = '80') {
  return {
    spend,
    impressions: '1000',
    clicks: '50',
    ctr: '5',
    cpc: '1.6',
    cpm: '80',
    reach: '900',
    frequency: '1.11',
    conversion: '2',
    cost_per_conversion: '40',
    conversion_rate: '4',
    total_purchase_value: '300',
    video_play_actions: '400',
    video_watched_2s: '300',
    video_watched_6s: '200',
    likes: '10',
    comments: '2',
    shares: '1',
    follows: '3',
    profile_visits: '5',
    live_views: '7',
  };
}

// ---------------------------------------------------------------------------
// 1. 同步器：全量拉取 + 明细落库 + 经营口径不被计划级重复计入
// ---------------------------------------------------------------------------
async function testRunnerPersistsAllAdDetails() {
  const persisted = { adsDaily: [], campaignDaily: [], campaigns: [], advertisers: [] };
  const factsWritten = [];
  const gmvCalls = [];
  const integratedCalls = [];
  const campaignCalls = [];

  const runner = new TikTokMarketingSyncRunner({
    pool: { query: async () => ({ rows: [] }) },
    tokenRepository: {
      async load() {
        return { appId: 'a', advertiserId: '111', accessToken: 'AT', expiresAt: new Date(Date.now() + 86400000) };
      },
    },
    dataRepository: { async upsertShopDaily({ rows }) { factsWritten.push(...rows); return rows.length; } },
    adsRepository: {
      async upsertAdvertiserDaily({ rows }) { persisted.adsDaily.push(...rows); return rows.length; },
      async upsertCampaignDaily({ rows }) { persisted.campaignDaily.push(...rows); return rows.length; },
      async upsertCampaigns({ rows }) { persisted.campaigns.push(...rows); return rows.length; },
      async upsertAdvertisers({ rows }) { persisted.advertisers.push(...rows); return rows.length; },
    },
    env: { TIKTOK_MARKETING_APP_ID: 'a' },
    client: {
      async advertiserInfo() {
        return {
          list: [{
            advertiser_id: '111', name: 'Redragon THShop', company: 'Redragon Co', country: 'TH',
            currency: 'THB', timezone: 'Asia/Bangkok', status: 'STATUS_ENABLE',
            advertiser_account_type: 'AUCTION', balance: '1234.5',
          }],
        };
      },
      async gmvMaxReport(args) {
        gmvCalls.push(args);
        return {
          list: [
            { dimensions: { stat_time_day: '2026-12-08 00:00:00', campaign_id: 'c1' }, metrics: { cost: '100', gross_revenue: '500', orders: '2' } },
            { dimensions: { stat_time_day: '2026-12-08 00:00:00', campaign_id: 'c2' }, metrics: { cost: '50', gross_revenue: '250', orders: '1' } },
          ],
        };
      },
      async integratedReport(args) {
        integratedCalls.push(args);
        if (args.dataLevel === 'AUCTION_CAMPAIGN') {
          return {
            list: [{
              dimensions: { stat_time_day: '2026-12-08', campaign_id: 'c1' },
              metrics: fullIntegratedMetrics('80'),
            }],
          };
        }
        return {
          list: [{
            dimensions: { stat_time_day: '2026-12-08' },
            metrics: fullIntegratedMetrics('80'),
          }],
        };
      },
      async campaigns(args) {
        campaignCalls.push(args);
        return {
          list: [{
            campaign_id: 'c1', campaign_name: 'GMV Max c1', objective_type: 'PRODUCT_SALES',
            operation_status: 'ENABLE', secondary_status: 'CAMPAIGN_ONGOING', campaign_type: 'GMV_MAX',
            budget: '500', budget_mode: 'BUDGET_MODE_DAY',
            create_time: '2026-12-01 10:00:00', modify_time: '2026-12-08 09:00:00',
          }],
          page_info: { total_page: 1 },
        };
      },
    },
  });

  const summary = await runner.syncAdvertiser({
    advertiserId: '111', storeIds: ['shop1'], shopCipher: 'cipher1',
    startDate: '2026-12-08', endDate: '2026-12-08',
  });

  // 整合报表：账户级 21 指标 + 计划级（AUCTION_CAMPAIGN + stat_time_day + campaign_id）21 指标
  assert.strictEqual(INTEGRATED_METRICS.length, 21, '整合报表应请求 21 个指标');
  assert.deepStrictEqual(INTEGRATED_CAMPAIGN_DIMENSIONS, ['stat_time_day', 'campaign_id']);
  const accountCall = integratedCalls.find(call => call.dataLevel === 'AUCTION_ADVERTISER');
  const campaignCall = integratedCalls.find(call => call.dataLevel === 'AUCTION_CAMPAIGN');
  assert.ok(accountCall && campaignCall, '账户级与计划级都要拉');
  assert.strictEqual(accountCall.metrics.length, 21);
  assert.strictEqual(campaignCall.metrics.length, 21);
  assert.deepStrictEqual(campaignCall.dimensions, ['stat_time_day', 'campaign_id']);
  assert.deepStrictEqual(gmvCalls[0].dimensions, ['stat_time_day', 'campaign_id']);
  assert.ok(campaignCalls.length >= 1, '要拉计划元数据');

  // 经营口径事实：只有账户级 → 2 行（纯付费 1 + 平台归因 1），计划级不重复计入
  assert.strictEqual(factsWritten.length, 2, '计划级报表不得写进经营口径事实表');
  assert.strictEqual(factsWritten.find(r => r.attribution_basis === 'paid_only').spend, 80);

  // 账户级明细：纯付费 21 指标齐全；GMV Max 同日两计划合并成一行
  const paidDaily = persisted.adsDaily.filter(r => r.source === 'integrated_report');
  const gmvDaily = persisted.adsDaily.filter(r => r.source === 'gmv_max_report');
  assert.strictEqual(paidDaily.length, 1);
  assert.strictEqual(paidDaily[0].spend, 80);
  assert.strictEqual(paidDaily[0].ctr, 5);
  assert.strictEqual(paidDaily[0].video_play_actions, 400);
  assert.strictEqual(paidDaily[0].video_watched_2s, 300);
  assert.strictEqual(paidDaily[0].video_watched_6s, 200);
  assert.strictEqual(paidDaily[0].likes, 10);
  assert.strictEqual(paidDaily[0].comments, 2);
  assert.strictEqual(paidDaily[0].shares, 1);
  assert.strictEqual(paidDaily[0].follows, 3);
  assert.strictEqual(paidDaily[0].profile_visits, 5);
  assert.strictEqual(paidDaily[0].live_views, 7);
  assert.strictEqual(paidDaily[0].gross_revenue, null, '纯付费行不得带 GMV Max 字段');
  assert.strictEqual(paidDaily[0].orders, null);
  assert.strictEqual(gmvDaily.length, 1, 'GMV Max 同日多计划在账户级必须合并成一行');
  assert.strictEqual(gmvDaily[0].spend, 150);
  assert.strictEqual(gmvDaily[0].gross_revenue, 750);
  assert.strictEqual(gmvDaily[0].orders, 3);
  assert.strictEqual(gmvDaily[0].impressions, null, 'GMV Max 没有的字段保持 null，不用 0 顶替');
  assert.ok(String(gmvDaily[0].raw_json).includes('aggregated_rows'));

  // 计划级明细：GMV Max 每个计划一行 + 整合报表计划级一行
  const gmvCampaign = persisted.campaignDaily.filter(r => r.source === 'gmv_max_report');
  const paidCampaign = persisted.campaignDaily.filter(r => r.source === 'integrated_report');
  assert.strictEqual(gmvCampaign.length, 2);
  assert.deepStrictEqual(gmvCampaign.map(r => r.campaign_id).sort(), ['c1', 'c2']);
  assert.strictEqual(paidCampaign.length, 1);
  assert.strictEqual(paidCampaign[0].campaign_id, 'c1');
  assert.strictEqual(paidCampaign[0].video_watched_6s, 200);
  assert.strictEqual(paidCampaign[0].cost_per_conversion, 40);

  // 计划元数据
  assert.strictEqual(persisted.campaigns.length, 1);
  assert.strictEqual(persisted.campaigns[0].campaign_name, 'GMV Max c1');
  assert.strictEqual(persisted.campaigns[0].campaign_type, 'GMV_MAX');
  assert.strictEqual(persisted.campaigns[0].objective_type, 'PRODUCT_SALES');
  assert.strictEqual(persisted.campaigns[0].budget, 500);
  assert.strictEqual(persisted.campaigns[0].budget_mode, 'BUDGET_MODE_DAY');

  // 账户信息
  assert.strictEqual(persisted.advertisers.length, 1);
  assert.strictEqual(persisted.advertisers[0].name, 'Redragon THShop');
  assert.strictEqual(persisted.advertisers[0].company, 'Redragon Co');
  assert.strictEqual(persisted.advertisers[0].country, 'TH');
  assert.strictEqual(persisted.advertisers[0].currency, 'THB');
  assert.strictEqual(persisted.advertisers[0].timezone, 'Asia/Bangkok');
  assert.strictEqual(persisted.advertisers[0].account_type, 'AUCTION');
  assert.strictEqual(persisted.advertisers[0].balance, 1234.5);

  assert.ok(summary.detailsWritten, '摘要应带明细落库计数');
  assert.strictEqual(summary.detailsWritten.ads_daily, 2);
  assert.strictEqual(summary.detailsWritten.ads_campaign_daily, 3);
  assert.strictEqual(summary.detailsWritten.ads_campaigns, 1);
  assert.strictEqual(summary.detailsWritten.ads_advertisers, 1);
}

// ---------------------------------------------------------------------------
// 2. 单表落库失败不拖垮其他表与经营口径
// ---------------------------------------------------------------------------
async function testDetailPersistFailureIsIsolated() {
  const summary = { errors: [] };
  const runner = new TikTokMarketingSyncRunner({
    pool: { query: async () => ({ rows: [] }) },
    tokenRepository: {},
    env: { TIKTOK_MARKETING_APP_ID: 'a' },
    adsRepository: {
      async upsertAdvertiserDaily() { throw new Error('ads daily down'); },
      async upsertCampaignDaily({ rows }) { return rows.length; },
      async upsertCampaigns({ rows }) { return rows.length; },
      async upsertAdvertisers({ rows }) { return rows.length; },
    },
  });
  const persisted = await runner._persistAdsDetails({
    summary,
    adsDaily: [{ region_group: 'ROW', shop_id: 's', advertiser_id: '1', event_date: '2026-12-08', attribution_basis: 'paid_only', source: 'integrated_report', currency: 'THB' }],
    campaignDaily: [{ region_group: 'ROW', shop_id: 's', advertiser_id: '1', event_date: '2026-12-08', campaign_id: 'c1', attribution_basis: 'paid_only', source: 'integrated_report', currency: 'THB' }],
    campaigns: [{ advertiser_id: '1', campaign_id: 'c1' }],
    advertiser: { advertiser_id: '1', name: 'A' },
  });
  assert.strictEqual(persisted.ads_daily, 0);
  assert.strictEqual(persisted.ads_campaign_daily, 1);
  assert.strictEqual(persisted.ads_campaigns, 1);
  assert.strictEqual(persisted.ads_advertisers, 1);
  assert.ok(summary.errors.some(err => err.report === 'ads_daily' && /down/.test(err.message)));
}

// ---------------------------------------------------------------------------
// 2b. 仓储分片：大批量明细不触发 PostgreSQL 65535 参数上限
// ---------------------------------------------------------------------------
async function testRepositoryChunksLargeUpserts() {
  const { TikTokAdsRepository } = require('../src/tiktok-ads-repository');
  const queries = [];
  const repo = new TikTokAdsRepository({
    pool: {
      async query(sql, params) {
        queries.push({ sql, params });
        return { rows: [] };
      },
    },
  });
  const rows = [];
  for (let i = 0; i < 1200; i += 1) {
    rows.push({
      region_group: 'ROW', shop_id: 's1', advertiser_id: '111', event_date: '2026-12-08',
      campaign_id: `c${i % 5}`, attribution_basis: 'paid_only', source: 'integrated_report',
      currency: 'THB', spend: 1, raw_json: '{}',
    });
  }
  // 同批里重复主键由上层去重；这里直接测分片执行
  const written = await repo.upsertCampaignDaily({ rows });
  assert.strictEqual(written, 1200);
  assert.strictEqual(queries.length, 3, '1200 行按 500 行分 3 片写入');
  for (const query of queries) {
    assert.ok(query.params.length <= 65535, '单条语句参数不得超过 PostgreSQL 上限');
    assert.ok(query.params.length <= 500 * 35, '分片大小应为 500 行');
  }
}

// ---------------------------------------------------------------------------
// 3. 聚合纯函数：口径隔离、比率重算、null 与 0 区分
// ---------------------------------------------------------------------------
function testAggregatePaidRecomputesRatios() {
  assert.strictEqual(PAID_FIELDS.length, 21);
  const totals = aggregatePaid([
    { spend: 60, impressions: 600, clicks: 30, reach: 500, conversion: 3, ctr: 99, cpc: 99, cpm: 99, conversionRate: 99, costPerConversion: 99, frequency: 99, totalPurchaseValue: 200, likes: 4 },
    { spend: 40, impressions: 400, clicks: 20, reach: 300, conversion: 1, totalPurchaseValue: 100, likes: 1 },
  ]);
  assert.strictEqual(totals.spend, 100);
  assert.strictEqual(totals.impressions, 1000);
  assert.strictEqual(totals.clicks, 50);
  assert.strictEqual(totals.ctr, 5, 'CTR 用汇总后的点击/曝光重算，不拿逐行 CTR 平均');
  assert.strictEqual(totals.cpc, 2);
  assert.strictEqual(totals.cpm, 100);
  assert.strictEqual(totals.frequency, 1.25);
  assert.strictEqual(totals.conversionRate, 8);
  assert.strictEqual(totals.costPerConversion, 25);
  assert.strictEqual(totals.totalPurchaseValue, 300);
  assert.strictEqual(totals.likes, 5);
  assert.strictEqual(totals.shares, null, '没有任何一行给出的指标保持 null');

  // 分母为 0：比值是「算不出来」→ null，不是 0
  const zero = aggregatePaid([{ spend: 0, impressions: 0, clicks: 0, conversion: 0 }]);
  assert.strictEqual(zero.spend, 0, '真实的 0 要保留');
  assert.strictEqual(zero.ctr, null);
  assert.strictEqual(zero.cpc, null);
  assert.deepStrictEqual(aggregatePaid([]).spend, null);

  const gmv = aggregateGmvMax([{ spend: 150, grossRevenue: 750, orders: 3 }]);
  assert.strictEqual(gmv.roas, 5);
  assert.strictEqual(aggregateGmvMax([{ spend: 0, grossRevenue: 0, orders: 0 }]).roas, null);
}

function testReadIntegratedMetricColumnsKeepsNull() {
  const columns = readIntegratedMetricColumns({ spend: '10', conversion: '2' });
  assert.strictEqual(columns.spend, 10);
  assert.strictEqual(columns.conversion, 2);
  assert.strictEqual(columns.live_views, null);
  assert.ok(!('gross_revenue' in columns), '整合报表列里不应有 GMV Max 字段');
}

function testBuildAdsDetailsKeepsBasesSeparate() {
  const details = buildAdsDetails({
    startDate: '2026-12-08',
    endDate: '2026-12-09',
    advertisers: [{
      advertiserId: '111', name: 'Redragon THShop', company: 'Redragon Co', country: 'TH',
      currency: 'THB', timezone: 'Asia/Bangkok', status: 'STATUS_ENABLE', accountType: 'AUCTION',
      balance: 1234.5, syncedAt: '2026-12-08T10:00:00Z',
    }],
    advertiserRows: [
      {
        eventDate: '2026-12-08', advertiserId: '111', attributionBasis: 'paid_only', source: 'integrated_report',
        currency: 'THB', spend: 80, impressions: 1000, clicks: 50, reach: 900, conversion: 2,
        totalPurchaseValue: 300, videoPlayActions: 400, likes: 10, syncedAt: '2026-12-08T10:00:00Z',
      },
      {
        eventDate: '2026-12-08', advertiserId: '111', attributionBasis: 'platform_attributed', source: 'gmv_max_report',
        currency: 'THB', spend: 150, grossRevenue: 750, orders: 3, syncedAt: '2026-12-08T10:00:00Z',
      },
      {
        // 次日：花费为 0、曝光为 0 —— 比率算不出来，应为 null 而不是 0
        eventDate: '2026-12-09', advertiserId: '111', attributionBasis: 'paid_only', source: 'integrated_report',
        currency: 'THB', spend: 0, impressions: 0, clicks: 0, conversion: 0, syncedAt: '2026-12-08T10:00:00Z',
      },
    ],
    campaignDailyRows: [
      {
        eventDate: '2026-12-08', advertiserId: '111', campaignId: 'c1', attributionBasis: 'paid_only',
        source: 'integrated_report', currency: 'THB', spend: 80, impressions: 1000, clicks: 50, conversion: 2,
        totalPurchaseValue: 300, syncedAt: '2026-12-08T10:00:00Z',
      },
      {
        eventDate: '2026-12-08', advertiserId: '111', campaignId: 'c1', attributionBasis: 'platform_attributed',
        source: 'gmv_max_report', currency: 'THB', spend: 100, grossRevenue: 500, orders: 2, syncedAt: '2026-12-08T10:00:00Z',
      },
    ],
    campaigns: [{
      advertiserId: '111', campaignId: 'c1', campaignName: 'GMV Max c1', objectiveType: 'PRODUCT_SALES',
      operationStatus: 'ENABLE', secondaryStatus: 'CAMPAIGN_ONGOING', campaignType: 'GMV_MAX',
      budget: 500, budgetMode: 'BUDGET_MODE_DAY', createTime: '2026-12-01 10:00:00', modifyTime: '2026-12-08 09:00:00',
    }],
  });

  assert.strictEqual(details.hasData, true);
  assert.strictEqual(details.currency, 'THB');
  assert.strictEqual(details.currencyMixed, false);
  assert.strictEqual(details.advertiserCount, 1);
  assert.strictEqual(details.campaignCount, 1);

  // 两套口径互不相加
  assert.strictEqual(details.totals.paid.spend, 80);
  assert.strictEqual(details.totals.gmvMax.spend, 150);
  assert.strictEqual(details.totals.gmvMax.grossRevenue, 750);
  assert.strictEqual(details.totals.gmvMax.roas, 5);
  assert.strictEqual(details.totals.paid.ctr, 50 / 1000 * 100);
  assert.strictEqual(details.totals.paid.liveViews, null, '接口没给的指标保持 null');

  // 每日明细：同一天两种口径并存但互不覆盖
  const account = details.advertisers[0];
  assert.strictEqual(account.name, 'Redragon THShop');
  assert.strictEqual(account.timezone, 'Asia/Bangkok');
  assert.strictEqual(account.balance, 1234.5);
  const day = account.daily.find(item => item.eventDate === '2026-12-08');
  assert.strictEqual(day.paid.spend, 80);
  assert.strictEqual(day.gmvMax.spend, 150);
  const zeroDay = account.daily.find(item => item.eventDate === '2026-12-09');
  assert.strictEqual(zeroDay.paid.spend, 0);
  assert.strictEqual(zeroDay.paid.ctr, null);
  assert.strictEqual(zeroDay.paid.cpc, null);
  assert.strictEqual(zeroDay.gmvMax, null, '没有 GMV Max 数据的日期不编造');
  assert.ok(account.daily[0].eventDate < account.daily[1].eventDate, '每日明细按日期升序');

  // 计划：元数据 + 两套口径各自汇总
  const campaign = account.campaigns[0];
  assert.strictEqual(campaign.campaignName, 'GMV Max c1');
  assert.strictEqual(campaign.objectiveType, 'PRODUCT_SALES');
  assert.strictEqual(campaign.operationStatus, 'ENABLE');
  assert.strictEqual(campaign.secondaryStatus, 'CAMPAIGN_ONGOING');
  assert.strictEqual(campaign.campaignType, 'GMV_MAX');
  assert.strictEqual(campaign.budget, 500);
  assert.strictEqual(campaign.budgetMode, 'BUDGET_MODE_DAY');
  assert.strictEqual(campaign.totals.paid.spend, 80);
  assert.strictEqual(campaign.totals.gmvMax.grossRevenue, 500);
  assert.strictEqual(campaign.daily.find(item => item.eventDate === '2026-12-08').paid.spend, 80);
  assert.strictEqual(campaign.daily.find(item => item.eventDate === '2026-12-08').gmvMax.spend, 100);
}

function testMixedCurrencyIsFlagged() {
  const details = buildAdsDetails({
    advertiserRows: [
      { eventDate: '2026-12-08', advertiserId: 'a', attributionBasis: 'paid_only', source: 'integrated_report', currency: 'THB', spend: 10 },
      { eventDate: '2026-12-08', advertiserId: 'b', attributionBasis: 'paid_only', source: 'integrated_report', currency: 'IDR', spend: 20 },
    ],
  });
  assert.strictEqual(details.currencyMixed, true, '不同币种的广告账户不能跨账户合计');
  assert.strictEqual(details.advertiserCount, 2);
}

// ---------------------------------------------------------------------------
// 4. 汇率：只换金额不换比值；UNKNOWN 不进缺失币种
// ---------------------------------------------------------------------------
function testDetailsCnyConversion() {
  const details = buildAdsDetails({
    startDate: '2026-12-08', endDate: '2026-12-08',
    advertisers: [{ advertiserId: '111', currency: 'THB', balance: 500 }],
    advertiserRows: [
      {
        eventDate: '2026-12-08', advertiserId: '111', attributionBasis: 'paid_only', source: 'integrated_report',
        currency: 'THB', spend: 100, impressions: 1000, clicks: 50, conversion: 2, cpc: 2, cpm: 100,
      },
      {
        eventDate: '2026-12-08', advertiserId: '111', attributionBasis: 'platform_attributed', source: 'gmv_max_report',
        currency: 'THB', spend: 50, grossRevenue: 250, orders: 1,
      },
    ],
    campaignDailyRows: [{
      eventDate: '2026-12-08', advertiserId: '111', campaignId: 'c1', attributionBasis: 'paid_only',
      source: 'integrated_report', currency: 'THB', spend: 100, impressions: 1000, clicks: 50, conversion: 2,
    }],
    campaigns: [{ advertiserId: '111', campaignId: 'c1', campaignName: 'c1', budget: 300 }],
  });
  attachTikTokAdsDetailsCny(details, { THB: 5 }, new Set());
  // 1 CNY = 5 THB → 100 THB = 20 CNY
  assert.strictEqual(details.totals.paid.spendCny, 20);
  assert.strictEqual(details.totals.paid.cpcCny, 0.4);
  assert.strictEqual(details.totals.gmvMax.grossRevenueCny, 50);
  assert.strictEqual(details.advertisers[0].balanceCny, 100);
  assert.strictEqual(details.advertisers[0].campaigns[0].budgetCny, 60);
  assert.ok(!('ctrCny' in details.totals.paid), '比值不换算');
  assert.ok(!('roasCny' in details.totals.gmvMax), 'ROAS 不换算');

  // 缺失汇率：换算值为 null 并记入缺失币种；UNKNOWN 不参与换算也不进缺失列表
  const details2 = buildAdsDetails({
    advertiserRows: [{
      eventDate: '2026-12-08', advertiserId: 'a', attributionBasis: 'paid_only', source: 'integrated_report',
      currency: 'UNKNOWN', spend: 10,
    }],
  });
  const missing = new Set();
  attachTikTokAdsDetailsCny(details2, {}, missing);
  assert.strictEqual(details2.totals.paid.spendCny, null);
  assert.strictEqual(missing.size, 0);
}

// ---------------------------------------------------------------------------
// 5. 路由与前端接线
// ---------------------------------------------------------------------------
function testRouteReturnsDetails() {
  assert.match(router, /resolveTikTokAdsRepository\(\)/, '诊断路由要读广告明细仓储');
  assert.match(router, /buildAdsDetails\(/, '诊断路由要调用明细聚合');
  assert.match(router, /adsRepository\.listAdvertiserDaily\(/, '要读账户级明细');
  assert.match(router, /adsRepository\.listCampaignDaily\(/, '要读计划级明细');
  assert.match(router, /adsRepository\.listCampaigns\(/, '要读计划元数据');
  assert.match(router, /adsRepository\.listAdvertisers\(/, '要读广告账户信息');
  assert.match(router, /details,\s*\n?\s*\.\.\.\(detailsError/, '诊断接口返回 details');
  assert.match(router, /detailsError/, '明细失败时降级并说明');
}

function testFrontendRendersAllDetails() {
  assert.match(html, /id="tiktokAdsDetailsNotice"/);
  assert.match(html, /id="tiktokAdsDetailsSummary"/);
  assert.match(html, /id="tiktokAdsDetailsBody"/);
  assert.match(html, /id="tiktokAdsDetailsMeta"/);
  assert.match(tiktokUi, /function renderAdsDetails\(/, '前端要有全量明细渲染');
  assert.match(tiktokUi, /renderAdsDetails\(diagnosis\)/, '广告诊断渲染要调用全量明细');
  assert.match(tiktokUi, /window\.TikTokUI\s*=\s*\{[^}]*renderAdsDetails/, '导出 renderAdsDetails');
  // 21 个整合报表指标都要在页面上有列
  for (const key of [
    'spend', 'impressions', 'clicks', 'ctr', 'cpc', 'cpm', 'reach', 'frequency',
    'conversion', 'costPerConversion', 'conversionRate', 'totalPurchaseValue',
    'videoPlayActions', 'videoWatched2s', 'videoWatched6s', 'likes', 'comments',
    'shares', 'follows', 'profileVisits', 'liveViews',
  ]) {
    assert.ok(tiktokUi.includes(`key: '${key}'`), `前端缺少指标列 ${key}`);
  }
  for (const key of ['grossRevenue', 'orders', 'roas']) {
    assert.ok(tiktokUi.includes(`key: '${key}'`), `前端缺少 GMV Max 指标列 ${key}`);
  }
  // 口径分开：页面上有两套口径的独立汇总标题
  assert.match(tiktokUi, /纯付费口径（整合报表/, '要有纯付费口径汇总');
  assert.match(tiktokUi, /平台归因口径（GMV Max/, '要有平台归因口径汇总');
  assert.match(tiktokUi, /currencyMixed/, '多币种账户要提示不做跨账户合计');
  assert.match(tiktokUi, /adsTableHtml\(/, '明细表统一渲染');
  assert.match(tiktokUi, /formatAdsPercentValue\(/, '小于 0.01% 的 CTR 不能显示成 0%');
}

const tests = [
  ['同步器拉全量指标并落四张明细表', testRunnerPersistsAllAdDetails],
  ['明细单表落库失败被隔离', testDetailPersistFailureIsIsolated],
  ['大批量明细分片写入', testRepositoryChunksLargeUpserts],
  ['纯付费汇总按分子分母重算比率', testAggregatePaidRecomputesRatios],
  ['整合报表指标列保持 null', testReadIntegratedMetricColumnsKeepsNull],
  ['明细聚合两套口径互不相加', testBuildAdsDetailsKeepsBasesSeparate],
  ['多币种广告账户标记为不可合计', testMixedCurrencyIsFlagged],
  ['明细汇率只换金额不换比值', testDetailsCnyConversion],
  ['诊断路由返回全量明细', testRouteReturnsDetails],
  ['前端渲染全部广告字段', testFrontendRendersAllDetails],
];

async function main() {
  let passed = 0;
  const failures = [];
  for (const [name, fn] of tests) {
    try {
      await fn();
      passed += 1;
    } catch (error) {
      failures.push({ name, error });
    }
  }
  if (failures.length) {
    for (const f of failures) {
      process.stderr.write(`❌ ${f.name}\n   ${f.error && f.error.stack ? f.error.stack : f.error}\n`);
    }
    throw new Error(`${failures.length} 个测试失败（共 ${tests.length} 个）`);
  }
  process.stdout.write(`tiktok ads full details tests passed (${passed} cases)\n`);
}

main().catch((error) => {
  process.stderr.write(`${error && error.stack ? error.stack : error}\n`);
  process.exit(1);
});
