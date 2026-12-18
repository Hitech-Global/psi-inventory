'use strict';

/**
 * 回归测试：ERP 页的「绩效与违规事件」并入「店铺健康」页 —— 方案 A（页签 + 按店钻取）。
 *
 * 覆盖：
 *   1. 页面结构：健康页有「健康总览 / 绩效与违规事件」两个页签；事件面板挪进健康页；
 *      ERP 页只留跳转入口，不再有事件表。
 *   2. 行为：setHealthTabState / setHealthTab / openHealthEvents 在沙箱里真实执行；
 *      点击委托能识别页签与按店钻取按钮。
 *   3. 数据口径：事件表仍走 /erp-capability/details?section=events，上下文取自 /shop-health。
 *   4. 健康表每店给出「事件 N 条 →」入口。
 *   5. 三份仓库副本同步。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const copies = [
  { name: 'psi-inventory', root },
  { name: 'psi-inventory-system-audit', root: path.join(__dirname, '..', '..', '..', 'psi-inventory-system-audit', 'shopee-analytics') },
  { name: 'psi-inventory-tiktok-marketing', root: path.join(__dirname, '..', '..', '..', 'psi-inventory-tiktok-marketing', 'shopee-analytics') },
];
const readCopy = (copy, rel) => fs.readFileSync(path.join(copy.root, rel), 'utf8');

const html = readCopy(copies[0], 'web/index.html');
const app = readCopy(copies[0], 'web/app.js');
const healthUi = readCopy(copies[0], 'web/shop-health-ui-v1.js');
const css = readCopy(copies[0], 'web/styles.css');

test('健康页变成两个页签，事件面板挪进健康页', () => {
  const healthStart = html.indexOf('id="view-health"');
  const tiktokStart = html.indexOf('id="view-tiktok"', healthStart);
  assert.ok(healthStart > 0 && tiktokStart > healthStart);
  const healthView = html.slice(healthStart, tiktokStart);

  // 页签条与两个面板
  assert.match(healthView, /role="tablist"/);
  assert.ok(healthView.includes('data-health-tab="overview"'), '缺少「健康总览」页签');
  assert.ok(healthView.includes('data-health-tab="events"'), '缺少「绩效与违规事件」页签');
  assert.ok(healthView.includes('id="healthOverviewPane"'), '缺少总览面板');
  assert.ok(healthView.includes('id="healthEventsPane"'), '缺少事件面板');
  // 事件面板在健康页里，且控件齐全（含刷新与提示条）
  for (const id of ['erpEventsPanel', 'erpEventRows', 'erpEventFilter', 'erpEventSearch',
    'erpEventExportBtn', 'erpEventRefreshBtn', 'healthEventsNotice']) {
    assert.ok(healthView.includes(`id="${id}"`), `健康页缺少 #${id}`);
  }
  // 概览面板里仍是原来那块健康表
  assert.ok(healthView.includes('id="healthPanel"'), '健康总览面板缺失');
  assert.ok(healthView.includes('id="healthBody"'), '健康表缺失');
});

test('ERP 页不再有事件表，只留去健康页的跳转入口', () => {
  const erpStart = html.indexOf('id="view-erp"');
  const healthStart = html.indexOf('id="view-health"');
  assert.ok(erpStart > 0 && healthStart > erpStart);
  const erpView = html.slice(erpStart, healthStart);

  assert.ok(!erpView.includes('id="erpEventRows"'), 'ERP 页还留着事件表');
  assert.ok(!erpView.includes('id="erpEventFilter"'), 'ERP 页还留着事件筛选');
  assert.ok(erpView.includes('id="erpEventsMovedPanel"'), 'ERP 页缺少事件迁移说明');
  assert.match(erpView, /data-erp-target="health"[^>]*data-erp-health-tab="events"|data-erp-health-tab="events"[^>]*data-erp-target="health"/);
  // 退货 / 券 / 折扣三张表仍在 ERP 页
  for (const id of ['erpReturnRows', 'erpVoucherRows', 'erpDiscountRows']) {
    assert.ok(erpView.includes(`id="${id}"`), `ERP 页缺少 #${id}`);
  }
});

test('能力项跳转：事件类指向健康页事件页签并带类型', () => {
  assert.match(app, /penalty: \{ view: 'health', healthTab: 'events', eventKind: 'penalty_point' \}/);
  assert.match(app, /punishment: \{ view: 'health', healthTab: 'events', eventKind: 'punishment' \}/);
  assert.match(app, /'listings-with-issues': \{ view: 'health', healthTab: 'events', eventKind: 'listing_issue' \}/);
  assert.match(app, /'late-orders': \{ view: 'health', healthTab: 'events', eventKind: 'late_order' \}/);
  assert.match(app, /'metric-source': \{ view: 'health', healthTab: 'events', eventKind: 'metric_source' \}/);
  assert.match(app, /data-erp-health-tab="\$\{target\.healthTab\}"/);
  // ERP 页刷新时只读三张明细，不再拉事件
  assert.match(app, /const ERP_DETAIL_SECTIONS = \['returns', 'vouchers', 'discounts'\];/);
});

test('事件表在健康页的上下文来自 /shop-health，导出提示写到健康页', () => {
  assert.match(app, /lastHealthData = data;/);
  assert.match(app, /function healthEventShops\(\)/);
  assert.match(app, /function healthEventKinds\(\)/);
  assert.match(app, /function healthEventRange\(\)/);
  assert.match(app, /const ctx = erpShopContext\(healthEventShops\(\)\);/);
  assert.match(app, /const kinds = healthEventKinds\(\)\.slice\(\);/);
  assert.match(app, /erpRangeLabel\(healthEventRange\(\)\)/);
  assert.match(app, /section === 'events' \? healthEventShops\(\)/);
  assert.match(app, /const noticeHost = section === 'events' \? '#healthEventsNotice' : '#erpNotice';/);
  // 顶部筛选变化 / 进入健康页时，事件页签跟着重读
  assert.match(app, /if \(healthTab === 'events'\) await loadErpDetail\('events'\);/);
  // 点击委托同时挂在健康页上
  assert.match(app, /document\.querySelector\('#view-health'\)\?\.addEventListener\('click', erpViewClick\);/);
  // 排序表头按各自面板范围查找（事件表已不在 #view-erp 里）
  assert.match(app, /const scope = document\.querySelector\(`#\$\{ids\.panel\}`\) \|\| document;/);
});

test('健康表每店给出「事件 N 条 →」钻取入口', () => {
  assert.match(healthUi, /let shopEventCounts = new Map\(\);/);
  assert.match(healthUi, /shopEventCounts = new Map\(\);/);
  assert.match(healthUi, /data-health-events-shop="\$\{escapeHtml\(String\(row\.shopId\)\)\}"/);
  assert.match(healthUi, /事件 \$\{eventCount\} 条 →/);
  // 原有的「查看 N 项指标」按钮保留
  assert.ok(healthUi.includes('health-all-btn'));
  // 样式
  for (const cls of ['.health-tabs', '.health-tab.active', '.health-events-btn']) {
    assert.ok(css.includes(cls), `缺少样式 ${cls}`);
  }
});

test('页签与钻取行为（沙箱执行 app.js 里的真实函数）', async () => {
  const start = '// ── 店铺健康页的两个页签';
  const end = '/** 店铺上下文：名称、国家标签、币种、时区 —— 四张明细表共用。 */';
  const helperSource = app.slice(app.indexOf(start), app.indexOf(end));
  const clickStart = app.indexOf('function erpViewClick(event) {');
  const clickEnd = app.indexOf('\n/**\n * 载入 TikTok **已接入**的店铺列表', clickStart);
  const clickSource = app.slice(clickStart, clickEnd);
  assert.ok(helperSource.includes('function openHealthEvents') && clickSource.includes('data-health-tab'));

  const fakeClassList = () => {
    const set = new Set();
    return {
      add: c => set.add(c),
      remove: c => set.delete(c),
      toggle: (c, force) => {
        if (force === undefined) (set.has(c) ? set.delete(c) : set.add(c));
        else if (force) set.add(c);
        else set.delete(c);
      },
      contains: c => set.has(c),
    };
  };
  const fakeTab = tab => ({
    tab,
    classList: fakeClassList(),
    attrs: { 'data-health-tab': tab, 'aria-selected': tab === 'overview' ? 'true' : 'false' },
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    tabIndex: 0,
  });
  const tabs = [fakeTab('overview'), fakeTab('events')];
  const overviewPane = { classList: fakeClassList() };
  const eventsPane = { classList: fakeClassList() };
  eventsPane.classList.add('hidden');
  const shopSelect = { value: '' };
  const calls = [];

  const sandbox = {
    healthTab: 'overview',
    lastHealthData: null,
    lastErpData: null,
    erpFilterState: { event: 'all' },
    erpDetailState: {
      events: { page: 3, size: 20, q: '', sort: 'eventDate', order: 'desc', rows: [], total: 0, loading: false, error: null },
    },
    state: { view: 'health' },
    $$: selector => (selector.includes('data-health-tab') ? tabs : []),
    document: {
      querySelector(selector) {
        if (selector === '#healthOverviewPane') return overviewPane;
        if (selector === '#healthEventsPane') return eventsPane;
        if (selector === '#shopSelect') return shopSelect;
        return null;
      },
    },
    currentFilters: () => ({ country: '', brand: '', shopId: 9, startDate: '2026-12-11', endDate: '2026-12-17' }),
    loadCurrentView: () => calls.push(['loadCurrentView']),
    switchView: view => { sandbox.state.view = view; calls.push(['switchView', view]); },
    loadErpDetail: async section => { calls.push(['loadErpDetail', section]); },
    // 健康表「事件 N 条」现在走弹窗，不切页签 —— 这里只记下调用。
    openHealthEventsModal: shopId => calls.push(['openEventModal', shopId]),
    erpScrollToPanel: panel => calls.push(['scroll', panel]),
    erpClearNotice: host => calls.push(['clearNotice', host]),
    erpShowNotice: (msg, tone, host) => calls.push(['notice', tone, host]),
    escapeHtml: value => String(value),
    console,
  };

  vm.runInNewContext(
    `${helperSource}\n${clickSource}\nthis.__api = { setHealthTabState, setHealthTab, openHealthEvents, healthEventShops, healthEventKinds, healthEventRange, erpViewClick };`,
    sandbox,
  );
  const api = sandbox.__api;

  // 1) DOM 状态：切到事件页签 → 面板显隐 + aria
  api.setHealthTabState('events');
  assert.equal(sandbox.healthTab, 'events');
  assert.equal(overviewPane.classList.contains('hidden'), true);
  assert.equal(eventsPane.classList.contains('hidden'), false);
  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')), ['false', 'true']);
  assert.deepEqual(tabs.map(tab => tab.tabIndex), [-1, 0]);

  // 2) 点页签：没有健康数据时先重读当前页
  api.setHealthTabState('overview');
  sandbox.lastHealthData = null;
  api.setHealthTab('events');
  assert.deepEqual(calls.shift(), ['loadCurrentView']);

  // 3) 已有健康数据：切到事件页签 → 从第一页读事件
  sandbox.lastHealthData = { rows: [{ shopId: 9, displayName: 'Shop 9', countryCode: 'ID' }], detailSummary: [] };
  api.setHealthTabState('overview');
  sandbox.erpDetailState.events.page = 4;
  api.setHealthTab('events');
  assert.equal(sandbox.erpDetailState.events.page, 0);
  assert.deepEqual(calls.shift(), ['loadErpDetail', 'events']);

  // 4) 从 ERP 能力项跳：带类型，并切到健康页
  sandbox.state.view = 'erp';
  calls.length = 0;
  api.openHealthEvents({ kind: 'penalty_point' });
  assert.equal(sandbox.erpFilterState.event, 'penalty_point');
  assert.equal(sandbox.healthTab, 'events');
  assert.deepEqual(calls.shift(), ['switchView', 'health']);

  // 5) 从健康表某店钻取：顶部店铺筛选切到该店，类型重置为全部
  sandbox.state.view = 'health';
  calls.length = 0;
  sandbox.lastHealthData = { rows: [], detailSummary: [] };
  api.openHealthEvents({ kind: null, shopId: '123' });
  assert.equal(shopSelect.value, '123');
  assert.equal(sandbox.erpFilterState.event, 'all');
  assert.deepEqual(calls.shift(), ['loadCurrentView']);

  // 6) 上下文取值：优先 /shop-health，其次 ERP 概览
  const plain = value => JSON.parse(JSON.stringify(value)); // vm 里的对象原型不同，按值比
  sandbox.lastHealthData = { rows: [{ shopId: 1 }], detailSummary: [{ kind: 'late_order', count: 2 }] };
  assert.deepEqual(plain(api.healthEventShops()), [{ shopId: 1 }]);
  assert.deepEqual(plain(api.healthEventKinds()), [{ kind: 'late_order', count: 2 }]);
  assert.deepEqual(plain(api.healthEventRange()), { startDate: '2026-12-11', endDate: '2026-12-17', shopId: 9 });
  sandbox.lastHealthData = null;
  sandbox.lastErpData = { shops: [{ shopId: 2 }], eventKinds: [{ kind: 'penalty_point', count: 5 }] };
  assert.deepEqual(plain(api.healthEventShops()), [{ shopId: 2 }]);
  assert.deepEqual(plain(api.healthEventKinds()), [{ kind: 'penalty_point', count: 5 }]);

  // 7) 点击委托：页签按钮 → setHealthTab；钻取按钮 → 打开事件弹窗（不切页签、不改顶部筛选）
  sandbox.state.view = 'health';
  sandbox.lastHealthData = { rows: [], detailSummary: [] };
  shopSelect.value = '';
  calls.length = 0;
  const tabClickTarget = { closest: selector => (selector === '[data-health-tab]' ? { getAttribute: () => 'overview' } : null) };
  api.erpViewClick({ target: tabClickTarget });
  assert.equal(sandbox.healthTab, 'overview');

  const drillTarget = { closest: selector => (selector === '[data-health-events-shop]' ? { getAttribute: () => '77' } : null) };
  api.erpViewClick({ target: drillTarget });
  assert.equal(shopSelect.value, '', '弹窗不应改动顶部店铺筛选');
  assert.equal(sandbox.healthTab, 'overview', '点「事件 N 条」不应切到事件页签');
  assert.deepEqual(calls.shift(), ['openEventModal', '77'], '应打开这家店的事件弹窗');
});

test('三份仓库副本同步：页签结构与事件面板位置一致', () => {
  for (const copy of copies) {
    const copyHtml = readCopy(copy, 'web/index.html');
    const healthStart = copyHtml.indexOf('id="view-health"');
    const tiktokStart = copyHtml.indexOf('id="view-tiktok"', healthStart);
    assert.ok(healthStart > 0 && tiktokStart > healthStart, `${copy.name}: 健康页缺失`);
    const healthView = copyHtml.slice(healthStart, tiktokStart);
    const erpView = copyHtml.slice(copyHtml.indexOf('id="view-erp"'), healthStart);
    assert.ok(healthView.includes('data-health-tab="events"'), `${copy.name}: 健康页缺少事件页签`);
    assert.ok(healthView.includes('id="erpEventsPanel"'), `${copy.name}: 事件面板不在健康页`);
    assert.ok(!erpView.includes('id="erpEventRows"'), `${copy.name}: ERP 页还留着事件表`);
    assert.ok(erpView.includes('id="erpEventsMovedPanel"'), `${copy.name}: ERP 页缺少迁移入口`);
    const copyApp = readCopy(copy, 'web/app.js');
    assert.ok(copyApp.includes('function openHealthEvents'), `${copy.name}: 缺少 openHealthEvents`);
    assert.ok(copyApp.includes("document.querySelector('#view-health')?.addEventListener('click', erpViewClick)"), `${copy.name}: 健康页未挂点击委托`);
    assert.ok(copyApp.includes('lastHealthData = data;'), `${copy.name}: 未记录健康页数据`);
    const copyUi = readCopy(copy, 'web/shop-health-ui-v1.js');
    assert.ok(copyUi.includes('data-health-events-shop'), `${copy.name}: 健康表缺少按店钻取按钮`);
    assert.ok(readCopy(copy, 'web/styles.css').includes('.health-tabs'), `${copy.name}: 缺少页签样式`);
  }
});
