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
      if (sql.includes('FROM tiktok_marketing_extras')) {
        return { rows: [
          {
            advertiserId: 'ADV1', itemId: 'VID-LIST', syncedAt: '2026-12-28T00:00:00Z',
            payload: {
              dimensions: { stat_time_day: '2026-12-27 00:00:00', video_id: '7001' },
              metrics: { video_play_actions: 1200, video_watched_2s: 800, video_watched_6s: 300, likes: 45, comments: 6, shares: 3 },
            },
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
  });
}

test('TikTok 内容营销服务：按 section 分片返回对应数据，不串其他页签', async () => {
  const service = makeService();
  const video = await service.build({
    regionGroup: 'ROW', startDate: '2026-12-01', endDate: '2026-12-29', section: 'video',
    canSeeShop: () => true, isSuperAdmin: false, rateMap: { IDR: 2000, MYR: 0.6 },
  });
  assert.equal(video.section, 'video');
  assert.equal(video.videos.length, 1, 'Marketing 已落库视频表现应进入视频表');
  assert.equal(video.videos[0].source, 'TikTok Marketing API · 视频表现');
  assert.equal(video.videos[0].videoId, '7001');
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
  assert.ok(admin.videos.some(row => row.source === 'TikTok Accounts API · 账号视频（实时）' && row.videoId === 'TTV1'));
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
  assert.ok(app.includes("'/tiktok-content-ui-v1.js?v=20261229-tiktok-content-v2'"), '缺少按需模块映射或版本号未 bump');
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
  assert.ok(html.includes('20261229-tiktok-content-v2'), '页面资源版本号应 bump，避免旧 app.js 缓存');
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
