'use strict';

/**
 * 视频与直播页：能拿到的字段都要摆出来。
 *
 * ★ 这次补上的东西分三层：
 *   接口层 —— 视频编号按字符串回（平台给的是 post_id 字符串）、
 *            每行带店铺币种、多回一份 Brand Portal 的店铺直播日报、
 *            成交额按汇率折算成 salesCny / confirmedSalesCny；
 *   页面层 —— 视频的状态 / 发布时间 / 编号，直播的开播 / 下播 / 销量，
 *            新增「视频按天」「店铺直播日报」两张表，数字卡补全；
 *   金额口径 —— 沿用订单页的「原币 / 人民币 / 双显示」。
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
const app = read('web/app.js');
const css = read('web/styles.css');
const fxUi = read('web/fx-ui-v1.js');
const i18n = read('web/i18n-v1.js');

const { attachShopContentCny, buildRateMap } = require('../src/exchange-rate-service');

test('查询：视频编号按字符串回（平台给的是 post_id 字符串，Number() 会变 NaN）', () => {
  assert.match(query, /videoId: row\.video_id == null \? null : String\(row\.video_id\)/,
    'listVideoPerformance 必须把 video_id 原样当字符串映射');
  assert.ok(!query.includes('videoId: Number(row.video_id)'), '不能再把字符串视频编号转成数字');
});

test('查询：新增店铺直播日报（Brand Portal 口径，shopee_shop_livestream_daily）', () => {
  assert.match(query, /async listShopLivestreamDaily\(\{[\s\S]*?\}\) \{[\s\S]*?FROM shopee_shop_livestream_daily[\s\S]*?ORDER BY event_date DESC, shop_id/);
  const fn = query.match(/async listShopLivestreamDaily\([\s\S]*?\n  \}\n/);
  assert.ok(fn, '缺少 listShopLivestreamDaily');
  for (const key of ['liveSessions', 'liveHours', 'liveViews', 'liveViewers', 'confirmedOrders', 'confirmedSales']) {
    assert.ok(fn[0].includes(`${key}:`), `listShopLivestreamDaily 应返回 ${key}`);
  }
});

test('接口：/shop-content 多回店铺直播日报、每行带币种，并挂上折人民币字段', () => {
  assert.match(router, /router\.get\('\/shop-content'[\s\S]*?listShopLivestreamDaily\(\{[^}]*shopIds: allowed[^}]*limit: limitFor\(1000, 3000\)/,
    '路由必须读店铺直播日报');
  const route = router.match(/router\.get\('\/shop-content'[\s\S]*?\n  \}\);/)[0];
  assert.ok(route.includes('shopLivestreamDaily: withShop(shopLivestreamDaily)'), '返回体里要有 shopLivestreamDaily');
  assert.ok(route.includes('currency: shop.currency || null'), '每行要带上店铺币种');
  assert.ok(route.includes('currency: row.currency || null'), '店铺清单也要带币种');
  assert.ok(route.includes('attachShopContentCny(payload, await rateMapForOrders())'), '金额要按汇率折算');
});

test('汇率：attachShopContentCny 给四张表的成交额挂折人民币，缺汇率的不拿别的币种顶', () => {
  const rateMap = buildRateMap([
    { currency: 'MYR', ratePerCny: 0.6 },
    { currency: 'IDR', ratePerCny: 2200 },
  ]);
  const payload = {
    videos: [{ sales: 100, currency: 'MYR' }, { sales: 50, currency: 'THB' }, { sales: null, currency: 'MYR' }],
    videoDaily: [{ sales: 200, currency: 'MYR' }],
    sessions: [{ sales: 2200, currency: 'IDR' }, { sales: 10, currency: 'CNY' }],
    shopLivestreamDaily: [{ confirmedSales: 4400, currency: 'IDR' }],
  };
  const out = attachShopContentCny(payload, rateMap);
  assert.equal(out.videos[0].salesCny, 100 / 0.6);
  assert.equal(out.videos[1].salesCny, null, '没配汇率的币种必须为 null');
  assert.equal(out.videos[2].salesCny, null, '没有金额就是 null');
  assert.equal(out.videoDaily[0].salesCny, 200 / 0.6);
  assert.equal(out.sessions[0].salesCny, 1);
  assert.equal(out.sessions[1].salesCny, 10, 'CNY 自身固定为 1');
  assert.equal(out.shopLivestreamDaily[0].confirmedSalesCny, 2);
  assert.deepEqual(out.fx.missingCurrencies, ['THB']);
  assert.ok(out.fx.rates.MYR > 0);
});

test('页面：四张表与金额口径切换器的宿主元素都在 index.html', () => {
  for (const id of [
    'contentSummary', 'contentNotice', 'contentFxSwitch', 'contentFxHint',
    'contentVideoHead', 'contentVideoBody', 'contentVideoMeta',
    'contentDailyHead', 'contentDailyBody', 'contentDailyMeta',
    'contentSessionHead', 'contentSessionBody', 'contentSessionMeta',
    'contentLiveHead', 'contentLiveBody', 'contentLiveMeta',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'index.html 不能有重复 id');
});

test('页面：字段都呈现出来（状态 / 发布时间 / 编号 / 开播下播 / 销量 / 新增粉丝 / 币种）', () => {
  for (const needle of [
    'row.status', 'row.publishedAt', 'row.videoId',
    'row.startedAt', 'row.endedAt', 'row.sessionId', 'row.unitsSold',
    'row.newFollowers', 'data.videoDaily', 'data.shopLivestreamDaily',
    'row.salesCny', 'row.confirmedSales', 'row.confirmedSalesCny',
    'fx.money(', 'rowCurrency(row)',
  ]) {
    assert.ok(page.includes(needle), `shop-content-ui-v1.js 没用到 ${needle}`);
  }
});

test('页面：导出 CSV 含四张表和折人民币列', () => {
  const csvFn = page.match(/function exportCsv\(\) \{[\s\S]*?\n  \}\n/);
  assert.ok(csvFn, '缺少 exportCsv');
  for (const title of ['视频表现', '视频按天', '直播场次', '店铺直播日报']) {
    assert.ok(csvFn[0].includes(`lines.push('${title}')`), `CSV 缺少「${title}」`);
  }
  assert.ok(csvFn[0].includes('折人民币'), 'CSV 要带折人民币列');
});

test('页面：金额口径切换器挂进 FxUi，并随口径变化重绘', () => {
  assert.match(fxUi, /\['#contentFxSwitch', '#contentFxHint'\]/, 'fx-ui-v1.js 的 SWITCHERS 要登记视频与直播页');
  assert.ok(page.includes("fx.mountSwitcher('#contentFxSwitch', '#contentFxHint')"));
  assert.ok(page.includes("window.addEventListener('fx:modechange'"));
});

test('应用：这一页跟随顶部「店铺」框（shop_id）', () => {
  const fn = app.match(/async function loadShopContent\([^)]*\) \{[\s\S]*?\n\}/);
  assert.ok(fn, '缺少 loadShopContent');
  assert.match(fn[0], /if \(filters\.shopId\) params\.set\('shop_id', filters\.shopId\)/);
});

test('样式：数字卡、表头分组、名称列两行与数字右对齐都有规则', () => {
  for (const needle of [
    '#view-content .content-kpi', '#view-content .content-table thead th.group-watch',
    '#view-content .content-title-cell', '#view-content .content-sub',
    '#view-content .content-table th.num', '#view-content .content-table td.num',
  ]) {
    assert.ok(css.includes(needle), `styles.css 缺少 ${needle}`);
  }
});

test('英文界面：视频与直播页的列名进了词典', () => {
  for (const entry of [
    "['视频表现', 'Video performance']", "['视频按天', 'Video daily']",
    "['店铺直播日报', 'Shop livestream daily']", "['有效观看', 'Effective views']",
    "['新增粉丝', 'New followers']", "['确认销售额', 'Confirmed sales']",
  ]) {
    assert.ok(i18n.includes(entry), `i18n 词典缺少 ${entry}`);
  }
});

// ── vm：真实渲染 ──────────────────────────────────────────────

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
    handlers: listeners,
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    setAttribute() {},
    click() {},
  };
}

function vmSandbox({ FxUi } = {}) {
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
  return { window, document, nodes, getCaptured: () => captured };
}

const FIXTURE = {
  shops: [{
    shopId: 1, displayName: 'MY Store', countryCode: 'MY', brandCode: 'RD',
    currency: 'MYR', videoConnected: true, livestreamConnected: false, affiliateConnected: false,
  }],
  fx: { missingCurrencies: [] },
  videos: [{
    shopId: 1, videoId: 'dcLWUUBoCgBtwadaAAAAAA==', title: 'Test video',
    status: 'NORMAL', publishedAt: '2026-12-01T12:00:00.000Z', eventDate: '2026-12-02',
    views: 100, effectiveViews: 80, viewers: 60, watchDurationSeconds: 3600,
    likes: 5, shares: 2, comments: 3, buyers: 1, addToCart: 4, orders: 2,
    sales: 1234, salesCny: 2056.67, currency: 'MYR',
  }],
  videoDaily: [{
    shopId: 1, eventDate: '2026-12-02', videos: 2, views: 300, effectiveViews: 200,
    viewers: 100, watchDurationSeconds: 7200, likes: 10, shares: 4, comments: 6,
    newFollowers: 7, buyers: 2, addToCart: 5, orders: 3, unitsSold: 4,
    sales: 2000, salesCny: 3333.33, currency: 'MYR',
  }],
  sessions: [{
    shopId: 1, sessionId: 7001, title: 'Live one', eventDate: '2026-12-03',
    startedAt: '2026-12-03T12:00:00.000Z', endedAt: '2026-12-03T14:00:00.000Z',
    views: 500, viewers: 300, peakViewers: 90, watchDurationSeconds: 1800,
    clicks: 20, addToCart: 10, orders: 5, unitsSold: 6, buyers: 5,
    sales: 888, salesCny: 1480, comments: 9, shares: 2, currency: 'MYR',
  }],
  shopLivestreamDaily: [{
    shopId: 1, eventDate: '2026-12-03', liveSessions: 1, liveHours: 2.5,
    liveViews: 500, liveViewers: 300, confirmedOrders: 5,
    confirmedSales: 888, confirmedSalesCny: 1480, currency: 'MYR',
  }],
};

test('vm：渲染四张表、数字卡与提示，空值显示破折号而不是 0', () => {
  const { window, document } = vmSandbox();
  window.ShopeeShopContent.render(FIXTURE);

  // 默认页签是「短视频」：数字卡只算视频那一块，不和直播混在一起
  const summary = document.querySelector('#contentSummary').innerHTML;
  assert.match(summary, /销售额（折人民币）/);
  assert.match(summary, /¥2,057/, '视频 2056.67 四舍五入为 2,057');

  const videoBody = document.querySelector('#contentVideoBody').innerHTML;
  assert.match(videoBody, /Test video/);
  assert.match(videoBody, /状态 NORMAL/, '视频状态要显示');
  assert.match(videoBody, /发布 2026-12-0\d \d{2}:\d{2}/, '发布时间要显示');
  assert.match(videoBody, /ID dcLWUUBoCgBtwadaAAAAA/, '视频编号按字符串显示（截断）');
  assert.match(videoBody, /1,234 MYR/, '金额带店铺币种');
  assert.match(videoBody, /1 小时 0 分/);

  const dailyBody = document.querySelector('#contentDailyBody').innerHTML;
  assert.match(dailyBody, /2,000 MYR/);
  assert.match(dailyBody, />7</, '新增粉丝要显示');

  const sessionBody = document.querySelector('#contentSessionBody').innerHTML;
  assert.match(sessionBody, /Live one/);
  assert.match(sessionBody, /场次 7001/);
  assert.match(sessionBody, /开播 2026-12-0\d \d{2}:\d{2}/);
  assert.match(sessionBody, /下播 2026-12-0\d \d{2}:\d{2}/);
  assert.match(sessionBody, /888 MYR/);
  assert.match(sessionBody, />6</, '直播销量要显示');

  const liveBody = document.querySelector('#contentLiveBody').innerHTML;
  assert.match(liveBody, /2\.5 小时/);
  assert.match(liveBody, /888 MYR/);

  assert.match(document.querySelector('#contentVideoMeta').textContent, /共 1 条 · 数据截至 2026-12-02/);
  assert.match(document.querySelector('#contentLiveMeta').textContent, /Brand Portal 口径/);
  // 提示跟着页签走：这家店视频已连（短视频页签无提示），直播与联盟未授权
  assert.equal(document.querySelector('#contentNotice').innerHTML, '', '视频已连时短视频页签没有未连接提示');
  window.ShopeeShopContent.switchTab('live');
  assert.match(document.querySelector('#contentNotice').innerHTML, /MY Store 尚未连接 Livestream/);
  assert.match(document.querySelector('#contentSummary').innerHTML, /直播场次/, '切到直播页签后数字卡换成直播的');
  window.ShopeeShopContent.switchTab('affiliate');
  assert.match(document.querySelector('#contentNotice').innerHTML, /Affiliate Marketing 应用/);
  window.ShopeeShopContent.switchTab('video');

  // 空数据时：破折号而不是 0，且有说明性空状态
  window.ShopeeShopContent.render({ shops: [], fx: {}, videos: [], videoDaily: [], sessions: [], shopLivestreamDaily: [] });
  const emptyVideo = document.querySelector('#contentVideoBody').innerHTML;
  assert.match(emptyVideo, /还没有视频读数/);
  assert.match(emptyVideo, /class="empty"/);
});

test('vm：金额沿用 FxUi.money 口径（原币 / 人民币 / 双显示由订单页同一套开关决定）', () => {
  const calls = [];
  const FxUi = {
    mountSwitcher(selector, hint) { calls.push(['mount', selector, hint]); },
    money(amount, currency, cny, opts) { calls.push(['money', amount, currency, cny, opts]); return `FX:${amount}:${currency}:${cny}`; },
  };
  const { window, document } = vmSandbox({ FxUi });
  window.ShopeeShopContent.render(FIXTURE);
  const videoBody = document.querySelector('#contentVideoBody').innerHTML;
  assert.match(videoBody, /FX:1234:MYR:2056\.67/);
  assert.ok(calls.some(call => call[0] === 'mount' && call[1] === '#contentFxSwitch'), '要挂载金额口径切换器');
});

test('vm：没有行时合计显示破折号，不是 0', () => {
  const { window, document } = vmSandbox();
  window.ShopeeShopContent.render({
    shops: [{ shopId: 1, displayName: 'A', currency: 'MYR', videoConnected: true, livestreamConnected: true }],
    fx: { missingCurrencies: [] }, videos: [], videoDaily: [], sessions: [], shopLivestreamDaily: [],
  });
  const summary = document.querySelector('#contentSummary').innerHTML;
  assert.match(summary, /<strong class="kpi-value">—<\/strong>/, '没有读数时该是破折号');
});

test('vm：导出 CSV 按页签分开，当前页签的表格与折人民币列都导出', () => {
  const { window, getCaptured } = vmSandbox();
  window.ShopeeShopContent.render(FIXTURE);
  window.ShopeeShopContent.exportCsv();
  const videoCsv = getCaptured().parts.join('');
  for (const title of ['视频表现', '视频按天']) {
    assert.ok(videoCsv.includes(title), `CSV 缺少「${title}」`);
  }
  assert.ok(videoCsv.includes('Test video'));
  assert.ok(videoCsv.includes('dcLWUUBoCgBtwadaAAAAAA=='));
  assert.ok(videoCsv.includes('2056.67'), 'CSV 要带折人民币列');
  assert.ok(!videoCsv.includes('店铺直播日报'), '短视频页签不再混入直播表');

  window.ShopeeShopContent.switchTab('live');
  window.ShopeeShopContent.exportCsv();
  const liveCsv = getCaptured().parts.join('');
  for (const title of ['直播场次', '店铺直播日报']) {
    assert.ok(liveCsv.includes(title), `CSV 缺少「${title}」`);
  }
  assert.ok(liveCsv.includes('Live one'));
});
