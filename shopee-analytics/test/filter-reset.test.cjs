'use strict';

/**
 * 筛选「重置」按钮。
 *
 * 凡是带筛选的区域，旁边都放一个「重置」：一次把这一块筛选恢复默认并重新取数。
 * 覆盖七处：
 *   1. 顶部筛选条（国家 / 品牌 / 店铺 / 日期）
 *   2. 广告诊断（广告类型 / 广告状态 / 商品链接搜索）
 *   3. 订单统计 · 按状态筛选
 *   4. 订单地区分布（地区 / 指标 / 搜索）
 *   5. 订单管理（状态页签 / 搜索）
 *   6. TikTok 订单（店铺 / 日期 / 状态 / 搜索）
 *   7. TikTok 商品（店铺 / 状态 / 搜索）
 *
 * 「退货退款」页签已删除，不再作为独立筛选区计数。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, 'web', name), 'utf8');
const html = read('index.html');
const app = read('app.js');
const css = read('styles.css');
const ordersUi = read('shop-orders-ui-v1.js');
const insightsUi = read('orders-insights-ui-v1.js');
const manageUi = read('orders-manage-ui-v1.js');
const i18n = read('i18n-v1.js');

const RESET_IDS = [
  'resetFiltersBtn',
  'adsFilterResetBtn',
  'ordersStatsResetBtn',
  'ordersRegionResetBtn',
  'ordersManageResetBtn',
  'tiktokOrdersResetBtn',
  'tiktokOrdersRegionResetBtn',
  'tiktokOrdersManageResetBtn',
  'tiktokProductsResetBtn',
];

test('index.html：各处筛选区各有一个「重置」按钮（ghost 次级样式）', () => {
  for (const id of RESET_IDS) {
    const tag = html.match(new RegExp(`<button id="${id}"[^>]*>`));
    assert.ok(tag, `index.html 缺少 #${id}`);
    assert.match(tag[0], /class="ghost[^"]*"/, `#${id} 必须用 ghost 次级样式，不抢主按钮`);
    assert.match(tag[0], /type="button"/, `#${id} 必须是普通按钮`);
  }
  const labels = html.match(/>重置<\/button>/g) || [];
  assert.equal(labels.length, RESET_IDS.length, '「重置」按钮的数量应与各处筛选区一一对应');
});

test('index.html：「读取数据」与「重置」包进 .filter-actions（日期控件改造后仍占同一格）', () => {
  assert.match(html, /<div class="filter-actions">\s*<button id="loadBtn" class="primary" type="button">读取数据<\/button>\s*<button id="resetFiltersBtn"/,
    '顶部筛选条的两个按钮要包在 .filter-actions 里');
  assert.ok(css.includes('.filter-actions{display:flex'), 'styles.css 必须定义 .filter-actions');
  assert.ok(css.includes('.filter-actions .ghost{height:36px}'), '顶部筛选条里的重置按钮与读取按钮同高');
  assert.ok(css.includes('@media(max-width:1250px){.multi-filter .filter-actions{grid-column:1/-1}}'),
    '窄屏时按钮组要整行');
});

test('顶部筛选条：重置清空国家 / 品牌 / 店铺，日期回到默认区间并重读当前视图', () => {
  assert.ok(app.includes("$('#resetFiltersBtn')?.addEventListener('click', resetGlobalFilters)"), '未绑定顶部重置按钮');
  const fn = app.match(/function resetGlobalFilters\(\) \{[\s\S]*?\n\}/);
  assert.ok(fn, '缺少 resetGlobalFilters');
  const body = fn[0];
  assert.match(body, /country\.value = ''/);
  assert.match(body, /brand\.value = ''/);
  assert.match(body, /initDates\(\)/, '日期要恢复为默认区间（昨天 ~ 前 7 天）');
  assert.match(body, /renderDimensionOptions\(\)/, '品牌选项跟着国家级联，重置要按「全部国家」重建品牌下拉');
  assert.match(body, /shopee-date-range-sync/, '要通知日期选择器刷新按钮文字');
  assert.match(body, /renderShopOptions\(\{ preserve: false \}\)/, '要按清空后的维度重建店铺下拉');
  assert.match(body, /shop\.value = ''/, 'Shopee 页签的店铺回到「全部店铺」');
  assert.match(body, /isTikTokView\(state\.view\)/, 'TikTok 页签的店铺装的是 TikTok 店铺，单独处理');
  assert.match(body, /resetTikTokShopToDefault\(\)/);
  assert.match(body, /loadCurrentView\(\)/, '重置后要重新取数，而不是只改下拉框');
});

test('广告诊断：重置为单品广告 + 状态全部 + 清空链接搜索', () => {
  assert.ok(app.includes("$('#adsFilterResetBtn')?.addEventListener('click', resetAdsFilters)"), '未绑定广告重置按钮');
  const fn = app.match(/function resetAdsFilters\(\) \{[\s\S]*?\n\}/);
  assert.ok(fn, '缺少 resetAdsFilters');
  const body = fn[0];
  assert.match(body, /dataset\.adStatusValue = 'all'/);
  assert.match(body, /button\.dataset\.adStatus === 'all'/);
  assert.match(body, /getElementById\('adLinkSearchInput'\)/, '搜索框是运行时注入的，用 getElementById 取');
  assert.match(body, /dispatchEvent\(new Event\('input'/, '用 input 事件触发 Product Card 的筛选逻辑，不重复实现');
  assert.match(body, /state\.adsType !== 'manual'\) switchAdsType\('manual'\)/);
});

test('广告类型切页时不能把订单页的粒度按钮（同样式 .ads-type-tab）一起摘掉 active', () => {
  assert.ok(app.includes("$$('.ads-type-tab[data-ads-type]').forEach(button =>\n    button.classList.toggle('active', button.dataset.adsType === type)"),
    'switchAdsType 必须只动带 data-ads-type 的页签');
  assert.ok(app.includes("$$('.ads-type-tab[data-ads-type]').forEach(button => button.classList.toggle('active', button.dataset.adsType === adsType))"),
    '恢复界面状态时同样只动广告类型页签');
});

test('订单统计 · 按状态：重置清掉状态筛选、回第 1 页并标出选中态', () => {
  assert.ok(ordersUi.includes("document.querySelector('#ordersStatsResetBtn')?.addEventListener('click', resetStatusFilter)"), '未绑定订单统计重置按钮');
  assert.match(ordersUi, /resetStatusFilter,\n\s*openOrderDetail/, 'ShopeeOrders 未导出 resetStatusFilter');
  assert.ok(css.includes('.orders-status-filter.active'), '选中状态要看得见');
});

test('订单地区分布：重置地区=国家、指标=订单量、清空搜索', () => {
  const fn = insightsUi.match(/\$\('#ordersRegionResetBtn'\)\?\.addEventListener\('click', \(\) => \{[\s\S]*?\n    \}\);/);
  assert.ok(fn, '缺少地区分布重置按钮的绑定');
  const body = fn[0];
  assert.match(body, /level\.value = 'country'/);
  assert.match(body, /metric\.value = 'orders'/);
  assert.match(body, /search\.value = ''/);
  assert.match(body, /renderRegions\(currentRegions\)/);
});

test('订单管理：重置状态回全部、清空搜索、回第 1 页', () => {
  assert.ok(manageUi.includes("$('#ordersManageResetBtn')?.addEventListener('click', resetFilters)"), '未绑定订单管理重置按钮');
  assert.match(manageUi, /resetFilters, statusText/, 'OrdersManage 未导出 resetFilters');
  const fn = manageUi.match(/function resetFilters\(\) \{[\s\S]*?\n  \}/);
  assert.ok(fn, '缺少 resetFilters');
  assert.match(fn[0], /state\.status = ''/);
  assert.match(fn[0], /state\.q = ''/);
  assert.match(fn[0], /search\.value = ''/);
  assert.match(fn[0], /return load\(\)/);
});

test('TikTok 订单 / 商品：重置按钮与各自默认值（近 30 天、状态全部、清空搜索、店铺回默认）', () => {
  assert.ok(app.includes("$('#tiktokOrdersResetBtn')?.addEventListener('click', resetTikTokOrdersFilters"), '未绑定 TikTok 订单重置按钮');
  assert.ok(app.includes("$('#tiktokProductsResetBtn')?.addEventListener('click', resetTikTokProductsFilters"), '未绑定 TikTok 商品重置按钮');
  const orders = app.match(/function resetTikTokOrdersFilters\(\) \{[\s\S]*?\n\}/);
  assert.ok(orders, '缺少 resetTikTokOrdersFilters');
  assert.match(orders[0], /resetTikTokShopToDefault\(\)/);
  assert.match(orders[0], /tiktokOrdersDefaultRange\(\)/, '日期回到该页默认区间（近 30 天）');
  assert.match(orders[0], /tiktokOrdersState\.status = ''/);
  assert.match(orders[0], /#tiktokOrdersSearch/);
  assert.match(orders[0], /tiktokOrdersState\.page = 1/);
  assert.match(orders[0], /refreshTikTokOrders\(\)/);
  const products = app.match(/function resetTikTokProductsFilters\(\) \{[\s\S]*?\n\}/);
  assert.ok(products, '缺少 resetTikTokProductsFilters');
  assert.match(products[0], /resetTikTokShopToDefault\(\)/);
  assert.match(products[0], /#tiktokProductsSearch/);
  assert.match(products[0], /#tiktokProductsStatusFilter/);
  assert.match(products[0], /loadTikTokProductCatalog\(\)/);
});

test('TikTok 店铺重置：改的是共用的 state.tiktokShopId，并同步所有页签的店铺下拉', () => {
  const fn = app.match(/function resetTikTokShopToDefault\(\) \{[\s\S]*?\n\}/);
  assert.ok(fn, '缺少 resetTikTokShopToDefault');
  assert.match(fn[0], /state\.tiktokShops \|\| \[\]/);
  assert.match(fn[0], /state\.tiktokShopId = first/);
  assert.match(fn[0], /TIKTOK_SHOP_PICKERS/);
  assert.match(fn[0], /renderShopOptions\(\{ preserve: false \}\)/);
});

test('英文界面也要有「Reset」', () => {
  assert.ok(i18n.includes("['重置', 'Reset']"), 'i18n 词典缺少「重置」的英文');
});

// ── vm：真实模块里的重置行为 ─────────────────────────────────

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
    innerHTML: '', textContent: '', value: '', className: '', disabled: false,
    classList: makeClassList(),
    handlers: listeners,
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    setAttribute() {},
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
}

function vmSandbox(script, filename, { onLoad = false } = {}) {
  const nodes = new Map();
  const requests = [];
  const makeDocument = () => ({
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll(selector) {
      return nodes.get(selector)?.querySelectorAll ? nodes.get(selector).querySelectorAll() : [];
    },
  });
  const document = makeDocument();
  const loadHandlers = [];
  const window = {
    addEventListener(type, fn) { if (type === 'load') loadHandlers.push(fn); },
    dispatchEvent() {},
  };
  const fetch = async (url) => {
    requests.push(String(url));
    return { ok: true, json: async () => ({ total: 0, page: 1, pageSize: 20, rows: [], statusCounts: [], byStatus: [], byDay: [], summary: {}, byCurrency: [] }) };
  };
  const sandbox = { window, document, fetch, URLSearchParams, console, Event: class { constructor(type) { this.type = type; } } };
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox, { filename });
  if (onLoad) loadHandlers.forEach(fn => fn());
  return { window, document, nodes, requests, sandbox };
}

test('vm：订单管理 resetFilters 清掉状态与搜索，请求里不再带 status / q 且回到第 1 页', async () => {
  const { window, document, nodes, requests } = vmSandbox(manageUi, 'orders-manage-ui-v1.js', { onLoad: true });
  const api = window.OrdersManage;
  assert.equal(typeof api.resetFilters, 'function', 'OrdersManage.resetFilters 未导出');

  // 点一个状态页签 + 输入搜索词，制造「已被筛选」的状态
  const tabButtons = [{ dataset: { manageStatus: '' }, classList: makeClassList(), setAttribute() {} }];
  nodes.get('#ordersManageStatusTabs').querySelectorAll = () => tabButtons;
  nodes.get('#ordersManageStatusTabs').handlers.click[0]({ target: { closest: () => ({ dataset: { manageStatus: 'COMPLETED' }, classList: makeClassList(), setAttribute() {} }) } });
  const search = document.querySelector('#ordersManageSearch');
  search.value = '键盘';
  nodes.get('#ordersManageQueryBtn').handlers.click[0]();
  const filtered = requests[requests.length - 1];
  assert.ok(filtered.includes('status=COMPLETED'), '点状态页签后请求应带 status');
  assert.ok(filtered.includes('q='), '搜索后请求应带 q');

  await api.resetFilters();
  const after = requests[requests.length - 1];
  assert.ok(!after.includes('status='), '重置后请求不应再带 status');
  assert.ok(!after.includes('q='), '重置后请求不应再带 q');
  assert.match(after, /page=1(?:&|$)/, '重置后回到第 1 页');
  assert.equal(search.value, '', '搜索框要清空');
  assert.equal(tabButtons[0].classList.contains('active'), true, '重置后状态页签应回到「全部」');
});

test('vm：订单统计 resetStatusFilter 清掉状态筛选并回到第 1 页', async () => {
  const { window, document, nodes, requests } = vmSandbox(ordersUi, 'shop-orders-ui-v1.js');
  const api = window.ShopeeOrders;
  assert.equal(typeof api.resetStatusFilter, 'function', 'ShopeeOrders.resetStatusFilter 未导出');

  const filterButtons = [
    Object.assign(makeNode(), { dataset: { status: 'COMPLETED' } }),
    Object.assign(makeNode(), { dataset: { status: 'CANCELLED' } }),
  ];
  const statusHost = document.querySelector('#ordersStatusTable');
  statusHost.querySelectorAll = () => filterButtons;
  nodes.set('#ordersStatusTable .orders-status-filter', { querySelectorAll: () => filterButtons });

  api.render({
    startDate: '2026-12-08', endDate: '2026-12-14',
    shops: [{ shopId: 1 }],
    summary: { orders: 2, paidOrders: 2, cancelledOrders: 0 },
    byCurrency: [],
    byStatus: [
      { status: 'COMPLETED', currency: 'IDR', orders: 1, amount: 100 },
      { status: 'CANCELLED', currency: 'IDR', orders: 1, amount: 50 },
    ],
    byDay: [],
    rows: [], total: 0, page: 1, pageSize: 50,
  });
  filterButtons[0].handlers.click[0]();
  const filtered = requests[requests.length - 1];
  assert.ok(filtered.includes('status=COMPLETED'), '点状态后明细请求应带该状态');
  assert.equal(filterButtons[0].classList.contains('active'), true, '选中的状态行要有选中态');

  await api.resetStatusFilter();
  const after = requests[requests.length - 1];
  assert.ok(!after.includes('status='), '重置后明细请求不应再带 status');
  assert.match(after, /page=1(?:&|$)/);
  assert.equal(filterButtons[0].classList.contains('active'), false, '重置后状态行不再高亮');
});

test('vm：订单地区分布重置按钮把地区 / 指标 / 搜索恢复默认', () => {
  const { document, nodes } = vmSandbox(insightsUi, 'orders-insights-ui-v1.js', { onLoad: true });
  const level = document.querySelector('#ordersRegionLevel');
  const metric = document.querySelector('#ordersRegionMetric');
  const search = document.querySelector('#ordersRegionSearch');
  level.value = 'province';
  metric.value = 'revenueOrders';
  search.value = 'jakarta';
  const resetBtn = document.querySelector('#ordersRegionResetBtn');
  assert.ok(resetBtn.handlers.click && resetBtn.handlers.click.length, '重置按钮未绑定');
  resetBtn.handlers.click[0]();
  assert.equal(level.value, 'country');
  assert.equal(metric.value, 'orders');
  assert.equal(search.value, '');
});
