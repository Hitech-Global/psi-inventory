'use strict';

/**
 * 视频与直播页第二轮优化：
 *  - 后端：日期范围生效、每张表带真实总数、按日期倒序各店公平取数、只读启用店铺；
 *  - 前端：7 张表统一分页/排序/筛选、KPI 口径修正、按页签导出、外链协议白名单、
 *    页签键盘导航与记忆、错误提示覆盖全部表格。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const router = read('src/http-router.js');
const app = read('web/app.js');
const page = read('web/shop-content-ui-v1.js');
const html = read('web/index.html');
const { ShopeeQueryRepository } = require('../src/query-repository');

function captureQuery(rows = []) {
  const calls = [];
  const repo = new ShopeeQueryRepository({
    pool: {
      async query(sql, params) {
        calls.push({ sql: String(sql), params });
        return { rows };
      },
    },
  });
  return { repo, calls };
}

test('查询：日期范围动态拼接，不传时参数保持原样；总条数从 COUNT(*) OVER() 带出', async () => {
  const { repo, calls } = captureQuery([{ total_count: '123', shop_id: 1, event_date: '2026-12-05' }]);
  const rows = await repo.listVideoPerformance({
    shopIds: [1], limit: 10, startDate: '2026-12-01', endDate: '2026-12-05',
  });
  const call = calls[0];
  assert.match(call.sql, /COUNT\(\*\) OVER\(\) AS total_count/);
  assert.match(call.sql, /v\.event_date >= \$3::date/);
  assert.match(call.sql, /v\.event_date <= \$4::date/);
  assert.deepEqual(call.params, [[1], 10, '2026-12-01', '2026-12-05']);
  assert.match(call.sql, /ORDER BY v\.event_date DESC, v\.shop_id/, '先按日期倒序，各店一起取');
  assert.equal(rows.total, 123, '取到的是库里的真实总条数，不是截断后的行数');
  assert.ok(!Object.keys(rows[0]).includes('total'), 'total 不污染行对象的可枚举字段');

  const plain = captureQuery([{ shop_id: 1, event_date: '2026-12-05' }]);
  const plainRows = await plain.repo.listVideoPerformance({ shopIds: [1], limit: 10 });
  assert.deepEqual(plain.calls[0].params, [[1], 10], '不传日期时 SQL 参数与原来一致');
  assert.doesNotMatch(plain.calls[0].sql, /::date/);
  assert.equal(plainRows.total, 1, '没有 total_count 时按行数兜底');
});

test('查询：其余内容查询也都支持日期范围并按日期倒序', async () => {
  const { repo, calls } = captureQuery([]);
  const args = { shopIds: [1], limit: 5, startDate: '2026-12-01', endDate: '2026-12-02' };
  await repo.listVideoDaily(args);
  await repo.listLivestreamSessions(args);
  await repo.listShopLivestreamDaily(args);
  await repo.listAffiliateDaily(args);
  await repo.listAffiliateContent(args);
  await repo.listAffiliatePartners(args);
  assert.equal(calls.length, 6);
  for (const call of calls) {
    assert.match(call.sql, /event_date >= \$3::date/);
    assert.match(call.sql, /event_date <= \$4::date/);
    assert.deepEqual(call.params, [[1], 5, '2026-12-01', '2026-12-02']);
  }
  assert.match(calls[0].sql, /ORDER BY event_date DESC, shop_id/);
  assert.match(calls[2].sql, /ORDER BY event_date DESC, shop_id/);
  assert.match(calls[3].sql, /ORDER BY event_date DESC, shop_id/);
});

test('接口：/shop-content 只读启用店铺、接受日期范围、回传 totals 与 dateRange', () => {
  const route = router.match(/router\.get\('\/shop-content'[\s\S]*?\n  \}\);/)[0];
  assert.ok(route.includes('queryRepository.listShops({ activeOnly: true })'), '停用/删除的店不能再出现');
  assert.ok(route.includes("isoDate(req.query.start_date, 'start_date')"));
  assert.ok(route.includes("isoDate(req.query.end_date, 'end_date')"));
  for (const method of ['listVideoPerformance', 'listVideoDaily', 'listLivestreamSessions', 'listShopLivestreamDaily', 'listAffiliateDaily', 'listAffiliateContent', 'listAffiliatePartners']) {
    const match = route.match(new RegExp(`queryRepository\\.${method}\\(\\{[\\s\\S]*?\\}\\)`));
    assert.ok(match, `路由缺少 ${method} 调用`);
    assert.ok(match[0].includes('startDate') && match[0].includes('endDate'), `${method} 要收到日期范围`);
  }
  assert.ok(route.includes('totals: {'), '响应体带每张表的真实总条数');
  assert.ok(route.includes('dateRange: { startDate, endDate }'));
});

test('应用：loadShopContent 带上日期、连点只认最后一次、失败覆盖 7 张表', () => {
  const fn = app.match(/async function loadShopContent\(\) \{[\s\S]*?\n\}/)[0];
  assert.match(fn, /if \(filters\.startDate\) params\.set\('start_date', filters\.startDate\)/);
  assert.match(fn, /if \(filters\.endDate\) params\.set\('end_date', filters\.endDate\)/);
  assert.ok(fn.includes('shopContentRequestSeq'), '要有请求序号防止旧响应覆盖新数据');
  assert.ok(fn.includes("classList.add('is-loading')"), '刷新时要有加载态');
  const catchMatches = [...app.matchAll(/else if \(state\.view === 'content'\) \{[\s\S]*?\n    \}/g)].map(m => m[0]);
  const catchBlock = catchMatches.find(block => block.includes('读取失败')) || '';
  assert.ok(catchBlock, '找不到内容页的错误分支');
  for (const id of ['contentVideoBody', 'contentDailyBody', 'contentSessionBody', 'contentLiveBody', 'contentAffiliateBody', 'contentAffiliatePartnerBody', 'contentAffiliateContentBody']) {
    assert.ok(catchBlock.includes(id), `出错时 ${id} 也要报错`);
  }
});

test('页面：控件齐全（筛选/每张表分页/页签可访问性）', () => {
  for (const id of [
    'contentVideoSearch', 'contentVideoStatus', 'contentVideoConverted',
    'contentLiveSearch', 'contentLiveDate',
    'contentAffiliateSearch', 'contentAffiliateChannel', 'contentAffiliateSource',
    'contentSessionPageSize', 'contentLivePageSize', 'contentAffiliatePageSize',
    'contentAffiliatePartnerPageSize', 'contentAffiliateContentPageSize',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  assert.match(html, /<button[^>]*role="tab"[^>]*id="contentTabVideo"[^>]*aria-controls="contentPanelVideo"/);
  assert.match(html, /id="contentPanelLive"[^>]*role="tabpanel"[^>]*aria-labelledby="contentTabLive"/);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'index.html 不能有重复 id');
});

// ── vm 沙箱 ─────────────────────────────────────────────────────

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
    innerHTML: '', textContent: '', value: '', href: '', download: '', disabled: false,
    attrs: {}, classList: makeClassList(), handlers,
    addEventListener(type, fn) { (handlers[type] || (handlers[type] = [])).push(fn); },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return this.attrs[name] === undefined ? null : this.attrs[name]; },
    click() {},
    focus() {},
  };
}

function vmSandbox({ storedTab = null } = {}) {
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
  const store = new Map();
  if (storedTab) store.set('shopee-content-tab', storedTab);
  const localStorage = {
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { store.set(key, String(value)); },
  };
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
    addEventListener(type, fn) { if (type === 'click') clickHandlers.push(fn); },
  };
  let captured = null;
  class FakeBlob { constructor(parts, options) { this.parts = parts; this.options = options; } }
  const mounts = [];
  const pageSizeStub = {
    OPTIONS: [10, 20, 50],
    isAllowed(value) { return [10, 20, 50].includes(Number(value)); },
    mount(selector, current, onChange) { mounts.push({ selector, current, onChange }); },
  };
  const window = {
    FxUi: undefined, PageSize: pageSizeStub, localStorage,
    addEventListener(type, fn) { if (type === 'keydown') keyHandlers.push(fn); },
    dispatchEvent() {},
  };
  const sandbox = {
    window, document, console, Blob: FakeBlob,
    URL: { createObjectURL(blob) { captured = blob; return 'blob:x'; }, revokeObjectURL() {} },
    Event: class { constructor(type) { this.type = type; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  const clickSort = (table, key) => {
    const button = { getAttribute(name) { return name === 'data-content-sort' ? table : (name === 'data-sort-key' ? key : null); } };
    const event = { target: { closest: sel => (sel === '[data-content-sort]' ? button : null) }, preventDefault() {} };
    clickHandlers.forEach(fn => fn(event));
  };
  return { window, document, nodes, buttons, panels, mounts, store, clickSort, getCaptured: () => captured };
}

function fixture(overrides = {}) {
  return {
    shops: [
      { shopId: 1, displayName: 'ID Store', countryCode: 'ID', currency: 'IDR', videoConnected: true, livestreamConnected: true, affiliateConnected: true },
      { shopId: 2, displayName: 'MY Store', countryCode: 'MY', currency: 'MYR', videoConnected: true, livestreamConnected: true, affiliateConnected: true },
    ],
    fx: { missingCurrencies: [] },
    videos: [
      { shopId: 1, videoId: 'vid-a', title: 'Alpha video', status: 'NORMAL', eventDate: '2026-12-14', views: 100, completionRate: 0.2, watchDurationSeconds: 10, orders: 2, unitsSold: 2, sales: 1000, currency: 'IDR', salesCny: 10 },
      { shopId: 1, videoId: 'vid-a', title: 'Alpha video', status: 'NORMAL', eventDate: '2026-12-13', views: 300, completionRate: 0.4, watchDurationSeconds: 20, orders: 1, unitsSold: 1, sales: 500, currency: 'IDR', salesCny: 5 },
      { shopId: 2, videoId: 'vid-b', title: 'Beta video', status: 'BANNED', eventDate: '2026-12-12', views: 200, completionRate: 0.1, watchDurationSeconds: 5, orders: 0, unitsSold: 0, sales: 0, currency: 'MYR', salesCny: 0 },
    ],
    videoDaily: [
      { shopId: 1, eventDate: '2026-12-14', views: 100, newFollowers: 3, sales: 1000, currency: 'IDR', salesCny: 10 },
      { shopId: 2, eventDate: '2026-12-12', views: 200, newFollowers: 5, sales: 0, currency: 'MYR', salesCny: 0 },
    ],
    sessions: [
      { shopId: 1, sessionId: 11, title: 'Morning live', eventDate: '2026-12-14', views: 50, orders: 1, sales: 100, currency: 'IDR', salesCny: 1 },
      { shopId: 2, sessionId: 12, title: 'Night live', eventDate: '2026-12-13', views: 80, orders: 2, sales: 200, currency: 'MYR', salesCny: 2 },
    ],
    shopLivestreamDaily: [
      { shopId: 1, eventDate: '2026-12-14', liveSessions: 1, liveHours: 2, liveViews: 50, confirmedSales: 100, currency: 'IDR', confirmedSalesCny: 1, dataSource: 'PLATFORM_API' },
      { shopId: 2, eventDate: '2026-12-14', liveSessions: 1, liveHours: 1, liveViews: 80, confirmedSales: 200, currency: 'MYR', confirmedSalesCny: 2, dataSource: 'SELLER_EXPORT' },
      { shopId: 2, eventDate: '2026-12-13', liveSessions: 1, liveHours: 1, liveViews: 60, confirmedSales: 150, currency: 'MYR', confirmedSalesCny: 1.5, dataSource: 'PLATFORM_API' },
    ],
    affiliateDaily: [
      { shopId: 1, eventDate: '2026-12-14', gmv: 500, gmvCny: 5, commission: 50, commissionCny: 0.5, orders: 2, dataSource: 'PLATFORM_API', currency: 'IDR' },
      { shopId: 2, eventDate: '2026-12-13', gmv: 300, gmvCny: 3, commission: null, commissionCny: null, orders: 1, dataSource: 'SELLER_EXPORT', currency: 'MYR' },
    ],
    affiliatePartners: Array.from({ length: 25 }, (_, index) => ({
      shopId: 1, eventDate: '2026-12-14', affiliateId: `p-${index}`, affiliateName: index % 2 ? 'As\'ad' : 'Budi', affiliateUsername: `user${index}`,
      sales: 100 * (index + 1), salesCny: 1, orders: 1, itemsSold: 1, clicks: 2, commission: 10, commissionCny: 0.1, roi: 10, buyers: 1, newBuyers: 0, currency: 'IDR',
    })),
    affiliateContent: [
      { shopId: 1, eventDate: '2026-12-14', contentId: 'c1', channel: 'ShopeeVideo', title: 'Video content', views: 100, orders: 1, itemsSold: 1, sales: 10, currency: 'IDR', salesCny: 1 },
      { shopId: 2, eventDate: '2026-12-14', contentId: 'c2', channel: 'LiveStreaming', title: 'Live content', views: 200, orders: 0, itemsSold: 0, sales: 0, currency: 'MYR', salesCny: 0 },
      { shopId: 2, eventDate: '2026-12-14', contentId: 'c3', channel: 'SocialMedia', title: 'Social content', views: 50, orders: 0, itemsSold: 0, sales: 0, currency: 'MYR', salesCny: 0 },
    ],
    ...overrides,
  };
}

test('vm：7 张表都有分页，达人明细 25 行按 20/页翻页', () => {
  const { window, nodes, mounts } = vmSandbox();
  window.ShopeeShopContent.render(fixture());
  for (const selector of ['#contentVideoPageSize', '#contentDailyPageSize', '#contentSessionPageSize', '#contentLivePageSize', '#contentAffiliatePageSize', '#contentAffiliatePartnerPageSize', '#contentAffiliateContentPageSize']) {
    assert.ok(mounts.some(m => m.selector === selector), `缺少分页控件 ${selector}`);
  }
  window.ShopeeShopContent.switchTab('affiliate');
  const partnerBody = nodes.get('#contentAffiliatePartnerBody').innerHTML;
  assert.equal((partnerBody.match(/<tr>/g) || []).length, 20);
  assert.match(nodes.get('#contentAffiliatePartnerMeta').textContent, /共 25 条 · .*第 1 \/ 2 页/);
  nodes.get('#contentAffiliatePartnerNext').handlers.click[0]();
  assert.equal((nodes.get('#contentAffiliatePartnerBody').innerHTML.match(/<tr>/g) || []).length, 5);
  assert.equal(nodes.get('#contentAffiliatePartnerNext').disabled, true);
});

test('vm：搜索 / 状态 / 带货 / 日期 / 渠道 / 来源筛选生效，KPI 跟着筛', () => {
  const { window, nodes } = vmSandbox();
  window.ShopeeShopContent.render(fixture());
  // 视频搜索
  let input = nodes.get('#contentVideoSearch');
  input.value = 'alpha';
  input.handlers.input[0]();
  let body = nodes.get('#contentVideoBody').innerHTML;
  assert.match(body, /Alpha video/);
  assert.doesNotMatch(body, /Beta video/);
  assert.match(nodes.get('#contentVideoMeta').textContent, /共 2 条 .*筛选后 2 \/ 全部 3 条/);
  // 只有带货的
  let converted = nodes.get('#contentVideoConverted');
  converted.value = 'yes';
  converted.handlers.change[0]();
  assert.match(nodes.get('#contentVideoBody').innerHTML, /Alpha video/);
  // 状态筛选（选项由数据生成）
  input.value = '';
  input.handlers.input[0]();
  converted.value = '';
  converted.handlers.change[0]();
  const statusSelect = nodes.get('#contentVideoStatus');
  assert.match(statusSelect.innerHTML, /BANNED/);
  statusSelect.value = 'BANNED';
  statusSelect.handlers.change[0]();
  body = nodes.get('#contentVideoBody').innerHTML;
  assert.match(body, /Beta video/);
  assert.doesNotMatch(body, /Alpha video/);
  // 视频数按 videoId 去重：三条读数只有两个视频
  statusSelect.value = '';
  statusSelect.handlers.change[0]();
  const summary = nodes.get('#contentSummary').innerHTML;
  assert.match(summary, /<span class="kpi-label">视频数<\/span>\s*<strong class="kpi-value">2<\/strong>/);
  // 平均完播率按观看加权：(0.2*100 + 0.4*300 + 0.1*200) / 600 = 0.2667 → 26.7%
  assert.match(summary, /26\.7%/);

  // 直播日期筛选
  window.ShopeeShopContent.switchTab('live');
  const liveDate = nodes.get('#contentLiveDate');
  liveDate.value = '2026-12-14';
  liveDate.handlers.change[0]();
  assert.doesNotMatch(nodes.get('#contentSessionBody').innerHTML, /Night live/);
  assert.match(nodes.get('#contentSessionBody').innerHTML, /Morning live/);
  assert.match(nodes.get('#contentLiveBody').innerHTML, /2,000 MYR|200 MYR/);
  liveDate.value = '';
  liveDate.handlers.change[0]();

  // 联盟渠道 / 来源筛选
  window.ShopeeShopContent.switchTab('affiliate');
  const channel = nodes.get('#contentAffiliateChannel');
  channel.value = 'LiveStreaming';
  channel.handlers.change[0]();
  const contentBody = nodes.get('#contentAffiliateContentBody').innerHTML;
  assert.match(contentBody, /Live content/);
  assert.doesNotMatch(contentBody, /Video content|Social content/);
  channel.value = '';
  channel.handlers.change[0]();
  const source = nodes.get('#contentAffiliateSource');
  source.value = 'SELLER_EXPORT';
  source.handlers.change[0]();
  const affBody = nodes.get('#contentAffiliateBody').innerHTML;
  assert.match(affBody, /300 MYR/);
  assert.doesNotMatch(affBody, /500 IDR/);
});

test('vm：点击表头排序（降序 → 升序 → 恢复）并标出 aria-sort', () => {
  const { window, nodes, clickSort } = vmSandbox();
  window.ShopeeShopContent.render(fixture());
  clickSort('videos', 'views');
  let body = nodes.get('#contentVideoBody').innerHTML;
  assert.equal(nodes.get('#contentVideoHead').innerHTML.includes('aria-sort="descending"'), true);
  const firstDesc = body.split('<tr>')[1];
  assert.match(firstDesc, /Alpha video/, '第一次点击按观看从高到低（300 的排在 200 前）');
  clickSort('videos', 'views');
  body = nodes.get('#contentVideoBody').innerHTML;
  assert.equal(nodes.get('#contentVideoHead').innerHTML.includes('aria-sort="ascending"'), true);
  assert.ok(body.indexOf('Beta video') < body.lastIndexOf('Alpha video'), '第二次点击改升序（200 排在 300 前）');
  clickSort('videos', 'views');
  assert.equal(nodes.get('#contentVideoHead').innerHTML.includes('aria-sort'), false, '第三次点击恢复默认顺序');
});

test('vm：外链只放行 http/https，javascript: 链接不会进 href', () => {
  const { window, nodes } = vmSandbox();
  const data = fixture();
  data.videos = [{
    shopId: 1, videoId: 'x', title: 'Evil video', eventDate: '2026-12-14',
    coverImageUrl: 'javascript:alert(1)', videoUrl: 'javascript:alert(2)', views: 1,
  }];
  window.ShopeeShopContent.render(data);
  const body = nodes.get('#contentVideoBody').innerHTML;
  assert.ok(!body.includes('javascript:'), '危险协议必须被过滤');
  assert.match(body, /content-thumb--empty/, '没有合法封面时用占位块');
});

test('vm：服务端截断会明说，筛选无结果给出提示', () => {
  const { window, nodes } = vmSandbox();
  const data = fixture({ totals: { videos: 5000 } });
  window.ShopeeShopContent.render(data);
  assert.match(nodes.get('#contentVideoMeta').textContent, /库中共 5,000 条，仅载入最近 3 条/);
  assert.match(nodes.get('#contentNotice').innerHTML, /数据量超过单次载入上限，已截断/);
  const input = nodes.get('#contentVideoSearch');
  input.value = 'nothing-matches';
  input.handlers.input[0]();
  assert.match(nodes.get('#contentVideoBody').innerHTML, /没有符合筛选条件的记录/);
});


test('日期范围内无数据时说明数据落在别的日期，并可一键跳到覆盖区间', async () => {
  const { repo, calls } = captureQuery([{ tab: 'video', min_date: '2026-11-25', max_date: '2026-12-03', row_count: 14 }]);
  const coverage = await repo.getShopContentCoverage({ shopIds: [1] });
  assert.equal(coverage.video.rows, 14);
  assert.equal(coverage.video.minDate, '2026-11-25');
  assert.equal(coverage.video.maxDate, '2026-12-03');
  assert.equal(coverage.live.rows, 0, '没数据的页签也要有兜底结构');
  assert.match(calls[0].sql, /shopee_video_item/);

  const route = router.match(/router\.get\('\/shop-content'[\s\S]*?\n  \}\);/)[0];
  assert.match(route, /getShopContentCoverage\(\{ shopIds: allowed \}\)/);
  assert.match(route, /coverage,/);

  const { window, nodes } = vmSandbox();
  const data = fixture({
    videos: [], videoDaily: [],
    dateRange: { startDate: '2026-12-10', endDate: '2026-12-16' },
    coverage: { video: { minDate: '2026-11-25', maxDate: '2026-12-03', rows: 14 }, live: { rows: 0 }, affiliate: { rows: 0 } },
  });
  window.ShopeeShopContent.render(data);
  const notice = nodes.get('#contentNotice').innerHTML;
  assert.match(notice, /当前日期范围（2026-12-10 ~ 2026-12-16）内没有短视频数据/);
  assert.match(notice, /数据没有丢/);
  assert.match(notice, /2026-11-25 ~ 2026-12-03/);
  assert.match(notice, /data-content-coverage-action="view-all"/);
  assert.match(page, /function bindCoverageAction\(\)[\s\S]*shopee-date-range-changed/);
});

test('vm：页签键盘左右切换、状态记住并带 aria-selected', () => {
  const { window, nodes, buttons, store } = vmSandbox();
  window.ShopeeShopContent.render(fixture());
  let prevented = false;
  buttons[0].handlers.keydown[0]({ key: 'ArrowRight', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(buttons[1].attrs['aria-selected'], 'true');
  assert.equal(buttons[0].attrs['aria-selected'], 'false');
  assert.equal(store.get('shopee-content-tab'), 'live');
  assert.match(nodes.get('#contentSummary').innerHTML, /直播场次/);
  // 新会话读取上次页签
  const restored = vmSandbox({ storedTab: 'affiliate' });
  restored.window.ShopeeShopContent.render(fixture());
  assert.equal(restored.buttons[2].attrs['aria-selected'], 'true');
});

test('页签：脚本加载即绑定（接口失败/未返回也能切），选择器限定在视频与直播页内', () => {
  const { buttons, panels } = vmSandbox();
  // 还没调用 render()，点击页签就应生效 —— 否则 /shop-content 慢或失败时页签点不动。
  assert.equal(typeof buttons[0].handlers.click[0], 'function', '加载后就应挂上点击处理');
  buttons[1].handlers.click[0]();
  assert.equal(buttons[1].attrs['aria-selected'], 'true');
  assert.ok(!panels[1].classList.contains('hidden'), '直播面板切出来');
  assert.ok(panels[0].classList.contains('hidden'), '短视频面板收起');
  assert.match(page, /querySelectorAll\('#view-content \.content-tab\[data-content-tab\]'\)/);
  assert.match(page, /querySelectorAll\('#view-content \.content-tab-panel\[data-content-panel\]'\)/);
  assert.match(page, /bindPagers\(\);\s*\/\/[\s\S]*?bindTabs\(\);\s*\}\)\(\);/);
});

test('vm：按页签导出 CSV，文件名带页签名且只含当前页签的表', () => {
  const { window, getCaptured } = vmSandbox();
  window.ShopeeShopContent.render(fixture());
  window.ShopeeShopContent.exportCsv();
  let csv = getCaptured().parts.join('');
  assert.ok(csv.includes('视频表现') && csv.includes('视频按天'));
  assert.ok(!csv.includes('联盟营销日报'), '短视频页签不混入联盟表');
  assert.ok(csv.includes('Alpha video'));
  assert.ok(csv.includes('联盟 GMV 折人民币') === false);
  window.ShopeeShopContent.switchTab('affiliate');
  window.ShopeeShopContent.exportCsv();
  csv = getCaptured().parts.join('');
  assert.ok(csv.includes('联盟营销日报') && csv.includes('联盟营销内容明细'));
  assert.ok(csv.includes('联盟 GMV 折人民币'), '折人民币列名不再重复');
  assert.ok(!csv.includes('视频表现'));
});

test('样式：筛选条 / 粘性表头首列 / 排序按钮 / 刷新加载态都有规则', () => {
  const css = read('web/styles.css');
  for (const needle of [
    '#view-content .content-filters{', '#view-content .content-table thead th{',
    'position:sticky;top:0', '#view-content .content-sort{',
    "#contentRefreshBtn.is-loading", 'content-spin',
  ]) {
    assert.ok(css.includes(needle), `styles.css 缺少 ${needle}`);
  }
});
