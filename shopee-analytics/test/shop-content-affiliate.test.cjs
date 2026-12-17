'use strict';

/**
 * 视频与直播页 · 三个页签（短视频 / 直播 / 联盟营销）。
 *
 * ★ 联盟营销的数据来源：
 *   Admin 的 Affiliate Marketing 应用（后台 Live 2045585，角色 MARKETING）——
 *   AMS 模块按天同步进 shopee_affiliate_daily（src/sync-ams.js + affiliate-repository.js），
 *   另有卖家中心导出导入的行写进同一张表。
 * ★ 这里验的是：接口把这批数据（含 raw_json 里的拆分）读出来给页面，
 *   页面在「联盟营销」页签里全部摆出来，原币 + 折人民币，缺汇率不硬换。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const router = read('src/http-router.js');
const query = read('src/query-repository.js');
const page = read('web/shop-content-ui-v1.js');
const html = read('web/index.html');
const css = read('web/styles.css');
const i18n = read('web/i18n-v1.js');
const htmlIds = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);

const { ShopeeQueryRepository } = require('../src/query-repository');
const { attachShopContentCny, buildRateMap } = require('../src/exchange-rate-service');

test('查询：listAffiliateDaily 读 shopee_affiliate_daily，并把 raw_json 里的拆分读出来', async () => {
  let captured = null;
  const repo = new ShopeeQueryRepository({
    pool: {
      async query(sql, params) {
        captured = { sql, params };
        return {
          rows: [
            {
              shop_id: 1, event_date: '2026-12-14', gmv: '3159543', orders: '6', units: '7',
              commission: '79036.73', free_samples: null, content_views: '0', content_viewers: null,
              product_clicks: '95', synced_at: '2026-12-15T10:52:12.763Z',
              raw_json: {
                data_source: 'PLATFORM_API', roi: 40, buyers: 6, new_buyers: 6,
                content_likes: 0, content_comments: 0, content_orders: 0, content_items_sold: 0,
                content_count: 0, affiliate_count: 6, affiliate_sales: 3159543,
                affiliate_orders: 6, affiliate_clicks: 3, affiliate_commission: 79036.73,
              },
            },
            {
              shop_id: 1, event_date: '2026-10-31', gmv: '521200', orders: '4', units: '4',
              commission: null, free_samples: null, content_views: '2050', content_viewers: '538',
              product_clicks: '218', synced_at: '2026-11-01T00:00:00.000Z',
              raw_json: { ctr: 0.106, gmv: 521200, date: '2026-10-31', contentViews: 2050 },
            },
          ],
        };
      },
    },
  });
  const rows = await repo.listAffiliateDaily({ shopIds: [1], limit: 50 });
  assert.ok(captured.sql.includes('FROM shopee_affiliate_daily'), '要读 shopee_affiliate_daily');
  assert.ok(captured.sql.includes('raw_json'), '要读 raw_json（ROI / 买家 / 内容与达人拆分在里面）');
  assert.deepEqual(captured.params, [[1], 50]);

  assert.equal(rows.length, 2);
  const api = rows[0];
  assert.equal(api.shopId, 1);
  assert.equal(api.eventDate, '2026-12-14');
  assert.equal(api.gmv, 3159543);
  assert.equal(api.orders, 6);
  assert.equal(api.units, 7);
  assert.equal(api.commission, 79036.73);
  assert.equal(api.roi, 40);
  assert.equal(api.buyers, 6);
  assert.equal(api.newBuyers, 6);
  assert.equal(api.productClicks, 95);
  assert.equal(api.affiliateCount, 6);
  assert.equal(api.affiliateSales, 3159543);
  assert.equal(api.affiliateOrders, 6);
  assert.equal(api.affiliateClicks, 3);
  assert.equal(api.affiliateCommission, 79036.73);
  assert.equal(api.contentViewers, null, '平台没给内容观众，就是 null 而不是 0');
  assert.equal(api.dataSource, 'PLATFORM_API');

  const exported = rows[1];
  assert.equal(exported.commission, null);
  assert.equal(exported.roi, null, '导出报表没有 ROI —— null，不是 0');
  assert.equal(exported.buyers, null);
  assert.equal(exported.contentViewers, 538, '导出报表有内容观众');
  assert.equal(exported.dataSource, 'SELLER_EXPORT');
});

test('接口：/shop-content 返回 affiliateDaily 与店铺的 affiliateConnected', () => {
  const route = router.match(/router\.get\('\/shop-content'[\s\S]*?\n  \}\);/)[0];
  assert.match(route, /queryRepository\.listAffiliateDaily\(\{[^}]*shopIds: allowed[^}]*limit: limitFor\(2000, 5000\)/);
  assert.ok(route.includes('affiliateDaily: withShop(affiliateDaily)'), '返回体里要有 affiliateDaily');
  assert.ok(route.includes('affiliateConnected: Boolean(row.marketingAuthorized)'), '店铺要带联盟应用是否已授权（MARKETING 角色）');
});

test('汇率：联盟营销的 GMV / 佣金 / 达人金额都挂折人民币，缺汇率不硬换', () => {
  const rateMap = buildRateMap([
    { currency: 'IDR', ratePerCny: 2200 },
    { currency: 'MYR', ratePerCny: 0.6 },
  ]);
  const payload = {
    affiliateDaily: [
      { gmv: 2200, commission: 220, affiliateSales: 1100, affiliateCommission: 110, currency: 'IDR' },
      { gmv: 600, commission: null, affiliateSales: null, affiliateCommission: null, currency: 'MYR' },
      { gmv: 100, commission: 10, affiliateSales: 50, affiliateCommission: 5, currency: 'THB' },
    ],
  };
  const out = attachShopContentCny(payload, rateMap);
  assert.equal(out.affiliateDaily[0].gmvCny, 1);
  assert.equal(out.affiliateDaily[0].commissionCny, 0.1);
  assert.equal(out.affiliateDaily[0].affiliateSalesCny, 0.5);
  assert.equal(out.affiliateDaily[0].affiliateCommissionCny, 0.05);
  assert.equal(out.affiliateDaily[1].gmvCny, 1000);
  assert.equal(out.affiliateDaily[1].commissionCny, null);
  assert.equal(out.affiliateDaily[2].gmvCny, null, '没配汇率的币种必须为 null');
  assert.deepEqual(out.fx.missingCurrencies, ['THB']);
});

test('index.html：三个页签 + 三块面板 + 联盟营销表格宿主', () => {
  for (const tab of ['video', 'live', 'affiliate']) {
    assert.ok(html.includes(`data-content-tab="${tab}"`), `缺少页签 ${tab}`);
    assert.ok(html.includes(`data-content-panel="${tab}"`), `缺少面板 ${tab}`);
  }
  assert.match(html, /data-content-tab="video"[^>]*>短视频<\/button>/);
  assert.match(html, /data-content-tab="live"[^>]*>直播<\/button>/);
  assert.match(html, /data-content-tab="affiliate"[^>]*>联盟营销<\/button>/);
  for (const id of ['contentAffiliateHead', 'contentAffiliateBody', 'contentAffiliateMeta']) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  assert.ok(html.includes('id="contentExportBtn"') && html.includes('id="contentRefreshBtn"'), '导出与刷新按钮还在');
  assert.equal(new Set(htmlIds).size, htmlIds.length, 'index.html 不能有重复 id');
});

test('页面：联盟营销字段全部呈现 + 页签切换导出', () => {
  for (const needle of [
    'data.affiliateDaily', 'row.gmv', 'row.gmvCny', 'row.commission', 'row.commissionCny',
    'row.roi', 'row.buyers', 'row.newBuyers', 'row.productClicks', 'row.contentCount',
    'row.contentViews', 'row.contentViewers', 'row.contentLikes', 'row.contentComments',
    'row.contentOrders', 'row.contentItemsSold', 'row.affiliateCount', 'row.affiliateSales',
    'row.affiliateSalesCny', 'row.affiliateOrders', 'row.affiliateClicks',
    'row.affiliateCommission', 'row.affiliateCommissionCny', 'row.dataSource',
    'switchTab', 'data-content-tab', 'data-content-panel', 'affiliateConnected',
  ]) {
    assert.ok(page.includes(needle), `shop-content-ui-v1.js 没用到 ${needle}`);
  }
  assert.ok(page.includes('window.ShopeeShopContent = { render, exportCsv, switchTab, openPartnerHistory, closePartnerHistory }'), '要导出 switchTab 与历史合作弹窗');
  const csvFn = page.match(/function exportCsv\(\) \{[\s\S]*?\n  \}\n/);
  assert.ok(csvFn[0].includes("lines.push('联盟营销日报')"), 'CSV 要含联盟营销日报');
});

test('样式：页签与联盟营销宽表都有规则', () => {
  for (const needle of ['.content-tabs{', '.content-tab.active{', '.content-toolbar{', '#view-content .content-table--wide{', '#view-content .content-src{']) {
    assert.ok(css.includes(needle), `styles.css 缺少 ${needle}`);
  }
});

test('英文界面：页签与联盟列名有翻译', () => {
  for (const entry of [
    "['短视频', 'Short Videos']", "['联盟营销', 'Affiliate Marketing']",
    "['来源', 'Source']", "['预估佣金', 'Est. commission']", "['达人佣金', 'Affiliate commission']",
    "['API 同步', 'API sync']",
  ]) {
    assert.ok(i18n.includes(entry), `i18n 词典缺少 ${entry}`);
  }
});

// ── vm：真实渲染与页签切换 ────────────────────────────────────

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

function vmSandbox({ FxUi } = {}) {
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
  let captured = null;
  class FakeBlob { constructor(parts, options) { this.parts = parts; this.options = options; } }
  const window = {
    FxUi,
    addEventListener() {},
    dispatchEvent() {},
  };
  const sandbox = {
    window, document, console,
    Blob: FakeBlob,
    URL: { createObjectURL(blob) { captured = blob; return 'blob:x'; }, revokeObjectURL() {} },
    Event: class { constructor(type) { this.type = type; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  return { window, document, nodes, buttons, panels, getCaptured: () => captured };
}

const FIXTURE = {
  shops: [
    {
      shopId: 1, displayName: 'ID Store', countryCode: 'ID', brandCode: 'RD', currency: 'IDR',
      videoConnected: true, livestreamConnected: true, affiliateConnected: true,
    },
    {
      shopId: 2, displayName: 'MY Store', countryCode: 'MY', brandCode: 'RD', currency: 'MYR',
      videoConnected: false, livestreamConnected: false, affiliateConnected: false,
    },
  ],
  fx: { missingCurrencies: [] },
  videos: [], videoDaily: [], sessions: [], shopLivestreamDaily: [],
  affiliateDaily: [
    {
      shopId: 1, eventDate: '2026-12-14', gmv: 3159543, gmvCny: 1436.16, orders: 6, units: 7,
      commission: 79036.73, commissionCny: 35.93, roi: 40, buyers: 6, newBuyers: 6,
      productClicks: 95, contentCount: 0, contentViews: 0, contentViewers: null,
      contentLikes: 0, contentComments: 0, contentOrders: 0, contentItemsSold: 0,
      affiliateCount: 6, affiliateSales: 3159543, affiliateSalesCny: 1436.16,
      affiliateOrders: 6, affiliateClicks: 3, affiliateCommission: 79036.73,
      affiliateCommissionCny: 35.93, dataSource: 'PLATFORM_API', currency: 'IDR',
    },
    {
      shopId: 1, eventDate: '2026-10-31', gmv: 521200, gmvCny: 236.91, orders: 4, units: 4,
      commission: null, commissionCny: null, roi: null, buyers: null, newBuyers: null,
      productClicks: 218, contentCount: null, contentViews: 2050, contentViewers: 538,
      contentLikes: null, contentComments: null, contentOrders: null, contentItemsSold: null,
      affiliateCount: null, affiliateSales: null, affiliateSalesCny: null,
      affiliateOrders: null, affiliateClicks: null, affiliateCommission: null,
      affiliateCommissionCny: null, dataSource: 'SELLER_EXPORT', currency: 'IDR',
    },
  ],
};

test('vm：页签三个，默认短视频；点「联盟营销」切到联盟页签并换数字卡与提示', () => {
  const { window, document, buttons, panels } = vmSandbox();
  window.ShopeeShopContent.render(FIXTURE);

  assert.equal(panels[0].classList.contains('hidden'), false, '默认显示短视频面板');
  assert.equal(panels[1].classList.contains('hidden'), true);
  assert.equal(panels[2].classList.contains('hidden'), true);
  assert.equal(buttons[0].classList.contains('active'), true);
  assert.equal(buttons[0].attrs['aria-selected'], 'true');

  buttons[2].handlers.click[0]();
  assert.equal(panels[2].classList.contains('hidden'), false, '点了联盟营销要显示联盟面板');
  assert.equal(panels[0].classList.contains('hidden'), true);
  assert.equal(buttons[2].classList.contains('active'), true);
  assert.equal(buttons[2].attrs['aria-selected'], 'true');
  assert.equal(buttons[0].attrs['aria-selected'], 'false');

  const summary = document.querySelector('#contentSummary').innerHTML;
  assert.match(summary, /联盟 GMV（折人民币）/);
  assert.match(summary, /¥1,673/, '1436.16 + 236.91 ≈ 1673.07');
  assert.match(summary, /预估佣金（折人民币）/);
  assert.match(summary, /46\.6×/, 'ROI = 1673.07 / 35.93 ≈ 46.6');
  assert.match(summary, /商品点击/);
  assert.match(document.querySelector('#contentNotice').innerHTML, /MY Store 尚未授权 Affiliate Marketing 应用/);
});

test('vm：联盟营销日报逐行渲染全部字段（含来源 / 折人民币 / 空值为破折号）', () => {
  const { window, document } = vmSandbox();
  window.ShopeeShopContent.render(FIXTURE);
  window.ShopeeShopContent.switchTab('affiliate');

  const head = document.querySelector('#contentAffiliateHead').innerHTML;
  for (const label of ['来源', '联盟 GMV', '预估佣金', 'ROI', '新买家', '商品点击', '内容观众', '达人人数', '达人销售额', '达人佣金']) {
    assert.ok(head.includes(label), `表头缺少「${label}」`);
  }
  const body = document.querySelector('#contentAffiliateBody').innerHTML;
  assert.match(body, /API 同步/);
  assert.match(body, /导出导入/);
  assert.match(body, /3,159,543 IDR/);
  assert.match(body, /79,037 IDR/);
  assert.match(body, /40×/);
  assert.match(body, /538/, '导出导入的行有内容观众');
  assert.match(body, />—</, '没有的字段显示破折号而不是 0');
  assert.match(document.querySelector('#contentAffiliateMeta').textContent, /共 2 条 · 数据截至 2026-12-14/);
});

test('vm：联盟金额走 FxUi.money（带 gmvCny / commissionCny），CSV 含联盟营销日报', () => {
  const calls = [];
  const FxUi = {
    mountSwitcher() {},
    money(amount, currency, cny) { calls.push([amount, currency, cny]); return `FX:${amount}:${currency}:${cny}`; },
  };
  const { window, document, getCaptured } = vmSandbox({ FxUi });
  window.ShopeeShopContent.render(FIXTURE);
  window.ShopeeShopContent.switchTab('affiliate');
  assert.ok(calls.some(call => call[0] === 3159543 && call[1] === 'IDR' && call[2] === 1436.16), 'GMV 要用折人民币值');
  assert.ok(calls.some(call => call[0] === 79036.73 && call[1] === 'IDR' && call[2] === 35.93), '佣金要用折人民币值');
  assert.ok(calls.some(call => call[0] === 3159543 && call[2] === 1436.16), '达人销售额也要换算');
  const body = document.querySelector('#contentAffiliateBody').innerHTML;
  assert.match(body, /FX:3159543:IDR:1436\.16/);
  assert.match(body, /FX:79036\.73:IDR:35\.93/);

  window.ShopeeShopContent.exportCsv();
  const csv = getCaptured().parts.join('');
  assert.ok(csv.includes('联盟营销日报'));
  assert.ok(csv.includes('API 同步'));
  assert.ok(csv.includes('导出导入'));
  assert.ok(csv.includes('3159543'));
  assert.ok(csv.includes('1436.16'));
});

test('vm：没有联盟数据时显示说明性空状态，数字卡是破折号', () => {
  const { window, document } = vmSandbox();
  window.ShopeeShopContent.render({ shops: [], fx: {}, videos: [], videoDaily: [], sessions: [], shopLivestreamDaily: [], affiliateDaily: [] });
  window.ShopeeShopContent.switchTab('affiliate');
  assert.match(document.querySelector('#contentAffiliateBody').innerHTML, /还没有联盟营销数据/);
  assert.match(document.querySelector('#contentSummary').innerHTML, /<strong class="kpi-value">—<\/strong>/);
});
