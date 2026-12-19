'use strict';

/**
 * 视频与直播页 · 第二批「能拿到的都拿出来」：
 *
 *   1. 短视频里的卡片信息 —— 封面、视频原文件链接、时长、完播率、类型、
 *      销量与确认口径（平台的 get_video_performance_list 一直返回，以前没写进列）；
 *   2. 口径修正 —— 时长类字段平台给的是毫秒，现在换成秒再存；
 *      视频按天的「观看时长」字段名改成平台真用的 avg_view_duration；
 *      永远空着的「有效观看 / 访客 / 买家 / 加购（视频表现）」「视频数（按天）」不再摆出来；
 *   3. 联盟营销的逐条明细 —— 每条内容（视频 / 直播）与每个达人各一张表，
 *      并且列表按 has_more 翻页到底（以前只取前 20 条，超过就少算）；
 *   4. 页面与 CSV、样式、词典同步。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const schema = read('schema.sql');
const syncVideo = read('src/sync-video.js');
const videoRepo = read('src/video-repository.js');
const query = read('src/query-repository.js');
const router = read('src/http-router.js');
const syncAms = read('src/sync-ams.js');
const syncService = read('src/sync-service.js');
const affiliateRepo = read('src/affiliate-repository.js');
const page = read('web/shop-content-ui-v1.js');
const html = read('web/index.html');
const css = read('web/styles.css');
const i18n = read('web/i18n-v1.js');

const { normalizeVideoItem, normalizeOverview } = require('../src/sync-video');
const { fetchAmsDay } = require('../src/sync-ams');
const { attachShopContentCny, buildRateMap } = require('../src/exchange-rate-service');

// ── 1. 短视频：卡片信息 ─────────────────────────────────────────

const REAL_VIDEO = {
  post_id: 'xwOPeWNJCgBtwadaAAAAAA==',
  video_upload_id: 'id-11110124-6viib-mv7c53tmla143b',
  fetched_date_range: '2026-12-03',
  caption: 'Lightweight, responsive',
  status: 300,
  post_time: 1793958916884,
  cover_image_url: 'https://down-tx-id.img.susercontent.com/id-11134114-81ztp-mv7c5shy9g5k5d',
  video_url: 'https://down-tx-id.vod.susercontent.com/api/v4/11110124/mms/x.126.mp4',
  duration: '16067',
  completion_rate: 0.1564,
  post_type: 0,
  views: 243,
  avg_views_duration: 4525,
  likes: 0,
  shares: 1,
  comments: 1,
  placed_orders: 2,
  confirmed_orders: 1,
  placed_sales: 406200,
  confirmed_sales: 203100,
  placed_item_sold: 2,
  confirmed_item_sold: 1,
};

test('同步：视频条目取出封面 / 视频链接 / 时长（毫秒→秒）/ 完播率 / 类型 / 销量与确认口径', () => {
  const out = normalizeVideoItem({ response: { list: [REAL_VIDEO], has_more: false, total_count: 1 } }, '2026-12-05');
  assert.equal(out.items.length, 1);
  const item = out.items[0];
  assert.equal(item.coverImageUrl, REAL_VIDEO.cover_image_url);
  assert.equal(item.videoUrl, REAL_VIDEO.video_url);
  assert.equal(item.durationSeconds, 16.067, 'duration 16067 毫秒 → 16.067 秒');
  assert.equal(item.completionRate, 0.1564);
  assert.equal(item.postType, 0);
  assert.equal(item.detail.watchDurationSeconds, 4.525, '平均观看 4525 毫秒 → 4.525 秒');
  assert.equal(item.detail.unitsSold, 2);
  assert.equal(item.detail.confirmedOrders, 1);
  assert.equal(item.detail.confirmedSales, 203100);
  assert.equal(item.detail.confirmedUnits, 1);
});

test('同步：视频按天的观看时长认 avg_view_duration（毫秒→秒）', () => {
  const out = normalizeOverview({
    response: {
      key_metric: { total_viewers: 456, effective_views: 384, avg_view_duration: 6362, placed_orders: 5, placed_sales: 2744500, placed_item_sold: 5, placed_buyers: 5, atc: 9 },
      engagement: { total_views: 1008, total_likes: 0, total_shares: 0, total_comments: 0, video_new_followers: 24 },
      conversion: { ctr: 0.2761 },
      fetched_date_range: '2026-12-03',
    },
  }, '2026-12-04');
  const detail = out.rows[0].detail;
  assert.equal(detail.watchDurationSeconds, 6.362, 'avg_view_duration 6362 毫秒 → 6.362 秒');
  assert.equal(detail.viewers, 456);
  assert.equal(detail.sales, 2744500);
  assert.equal(detail.unitsSold, 5);
});

test('同步：视频候选字段里有 avg_view_duration，也有销量 / 确认口径', () => {
  assert.ok(syncVideo.includes("'avg_view_duration'"));
  for (const key of ['unitsSold', 'confirmedOrders', 'confirmedSales', 'confirmedUnits']) {
    assert.ok(syncVideo.includes(`${key}:`), `ITEM_FIELDS / 输出里应有 ${key}`);
  }
});

test('表结构：视频条目的新列用 ALTER 加（不是塞进 CREATE TABLE），历史行从 raw_json 回填', () => {
  const alter = schema.match(/ALTER TABLE shopee_video_item\s+ADD COLUMN IF NOT EXISTS cover_image_url[\s\S]*?END \$\$;/);
  assert.ok(alter, '缺少 shopee_video_item 新列的 ALTER 块');
  for (const column of ['cover_image_url', 'video_url', 'duration_seconds', 'completion_rate', 'post_type', 'units_sold', 'confirmed_orders', 'confirmed_sales', 'confirmed_units']) {
    assert.ok(alter[0].includes(`ADD COLUMN IF NOT EXISTS ${column}`), `video_item 缺列 ${column}`);
  }
  assert.match(schema, /UPDATE shopee_video_item v[\s\S]*?jsonb_array_elements\([\s\S]*?raw_json->'list'/,
    '要从 raw_json->list 回填历史行的封面 / 时长等');
  assert.match(schema, /UPDATE shopee_video_daily d[\s\S]*?raw_json->'key_metric'->>'avg_view_duration'/,
    '视频按天的观看时长也要从 raw_json 回填');
});

test('写库：upsertItem 把封面 / 链接 / 时长 / 完播率 / 销量 / 确认口径写进列', () => {
  for (const column of ['cover_image_url', 'video_url', 'duration_seconds', 'completion_rate', 'post_type', 'units_sold', 'confirmed_orders', 'confirmed_sales', 'confirmed_units']) {
    assert.ok(videoRepo.includes(column), `video-repository 应写 ${column}`);
  }
  assert.ok(videoRepo.includes('detail.coverImageUrl'), '应取 detail.coverImageUrl');
  assert.ok(videoRepo.includes('detail.completionRate'), '应取 detail.completionRate');
  assert.ok(videoRepo.includes('detail.unitsSold'), '应取 detail.unitsSold');
  const itemValues = videoRepo.match(/INSERT INTO shopee_video_item[\s\S]*?VALUES \(([^)]+)\)/)[1];
  const itemInsert = itemValues.match(/\$\d+/g) || [];
  assert.equal(itemInsert.length, 27, 'upsertItem 的 VALUES 占位符个数应与列数（27）一致');
  assert.equal(itemInsert[26], '$27', '第 27 个占位符是 raw_json');
  assert.equal(itemInsert[6], '$7', '第 7 个占位符是 cover_image_url');
  assert.ok(videoRepo.includes('$27::jsonb'), 'raw_json 按 jsonb 写入');
});

test('查询：listVideoPerformance 选出新列并映射给页面', () => {
  const fn = query.match(/async listVideoPerformance\([\s\S]*?\n  \}\n/)[0];
  for (const column of ['v.cover_image_url', 'v.video_url', 'v.duration_seconds', 'v.completion_rate', 'v.post_type', 'v.units_sold', 'v.confirmed_orders', 'v.confirmed_sales', 'v.confirmed_units']) {
    assert.ok(fn.includes(column), `SQL 应选 ${column}`);
  }
  for (const key of ['coverImageUrl: row.cover_image_url', 'videoUrl: row.video_url', 'durationSeconds:', 'completionRate:', 'unitsSold:', 'confirmedOrders:', 'confirmedSales:']) {
    assert.ok(fn.includes(key), `映射应返回 ${key}`);
  }
});

// ── 2. 联盟营销：逐条明细 ───────────────────────────────────────

test('表结构：联盟内容明细与达人明细两张表（各自的主键与索引）', () => {
  const content = schema.match(/CREATE TABLE IF NOT EXISTS shopee_affiliate_content_daily \(([\s\S]*?)\n\);/);
  assert.ok(content, '缺少 shopee_affiliate_content_daily');
  for (const column of ['content_id TEXT NOT NULL', 'channel TEXT', 'title TEXT', 'affiliate_username TEXT', 'post_time TIMESTAMPTZ', 'products BIGINT', 'views BIGINT', 'likes BIGINT', 'comments BIGINT', 'sales NUMERIC', 'orders BIGINT', 'items_sold BIGINT']) {
    assert.ok(content[1].includes(column), `内容明细缺列 ${column}`);
  }
  assert.ok(content[1].includes('PRIMARY KEY (shop_id, event_date, content_id)'));
  const partner = schema.match(/CREATE TABLE IF NOT EXISTS shopee_affiliate_partner_daily \(([\s\S]*?)\n\);/);
  assert.ok(partner, '缺少 shopee_affiliate_partner_daily');
  for (const column of ['affiliate_id TEXT NOT NULL', 'affiliate_username TEXT', 'sales NUMERIC', 'orders BIGINT', 'items_sold BIGINT', 'clicks BIGINT', 'est_commission NUMERIC', 'roi NUMERIC', 'total_buyers BIGINT', 'new_buyers BIGINT']) {
    assert.ok(partner[1].includes(column), `达人明细缺列 ${column}`);
  }
  assert.ok(partner[1].includes('PRIMARY KEY (shop_id, event_date, affiliate_id)'));
});

test('同步：内容与达人列表按 has_more 翻页到底（一页最多 20 条）', async () => {
  const calls = [];
  const page20 = Array.from({ length: 20 }, (_, i) => ({ affiliate_id: 1000 + i, sales: '100', orders: 1, items_sold: 1, clicks: 2, est_commission: '10' }));
  const rest = Array.from({ length: 10 }, (_, i) => ({ affiliate_id: 2000 + i, sales: '50', orders: 1, items_sold: 1, clicks: 1, est_commission: '5' }));
  const client = {
    async shopRequest(req) {
      calls.push(req);
      if (req.path.includes('get_shop_performance')) {
        return { response: { sales: '9728413', orders: 37, gross_item_sold: 40, est_commission: '377603.91', roi: '25.8', clicks: 995, total_buyers: 37, new_buyers: 30 } };
      }
      if (req.path.includes('get_content_performance')) {
        const list = req.query.page_no === 1 ? [{ content_id: 'c1', channel: 'ShopeeVideo', views: 100, likes: 1, comments: 0, orders: 1, items_sold: 1, sales: '100' }] : [];
        return { response: { list, has_more: false, total_count: 1 } };
      }
      if (req.path.includes('get_affiliate_performance')) {
        const list = req.query.page_no === 1 ? page20 : rest;
        return { response: { list, has_more: req.query.page_no === 1, total_count: 30 } };
      }
      throw new Error(`unexpected path ${req.path}`);
    },
  };
  const result = await fetchAmsDay({ client, shopId: 1, accessToken: 't', date: '2026-12-14' });
  const affiliateCalls = calls.filter(c => c.path.includes('get_affiliate_performance'));
  assert.equal(affiliateCalls.length, 2, '达人列表应翻两页');
  assert.deepEqual(affiliateCalls.map(c => c.query.page_no), [1, 2]);
  assert.equal(affiliateCalls[0].query.page_size, 20, '页大小取平台上限 20');
  assert.equal(result.affiliate.affiliateCount, 30, '两页合计 30 个达人，不是 20');
  assert.equal(result.affiliate.affiliateSales, 20 * 100 + 10 * 50);
  assert.equal(result.affiliate.truncated, false);
  assert.equal(result.affiliateRows.length, 30, '逐条明细也要 30 行');
  assert.equal(result.contentRows.length, 1, '内容明细一并带回');
  assert.ok(syncAms.includes('AMS_PAGE_SIZE = 20'), '页大小写 20（平台上限，实测 50/100 被拒）');
  assert.ok(syncAms.includes('AMS_MAX_PAGES'), '要有页数上限防失控');
});

test('写库：明细整天替换 + 标记 details_synced（只动接口同步的行）', async () => {
  assert.match(affiliateRepo, /async replaceContentRows[\s\S]*?DELETE FROM shopee_affiliate_content_daily WHERE shop_id=\$1 AND event_date=\$2/);
  assert.match(affiliateRepo, /async replacePartnerRows[\s\S]*?DELETE FROM shopee_affiliate_partner_daily WHERE shop_id=\$1 AND event_date=\$2/);
  assert.match(affiliateRepo, /async markDetailsSynced[\s\S]*?'details_synced', true/);
  assert.match(affiliateRepo, /async detailsSynced[\s\S]*?raw_json->>'details_synced'='true'/);

  const queries = [];
  const pool = { async query(sql, params) { queries.push({ sql: String(sql), params }); return { rows: [] }; } };
  const { ShopeeAffiliateRepository } = require('../src/affiliate-repository');
  const repo = new ShopeeAffiliateRepository({ pool });
  const n = await repo.replacePartnerRows({
    shopId: 9, eventDate: '2026-12-14',
    rows: [{ affiliate_id: 11330970202, affiliate_name: "As'ad", affiliate_username: 'asadpras', sales: '1396560', items_sold: 20, orders: 1, clicks: 0, est_commission: '55862.4', roi: '25.0', total_buyers: 1, new_buyers: 0 }],
  });
  assert.equal(n, 1);
  assert.match(queries[0].sql, /^DELETE FROM shopee_affiliate_partner_daily/);
  const insert = queries[1];
  assert.match(insert.sql, /INSERT INTO shopee_affiliate_partner_daily/);
  assert.deepEqual(insert.params.slice(0, 3), [9, '2026-12-14', '11330970202']);
  assert.equal(insert.params[5], 1396560, 'sales 是字符串数字，要转成数');
  assert.equal(insert.params[9], 55862.4, 'est_commission 也要转');
  await repo.markDetailsSynced({ shopId: 9, eventDate: '2026-12-14', contentCount: 4, partnerCount: 30 });
  const mark = queries[queries.length - 1];
  assert.match(mark.sql, /UPDATE shopee_affiliate_daily/);
  assert.match(mark.sql, /data_source'='PLATFORM_API'/);
  assert.deepEqual(mark.params, [9, '2026-12-14', 4, 30]);
});

test('同步服务：按天写完后补明细；老行缺明细时只补明细、不重写按天的数', () => {
  assert.ok(syncService.includes('replaceContentRows'), 'syncAffiliateDay 要写内容明细');
  assert.ok(syncService.includes('replacePartnerRows'), 'syncAffiliateDay 要写达人明细');
  assert.ok(syncService.includes('markDetailsSynced'), '写完要标记 details_synced');
  assert.ok(syncService.includes('detailsSynced({ shopId: this.shopId, eventDate: day })'), '先看这一天明细有没有落过');
  assert.ok(syncService.includes('if (!detailsOnly)'), '明细-only 的日子不重写按天表');

  const { ShopeeSyncService } = require('../src/sync-service');
  const written = [];
  const repo = {
    async hasDaily() { return true; },
    async detailsSynced() { return false; },
    async upsertDaily() { written.push('daily'); },
    async replaceContentRows() { written.push('content'); return 4; },
    async replacePartnerRows() { written.push('partner'); return 30; },
    async markDetailsSynced() { written.push('mark'); },
  };
  const client = {
    async shopRequest(req) {
      if (req.path.includes('get_shop_performance')) return { response: { sales: '100', orders: 1, gross_item_sold: 1, est_commission: '10', roi: '10' } };
      if (req.path.includes('get_content_performance')) return { response: { list: [{ content_id: 'c1', views: 1, orders: 0, items_sold: 0, sales: '0' }], has_more: false } };
      if (req.path.includes('get_affiliate_performance')) return { response: { list: [{ affiliate_id: 7, sales: '10', orders: 1, items_sold: 1, clicks: 1, est_commission: '1' }], has_more: false } };
      throw new Error(req.path);
    },
  };
  const service = new ShopeeSyncService({
    shopId: 5,
    roleClients: { MARKETING: { client, getAccessToken: async () => 'token' } },
    rawRepository: { async recordSnapshot() {} },
    affiliateRepository: repo,
  });
  return service.syncAffiliateDay({ eventDate: '2026-12-14', lookbackDays: 1 }).then(result => {
    assert.deepEqual(written, ['content', 'partner', 'mark'], '已有按天行的日子不重写 daily');
    assert.deepEqual(result.detailed, ['2026-12-14']);
    assert.deepEqual(result.written, []);
  });
});

test('查询与接口：联盟内容 / 达人明细各一个查询并在 /shop-content 返回', () => {
  const contentFn = query.match(/async listAffiliateContent\([\s\S]*?\n  \}\n/);
  assert.ok(contentFn, '缺少 listAffiliateContent');
  assert.ok(contentFn[0].includes('FROM shopee_affiliate_content_daily'));
  assert.match(contentFn[0], /ORDER BY c\.event_date DESC, c\.shop_id, c\.views DESC/, '先按日期倒序，各店一起比');
  for (const key of ['contentId', 'channel', 'affiliateUsername', 'postTime', 'products', 'views', 'itemsSold', 'sales']) {
    assert.ok(contentFn[0].includes(`${key}:`), `listAffiliateContent 应返回 ${key}`);
  }
  const partnerFn = query.match(/async listAffiliatePartners\([\s\S]*?\n  \}\n/);
  assert.ok(partnerFn, '缺少 listAffiliatePartners');
  assert.ok(partnerFn[0].includes('FROM shopee_affiliate_partner_daily'));
  assert.match(partnerFn[0], /ORDER BY d\.event_date DESC, d\.shop_id, d\.sales DESC/, '先按日期倒序，各店一起比');
  for (const key of ['affiliateId', 'affiliateName', 'affiliateUsername', 'sales', 'orders', 'itemsSold', 'clicks', 'commission', 'roi', 'buyers', 'newBuyers']) {
    assert.ok(partnerFn[0].includes(`${key}:`), `listAffiliatePartners 应返回 ${key}`);
  }
  const route = router.match(/router\.get\('\/shop-content'[\s\S]*?\n  \}\);/)[0];
  assert.match(route, /queryRepository\.listAffiliateContent\(\{[^}]*shopIds: allowed[^}]*limit: limitFor\(2000, 5000\)/);
  assert.match(route, /queryRepository\.listAffiliatePartners\(\{[^}]*shopIds: allowed[^}]*limit: limitFor\(5000, 10000\)/);
  assert.ok(route.includes('affiliateContent: withShop(affiliateContent)'));
  assert.ok(route.includes('affiliatePartners: withShop(affiliatePartners)'));
});

test('汇率：联盟明细的销售额与佣金也折人民币', () => {
  const rateMap = buildRateMap([{ currency: 'IDR', ratePerCny: 2200 }]);
  const out = attachShopContentCny({
    affiliateContent: [{ sales: 2200, currency: 'IDR' }],
    affiliatePartners: [{ sales: 4400, currency: 'IDR' }, { sales: 10, currency: 'THB' }],
  }, rateMap);
  assert.equal(out.affiliateContent[0].salesCny, 1);
  assert.equal(out.affiliatePartners[0].salesCny, 2);
  assert.equal(out.affiliatePartners[1].salesCny, null, '没配汇率的币种为 null');
});

// ── 3. 页面、样式、词典 ─────────────────────────────────────────

test('页面：联盟营销页签下的达人明细 / 内容明细两张表在 index.html 里', () => {
  for (const id of [
    'contentAffiliatePartnerHead', 'contentAffiliatePartnerBody', 'contentAffiliatePartnerMeta',
    'contentAffiliateContentHead', 'contentAffiliateContentBody', 'contentAffiliateContentMeta',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'index.html 不能有重复 id');
});

test('页面：视频表现表用封面缩略图、视频外链，时长与完播率都有', () => {
  for (const needle of ['thumbCell(row)', 'content-thumb', 'content-video-link', 'row.coverImageUrl', 'row.videoUrl', 'row.durationSeconds', 'row.completionRate', 'formatPercent', 'data.affiliatePartners', 'data.affiliateContent', 'channelLabel(row.channel)']) {
    assert.ok(page.includes(needle), `页面脚本缺少 ${needle}`);
  }
  // 视频表现表不再摆接口不返回的四列
  const videoFn = page.match(/function renderVideoTable\(data\) \{[\s\S]*?\n  \}\n/)[0];
  for (const gone of ['有效观看', '访客', '买家', '加购']) {
    assert.ok(!videoFn.includes(`{ label: '${gone}'`), `视频表现表不应再有「${gone}」列`);
  }
  const dailyFn = page.match(/function renderDailyTable\(data\) \{[\s\S]*?\n  \}\n/)[0];
  assert.ok(!dailyFn.includes("{ label: '视频数'"), '视频按天不应再有恒为空的「视频数」列');
  assert.match(css, /#view-content \.content-thumb\{/);
  assert.match(css, /#view-content a\.content-video-link\{/);
});

// ── vm：真实渲染 ────────────────────────────────────────────────

function makeClassList() {
  const set = new Set();
  return {
    add(...names) { names.forEach(n => set.add(n)); },
    remove(...names) { names.forEach(n => set.delete(n)); },
    toggle(name, force) {
      if (force === undefined) { if (set.has(name)) { set.delete(name); return false; } set.add(name); return true; }
      if (force) { set.add(name); return true; }
      set.delete(name); return false;
    },
    contains(name) { return set.has(name); },
  };
}

function makeNode() {
  const listeners = {};
  return {
    innerHTML: '', textContent: '', value: '', href: '', download: '',
    classList: makeClassList(),
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    setAttribute() {},
    click() {},
  };
}

function vmSandbox() {
  const nodes = new Map();
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
    createElement() { return makeNode(); },
  };
  let captured = null;
  class FakeBlob { constructor(parts) { this.parts = parts; } }
  const window = { FxUi: undefined, addEventListener() {}, dispatchEvent() {} };
  const sandbox = {
    window, document, console, Blob: FakeBlob,
    URL: { createObjectURL(blob) { captured = blob; return 'blob:x'; }, revokeObjectURL() {} },
    Event: class { constructor(type) { this.type = type; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  return { window, document, getCaptured: () => captured };
}

const FIXTURE = {
  shops: [{ shopId: 1, displayName: 'MY Store', countryCode: 'MY', brandCode: 'RD', currency: 'MYR', videoConnected: true, livestreamConnected: true, affiliateConnected: true }],
  fx: { missingCurrencies: [] },
  videos: [{
    shopId: 1, videoId: 'xwOPeWNJCgBtwadaAAAAAA==', title: 'Lightweight, responsive', status: '300',
    publishedAt: '2026-11-06T09:55:16.884Z', eventDate: '2026-12-03',
    coverImageUrl: 'https://down-tx-id.img.susercontent.com/id-11134114-81ztp-mv7c5shy9g5k5d',
    videoUrl: 'https://down-tx-id.vod.susercontent.com/x.mp4',
    durationSeconds: 16.067, completionRate: 0.1564, postType: 0,
    views: 243, watchDurationSeconds: 4.525, likes: 0, shares: 1, comments: 1,
    unitsSold: 2, orders: 2, sales: 406200, salesCny: 100, currency: 'IDR',
  }],
  videoDaily: [{
    shopId: 1, eventDate: '2026-12-03', views: 1008, effectiveViews: 384, viewers: 456,
    watchDurationSeconds: 6.362, likes: 0, shares: 0, comments: 0, newFollowers: 24,
    buyers: 5, addToCart: 9, orders: 5, unitsSold: 5, sales: 2744500, salesCny: 200, currency: 'IDR',
  }],
  sessions: [], shopLivestreamDaily: [],
  affiliateDaily: [],
  affiliatePartners: [{
    shopId: 1, eventDate: '2026-12-14', affiliateId: '11330970202', affiliateName: "As'ad Prasetyawan",
    affiliateUsername: 'asadpras', sales: 1396560, salesCny: 634.8, currency: 'IDR',
    orders: 1, itemsSold: 20, clicks: 0, commission: 55862.4, commissionCny: 25.4, roi: 25, buyers: 1, newBuyers: 0,
  }],
  affiliateContent: [{
    shopId: 1, eventDate: '2026-12-14', contentId: '2314809238749651', channel: 'ShopeeVideo',
    title: 'Racun Shopee payday', affiliateName: 'elmdnia', affiliateUsername: 'elmdnia',
    postTime: '2025-09-22T06:26:22.000Z', products: 1, views: 52294, likes: 32, comments: 1,
    orders: 1, itemsSold: 1, sales: 113050, salesCny: 51.4, currency: 'IDR',
  }],
};

test('vm：视频表渲染封面图、外链、时长秒、完播率；联盟明细两张表渲染出内容', () => {
  const { window, document } = vmSandbox();
  window.ShopeeShopContent.render(FIXTURE);
  const videoBody = document.querySelector('#contentVideoBody').innerHTML;
  assert.match(videoBody, /<img class="content-thumb" src="https:\/\/down-tx-id\.img\.susercontent\.com\/id-11134114-81ztp-mv7c5shy9g5k5d"/, '封面缩略图要出来');
  assert.match(videoBody, /<a class="content-video-link" href="https:\/\/down-tx-id\.vod\.susercontent\.com\/x\.mp4" target="_blank" rel="noopener noreferrer">/);
  assert.match(videoBody, />16 秒</, '时长按秒写');
  assert.match(videoBody, />15\.6%</, '完播率写成百分比');
  assert.match(videoBody, />5 秒</, '平均观看 4.525 秒 → 5 秒');

  const summary = document.querySelector('#contentSummary').innerHTML;
  assert.match(summary, /平均完播率/);
  assert.match(summary, /15\.6%/);

  const partnerBody = document.querySelector('#contentAffiliatePartnerBody').innerHTML;
  assert.match(partnerBody, /As&#039;ad Prasetyawan/);
  assert.match(partnerBody, /@asadpras/);
  assert.match(partnerBody, /25×/);
  assert.match(partnerBody, /ID 11330970202/);

  const contentBody = document.querySelector('#contentAffiliateContentBody').innerHTML;
  assert.match(contentBody, /Racun Shopee payday/);
  assert.match(contentBody, /<span class="content-src">视频<\/span>/);
  assert.match(contentBody, /达人 elmdnia/);
  assert.match(contentBody, /ID 2314809238749651/);
  assert.match(contentBody, /52,294/);

  // 空态
  window.ShopeeShopContent.render({ shops: [], fx: {}, videos: [], videoDaily: [], sessions: [], shopLivestreamDaily: [], affiliatePartners: [], affiliateContent: [] });
  assert.match(document.querySelector('#contentAffiliatePartnerBody').innerHTML, /还没有达人明细/);
  assert.match(document.querySelector('#contentAffiliateContentBody').innerHTML, /还没有内容明细/);
});

test('vm：CSV 带上视频封面 / 链接 / 时长 / 完播率 / 确认口径与联盟两张明细', () => {
  const { window, getCaptured } = vmSandbox();
  window.ShopeeShopContent.render(FIXTURE);
  window.ShopeeShopContent.exportCsv();
  const videoCsv = getCaptured().parts.join('');
  assert.ok(videoCsv.includes('https://down-tx-id.img.susercontent.com'), 'CSV 要带封面链接');
  assert.ok(videoCsv.includes('https://down-tx-id.vod.susercontent.com/x.mp4'), 'CSV 要带视频链接');
  assert.ok(videoCsv.includes('16.067'), 'CSV 要带时长秒');
  assert.ok(videoCsv.includes('0.1564'), 'CSV 要带完播率');
  // 联盟明细在「联盟营销」页签导出，不再混进短视频页签的 CSV。
  window.ShopeeShopContent.switchTab('affiliate');
  window.ShopeeShopContent.exportCsv();
  const csv = getCaptured().parts.join('');
  for (const title of ['联盟营销达人明细', '联盟营销内容明细']) {
    assert.ok(csv.includes(title), `CSV 缺少「${title}」`);
  }
  assert.ok(csv.includes('As&#039;ad') === false && csv.includes("As'ad Prasetyawan"), '达人名字原样导出');
  assert.ok(csv.includes('11330970202'));
  assert.ok(csv.includes('Racun Shopee payday'));
});

test('英文界面：新增的词条进了词典', () => {
  for (const entry of ["['封面', 'Cover']", "['完播率', 'Completion rate']", "['达人明细', 'By affiliate']", "['内容明细', 'By content']", "['渠道', 'Channel']", "['联盟营销达人明细', 'Affiliate partners']"]) {
    assert.ok(i18n.includes(entry), `i18n 缺少 ${entry}`);
  }
});
