'use strict';

/**
 * 联盟营销 · 达人头像 / 内容封面 / 达人历史合作记录 / 内容与达人关联。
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
const schema = read('schema-affiliate-media.sql');
const applySchema = read('scripts/apply-schema.cjs');
const affiliateRepo = read('src/affiliate-repository.js');

const { ShopeeQueryRepository } = require('../src/query-repository');

function captureQuery(rowsQueue = []) {
  const calls = [];
  let index = 0;
  const repo = new ShopeeQueryRepository({
    pool: {
      async query(sql, params) {
        calls.push({ sql: String(sql), params });
        const rows = rowsQueue[index] || [];
        index += 1;
        return { rows };
      },
    },
  });
  return { repo, calls };
}

test('查询：达人明细 / 内容明细都从字段或 raw_json 带出头像与封面', async () => {
  const { repo, calls } = captureQuery([[{
    total_count: '1', shop_id: '1', event_date: '2026-12-14', affiliate_id: '9',
    affiliate_name: 'Budi', affiliate_username: 'budi', avatar_url: 'https://img.example/a.png',
    sales: '100', orders: '2', items_sold: '2', clicks: '3', est_commission: '10', roi: '10',
    total_buyers: '2', new_buyers: '1',
  }], [{
    total_count: '1', shop_id: '1', event_date: '2026-12-14', content_id: 'c1', channel: 'ShopeeVideo',
    title: 'Clip', affiliate_name: 'Budi', affiliate_username: 'budi', cover_image_url: 'https://img.example/c.jpg',
    views: '10', likes: '1', comments: '0', sales: '50', orders: '1', items_sold: '1',
  }]]);
  const partners = await repo.listAffiliatePartners({ shopIds: [1], limit: 10 });
  assert.equal(partners[0].avatarUrl, 'https://img.example/a.png');
  assert.match(calls[0].sql, /COALESCE\(/);
  assert.match(calls[0].sql, /avatar_url/);
  assert.match(calls[0].sql, /raw_json->>'affiliate_avatar'/);

  const contents = await repo.listAffiliateContent({ shopIds: [1], limit: 10 });
  assert.equal(contents[0].coverImageUrl, 'https://img.example/c.jpg');
  assert.match(calls[1].sql, /cover_image_url/);
  assert.match(calls[1].sql, /raw_json->>'thumbnail'/);
});

test('查询：历史合作记录按店铺 + 达人查全部日期，内容按达人账号关联并合并跨天数据', async () => {
  const { repo, calls } = captureQuery([
    [
      { shop_id: '1', event_date: '2026-12-14', affiliate_id: '9', affiliate_name: 'Budi', affiliate_username: 'budi', avatar_url: 'https://img.example/a.png', sales: '100', orders: '2', items_sold: '3', clicks: '5', est_commission: '10', roi: '10', total_buyers: '2', new_buyers: '1' },
      { shop_id: '1', event_date: '2026-12-12', affiliate_id: '9', affiliate_name: 'Budi', affiliate_username: 'budi', avatar_url: null, sales: '40', orders: '1', items_sold: '1', clicks: '2', est_commission: '4', roi: '10', total_buyers: '1', new_buyers: '0' },
    ],
    [
      { content_id: 'c1', channel: 'ShopeeVideo', title: 'Clip', affiliate_name: 'Budi', affiliate_username: 'budi', post_time: '2026-12-01T00:00:00.000Z', cover_image_url: 'https://img.example/c.jpg', days: 3, first_date: '2026-12-12', last_date: '2026-12-14', views: '500', likes: '9', comments: '2', sales: '300', orders: '4', items_sold: '4' },
    ],
    [
      { channel: 'Facebook', orders: 1, commission: '4', first_date: '2026-12-12', last_date: '2026-12-12' },
    ],
    [
      {
        shop_id: '1', event_date: '2026-12-14', order_sn: 'SN-1', affiliate_id: '9',
        affiliate_name: 'Budi', affiliate_username: 'budi', channel: 'Facebook',
        order_type: 'NORMAL', order_status: 'COMPLETED', verified_status: 'VERIFIED', buyer_status: 'NEW',
        place_order_time: '2026-12-14T03:00:00.000Z', order_brand_commission: '4',
        linked_mcn: null, campaign_partner: null,
        items: [{ item_id: 1001, item_name: 'Mouse', qty: 2, price: '50', purchase_value: '100', refund_amount: '0', item_brand_commission: '4', item_brand_commission_to_affiliate: '4', item_brand_commission_to_mcn: '0', seller_service_fee: '0' }],
      },
    ],
  ]);
  const history = await repo.getAffiliatePartnerHistory({ shopId: 1, affiliateUsername: 'budi', affiliateId: '9' });
  assert.equal(calls.length, 4);
  assert.match(calls[0].sql, /FROM shopee_affiliate_partner_daily/);
  assert.doesNotMatch(calls[0].sql, /event_date >=/, '历史合作不带日期过滤');
  assert.match(calls[0].sql, /ORDER BY d\.event_date DESC/);
  assert.deepEqual(calls[0].params, [1, 'budi', '9', null, 400]);
  assert.match(calls[1].sql, /FROM shopee_affiliate_content_daily/);
  assert.match(calls[1].sql, /lower\(c\.affiliate_username\) = lower\(\$2\)/, '内容按达人账号关联');
  assert.match(calls[1].sql, /GROUP BY c\.content_id/);
  assert.match(calls[1].sql, /max\(c\.views\) AS views/, '播放 / 点赞是快照，取最新值');
  assert.match(calls[1].sql, /sum\(c\.sales\) AS sales/, '订单与销售额按天合计');

  assert.equal(history.partner.affiliateName, 'Budi');
  assert.equal(history.partner.affiliateUsername, 'budi');
  assert.equal(history.partner.avatarUrl, 'https://img.example/a.png');
  assert.equal(history.daily.length, 2);
  assert.equal(history.summary.sales, 140);
  assert.equal(history.summary.orders, 3);
  assert.equal(history.summary.itemsSold, 4);
  assert.equal(history.summary.clicks, 7);
  assert.equal(history.summary.commission, 14);
  assert.equal(history.summary.roi, 10);
  assert.equal(history.summary.activeDays, 2);
  assert.equal(history.summary.firstDate, '2026-12-12');
  assert.equal(history.summary.lastDate, '2026-12-14');
  assert.equal(history.summary.contentCount, 1);
  assert.equal(history.contents[0].coverImageUrl, 'https://img.example/c.jpg');
  assert.equal(history.contents[0].days, 3);
  assert.equal(history.contents[0].views, 500);
  assert.match(calls[2].sql, /FROM shopee_affiliate_conversion/);
  assert.deepEqual(history.conversions, [{ channel: 'Facebook', orders: 1, commission: 4, firstDate: '2026-12-12', lastDate: '2026-12-12' }]);
  assert.equal(history.summary.conversionOrderCount, 1);
  assert.match(calls[3].sql, /FROM shopee_affiliate_conversion/);
  assert.match(calls[3].sql, /ORDER BY place_order_time DESC/);
  assert.equal(history.orders.length, 1);
  assert.equal(history.orders[0].orderSn, 'SN-1');
  assert.equal(history.orders[0].purchaseValue, 100);
  assert.equal(history.orders[0].units, 2);
  assert.equal(history.orders[0].items[0].itemName, 'Mouse');
  assert.equal(history.orders[0].affiliateCommission, 4);
});

test('接口：/shop-content/affiliate-partner-history 校验店铺权限、只读启用店', () => {
  const route = router.match(/router\.get\('\/shop-content\/affiliate-partner-history'[\s\S]*?\n  \}\);/)[0];
  assert.ok(route.includes('queryRepository.listShops({ activeOnly: true })'));
  assert.match(route, /scopeError\('AFFILIATE_HISTORY_SHOP_REQUIRED'/);
  assert.match(route, /scopeError\('SHOP_NOT_FOUND'/);
  assert.match(route, /scopeError\('SHOP_FORBIDDEN'/);
  assert.match(route, /queryRepository\.getAffiliatePartnerHistory\(\{/);
  assert.ok(route.includes('currency: shop.currency || null'), '回传店铺币种给弹窗显示金额');
});

test('数据：schema 增列 + 同步写入头像/封面 URL，老数据能从 raw_json 回填', () => {
  assert.match(schema, /ALTER TABLE shopee_affiliate_partner_daily[\s\S]*ADD COLUMN IF NOT EXISTS avatar_url TEXT/);
  assert.match(schema, /ALTER TABLE shopee_affiliate_content_daily[\s\S]*ADD COLUMN IF NOT EXISTS cover_image_url TEXT/);
  assert.match(schema, /raw_json->>'avatar_url'/);
  assert.match(schema, /raw_json->>'cover_image_url'/);
  assert.ok(applySchema.includes("'schema-affiliate-media.sql'"));
  assert.match(affiliateRepo, /cover_image_url=COALESCE\(EXCLUDED\.cover_image_url, shopee_affiliate_content_daily\.cover_image_url\)/);
  assert.match(affiliateRepo, /avatar_url=COALESCE\(EXCLUDED\.avatar_url, shopee_affiliate_partner_daily\.avatar_url\)/);
  assert.match(affiliateRepo, /function firstUrl/);
});

test('页面：达人明细带头像与历史入口，内容明细带封面并把达人做成可点关联', () => {
  assert.ok(html.includes('id="affiliatePartnerHistoryModal"'));
  assert.ok(html.includes('id="affiliatePartnerHistoryClose"'));
  assert.ok(html.includes('data-affiliate-history-close'));
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'index.html 不能有重复 id');
  assert.match(page, /function avatarHtml\(/);
  assert.match(page, /function coverHtml\(/);
  assert.match(page, /data-affiliate-history/);
  assert.match(page, /affiliate-partner-button/);
  assert.match(page, /affiliate-inline-link/);
  assert.match(page, /content\/affiliate-partner-history/);
  assert.match(page, /function bindHistory\(/);
  assert.match(page, /openPartnerHistory, closePartnerHistory/);
  // 封面图片要盖住占位图标，加载失败时图片隐藏、露出占位
  assert.match(css, /affiliate-cover img\{[\s\S]*?z-index:1/);
  assert.match(css, /\.affiliate-cover img\.is-failed\{display:none\}/);
  for (const needle of ['.affiliate-avatar{', '.affiliate-cover{', '.affiliate-history-modal{', '.affiliate-partner-button{']) {
    assert.ok(css.includes(needle), `styles.css 缺少 ${needle}`);
  }
});

// ── vm 沙箱 ────────────────────────────────────────────────────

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
  const handlers = {};
  return {
    innerHTML: '', textContent: '', value: '', disabled: false,
    attrs: {}, classList: makeClassList(), handlers,
    addEventListener(type, fn) { (handlers[type] || (handlers[type] = [])).push(fn); },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return this.attrs[name] === undefined ? null : this.attrs[name]; },
    click() {},
  };
}

function vmSandbox({ fetchImpl = null } = {}) {
  const nodes = new Map();
  const clickHandlers = [];
  const keyHandlers = [];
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
  const localStorage = { getItem() { return null; }, setItem() {} };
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
    addEventListener(type, fn) {
      if (type === 'click') clickHandlers.push(fn);
      if (type === 'keydown') keyHandlers.push(fn);
    },
  };
  const pageSizeStub = {
    OPTIONS: [10, 20, 50],
    isAllowed(value) { return [10, 20, 50].includes(Number(value)); },
    mount() {},
  };
  const window = {
    FxUi: undefined, PageSize: pageSizeStub, localStorage,
    addEventListener(type, fn) { if (type === 'keydown') keyHandlers.push(fn); },
    dispatchEvent() {},
  };
  if (typeof fetchImpl === 'function') window.fetch = fetchImpl;
  const sandbox = {
    window, document, console,
    Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; } },
    URL: { createObjectURL() { return 'blob:x'; }, revokeObjectURL() {} },
    Event: class { constructor(type) { this.type = type; } },
    encodeURIComponent,
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  return { window, document, nodes, clickHandlers, keyHandlers };
}

function fixture(overrides = {}) {
  return {
    shops: [{ shopId: 1, displayName: 'ID Store', countryCode: 'ID', currency: 'IDR', affiliateConnected: true }],
    fx: { missingCurrencies: [] },
    videos: [], videoDaily: [], sessions: [], shopLivestreamDaily: [], affiliateDaily: [],
    affiliatePartners: [{
      shopId: 1, eventDate: '2026-12-14', affiliateId: '9', affiliateName: 'Budi Santoso',
      affiliateUsername: 'budi', sales: 100, salesCny: 1, orders: 1, itemsSold: 1, clicks: 2,
      commission: 10, commissionCny: 0.1, roi: 10, buyers: 1, newBuyers: 0, currency: 'IDR',
      avatarUrl: 'https://img.example/avatar.jpg',
    }, {
      shopId: 1, eventDate: '2026-12-14', affiliateId: '10', affiliateName: 'Siti',
      affiliateUsername: 'siti', sales: 50, salesCny: 0.5, orders: 1, itemsSold: 1, clicks: 1,
      commission: 5, commissionCny: 0.05, roi: 10, buyers: 1, newBuyers: 0, currency: 'IDR',
    }],
    affiliateContent: [{
      shopId: 1, eventDate: '2026-12-14', contentId: 'c1', channel: 'ShopeeVideo',
      title: 'Racun Shopee payday', affiliateName: 'Budi Santoso', affiliateUsername: 'budi',
      postTime: '2026-12-01T06:26:22.000Z', products: 1, views: 52294, likes: 32, comments: 1,
      orders: 1, itemsSold: 1, sales: 113050, salesCny: 51.4, currency: 'IDR',
      coverImageUrl: 'https://img.example/cover.jpg',
    }, {
      shopId: 1, eventDate: '2026-12-14', contentId: 'c2', channel: 'LiveStreaming',
      title: 'Live without cover', affiliateName: 'Siti', affiliateUsername: 'siti',
      products: 2, views: 100, likes: 1, comments: 0, orders: 0, itemsSold: 0, sales: 0, currency: 'IDR',
    }],
    ...overrides,
  };
}

test('vm：头像有 URL 显示图片，没 URL 用首字母色块；封面同理', () => {
  const { window, nodes } = vmSandbox();
  window.ShopeeShopContent.render(fixture());
  const partnerBody = nodes.get('#contentAffiliatePartnerBody').innerHTML;
  assert.match(partnerBody, /<img src="https:\/\/img\.example\/avatar\.jpg"/);
  assert.match(partnerBody, /affiliate-avatar-fallback" aria-hidden="true">BS</, 'Budi Santoso 的兜底首字母');
  assert.match(partnerBody, /affiliate-avatar-fallback" aria-hidden="true">SI</, 'Siti 没有头像 URL，用首字母色块');
  assert.match(partnerBody, /data-affiliate-history/);
  assert.match(partnerBody, /历史合作 ›/);
  assert.match(partnerBody, /@budi/);

  const contentBody = nodes.get('#contentAffiliateContentBody').innerHTML;
  assert.match(contentBody, /<img src="https:\/\/img\.example\/cover\.jpg"/);
  assert.match(contentBody, /affiliate-cover is-placeholder channel-LiveStreaming/);
  assert.match(contentBody, /暂无封面/);
  assert.match(contentBody, /系统会定期重试/);
  assert.match(contentBody, /class="affiliate-inline-link"[^>]*data-affiliate-username="budi"/, '内容明细的达人可点开历史');
});

test('vm：平台返回的裸 CDN 头像 ID 拼成完整图片地址后显示', () => {
  const { window, nodes } = vmSandbox();
  const data = fixture();
  data.affiliatePartners[0].avatarUrl = null;
  data.affiliatePartners[0].portraitUrl = 'id-11134233-822wt-mnjx8vlfzd36d8';
  window.ShopeeShopContent.render(data);
  const partnerBody = nodes.get('#contentAffiliatePartnerBody').innerHTML;
  assert.match(partnerBody, /<img src="https:\/\/cf\.shopee\.co\.id\/file\/id-11134233-822wt-mnjx8vlfzd36d8"/,
    '裸 CDN ID 应转成完整 URL 才能显示头像');
});

test('vm：达人档案删掉独立头像列，头像仍在达人列内显示（裸 ID 转完整 URL）', () => {
  const { window, nodes } = vmSandbox();
  const data = fixture();
  data.affiliateAffiliateProfiles = [{
    shopId: 1, affiliateId: '9', affiliateName: 'Budi', userName: 'budi',
    portraitUrl: 'id-11134233-822wt-mnjx8vlfzd36d8', source: '推荐达人',
  }];
  window.ShopeeShopContent.render(data);
  const profileBody = nodes.get('#contentAffiliateProfileBody').innerHTML;
  // 头像仍在「达人」列里以图片显示
  assert.match(profileBody, /https:\/\/cf\.shopee\.co\.id\/file\/id-11134233-822wt-mnjx8vlfzd36d8/);
  // 独立的「查看头像」链接列已删除
  assert.doesNotMatch(profileBody, /查看头像/);
  // 档案表头不再有「头像」列
  const profileHead = nodes.get('#contentAffiliateProfileHead').innerHTML;
  assert.doesNotMatch(profileHead, /头像/);
});

test('vm：头像 / 封面只放行 http(s)，javascript: 不会进 src', () => {
  const { window, nodes } = vmSandbox();
  const data = fixture();
  data.affiliatePartners[0].avatarUrl = 'javascript:alert(1)';
  data.affiliateContent[0].coverImageUrl = 'javascript:alert(2)';
  window.ShopeeShopContent.render(data);
  assert.ok(!nodes.get('#contentAffiliatePartnerBody').innerHTML.includes('javascript:'));
  assert.ok(!nodes.get('#contentAffiliateContentBody').innerHTML.includes('javascript:'));
  assert.match(nodes.get('#contentAffiliatePartnerBody').innerHTML, /affiliate-avatar is-fallback/);
  assert.match(nodes.get('#contentAffiliateContentBody').innerHTML, /affiliate-cover is-placeholder channel-ShopeeVideo/);
});

test('vm：点击达人打开历史合作弹窗 → 请求历史接口 → 渲染内容卡片与每日明细', async () => {
  const requests = [];
  const historyPayload = {
    shop: { shopId: 1, displayName: 'ID Store', currency: 'IDR' },
    currency: 'IDR',
    partner: { shopId: 1, affiliateId: '9', affiliateName: 'Budi Santoso', affiliateUsername: 'budi' },
    summary: {
      firstDate: '2026-12-12', lastDate: '2026-12-14', activeDays: 2,
      sales: 140, orders: 3, itemsSold: 4, clicks: 7, commission: 14, roi: 10, contentCount: 1,
    },
    contents: [{
      contentId: 'c1', channel: 'ShopeeVideo', title: 'Clip <b>x</b>', coverImageUrl: 'https://img.example/c.jpg',
      days: 3, firstDate: '2026-12-12', lastDate: '2026-12-14', views: 500, likes: 9, comments: 2,
      orders: 4, itemsSold: 4, sales: 300,
    }],
    daily: [
      { eventDate: '2026-12-14', sales: 100, orders: 2, itemsSold: 3, clicks: 5, commission: 10, roi: 10, buyers: 2, newBuyers: 1 },
      { eventDate: '2026-12-12', sales: 40, orders: 1, itemsSold: 1, clicks: 2, commission: 4, roi: 10, buyers: 1, newBuyers: 0 },
    ],
  };
  const { window, nodes } = vmSandbox({
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, status: 200, json: async () => historyPayload };
    },
  });
  window.ShopeeShopContent.render(fixture());
  const trigger = {
    getAttribute(name) {
      return {
        'data-shop-id': '1', 'data-affiliate-id': '9',
        'data-affiliate-username': 'budi', 'data-affiliate-name': 'Budi Santoso',
      }[name] || null;
    },
  };
  window.ShopeeShopContent.openPartnerHistory(trigger);
  await new Promise(r => setImmediate(r));

  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/api\/shopee-analytics\/shop-content\/affiliate-partner-history\?shop_id=1&affiliate_username=budi/);
  assert.equal(requests[0].options.credentials, 'same-origin');
  assert.ok(!nodes.get('#affiliatePartnerHistoryModal').classList.contains('hidden'));
  const body = nodes.get('#affiliatePartnerHistoryBody').innerHTML;
  assert.match(body, /合作销售额/);
  for (const label of ['买家（日累计）', '新买家（日累计）', '点击', '客单价', '件单价', '点击转化率', '日均销售额', '佣金率']) {
    assert.ok(body.includes(label), `历史合作缺少指标：${label}`);
  }
  assert.match(body, /合作内容（1 条）/);
  assert.ok(body.includes('Clip &lt;b&gt;x&lt;/b&gt;'), '标题要转义');
  assert.match(body, /每日明细（2 天）/);
  assert.match(body, /data-no-sort>日期<\/th>/, '弹窗表格不需要全局排序箭头');
  assert.match(body, /2026-12-14/);
  assert.match(body, /2026-12-12/);
  assert.match(body, /IDR/);

  window.ShopeeShopContent.closePartnerHistory();
  assert.ok(nodes.get('#affiliatePartnerHistoryModal').classList.contains('hidden'));
});

test('vm：历史接口失败时弹窗内给出错误，不显示旧数据', async () => {
  const { window, nodes } = vmSandbox({
    fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  });
  window.ShopeeShopContent.openPartnerHistory({
    getAttribute(name) {
      return { 'data-shop-id': '1', 'data-affiliate-username': 'budi' }[name] || null;
    },
  });
  await new Promise(r => setImmediate(r));
  assert.match(nodes.get('#affiliatePartnerHistoryBody').innerHTML, /读取失败：HTTP 500/);
});

test('vm：视频封面拿不到时显示「暂无封面」小字，有 URL 加载失败时图底下也有兜底说明', () => {
  const { window, nodes } = vmSandbox();
  const data = fixture();
  data.videos = [{
    shopId: 1, eventDate: '2026-12-14', videoId: 'v1', title: 'No cover', views: 10,
  }, {
    shopId: 1, eventDate: '2026-12-14', videoId: 'v2', title: 'With cover',
    coverImageUrl: 'https://img.example/c.jpg', views: 20,
  }];
  window.ShopeeShopContent.render(data);
  const videoBody = nodes.get('#contentVideoBody').innerHTML;
  // 没有封面的行：占位块里直接带小字说明（不再留空灰块）
  assert.match(videoBody, /content-thumb content-thumb--empty" title="[^"]*">暂无封面<\/span>/);
  // 有封面的行：图片在下层占位之上，onerror 后露出「暂无封面」
  assert.match(videoBody, /<img class="content-thumb" src="https:\/\/img\.example\/c\.jpg"[^>]*onerror="this\.classList\.add\('content-thumb--failed'\)"><\/a>/);
  assert.ok(videoBody.includes('暂无封面</span><img class="content-thumb"'), '图片前垫着「暂无封面」占位');
  // 样式：占位小字 + 图片盖在上层 + 失败后透明
  assert.match(css, /#view-content \.content-thumb--empty\{[\s\S]*?font-size:9px[\s\S]*?\}/);
  assert.match(css, /#view-content \.content-thumb-link img\.content-thumb\{position:relative;z-index:1\}/);
  assert.match(css, /#view-content \.content-thumb--failed\{visibility:hidden\}/);
});
