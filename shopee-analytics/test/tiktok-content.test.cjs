'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { TikTokContentService } = require('../src/tiktok-content-service');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

/** 构造一个按 SQL 片段返回不同数据的 pg pool 替身。 */
function makePool() {
  const queries = [];
  const pool = {
    queries,
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes('FROM tiktok_shop_tokens')) {
        return { rows: [
          { regionGroup: 'ROW', shopId: 'S1', region: 'ID', countryCode: 'ID', countryName: '印度尼西亚' },
          { regionGroup: 'ROW', shopId: 'S2', region: 'MY', countryCode: 'MY', countryName: '马来西亚' },
        ] };
      }
      if (sql.includes('MAX(synced_at)')) {
        return { rows: pool.syncFreshnessRows || [{
          latestDate: '2026-12-27',
          latestSyncedAt: new Date(Date.now() - 3_600_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        }] };
      }
      if (sql.includes('FROM tiktok_marketing_sync_status')) {
        return { rows: pool.syncStatusRows || [] };
      }
      if (sql.includes('FROM tiktok_marketing_report_rows')) {
        return { rows: [
          {
            advertiserId: 'ADV1', eventDate: '2026-12-27',
            dimensions: { stat_time_day: '2026-12-27 00:00:00', ad_id: 'AD1' },
            metrics: {
              video_play_actions: 1200, video_watched_2s: 800, video_watched_6s: 300,
              likes: 45, comments: 6, shares: 3, follows: 9, profile_visits: 14, live_views: 5,
              impressions: 9000, clicks: 120, ctr: 1.33, reach: 8000, spend: 100,
            },
            adMeta: { ad_name: '广告视频一', tiktok_item_id: '7001' },
            advertiserCurrency: 'THB',
          },
          {
            advertiserId: 'ADV1', eventDate: '2026-12-27',
            dimensions: { stat_time_day: '2026-12-27 00:00:00', ad_id: 'AD-ZERO' },
            metrics: { video_play_actions: 0, video_watched_2s: 0, likes: 0 },
            adMeta: {}, advertiserCurrency: 'THB',
          },
          {
            advertiserId: 'ADV1', eventDate: '2026-12-27',
            dimensions: { stat_time_day: '2026-12-27 00:00:00', ad_id: 'AD-IMAGE' },
            metrics: { video_play_actions: 0, video_watched_2s: 0, likes: 0, impressions: 500, clicks: 10, spend: 20 },
            adMeta: {}, advertiserCurrency: 'THB',
          },
        ] };
      }
      if (sql.includes('FROM tiktok_creator_daily')) {
        return { rows: [
          { shopId: 'S1', eventDate: '2026-12-27', raw: { content_gmv_distribution: [
            { content_type: 'VIDEO', content_id: 'C1', title: '达人短视频', gmv: { amount: 88, currency: 'IDR' } },
          ] } },
        ] };
      }
      if (sql.includes("dataset = 'affiliateOrders'")) {
        return { rows: [
          {
            shopId: 'S1', eventDate: '2026-12-27',
            raw: {
              order_id: 'ORD-1', product_id: 'P1', content_type: 'VIDEO', content_id: 'C1',
              creator_user_id: 'CR1', creator_username: 'creator_a',
              estimated_paid_commission: { amount: 250, currency: 'IDR' },
              gmv: { amount: 5000, currency: 'IDR' },
              order_status: 'COMPLETED', settlement_status: 'SETTLED',
            },
          },
        ] };
      }
      if (sql.includes('FROM tiktok_account_videos')) {
        return { rows: pool.accountVideoRows || [] };
      }
      if (sql.includes('FROM tiktok_video_covers')) {
        return { rows: pool.videoCoverRows || [] };
      }
      return { rows: [] };
    },
  };
  return pool;
}

function makeService(overrides = {}) {
  const pool = overrides.pool || makePool();
  const performanceRepository = overrides.performanceRepository || {
    async listDaily() {
      return [
        {
          shopId: 'S1', eventDate: '2026-12-27', currency: 'IDR',
          gmv: 100000, ordersCount: 10,
          videoGmv: 40000, videoAttributedGmv: 35000, creatorVideoGmv: 15000, sellerVideoGmv: 25000,
          liveGmv: 30000, liveAttributedGmv: 28000, liveIndirectGmv: 2000,
          creatorLiveGmv: 12000, sellerLiveGmv: 18000,
          creatorGmv: 27000, creatorAttributedGmv: 26000, affiliateProductCardGmv: 5000,
          productImpressions: 9000, productClicks: 300,
        },
        {
          shopId: 'S2', eventDate: '2026-12-27', currency: 'MYR',
          gmv: 1000, ordersCount: 2,
          videoGmv: 200, videoAttributedGmv: 180, creatorVideoGmv: 80, sellerVideoGmv: 120,
          liveGmv: 0, liveAttributedGmv: 0, liveIndirectGmv: 0, creatorLiveGmv: 0, sellerLiveGmv: 0,
          creatorGmv: 80, creatorAttributedGmv: 70, affiliateProductCardGmv: 10,
          productImpressions: 500, productClicks: 20,
        },
      ];
    },
    async summarize() {
      return {
        currency: 'IDR', gmv: 100000, ordersCount: 10,
        videoGmv: 40000, videoAttributedGmv: 35000, creatorVideoGmv: 15000, sellerVideoGmv: 25000,
        liveGmv: 30000, liveAttributedGmv: 28000, sellerLiveGmv: 18000, creatorLiveGmv: 12000,
        creatorGmv: 27000, creatorAttributedGmv: 26000, affiliateProductCardGmv: 5000,
        productClicks: 300,
      };
    },
  };
  const creatorRepository = overrides.creatorRepository || {
    async listCreators({ shopId } = {}) {
      if (shopId !== 'S1') return [];
      return [{
        eventDate: '2026-12-27', creatorUserId: 'CR1', username: 'creator_a',
        nickname: '达人A', followerCount: 50000, unitsSold: 12, gmv: 88000,
        liveGmv: 30000, videoGmv: 58000, gpm: 1200, liveGpm: 900, videoGpm: 1500, currency: 'IDR',
      }];
    },
  };
  const accountOAuthService = overrides.accountOAuthService || {
    async status() {
      return { configured: true, accounts: [{ openId: 'OPEN1', displayName: '品牌官方号', scopes: ['video.list'] }] };
    },
    async listBusinessVideos() {
      return { videos: [{
        item_id: 'TTV1', caption: '账号视频', create_time: '2026-12-26T08:00:00Z',
        video_views: 800, likes: 20, comments: 4, shares: 2, share_url: 'https://www.tiktok.com/@x/video/1',
      }] };
    },
  };
  return new TikTokContentService({
    pool,
    performanceRepository,
    creatorRepository,
    marketingExtrasService: null,
    accountOAuthService,
    tiktokQueryRepository: null,
    videoCoverService: overrides.videoCoverService || null,
  });
}

test('TikTok 内容营销服务：按 section 分片返回对应数据，不串其他页签', async () => {
  const service = makeService();
  const video = await service.build({
    regionGroup: 'ROW', startDate: '2026-12-01', endDate: '2026-12-29', section: 'video',
    canSeeShop: () => true, isSuperAdmin: false, rateMap: { IDR: 2000, MYR: 0.6 },
  });
  assert.equal(video.section, 'video');
  assert.equal(video.videos.length, 1, 'Marketing 只保留有视频播放/互动的广告行，零值与非视频广告行不进表');
  assert.equal(video.videos[0].source, 'TikTok Marketing API · 视频表现');
  assert.equal(video.videos[0].videoId, '7001');
  assert.equal(video.videos[0].adId, 'AD1');
  assert.equal(video.videos[0].title, '广告视频一');
  assert.equal(video.videos[0].follows, 9);
  assert.equal(video.videos[0].spend, 100);
  assert.equal(video.videos[0].currency, 'THB');
  assert.equal(video.videoDaily.length, 2, '两家店各一条按天视频行');
  assert.ok(video.videoDaily[0].videoGmvCny !== undefined, '金额应带折人民币字段');
  assert.equal(video.sessions, undefined, '未请求直播分片时不应返回 sessions');
  assert.equal(video.affiliateDaily, undefined);

  const live = await service.build({
    regionGroup: 'ROW', startDate: '2026-12-01', endDate: '2026-12-29', section: 'live',
    canSeeShop: () => true, isSuperAdmin: false, rateMap: { IDR: 2000, MYR: 0.6 },
  });
  assert.equal(live.section, 'live');
  const s1 = live.sessions.filter(row => row.shopId === 'S1');
  assert.equal(s1.length, 2, 'S1 拆出店铺自播 + 达人直播两行');
  assert.deepEqual(s1.map(row => row.sessionType).sort(), ['店铺自播', '达人直播'].sort());
  const s2 = live.sessions.filter(row => row.shopId === 'S2');
  assert.equal(s2.length, 2, 'S2 店铺自播/达人直播为 0 也保留行');
  assert.equal(live.shopLivestreamDaily.length, 2);
  assert.ok(live.notices.some(line => line.includes('不提供逐场直播列表')), '应如实标注无逐场次端点');
  assert.equal(live.videos, undefined);
});

test('TikTok 内容营销服务：联盟营销各子页签分别取达人/内容/转化订单', async () => {
  const service = makeService();
  const overview = await service.build({
    regionGroup: 'ROW', startDate: '2026-12-01', endDate: '2026-12-29', section: 'affiliate:overview',
    rateMap: { IDR: 2000, MYR: 0.6 },
  });
  assert.equal(overview.affiliateDaily.length, 2);
  assert.equal(overview.affiliateDaily[0].creatorGmv, 27000);
  assert.equal(overview.affiliateDaily[0].creatorGmvCny, 13.5, '27000 IDR / 2000 = 13.5 CNY');
  assert.equal(overview.affiliatePartners, undefined);

  const partners = await service.build({
    regionGroup: 'ROW', startDate: '2026-12-01', endDate: '2026-12-29', section: 'affiliate:partners',
    rateMap: { IDR: 2000, MYR: 0.6 },
  });
  assert.equal(partners.section, 'affiliate:partners');
  assert.equal(partners.affiliatePartners.length, 1);
  assert.equal(partners.affiliatePartners[0].nickname, '达人A');
  assert.equal(partners.affiliatePartners[0].source, 'TikTok Shop Open API · 达人表现');

  const contents = await service.build({
    regionGroup: 'ROW', startDate: '2026-12-01', endDate: '2026-12-29', section: 'affiliate:contents',
    rateMap: { IDR: 2000, MYR: 0.6 },
  });
  assert.equal(contents.affiliateContents.length, 2, 'Marketing 视频 + 达人内容分布各一行');
  assert.ok(contents.affiliateContents.some(row => row.source === 'TikTok Marketing API · 视频表现'));
  assert.ok(contents.affiliateContents.some(row => row.contentType === 'VIDEO' && row.gmv === 88));

  const conversions = await service.build({
    regionGroup: 'ROW', startDate: '2026-12-01', endDate: '2026-12-29', section: 'affiliate:conversions',
    rateMap: { IDR: 2000, MYR: 0.6 },
  });
  assert.equal(conversions.affiliateConversions.length, 1);
  const conv = conversions.affiliateConversions[0];
  assert.equal(conv.orderId, 'ORD-1');
  assert.equal(conv.creatorUsername, 'creator_a');
  assert.equal(conv.commission, 250);
  assert.equal(conv.gmv, 5000);
  assert.equal(conv.commissionCny, 0.125, '250 IDR / 2000 = 0.125 CNY');
});

test('TikTok 内容营销服务：liveApi 时超管实时拉取 Accounts 视频，非超管不触发', async () => {
  let called = 0;
  const service = makeService({
    accountOAuthService: {
      async status() { return { accounts: [{ openId: 'OPEN1', displayName: '品牌官方号' }] }; },
      async listBusinessVideos() {
        called += 1;
        return { videos: [{ item_id: 'TTV1', caption: '账号视频', create_time: '2026-12-26T08:00:00Z', video_views: 800, likes: 20 }] };
      },
    },
  });
  const normal = await service.build({
    section: 'video', liveApi: true, isSuperAdmin: false, rateMap: { IDR: 2000 },
  });
  assert.equal(called, 0, '非超管不应调用 Accounts 实时接口');
  assert.ok(!normal.videos.some(row => row.source.includes('Accounts')));

  const admin = await service.build({
    section: 'video', liveApi: true, isSuperAdmin: true, rateMap: { IDR: 2000 },
  });
  assert.equal(called, 1, '超管应调用一次 Accounts 实时接口');
  assert.ok(admin.videos.some(row => row.source === 'TikTok Accounts API · 账号视频' && row.videoId === 'TTV1' && row.title === '账号视频' && row.views === 800 && row.likes === 20));
  assert.ok(admin.videos.some(row => row.source === 'TikTok Marketing API · 视频表现'));
});

test('TikTok 内容营销服务：外部 API 失败只写 notices，不中断其他数据', async () => {
  const service = makeService({
    accountOAuthService: {
      async status() { return { accounts: [{ openId: 'OPEN1', displayName: '品牌官方号' }] }; },
      async listBusinessVideos() { throw new Error('fetch failed'); },
    },
  });
  const data = await service.build({ section: 'video', liveApi: true, isSuperAdmin: true, rateMap: {} });
  assert.ok(data.notices.some(line => line.includes('视频实时拉取失败')), '失败原因应写进 notices');
  assert.equal(data.videos.length, 1, 'Marketing 已落库视频仍应返回');
  assert.equal(data.videoDaily.length, 2, '店铺表现按天数据仍应返回');
});

test('TikTok 内容营销服务：未配汇率时 *Cny 为 null 并标记 missingCurrencies', async () => {
  const service = makeService();
  const data = await service.build({ section: 'video', rateMap: {} });
  assert.equal(data.videoDaily[0].videoGmvCny, null);
  assert.ok(data.fx.missingCurrencies.includes('IDR'));
  assert.ok(!data.fx.missingCurrencies.includes('MYR') === false);
});

test('TikTok 内容营销页面结构与导航接入', () => {
  const html = read('web/index.html');
  const app = read('web/app.js');
  const css = read('web/styles.css');
  const server = read('src/standalone-server.js');
  const router = read('src/http-router.js');

  // 侧栏：TikTok 分组内新增「内容营销」，位置紧随流量漏斗
  const tiktokGroup = html.slice(html.indexOf('<div class="side-group-title">TikTok</div>'));
  assert.ok(tiktokGroup.includes('data-view="tiktok-content" type="button">内容营销</button>'), 'TikTok 分组缺少内容营销导航');
  assert.ok(tiktokGroup.indexOf('data-view="tiktok-funnel"') < tiktokGroup.indexOf('data-view="tiktok-content"'),
    '内容营销应在流量漏斗之后');

  // 页面布局与 Shopee #view-content 同构
  const section = html.slice(html.indexOf('<section id="view-tiktok-content"'), html.indexOf('<section id="view-tiktok-promotions"'));
  for (const marker of [
    'content-toolbar', 'content-tabs', 'data-tiktok-content-tab="video"', 'data-tiktok-content-tab="live"',
    'data-tiktok-content-tab="affiliate"', 'id="tiktokContentSummary"', 'id="tiktokContentNotice"',
    'content-fx-bar', 'id="tiktokContentFxSwitch"', 'id="tiktokContentFxHint"',
    'id="tiktokContentVideoSearch"', 'id="tiktokContentVideoHead"', 'id="tiktokContentVideoBody"',
    'id="tiktokContentDailyHead"', 'id="tiktokContentSessionHead"', 'id="tiktokContentLiveHead"',
    'data-tiktok-affiliate-tab="overview"', 'data-tiktok-affiliate-tab="partners"',
    'data-tiktok-affiliate-tab="contents"', 'data-tiktok-affiliate-tab="conversions"',
    'id="tiktokContentAffiliateHead"', 'id="tiktokContentPartnerHead"',
    'id="tiktokContentContentsHead"', 'id="tiktokContentConversionHead"',
    'id="tiktokContentShopSelect"', 'id="tiktokContentRefreshBtn"', 'id="tiktokContentExportBtn"',
    'id="tiktokContentLiveApiBtn"',
  ]) {
    assert.ok(section.includes(marker), `内容营销页缺少结构标记：${marker}`);
  }

  // 样式：Shopee 内容营销样式同时作用于 #view-tiktok-content
  assert.ok(css.includes(':is(#view-content, #view-tiktok-content) .content-summary'), '内容营销样式未扩展到 TikTok 内容营销页');
  assert.ok(css.includes(':is(#view-content, #view-tiktok-content) .content-table'), '表格样式未扩展到 TikTok 内容营销页');

  // app.js 接入
  assert.ok(app.includes("'tiktok-content'"), 'TIKTOK_VIEWS / 视图白名单缺少 tiktok-content');
  assert.ok(app.includes("'/tiktok-content-ui-v1.js?v=20261229-tiktok-content-v5'"), '缺少按需模块映射或版本号未 bump');
  assert.ok(app.includes("'tiktokContentShopSelect'"), '店铺下拉未加入 TIKTOK_SHOP_PICKERS');
  assert.ok(app.includes('async function loadTikTokContent'), '缺少 loadTikTokContent');
  assert.ok(app.includes('/api/shopee-analytics/tiktok-content'), '缺少内容营销接口调用');
  assert.ok(app.includes("state.view === 'tiktok-content'"), 'loadCurrentView 未接入 tiktok-content 分支');
  assert.ok(app.includes('tiktokcontent:sectionchange'), '缺少页签切换按需补拉监听');
  assert.ok(app.includes("$('#tiktokContentExportBtn')"), '缺少导出按钮绑定');
  assert.ok(app.includes("$('#tiktokContentLiveApiBtn')"), '缺少实时拉取按钮绑定');

  // 静态白名单与路由
  assert.ok(server.includes("'/tiktok-content-ui-v1.js'"), '静态资源白名单缺少内容营销 UI 模块');
  assert.ok(router.includes("router.get('/tiktok-content'"), '缺少 /tiktok-content 路由');
  assert.ok(html.includes('20261229-tiktok-content-v5'), '页面资源版本号应 bump，避免旧 app.js 缓存');
});

test('TikTok 内容营销 UI 模块：页签/子页签切换与分片事件', () => {
  const source = read('web/tiktok-content-ui-v1.js');
  const events = [];
  const sandbox = {
    window: {
      addEventListener: () => {},
      dispatchEvent: event => { events.push(event); },
      localStorage: { getItem: () => null, setItem: () => {} },
    },
    document: { querySelector: () => null, querySelectorAll: () => [] },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    setTimeout: () => {},
    URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
    Blob: function Blob() {},
  };
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(source, sandbox, { filename: 'tiktok-content-ui-v1.js' });
  const ui = sandbox.window.TikTokContentUI;
  assert.ok(ui && typeof ui.render === 'function' && typeof ui.exportCsv === 'function');
  assert.equal(ui.currentSection(), 'video');
  ui.switchTab('live');
  assert.equal(ui.currentSection(), 'live');
  assert.equal(events.at(-1).type, 'tiktokcontent:sectionchange');
  assert.equal(events.at(-1).detail.section, 'live');
  ui.switchTab('affiliate');
  assert.equal(ui.currentSection(), 'affiliate:overview');
  ui.switchAffiliateSubtab('partners');
  assert.equal(ui.currentSection(), 'affiliate:partners');
  assert.equal(events.at(-1).detail.section, 'affiliate:partners');
  ui.switchAffiliateSubtab('conversions');
  assert.equal(ui.currentSection(), 'affiliate:conversions');
  assert.equal(ui.currentTab(), 'affiliate');
});

test('TikTok 内容营销服务：跨币种 KPI 按币种分别折人民币后合计，不混加原币', async () => {
  const service = makeService();
  const data = await service.build({
    regionGroup: 'ROW', startDate: '2026-12-01', endDate: '2026-12-29', section: 'video',
    rateMap: { IDR: 2000, MYR: 0.6 },
  });
  const summary = data.summary;
  assert.equal(summary.mixedCurrency, true, 'IDR + MYR 两币种应标记 mixedCurrency');
  assert.equal(summary.currency, 'CNY');
  assert.deepEqual(summary.currencies.slice().sort(), ['IDR', 'MYR']);
  // 40000 IDR / 2000 = 20 CNY；200 MYR / 0.6 = 333.333... CNY
  assert.ok(Math.abs(summary.videoGmv - (20 + 200 / 0.6)) < 1e-6, '视频 GMV 应为各币种折算后合计');
  assert.ok(Math.abs(summary.videoGmvCny - summary.videoGmv) < 1e-6);
  // 计数直接相加，不受币种影响
  assert.equal(summary.ordersCount, 12);
  assert.equal(summary.productClicks, 320);
  assert.equal(summary.byCurrency.length, 2, '应给出分币种明细');
  const idr = summary.byCurrency.find(item => item.currency === 'IDR');
  const myr = summary.byCurrency.find(item => item.currency === 'MYR');
  assert.equal(idr.videoGmv, 20);
  assert.ok(Math.abs(myr.videoGmv - 200 / 0.6) < 1e-6);
  // 达人 GMV = 达人直播 + 达人视频（折算后）
  assert.ok(Math.abs(summary.creatorGmv - (12000 / 2000 + 0 + 15000 / 2000 + 80 / 0.6)) < 1e-6);
});

test('TikTok 内容营销服务：跨币种缺汇率时 cnyComplete=false 且不伪造合计', async () => {
  const service = makeService();
  const data = await service.build({
    regionGroup: 'ROW', startDate: '2026-12-01', endDate: '2026-12-29', section: 'video',
    rateMap: { IDR: 2000 },
  });
  assert.equal(data.summary.mixedCurrency, true);
  assert.equal(data.summary.cnyComplete, false, 'MYR 没汇率时合计不完整');
  assert.ok(data.summary.videoGmvCny === null || data.summary.cnyComplete === false);
  assert.ok(data.fx.missingCurrencies.includes('MYR'));
});

test('TikTok 内容营销服务：单币种沿用单币种汇总，不标记 mixedCurrency', async () => {
  const performanceRepository = {
    async listDaily() {
      return [{
        shopId: 'S1', eventDate: '2026-12-27', currency: 'MYR',
        gmv: 1000, ordersCount: 3, videoGmv: 200, videoAttributedGmv: 180,
        creatorVideoGmv: 80, sellerVideoGmv: 120, creatorLiveGmv: 0, sellerLiveGmv: 0,
        creatorGmv: 80, creatorAttributedGmv: 70, affiliateProductCardGmv: 10,
        productImpressions: 500, productClicks: 20,
      }];
    },
    async summarize() { throw new Error('单币种汇总应基于 listDaily 直接算，不再重复查库'); },
  };
  const service = makeService({ performanceRepository });
  const data = await service.build({ section: 'video', rateMap: { MYR: 0.6, IDR: 2000 } });
  assert.equal(data.summary.currency, 'MYR');
  assert.ok(!data.summary.mixedCurrency);
  assert.equal(data.summary.videoGmv, 200);
  assert.ok(Math.abs(data.summary.videoGmvCny - 200 / 0.6) < 1e-6);
});

test('TikTok 内容营销服务：全部店铺时达人按店逐个读取后合并，并保留所属店铺', async () => {
  const calls = [];
  const creatorRepository = {
    async listCreators({ shopId }) {
      calls.push(shopId);
      if (shopId === 'S1') {
        return [{ eventDate: '2026-12-27', creatorUserId: 'CR1', nickname: '达人A', gmv: 100, currency: 'IDR' }];
      }
      if (shopId === 'S2') {
        return [{ eventDate: '2026-12-27', creatorUserId: 'CR2', nickname: '达人B', gmv: 500, currency: 'MYR' }];
      }
      return [];
    },
  };
  const service = makeService({ creatorRepository });
  const data = await service.build({ section: 'affiliate:partners', rateMap: { IDR: 2000, MYR: 0.6 } });
  assert.deepEqual(calls.slice().sort(), ['S1', 'S2'], '全部店铺时应逐店查询，不传空 shopId');
  assert.equal(data.affiliatePartners.length, 2);
  assert.equal(data.affiliatePartners[0].nickname, '达人B', '按 GMV 降序');
  assert.equal(data.affiliatePartners[0].shopId, 'S2', '应补回所属店铺');
  assert.equal(data.affiliatePartners[1].shopId, 'S1');
});

test('TikTok 内容营销服务：达人/达人订单为空时给出补权限说明', async () => {
  const service = makeService({ creatorRepository: { async listCreators() { return []; } } });
  const partners = await service.build({ section: 'affiliate:partners', rateMap: {} });
  assert.ok(partners.notices.some(line => line.includes('Read Seller Affiliate Collaboration')),
    '达人为空时应说明需要补 scope');
  assert.ok(!partners.notices.some(line => line.includes('shopId is required')), '全部店铺不应再报缺 shopId');
  const emptyPool = {
    async query(sql) {
      if (sql.includes('FROM tiktok_shop_tokens')) {
        return { rows: [{ regionGroup: 'ROW', shopId: 'S1', region: 'ID', countryCode: 'ID', countryName: '印度尼西亚' }] };
      }
      return { rows: [] };
    },
  };
  const noOrders = makeService({ creatorRepository: { async listCreators() { return []; } }, pool: emptyPool });
  const conversions = await noOrders.build({ section: 'affiliate:conversions', rateMap: {} });
  assert.ok(conversions.notices.some(line => line.includes('Read Seller Affiliate Collaboration')),
    '达人订单为空时应说明需要补 scope');
});

test('TikTok 内容营销 UI：达人/达人订单空态与跨币种口径提示', () => {
  const source = read('web/tiktok-content-ui-v1.js');
  assert.ok(source.includes('def.emptyText'), '空态应支持表格级文案');
  assert.ok(/emptyText: '[^']*Read Seller Affiliate Collaboration/.test(source), '达人与达人订单表应给出补权限说明');
  assert.ok(source.includes('summary.mixedCurrency'), '跨币种汇总应在 KPI/提示中标注口径');
});


test('TikTok 内容营销服务：Accounts 作品按已授权 scope 请求全字段、分页拉取并落缓存', async () => {
  const calls = [];
  const inserts = [];
  const pool = makePool();
  const originalQuery = pool.query.bind(pool);
  pool.query = async (sql, params) => {
    inserts.push({ sql, params });
    if (sql.includes('INSERT INTO tiktok_account_videos')) return { rows: [] };
    return originalQuery(sql, params);
  };
  const pages = [
    {
      videos: [{
        item_id: 'V1', caption: '全字段作品一', create_time: '2026-12-20T05:00:00Z',
        thumbnail_url: 'https://p16.tiktokcdn.com/cover1.jpg', share_url: 'https://www.tiktok.com/@brand/video/1',
        embed_url: 'https://www.tiktok.com/embed/1', video_duration: 18, media_type: 'VIDEO',
        is_ad: false, is_ai_generated: true, video_views: 1000, likes: 50, comments: 8, shares: 4,
        reach: 900, favorites: 7, average_time_watched: 4.2, full_video_watched_rate: 0.35,
        new_followers: 3, profile_views: 12, total_time_watched: 4200,
      }],
      has_more: true, cursor: 'c2',
    },
    { videos: [{ item_id: 'V2', caption: '全字段作品二', create_time: '2026-12-21', video_views: 500, likes: 10 }], has_more: false },
  ];
  const service = makeService({
    pool,
    accountOAuthService: {
      async status() { return { accounts: [{ openId: 'OPEN1', displayName: '品牌官方号', scopes: ['user.info.basic', 'video.list', 'video.insights'] }] }; },
      async listBusinessVideos(args) { calls.push(args); return pages.shift() || { videos: [] }; },
    },
  });
  const data = await service.build({ section: 'video', liveApi: true, isSuperAdmin: true, startDate: '2026-12-01', endDate: '2026-12-29', rateMap: {} });
  assert.equal(calls.length, 2, '应按 cursor 翻两页');
  assert.equal(calls[0].cursor, undefined);
  assert.equal(calls[1].cursor, 'c2');
  const requested = calls[0].fields || [];
  assert.ok(requested.includes('caption') && requested.includes('thumbnail_url') && requested.includes('video_duration'), '基础字段应全量请求');
  assert.ok(requested.includes('reach') && requested.includes('full_video_watched_rate') && requested.includes('favorites'), '已授权 video.insights 时深度指标也应请求');
  const v1 = data.videos.find(row => row.videoId === 'V1');
  assert.ok(v1, '分页第二页与第一页都应合入');
  assert.equal(v1.title, '全字段作品一');
  assert.equal(v1.coverUrl, 'https://p16.tiktokcdn.com/cover1.jpg');
  assert.equal(v1.durationSeconds, 18);
  assert.equal(v1.isAiGenerated, true);
  assert.equal(v1.averageTimeWatched, 4.2);
  assert.equal(v1.fullWatchedRate, 0.35);
  assert.equal(v1.favorites, 7);
  assert.equal(v1.newFollowers, 3);
  assert.equal(v1.profileViews, 12);
  assert.equal(v1.reach, 900);
  assert.equal(data.videos.filter(row => row.videoId === 'V2').length, 1);
  const persist = inserts.filter(item => item.sql.includes('INSERT INTO tiktok_account_videos'));
  assert.equal(persist.length, 2, '每个作品都应 upsert 缓存');
  assert.ok(persist[0].params[2].includes('"title":"全字段作品一"'));
});

test('TikTok 内容营销服务：仅授权 video.list 时不请求 video.insights 字段并提示补 scope', async () => {
  let requestedFields = null;
  const service = makeService({
    accountOAuthService: {
      async status() { return { accounts: [{ openId: 'OPEN1', displayName: '品牌官方号', scopes: ['user.info.basic', 'video.list'] }] }; },
      async listBusinessVideos(args) {
        requestedFields = args.fields;
        return { videos: [{ item_id: 'V9', caption: '基础字段作品', create_time: '2026-12-22', video_views: 10 }], has_more: false };
      },
    },
  });
  const data = await service.build({ section: 'video', liveApi: true, isSuperAdmin: true, rateMap: {} });
  assert.ok(Array.isArray(requestedFields), '应显式传已授权字段清单');
  assert.ok(requestedFields.includes('caption') && requestedFields.includes('thumbnail_url'));
  assert.ok(!requestedFields.includes('reach') && !requestedFields.includes('favorites'), '未授权字段不能请求');
  assert.equal(requestedFields.length, 14, 'video.list 应请求 14 个字段');
  assert.ok(data.notices.some(line => line.includes('video.insights')), '应提示补 video.insights scope');
});

test('TikTok 内容营销服务：账号作品默认读取落库缓存', async () => {
  const pool = makePool();
  pool.accountVideoRows = [{
    openId: 'OPEN1', itemId: 'CACHED1', syncedAt: '2026-12-28T00:00:00Z',
    payload: {
      videoId: 'CACHED1', title: '缓存里的作品', coverUrl: 'https://p16.tiktokcdn.com/c.jpg',
      eventDate: '2026-12-25', openId: 'OPEN1', views: 300, likes: 9, comments: 1, shares: 0,
      durationSeconds: 12, source: 'TikTok Accounts API · 账号视频',
    },
  }];
  const service = makeService({ pool });
  const data = await service.build({ section: 'video', rateMap: {}, startDate: '2026-12-01', endDate: '2026-12-29' });
  const cached = data.videos.find(row => row.videoId === 'CACHED1');
  assert.ok(cached, '未点实时拉取时也应返回缓存里的账号作品');
  assert.equal(cached.title, '缓存里的作品');
  assert.equal(cached.source, 'TikTok Accounts API · 账号视频');
  assert.equal(cached.durationSeconds, 12);
});

test('TikTok 内容营销服务：视频按天补齐 Open API 可获取字段并参与汇总', async () => {
  const service = makeService({
    performanceRepository: {
      async listDaily() {
        return [{
          shopId: 'S1', eventDate: '2026-12-27', currency: 'IDR', gmv: 1000, ordersCount: 3,
          videoGmv: 400, videoAttributedGmv: 300, videoIndirectGmv: 100,
          creatorVideoGmv: 200, creatorVideoAttributedGmv: 150, creatorVideoIndirectGmv: 50,
          sellerVideoGmv: 200, sellerVideoAttributedGmv: 150,
          productImpressions: 900, uniqueProductImpressions: 700, productClicks: 30, uniqueClicks: 25,
          avgVisitors: 12.5, avgPageViews: 18.2,
        }];
      },
      async summarize() { throw new Error('不应再调用 summarize'); },
    },
  });
  const data = await service.build({ section: 'video', rateMap: { IDR: 2000 } });
  const row = data.videoDaily[0];
  assert.equal(row.videoIndirectGmv, 100);
  assert.equal(row.creatorVideoAttributedGmv, 150);
  assert.equal(row.creatorVideoIndirectGmv, 50);
  assert.equal(row.sellerVideoAttributedGmv, 150);
  assert.equal(row.uniqueProductImpressions, 700);
  assert.equal(row.uniqueClicks, 25);
  assert.equal(row.avgVisitors, 12.5);
  assert.equal(row.avgPageViews, 18.2);
  assert.equal(row.videoIndirectGmvCny, 0.05, '100 IDR / 2000 = 0.05 CNY');
  assert.equal(data.summary.videoIndirectGmv, 100, '视频间接 GMV 应进入汇总');
  assert.equal(data.summary.uniqueClicks, 25);
});

test('TikTok 内容营销 UI：短视频表覆盖账号深度字段与 Marketing 视频指标列', () => {
  const source = read('web/tiktok-content-ui-v1.js');
  for (const label of ['时长(秒)', '平均观看(秒)', '完播率', '收藏', '带来新粉', '主页访问', '触达人数', 'CTR', '广告花费', '原视频']) {
    assert.ok(source.includes(`label: '${label}'`), `短视频表缺少列：${label}`);
  }
  for (const label of ['视频间接 GMV', '达人视频归因 GMV', '达人视频间接 GMV', '店铺视频归因 GMV', '独立商品曝光', '独立点击', '平均访客']) {
    assert.ok(source.includes(`label: '${label}'`), `视频按天表缺少列：${label}`);
  }
  assert.ok(source.includes('content-video-thumb'), '视频列应支持展示封面缩略图');
});

test('TikTok 内容营销服务：Marketing 视频行带出广告元数据，并用账号视频缓存补封面/链接', async () => {
  const pool = makePool();
  const baseQuery = pool.query.bind(pool);
  pool.query = async (sql, params) => {
    if (sql.includes('FROM tiktok_marketing_report_rows')) {
      return { rows: [{
        advertiserId: 'ADV1', eventDate: '2026-12-27',
        dimensions: { stat_time_day: '2026-12-27 00:00:00', ad_id: 'AD1' },
        metrics: { video_play_actions: 1200, video_watched_2s: 800, likes: 45 },
        adMeta: {
          ad_name: '视频广告名', ad_text: '广告文案 #tag', tiktok_item_id: 'TTV1',
          campaign_id: 'CAMP1', campaign_name: '视频播放量计划',
          adgroup_id: 'AG1', adgroup_name: '广告组A',
          secondary_status: 'AD_STATUS_DELIVERY_OK', operation_status: 'ENABLE',
          create_time: '2026-10-26 07:24:49', ad_format: 'SINGLE_VIDEO',
          landing_page_url: 'https://shop.example/x', playable_url: 'https://cdn.example/v.mp4',
        },
        advertiserCurrency: 'THB',
      }] };
    }
    return baseQuery(sql, params);
  };
  const service = makeService({ pool });
  const data = await service.build({ section: 'video', liveApi: true, isSuperAdmin: true, rateMap: {} });
  const row = data.videos.find(item => item.source.includes('Marketing'));
  assert.ok(row, '应有 Marketing 视频行');
  assert.equal(row.title, '视频广告名');
  assert.equal(row.adText, '广告文案 #tag');
  assert.equal(row.campaignName, '视频播放量计划');
  assert.equal(row.adgroupName, '广告组A');
  assert.equal(row.adStatus, 'AD_STATUS_DELIVERY_OK');
  assert.equal(row.adCreateTime, '2026-10-26 07:24:49');
  assert.equal(row.landingPageUrl, 'https://shop.example/x');
  assert.equal(row.playableUrl, 'https://cdn.example/v.mp4');
  assert.equal(row.shareUrl, 'https://www.tiktok.com/@x/video/1', '同作品 ID 的账号视频应回填原视频链接');
});

test('TikTok 内容营销 UI：短视频改为主表 + 行内展开，交互接入完整', () => {
  const html = read('web/index.html');
  const source = read('web/tiktok-content-ui-v1.js');
  const css = read('web/styles.css');
  assert.ok(!html.includes('tiktokVideoDetailModal'), '旧明细弹窗应移除，改为行内展开');
  for (const markerText of [
    'data-tiktok-video-toggle', 'data-tiktok-video-row', 'function videoExpandHtml',
    'content-video-expand-row', 'sortable: false', 'exportColumns',
  ]) {
    assert.ok(source.includes(markerText), `行内展开缺少标记：${markerText}`);
  }
  assert.ok(source.includes("key: 'detail', label: '详情'"), '主表缺少详情（展开）列');
  assert.ok(source.includes("exportable: false"), '详情列不应导出到 CSV');
  assert.ok(source.includes('function videoTrendRows') && source.includes('function breakdownHtml'),
    '缺少行内展开的按天趋势与受众画像渲染函数');
  assert.ok(css.includes('.content-video-expand-row') && css.includes('.content-video-toggle'),
    '缺少行内展开 / 展开按钮样式');
  assert.ok(css.includes('#view-tiktok-content .content-video-table{table-layout:fixed;width:100%;min-width:1180px'),
    '短视频表应显式设定列宽，避免长标题被挤成竖排');
});

test('TikTok 内容营销 UI：行内展开渲染全部字段与按天趋势', () => {
  const source = read('web/tiktok-content-ui-v1.js');
  const makeNode = () => ({
    innerHTML: '', textContent: '', disabled: false, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    querySelector: () => null,
  });
  const nodes = {};
  for (const sel of [
    '#tiktokContentVideoBody', '#tiktokContentVideoHead', '#tiktokContentVideoMeta',
    '#tiktokContentVideoPrev', '#tiktokContentVideoNext', '#tiktokContentVideoPageSize',
  ]) nodes[sel] = makeNode();
  const root = {
    querySelector: sel => nodes[sel] || null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const sandbox = {
    window: { addEventListener() {}, dispatchEvent() {}, localStorage: { getItem: () => null, setItem() {} } },
    document: {
      querySelector: sel => (sel === '#view-tiktok-content' ? root : (nodes[sel] || null)),
      querySelectorAll: () => [],
      addEventListener() {},
    },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    setTimeout: () => {},
    URL: { createObjectURL: () => '', revokeObjectURL() {} },
    Blob: function Blob() {},
  };
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(source, sandbox, { filename: 'tiktok-content-ui-v1.js' });
  const ui = sandbox.window.TikTokContentUI;
  const video = {
    source: 'TikTok Marketing API · 视频表现', advertiserId: 'ADV1', eventDate: '2026-12-27', videoId: '7001', adId: 'AD1',
    title: '广告视频一', adText: '文案 #tag', campaignName: '视频播放量计划', adStatus: 'AD_STATUS_DELIVERY_OK',
    views: 1200, watched2s: 800, likes: 45, comments: 6, shares: 3, impressions: 9000, clicks: 120, ctr: 1.33,
    spend: 100, currency: 'THB',
  };
  const earlier = { ...video, eventDate: '2026-12-26', views: 900, spend: 80 };
  const otherAd = { ...video, adId: 'AD2', eventDate: '2026-12-27', views: 5 };
  const account = {
    source: 'TikTok Accounts API · 账号视频', openId: 'OPEN1', eventDate: '2026-12-25', videoId: 'TTV1', adId: null,
    title: '账号作品', coverUrl: 'https://cdn.example/c.jpg', shareUrl: 'https://www.tiktok.com/@x/video/1',
    durationSeconds: 18, views: 800, averageTimeWatched: 6.5, fullWatchedRate: 0.32, favorites: 4, newFollowers: 2,
    audienceCountries: [{ country_code: 'ID', value: '78%' }], impressionSources: [{ source: 'ForYou', percentage: 90 }],
  };
  ui.render({ videos: [video, earlier, otherAd, account] });
  const body = nodes['#tiktokContentVideoBody'];
  const bodyHtml = () => nodes['#tiktokContentVideoBody'].innerHTML;

  // 主表：13 列精简布局，行带展开标记，默认不含展开内容
  assert.ok(bodyHtml().includes('content-video-row'), '主表行缺少内容营销行样式');
  assert.ok(bodyHtml().includes('data-tiktok-video-toggle'), '主表行应有「展开」按钮');
  assert.ok(!bodyHtml().includes('content-video-expand-row'), '默认应处于收起状态');
  assert.ok(bodyHtml().includes('广告视频'), '来源列应展示短标签');

  // 点开广告行：原位展开全部字段 + 同一广告的按天趋势（不含其他广告）
  const opened = ui.toggleVideoRow(ui.videoDetailKey(video));
  assert.equal(opened, true, '应展开对应视频行');
  const expanded = bodyHtml();
  assert.ok(expanded.includes('content-video-expand-row'), '展开后应插入行内展开行');
  assert.ok(expanded.includes('收起'), '展开后按钮应显示「收起」');
  assert.ok(expanded.includes('视频播放量计划'), '应展示广告活动');
  assert.ok(expanded.includes('AD_STATUS_DELIVERY_OK'), '应展示广告状态');
  assert.ok(expanded.includes('文案 #tag'), '应展示广告文案');
  assert.ok(expanded.includes('按天趋势'));
  const trendStart = expanded.indexOf('content-video-trend-table');
  const trendHtml = expanded.slice(trendStart, expanded.indexOf('</table>', trendStart));
  assert.equal((trendHtml.match(/<td>2026-\d\d-\d\d<\/td>/g) || []).length, 2, '趋势只含同一广告的两天，不含其他广告');
  assert.ok(trendHtml.includes('2026-12-26') && trendHtml.includes('2026-12-27'));

  // 点开账号视频行：封面 / 链接 / 完播率 / 受众画像 / 单日提醒
  const accountOpened = ui.toggleVideoRow(ui.videoDetailKey(account));
  assert.equal(accountOpened, true, '账号视频也应可展开');
  const acctHtml = bodyHtml();
  assert.ok(acctHtml.includes('https://cdn.example/c.jpg'), '应展示封面');
  assert.ok(acctHtml.includes('https://www.tiktok.com/@x/video/1'), '应展示原视频链接');
  assert.ok(acctHtml.includes('32.00%'), '完播率按百分比展示');
  assert.ok(acctHtml.includes('受众画像') && acctHtml.includes('78%'), '应展示受众国家');
  assert.ok(acctHtml.includes('ForYou'), '应展示曝光来源');
  assert.ok(acctHtml.includes('当前筛选范围内该视频只有 1 天数据'), '只有一天数据时如实说明');

  // 再次点击收起
  const closed = ui.toggleVideoRow(ui.videoDetailKey(account));
  assert.equal(closed, false, '再次点击应收起');
  assert.ok(!bodyHtml().includes('https://www.tiktok.com/@x/video/1'), '收起后不再渲染该行明细');
});

test('TikTok 视频封面服务：从公开页解析封面、识别过期时间并按缓存跳过重复请求', async () => {
  const {
    TikTokVideoCoverService, extractCoverFromHtml, extractCoverFromJson, expiryFromUrl, isCoverUrl,
  } = require('../src/tiktok-video-cover-service');
  const cover = 'https://p16-sign-va.tiktokcdn.com/obj/abc~tplv-tiktokx-origin.image?x-expires=1735948800&x-signature=x';
  const html = `<html><head><meta property="og:image" content="https://p16-sign-va.tiktokcdn.com/obj/abc~tplv-tiktokx-origin.image?x-expires=1735948800&amp;x-signature=x"></head></html>`;
  assert.equal(extractCoverFromHtml(html), cover);
  assert.equal(extractCoverFromHtml('<meta property="og:image" content="https://p16-common-sign.tiktokcdn.com/tos-alisg-avt-0068/xx~tplv-tiktokx-cropcenter:100:100.webp">'), null,
    '头像 / 裁切缩略图不算视频封面');
  assert.equal(extractCoverFromJson(JSON.stringify({ thumbnail_url: cover })), cover);
  assert.equal(extractCoverFromJson('{"version":"1.0","type":"video"}'), null, 'oEmbed 不给 thumbnail_url 时返回 null');
  assert.equal(isCoverUrl('https://evil.example/cover.jpg'), false, '非 TikTok 图床地址不要');
  const nowMs = Date.UTC(2025, 0, 1);
  assert.equal(expiryFromUrl(cover, nowMs), 1735948800000, 'x-expires 秒 → 毫秒');
  assert.equal(expiryFromUrl('https://p16-sign-va.tiktokcdn.com/a.jpg?x-expires=1893456000', nowMs), nowMs + 7 * 24 * 3600 * 1000,
    '过期时间过远时最多信 7 天');
  assert.equal(expiryFromUrl('https://p16-sign-va.tiktokcdn.com/a.jpg', nowMs), nowMs + 12 * 3600 * 1000, '无过期时间按默认 12 小时');

  let nowMs2 = nowMs;
  const saved = new Map();
  const queries = [];
  const pool = {
    async query(sql, params) {
      queries.push(sql);
      if (sql.includes('FROM tiktok_video_covers')) {
        const ids = params[0] || [];
        return { rows: ids.map(id => saved.get(id)).filter(Boolean) };
      }
      if (sql.includes('INSERT INTO tiktok_video_covers')) {
        saved.set(params[0], {
          itemId: params[0], coverUrl: params[1], source: params[2],
          expiresAt: params[3], lastError: params[4], updatedAt: new Date(nowMs2).toISOString(),
        });
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    if (String(url).includes('/oembed')) {
      return { ok: true, status: 200, text: async () => '{"version":"1.0","type":"video","html":"<iframe></iframe>"}' };
    }
    if (String(url).includes('/video/')) {
      return { ok: true, status: 200, text: async () => html };
    }
    return { ok: false, status: 404, text: async () => '' };
  };
  const service = new TikTokVideoCoverService({ pool, fetchImpl, now: () => nowMs2 });
  const first = await service.resolve(['7718657319617318165']);
  assert.equal(first.covers['7718657319617318165'], cover);
  assert.equal(first.resolved, 1);
  assert.ok(calls.some(url => url.includes('/oembed')), '先试 oEmbed');
  assert.ok(calls.some(url => url.includes('/video/7718657319617318165')), 'oEmbed 无封面时读作品页 og:image');
  assert.ok(saved.get('7718657319617318165').coverUrl === cover, '封面写入缓存表');
  assert.ok(!queries.some(sql => /SELECT item_id[\s\S]*WHERE item_id = ANY/.test(sql) && sql.includes('cover_url IS NOT NULL')), '解析走完整状态查询');

  const before = calls.length;
  nowMs2 += 60 * 1000;
  const second = await service.resolve(['7718657319617318165']);
  assert.equal(second.covers['7718657319617318165'], cover);
  assert.equal(calls.length, before, '未过期缓存不应再打外部请求');
});

test('TikTok 视频封面服务：访问不了 TikTok 时记录失败原因，15 分钟内不重试，force 可强制重试', async () => {
  const { TikTokVideoCoverService } = require('../src/tiktok-video-cover-service');
  let nowMs = Date.UTC(2025, 0, 1);
  const saved = new Map();
  const pool = {
    async query(sql, params) {
      if (sql.includes('FROM tiktok_video_covers')) {
        return { rows: (params[0] || []).map(id => saved.get(id)).filter(Boolean) };
      }
      if (sql.includes('INSERT INTO tiktok_video_covers')) {
        saved.set(params[0], {
          itemId: params[0], coverUrl: params[1], source: params[2],
          expiresAt: params[3], lastError: params[4], updatedAt: new Date(nowMs).toISOString(),
        });
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error('fetch failed'); };
  const service = new TikTokVideoCoverService({ pool, fetchImpl, now: () => nowMs });
  const first = await service.resolve(['7718657319617318165']);
  assert.deepEqual(first.covers, {});
  assert.equal(first.errors['7718657319617318165'], 'fetch failed');
  const callsAfterFirst = calls;
  assert.ok(callsAfterFirst >= 1);
  assert.equal(saved.get('7718657319617318165').lastError, 'fetch failed', '失败原因落库');

  nowMs += 5 * 60 * 1000;
  const second = await service.resolve(['7718657319617318165']);
  assert.equal(second.errors['7718657319617318165'], 'fetch failed');
  assert.equal(calls, callsAfterFirst, '失败 15 分钟内不重复请求');

  await service.resolve(['7718657319617318165'], { force: true });
  assert.ok(calls > callsAfterFirst, 'force 时强制重新解析');
});

test('TikTok 内容营销服务：缺封面的广告视频用 tiktok_video_covers 缓存回填，不覆盖已有封面', async () => {
  const pool = makePool();
  pool.videoCoverRows = [{ itemId: '7718657319617318165', coverUrl: 'https://p16-sign-va.tiktokcdn.com/cover.jpg' }];
  const baseQuery = pool.query.bind(pool);
  pool.query = async (sql, params) => {
    if (sql.includes('FROM tiktok_marketing_report_rows')) {
      return { rows: [{
        advertiserId: 'ADV1', eventDate: '2026-12-27',
        dimensions: { stat_time_day: '2026-12-27 00:00:00', ad_id: 'AD1' },
        metrics: { video_play_actions: 10, likes: 1 },
        adMeta: { ad_name: '广告视频', tiktok_item_id: '7718657319617318165' },
        advertiserCurrency: 'THB',
      }] };
    }
    return baseQuery(sql, params);
  };
  const service = makeService({ pool });
  const data = await service.build({ section: 'video', isSuperAdmin: false, rateMap: {} });
  const row = data.videos.find(item => item.source.includes('Marketing'));
  assert.equal(row.coverUrl, 'https://p16-sign-va.tiktokcdn.com/cover.jpg');
});

test('TikTok 内容营销服务：刷新封面失败时如实返回原因，不伪造封面', async () => {
  const service = makeService({
    videoCoverService: {
      getCached: async () => new Map(),
      resolve: async () => ({ covers: {}, errors: { '7718657319617318165': 'fetch failed' }, resolved: 0 }),
    },
  });
  const result = await service.refreshVideoCovers(['7718657319617318165']);
  assert.deepEqual(result.covers, {});
  assert.equal(result.failed['7718657319617318165'], 'fetch failed');
  assert.ok(result.notice && result.notice.includes('封面解析失败') && result.notice.includes('VPN'));
});

test('TikTok 内容营销 UI：视频封面三种形态（封面图 / 播放器 iframe / 渐变占位）与自动补封面', async () => {
  const source = read('web/tiktok-content-ui-v1.js');
  const makeNode = () => ({
    innerHTML: '', textContent: '', disabled: false, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, querySelector: () => null,
  });
  const nodes = {};
  for (const sel of [
    '#tiktokContentVideoBody', '#tiktokContentVideoHead', '#tiktokContentVideoMeta',
    '#tiktokContentVideoPrev', '#tiktokContentVideoNext', '#tiktokContentVideoPageSize',
  ]) nodes[sel] = makeNode();
  const root = { querySelector: sel => nodes[sel] || null, querySelectorAll: () => [], addEventListener() {} };
  const fetchCalls = [];
  const sandbox = {
    window: { addEventListener() {}, dispatchEvent() {}, localStorage: { getItem: () => null, setItem() {} } },
    document: {
      querySelector: sel => (sel === '#view-tiktok-content' ? root : (nodes[sel] || null)),
      querySelectorAll: () => [], addEventListener() {},
    },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    setTimeout: () => {},
    URL: { createObjectURL: () => '', revokeObjectURL() {} },
    Blob: function Blob() {},
    fetch: async (url, options) => {
      fetchCalls.push({ url: String(url), options });
      if (String(url).includes('/tiktok-content/covers')) {
        return { ok: true, json: async () => ({ covers: { '7718657319617318165': 'https://p16-sign-va.tiktokcdn.com/cover.jpg' } }) };
      }
      return { ok: true, json: async () => ({}) };
    },
  };
  sandbox.window.window = sandbox.window;
  vm.runInNewContext(source, sandbox, { filename: 'tiktok-content-ui-v1.js' });
  const ui = sandbox.window.TikTokContentUI;
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const missing = {
    source: 'TikTok Marketing API · 视频表现', advertiserId: 'ADV1', eventDate: '2026-12-27',
    videoId: '7718657319617318165', adId: 'AD1', title: '缺封面的广告视频', views: 100,
  };
  const covered = {
    source: 'TikTok Accounts API · 账号视频', openId: 'OPEN1', eventDate: '2026-12-25',
    videoId: 'TTV1', title: '带封面的作品', coverUrl: 'https://p16.tiktokcdn.com/existing.jpg', views: 50,
  };
  ui.render({ videos: [missing, covered] });
  const bodyHtml = () => nodes['#tiktokContentVideoBody'].innerHTML;
  // 初始：有封面的渲染 <img>，缺封面的渲染渐变播放占位（不再出现空白虚线框）
  assert.ok(bodyHtml().includes('https://p16.tiktokcdn.com/existing.jpg'), '有封面应直接显示封面图');
  assert.ok(bodyHtml().includes('content-video-thumb-wrap is-empty'), '缺封面应先显示占位');
  // 自动调用封面解析接口，拿到链接后写回并重绘为 <img>
  await settle(); await settle(); await settle();
  const coverCall = fetchCalls.find(call => call.url.includes('/tiktok-content/covers'));
  assert.ok(coverCall, '应自动请求后端解析封面');
  assert.ok(JSON.parse(coverCall.options.body).ids.includes('7718657319617318165'));
  assert.ok(bodyHtml().includes('https://p16-sign-va.tiktokcdn.com/cover.jpg'), '解析到封面后应更新为封面图');
  // 样式：占位 / 播放器 iframe / 封面图三种形态都有定义
  const css = read('web/styles.css');
  assert.ok(css.includes('.content-video-thumb-wrap.is-empty') && css.includes('.content-video-thumb-frame'),
    '缺少封面占位与播放器 iframe 样式');
  assert.ok(source.includes('https://www.tiktok.com/player/v1/') && source.includes("data-tiktok-cover-refresh"),
    '缺少播放器 iframe 兜底与「刷新封面」按钮事件');
});

test('内容营销：每日自动同步新鲜度与失败可见性', async () => {
  const stalePool = makePool();
  stalePool.syncFreshnessRows = [{
    latestDate: '2026-12-27',
    latestSyncedAt: '2026-12-28T08:43:52Z',
  }];
  stalePool.syncStatusRows = [{
    advertiserId: '7622924285014917140', dataset: 'integrated', ok: false,
    rowCount: 0, code: 'FETCH_FAILED', message: 'fetch failed', syncedAt: '2026-12-28T08:43:52Z',
  }];
  const stale = await makeService({ pool: stalePool }).build({ section: 'video' });
  assert.equal(stale.syncStatus.stale, true);
  assert.equal(stale.syncStatus.latestDate, '2026-12-27');
  assert.equal(stale.syncStatus.lastErrors[0].message, 'fetch failed');
  assert.ok(stale.syncStatus.scheduleText.includes('10:30 / 18:30'), '应标明每日自动同步时段');
  assert.ok(stale.notices.some(line => line.includes('超过 24 小时未更新') && line.includes('fetch failed')),
    '同步过期且失败时应如实提示原因，而不是静默展示旧数据');

  const freshPool = makePool();
  freshPool.syncStatusRows = [{ advertiserId: 'ADV1', dataset: 'integrated', ok: true, rowCount: 10, code: null, message: null, syncedAt: '2026-12-28T08:43:52Z' }];
  const fresh = await makeService({ pool: freshPool }).build({ section: 'video' });
  assert.equal(fresh.syncStatus.stale, false);
  assert.ok(!fresh.notices.some(line => line.includes('超过 24 小时未更新')), '同步新鲜时不应报过期');

  const syncScript = read('scripts/sync-tiktok-marketing.cjs');
  assert.ok(syncScript.includes('Array.isArray(item.errors) && item.errors.length'),
    '同步脚本必须把逐报表 errors 计为失败，不能出现 written=0 的假成功');
  assert.ok(syncScript.includes('reportErrorCount'), '同步日志应输出报表错误数');
});
