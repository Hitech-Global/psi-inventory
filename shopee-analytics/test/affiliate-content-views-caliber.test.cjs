'use strict';

/**
 * 联盟营销 · 内容播放的口径（是播放数、不是曝光数；是快照、不按天累加）。
 *
 * ★ AMS get_content_performance 里：
 *   - views / likes / comments 是同一条内容截至统计日的累计快照，跨天几乎不变；
 *   - orders / items_sold / sales 是当天成交。
 * ★ 所以：
 *   - 内容明细的列名用「播放」（不是「视频」，也不是曝光）；
 *   - 顶部「内容播放」按内容去重取最新快照合计，不拿每天的行相加。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const page = read('web/shop-content-ui-v1.js');
const html = read('web/index.html');
const i18n = read('web/i18n-v1.js');
const router = read('src/http-router.js');

const { ShopeeQueryRepository } = require('../src/query-repository');

test('查询：getAffiliateContentSnapshot 每条内容取最新一天再合计，且吃日期筛选', async () => {
  let captured = null;
  const repo = new ShopeeQueryRepository({
    pool: {
      async query(sql, params) {
        captured = { sql, params };
        return { rows: [{ contents: 2, views: '12000', likes: 7, comments: 3, latest_date: '2026-12-15' }] };
      },
    },
  });
  const snapshot = await repo.getAffiliateContentSnapshot({
    shopIds: [1], startDate: '2026-12-01', endDate: '2026-12-15',
  });
  assert.ok(captured.sql.includes('FROM shopee_affiliate_content_daily'), '要读内容明细表');
  assert.ok(/DISTINCT ON \(c\.shop_id, c\.content_id\)/.test(captured.sql), '每条内容只留一行');
  assert.ok(/ORDER BY c\.shop_id, c\.content_id, c\.event_date DESC/.test(captured.sql), '留最新一天');
  assert.ok(captured.sql.includes('SUM(latest.views)'), '播放按去重后的行合计');
  assert.deepEqual(captured.params, [[1], '2026-12-01', '2026-12-15'], '日期范围要传进 SQL');
  assert.deepEqual(snapshot, { contents: 2, views: 12000, likes: 7, comments: 3, latestDate: '2026-12-15' });
});

test('查询：没有任何内容时快照是 0，而不是 null', async () => {
  const repo = new ShopeeQueryRepository({
    pool: {
      async query() {
        return { rows: [{ contents: 0, views: null, likes: null, comments: null, latest_date: null }] };
      },
    },
  });
  const snapshot = await repo.getAffiliateContentSnapshot({ shopIds: [1] });
  assert.equal(snapshot.contents, 0);
  assert.equal(snapshot.views, 0);
  assert.equal(snapshot.latestDate, null);
});

test('接口：/shop-content 带回 affiliateContentSnapshot', () => {
  const route = router.match(/router\.get\('\/shop-content'[\s\S]*?\n  \}\);/)[0];
  assert.ok(route.includes('getAffiliateContentSnapshot'), '路由要调用按内容去重的快照合计');
  assert.ok(route.includes('affiliateContentSnapshot: affiliateContentSnapshot || null'), '返回体要带快照合计');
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
    attrs: {},
    classList: makeClassList(),
    handlers: listeners,
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    click() {},
  };
}

function vmSandbox() {
  const nodes = new Map();
  const buttons = ['video', 'live', 'affiliate'].map(tab => {
    const node = makeNode();
    node.dataset = { contentTab: tab };
    return node;
  });
  const panels = ['video', 'live', 'affiliate'].map(tab => {
    const node = makeNode();
    node.dataset = { contentPanel: tab };
    if (tab !== 'video') node.classList.add('hidden');
    return node;
  });
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll(selector) {
      if (selector === '#view-content .content-tab[data-content-tab]') return buttons;
      if (selector === '#view-content .content-tab-panel[data-content-panel]') return panels;
      return [];
    },
    createElement() { return makeNode(); },
  };
  const window = { addEventListener() {}, dispatchEvent() {} };
  const sandbox = {
    window, document, console,
    Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; } },
    URL: { createObjectURL() { return 'blob:x'; }, revokeObjectURL() {} },
    Event: class { constructor(type) { this.type = type; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  return { window, document };
}

const SHOP = {
  shopId: 1, displayName: 'ID Store', countryCode: 'ID', brandCode: 'RD', currency: 'IDR',
  videoConnected: true, livestreamConnected: true, affiliateConnected: true,
};

function affiliateDay(eventDate, contentViews) {
  return {
    shopId: 1, eventDate, gmv: 1000, gmvCny: 1, orders: 1, units: 1,
    commission: 100, commissionCny: 0.1, roi: 10, buyers: 1, newBuyers: 1,
    productClicks: 5, contentCount: 1, contentViews, contentViewers: null,
    contentLikes: 1, contentComments: 1, contentOrders: 1, contentItemsSold: 1,
    affiliateCount: 1, affiliateSales: 1000, affiliateSalesCny: 1,
    affiliateOrders: 1, affiliateClicks: 1, affiliateCommission: 100,
    affiliateCommissionCny: 0.1, dataSource: 'PLATFORM_API', currency: 'IDR',
  };
}

function contentRow(contentId, eventDate, views) {
  return {
    shopId: 1, eventDate, contentId, channel: 'ShopeeVideo', title: `内容 ${contentId}`,
    affiliateName: 'A', affiliateUsername: 'a', postTime: null, products: 1,
    views, likes: 1, comments: 1, sales: 100, orders: 1, itemsSold: 1, coverImageUrl: null,
  };
}

test('vm：内容明细列名是「播放」，并说明是累计播放、不是曝光', () => {
  const { window, document } = vmSandbox();
  window.ShopeeShopContent.render({
    shops: [SHOP], fx: { missingCurrencies: [] },
    videos: [], videoDaily: [], sessions: [], shopLivestreamDaily: [],
    affiliateDaily: [affiliateDay('2026-12-15', 5000)],
    affiliateContent: [contentRow('1001', '2026-12-15', 5000)],
    affiliatePartners: [],
    affiliateContentSnapshot: { contents: 1, views: 5000, likes: 1, comments: 1, latestDate: '2026-12-15' },
  });
  window.ShopeeShopContent.switchTab('affiliate');
  const head = document.querySelector('#contentAffiliateContentHead').innerHTML;
  assert.match(head, />播放</, '列名要写「播放」');
  assert.ok(!/>视频</.test(head), '内容明细的列名不能再写「视频」');
  assert.match(head, /不是曝光数/, '表头要有口径说明');
  const meta = document.querySelector('#contentAffiliateContentMeta').textContent;
  assert.match(meta, /播放 \/ 点赞 \/ 评论为内容累计快照，跨天不要相加/);
});

test('vm：顶部「内容播放」用去重快照，不拿每天的 content_views 相加', () => {
  const { window, document } = vmSandbox();
  window.ShopeeShopContent.render({
    shops: [SHOP], fx: { missingCurrencies: [] },
    videos: [], videoDaily: [], sessions: [], shopLivestreamDaily: [],
    // 两天的 contentViews 加起来是 12000，但它们是同一条内容的同一个快照 —— 只能算 6000
    affiliateDaily: [affiliateDay('2026-12-15', 6000), affiliateDay('2026-12-14', 6000)],
    affiliateContent: [
      contentRow('1001', '2026-12-15', 6000),
      contentRow('1001', '2026-12-14', 6000),
    ],
    affiliatePartners: [],
    affiliateContentSnapshot: { contents: 1, views: 6000, likes: 1, comments: 1, latestDate: '2026-12-15' },
  });
  window.ShopeeShopContent.switchTab('affiliate');
  const summary = document.querySelector('#contentSummary').innerHTML;
  assert.match(summary, /内容播放/);
  assert.match(summary, /6,000/);
  assert.ok(!/12,000/.test(summary), '不能把两天的快照相加成 12,000');
  assert.match(summary, /不按天累加/);
});

test('vm：接口没给快照合计时，页面按 contentId 去重取最新一天', () => {
  const { window, document } = vmSandbox();
  window.ShopeeShopContent.render({
    shops: [SHOP], fx: { missingCurrencies: [] },
    videos: [], videoDaily: [], sessions: [], shopLivestreamDaily: [],
    affiliateDaily: [affiliateDay('2026-12-15', 9999)],
    affiliateContent: [
      contentRow('1001', '2026-12-14', 5000),
      contentRow('1001', '2026-12-15', 5200),
      contentRow('1002', '2026-12-14', 3000),
    ],
    affiliatePartners: [],
  });
  window.ShopeeShopContent.switchTab('affiliate');
  const summary = document.querySelector('#contentSummary').innerHTML;
  assert.match(summary, /8,200/, '5200 + 3000 = 8200（同一条内容只取最新一天）');
  assert.ok(!/13,200/.test(summary), '不能把 5000 + 5200 + 3000 全加上');
});

test('文案：内容明细的页面说明写清快照口径', () => {
  assert.match(html, /不是曝光数，也不是当天新增/);
  assert.match(html, /跨天不要直接相加/);
  assert.ok(i18n.includes("['播放', 'Views']"), '英文界面「播放」要有翻译');
});
