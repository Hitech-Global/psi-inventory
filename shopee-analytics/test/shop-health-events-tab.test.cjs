'use strict';

/**
 * 回归测试：绩效与违规事件统一收敛到「店铺健康」页的弹窗（单入口）。
 *
 * 覆盖：
 *   1. 页面结构：健康页不再有「绩效与违规事件」页签与独立事件面板，
 *      由健康总览「查看全部事件」与各店「事件 N 条 →」共用弹窗；
 *   2. 行为：点击委托与 openHealthEvents 在沙箱里真实执行；
 *   3. 弹窗能力：全部店铺 / 单店、类型预筛、排序、搜索、分页、CSV 导出；
 *   4. 数据口径：事件仍走 /erp-capability/details?section=events，上下文取自 /shop-health；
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

function healthViewHtml(source = html) {
  const start = source.indexOf('id="view-health"');
  const end = source.indexOf('id="view-tiktok"', start);
  assert.ok(start > 0 && end > start, '健康页缺失');
  return source.slice(start, end);
}

test('健康页只有健康总览，事件页签与独立面板已删除', () => {
  const healthView = healthViewHtml();
  assert.ok(healthView.includes('id="healthPanel"'), '健康总览面板缺失');
  assert.ok(healthView.includes('id="healthBody"'), '健康表缺失');
  assert.ok(healthView.includes('data-health-events-all="1"'), '缺少「查看全部事件」入口');
  assert.ok(!healthView.includes('data-health-tab'), '还留着健康页页签');
  assert.ok(!healthView.includes('id="healthEventsPane"'), '还留着事件页签面板');
  assert.ok(!healthView.includes('id="erpEventsPanel"'), '还留着独立事件表');
  assert.ok(!healthView.includes('id="erpEventRows"'), '还留着独立事件行');
});

test('事件弹窗：控件齐全、支持店铺列与排序，且独立于视图层', () => {
  const modalStart = html.indexOf('id="healthEventsModal"');
  assert.ok(modalStart > 0, '缺少事件弹窗');
  for (const id of ['healthEventsModalTitle', 'healthEventsModalSource', 'healthEventsModalSearch',
    'healthEventsModalFilter', 'healthEventsModalExportBtn', 'healthEventsModalNotice',
    'healthEventsModalRows', 'healthEventsModalPagerInfo', 'healthEventsModalPageSize',
    'healthEventsModalPrev', 'healthEventsModalNext', 'closeHealthEventsModalBtn',
    'healthEventsModalShopHead']) {
    assert.ok(html.includes(`id="${id}"`), `弹窗缺少 #${id}`);
  }
  const healthStart = html.indexOf('id="view-health"');
  const healthEnd = html.indexOf('id="view-tiktok"', healthStart);
  assert.equal(html.slice(healthStart, healthEnd).includes('id="healthEventsModal"'), false, '弹窗应在视图之外独立成层');
  for (const key of ['shopId', 'eventDate', 'kind']) {
    assert.ok(html.includes(`data-health-modal-sort="${key}"`), `弹窗缺少 ${key} 排序表头`);
  }
  assert.ok(css.includes('.health-events-modal'), '缺少弹窗样式');
  assert.match(css, /\.health-events-modal-table \.erp-cell-stack>small\{white-space:normal/, '原因列长文本需换行，避免溢出盖住订单号');
});

test('ERP 页不再有事件表或事件迁移说明板块', () => {
  const erpStart = html.indexOf('id="view-erp"');
  const healthStart = html.indexOf('id="view-health"');
  assert.ok(erpStart > 0 && healthStart > erpStart);
  const erpView = html.slice(erpStart, healthStart);

  assert.ok(!erpView.includes('id="erpEventRows"'), 'ERP 页还留着事件表');
  assert.ok(!erpView.includes('id="erpEventFilter"'), 'ERP 页还留着事件筛选');
  assert.ok(!erpView.includes('id="erpEventsMovedPanel"'), 'ERP 页不应留着事件迁移说明板块');
  assert.ok(!erpView.includes('data-erp-open-events="1"'), 'ERP 页不应留着打开事件弹窗的按钮');
  for (const id of ['erpVoucherRows', 'erpDiscountRows']) {
    assert.ok(erpView.includes(`id="${id}"`), `ERP 页缺少 #${id}`);
  }
});

test('能力项跳转：事件类统一打开弹窗并带类型预筛', () => {
  for (const [key, kind] of [
    ['penalty', 'penalty_point'], ['punishment', 'punishment'],
    ["'listings-with-issues'", 'listing_issue'], ["'late-orders'", 'late_order'],
    ["'metric-source'", 'metric_source'],
  ]) {
    assert.ok(app.includes(`${key}: { view: 'health', openEvents: true, eventKind: '${kind}' }`), `能力项 ${key} 未指向弹窗`);
  }
  assert.match(app, /data-erp-open-events="1"/);
  assert.ok(!app.includes('data-erp-health-tab'), '还留着页签跳转属性');
  assert.ok(!app.includes('setHealthTabState'), '还留着页签状态机');
  assert.ok(!app.includes('let healthTab'), '还留着页签状态变量');
  assert.match(app, /const ERP_DETAIL_SECTIONS = \['vouchers', 'discounts'\];/);
});

test('事件上下文仍来自 /shop-health，导出与排序走弹窗', () => {
  assert.match(app, /lastHealthData = data;/);
  assert.match(app, /function healthEventShops\(\)/);
  assert.match(app, /function healthEventKinds\(\)/);
  assert.match(app, /function healthEventRange\(\)/);
  assert.match(app, /const ctx = erpShopContext\(healthEventShops\(\)\);/);
  assert.match(app, /function erpSyncHealthModalSortHeaders\(\)/);
  assert.match(app, /data-health-modal-sort\]/);
  assert.match(app, /document\.querySelector\('#view-health'\)\?\.addEventListener\('click', erpViewClick\);/);
});

test('健康表每店给出「事件 N 条 →」钻取入口', () => {
  assert.match(healthUi, /let shopEventCounts = new Map\(\);/);
  assert.match(healthUi, /shopEventCounts = new Map\(\);/);
  assert.match(healthUi, /data-health-events-shop="\$\{escapeHtml\(String\(row\.shopId\)\)\}"/);
  assert.match(healthUi, /事件 \$\{eventCount\} 条 →/);
  assert.ok(healthUi.includes('health-all-btn'));
  for (const cls of ['.health-events-btn', '.health-events-modal']) {
    assert.ok(css.includes(cls), `缺少样式 ${cls}`);
  }
});

function fakeClassList() {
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
}

test('点击委托：全部事件 / 单店钻取 / ERP 能力项全部走弹窗', () => {
  const helperStart = app.indexOf('function openHealthEvents(');
  const helperEnd = app.indexOf('/** 事件表的店铺上下文', helperStart);
  const clickStart = app.indexOf('function erpViewClick(event) {');
  const clickEnd = app.indexOf('\n/**\n * 载入 TikTok **已接入**的店铺列表', clickStart);
  assert.ok(helperStart > 0 && helperEnd > helperStart && clickStart > 0 && clickEnd > clickStart);

  const calls = [];
  const sandbox = {
    state: { view: 'erp' },
    lastHealthData: null,
    erpFilterState: { event: 'all' },
    erpDetailState: { events: { page: 0, size: 20, q: '', sort: 'eventDate', order: 'desc', rows: [], total: 0, loading: false, error: null } },
    $$: () => [],
    document: { querySelector: () => null },
    switchView: view => { sandbox.state.view = view; calls.push(['switchView', view]); },
    openHealthEventsModal: (shopId, opts) => calls.push(['openModal', shopId, opts]),
    syncErpEventReasonToggles: () => {},
    erpScrollToPanel: panel => calls.push(['scroll', panel]),
    erpShowNotice: () => {},
    escapeHtml: value => String(value),
    console,
  };
  vm.runInNewContext(
    `${app.slice(helperStart, helperEnd)}\n${app.slice(clickStart, clickEnd)}\nthis.__api = { openHealthEvents, erpViewClick };`,
    sandbox,
  );
  const { openHealthEvents, erpViewClick } = sandbox.__api;
  const plain = value => JSON.parse(JSON.stringify(value)); // vm 跨 realm 对象按值比
  const click = (selector, value = null) => erpViewClick({
    target: {
      closest: sel => (sel === selector
        ? { getAttribute: () => value, hasAttribute: () => selector === '[data-erp-open-events]' }
        : null),
    },
  });

  // 1) 健康总览「查看全部事件」→ 全部店铺弹窗
  click('[data-health-events-all]');
  assert.deepEqual(calls.shift(), ['openModal', null, undefined]);

  // 2) 健康表某店「事件 N 条」→ 单店弹窗，不切视图、不改顶部筛选
  click('[data-health-events-shop]', '77');
  assert.deepEqual(calls.shift(), ['openModal', '77', undefined]);
  assert.equal(sandbox.state.view, 'erp', '按店钻取不切视图');

  // 3) ERP 迁移说明按钮 → 切到健康页并打开全部店铺弹窗
  click('[data-erp-open-events]');
  assert.deepEqual(calls.shift(), ['switchView', 'health']);
  assert.deepEqual(plain(calls.shift()), ['openModal', null, { kind: 'all' }]);

  // 4) ERP 能力项「罚分」→ 切到健康页并带类型预筛
  sandbox.state.view = 'erp';
  openHealthEvents({ kind: 'penalty_point' });
  assert.deepEqual(calls.shift(), ['switchView', 'health']);
  assert.deepEqual(plain(calls.shift()), ['openModal', null, { kind: 'penalty_point' }]);
});

test('弹窗统一入口：全部店铺清顶部 shop_id、类型预筛、排序与店铺列', async () => {
  const start = app.indexOf('// ── 绩效与违规事件弹窗');
  const end = app.indexOf('// ── 导出 CSV（跟随当前筛选', start);
  assert.ok(start > 0 && end > start, '找不到弹窗源码段');
  const source = app.slice(start, end);

  const elements = new Map();
  const makeEl = id => {
    if (elements.has(id)) return elements.get(id);
    const el = {
      id, textContent: '', innerHTML: '', value: '', disabled: false, style: {},
      classList: fakeClassList(), attrs: {}, onclick: null, onchange: null, _listeners: {},
      getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
      setAttribute(name, value) { this.attrs[name] = String(value); },
      addEventListener(type, fn) { (this._listeners[type] || (this._listeners[type] = [])).push(fn); },
      querySelector(sel) { return makeEl(`${id}:${sel}`); },
      querySelectorAll() { return []; },
      closest() { return makeEl(`${id}:th`); },
    };
    elements.set(id, el);
    return el;
  };
  const sortBtns = ['shopId', 'eventDate', 'kind'].map(key => {
    const btn = makeEl(`sort:${key}`);
    btn.setAttribute('data-health-modal-sort', key);
    return btn;
  });
  const urls = [];
  const modalEl = makeEl('#healthEventsModal');
  modalEl.querySelectorAll = () => sortBtns;

  const sandbox = {
    URLSearchParams,
    ERP_EVENT_LABELS: {
      penalty_point: '罚分', punishment: '处罚', listing_issue: '问题商品',
      late_order: '迟发订单', metric_source: '指标来源',
    },
    lastHealthData: {
      events: [
        { shopId: 1, kind: 'penalty_point' },
        { shopId: 2, kind: 'late_order' },
      ],
    },
    erpFilterParams: () => {
      const params = new URLSearchParams();
      params.set('country', 'ID');
      params.set('shop_id', '999'); // 顶部选了单店，全部店铺弹窗必须忽略它
      return params;
    },
    currentFilters: () => ({ startDate: '2026-12-01', endDate: '2026-12-24', shopId: 999 }),
    erpShopContext: () => ({ name: () => 'Shop 1', country: () => '', currency: () => '', timezone: () => 'UTC', text: () => ({}) }),
    healthEventShops: () => [{ shopId: 1, displayName: 'Shop 1' }, { shopId: 2, displayName: 'Shop 2' }],
    erpRangeLabel: applied => (applied.shopId ? `店铺 #${applied.shopId}` : '全部店铺'),
    erpNumber: (value, digits = 0) => String(Number(value).toFixed(digits)),
    escapeHtml: value => String(value),
    erpEventRowHtml: (event, ctx, showShop) => `<tr>${showShop ? '<td>Shop</td>' : ''}<td>${event.reasonCode || ''}</td></tr>`,
    erpSectionPlaceholder: (state, colspan) => `<tr><td colspan="${colspan}">空</td></tr>`,
    erpClearNotice: () => {},
    erpShowNotice: () => {},
    erpDownloadCsv: () => {},
    syncErpEventReasonToggles: () => {},
    window: {},
    document: {
      querySelector: selector => (selector === '#healthEventsModal' ? modalEl : makeEl(selector)),
      addEventListener: () => {},
    },
    json: async url => {
      urls.push(url);
      return { rows: [{ shopId: 1, reasonCode: 'LATE_RATE' }], total: 1 };
    },
    console,
  };
  vm.runInNewContext(
    `${source}\nthis.__api = { erpEventModal, erpEventModalParams, erpEventModalKinds, erpSyncHealthModalSortHeaders, openHealthEventsModal, closeHealthEventsModal, loadErpEventModal, renderErpEventModal, bindHealthEventsModal };`,
    sandbox,
  );
  const api = sandbox.__api;

  // 全部店铺 + 类型预筛：清掉顶部 shop_id，保留 kind
  api.openHealthEventsModal(null, { kind: 'penalty_point' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(urls.length, 1);
  assert.match(urls[0], /section=events/);
  assert.match(urls[0], /kind=penalty_point/);
  assert.doesNotMatch(urls[0], /shop_id=/, '全部店铺模式不能带顶部店铺筛选');
  assert.equal(makeEl('#healthEventsModalTitle').textContent, '绩效与违规事件 · 全部店铺');
  assert.equal(makeEl('#healthEventsModalShopHead').classList.contains('hidden'), false, '全部店铺要显示店铺列');
  assert.match(makeEl('#healthEventsModalRows').innerHTML, /<td>Shop<\/td>/);
  assert.equal(makeEl('#healthEventsModalFilter').value, 'penalty_point', '类型预筛不被空 kinds 冲掉');

  // 类型计数在全部店铺模式下汇总所有店
  const kinds = api.erpEventModalKinds(null);
  assert.deepEqual(JSON.parse(JSON.stringify(kinds)), [
    { kind: 'penalty_point', count: 1 },
    { kind: 'late_order', count: 1 },
  ]);

  // 排序：点「类型」表头切换 sort / order 并重新取数
  api.bindHealthEventsModal();
  urls.length = 0;
  sortBtns[2].onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(api.erpEventModal.sort, 'kind');
  assert.equal(api.erpEventModal.order, 'desc');
  assert.equal(urls.length, 1);
  assert.match(urls[0], /sort=kind/);
  assert.equal(makeEl('sort:kind:.erp-sort-arrow').textContent, '↓');

  // 单店模式：锁定店铺并隐藏店铺列
  urls.length = 0;
  api.openHealthEventsModal('77');
  assert.equal(makeEl('#healthEventsModalShopHead').classList.contains('hidden'), true);
  assert.match(makeEl('#healthEventsModalTitle').textContent, /店铺 #77/);
  api.closeHealthEventsModal();
  assert.equal(modalEl.classList.contains('hidden'), true);
});

test('原因列展开按钮仅在文本确实超出 3 行时出现', () => {
  const start = app.indexOf('/** 原因列超过 3 行才显示');
  const end = app.indexOf('/** 事件表的店铺上下文', start);
  assert.ok(start > 0 && end > start, '找不到原因列折叠逻辑');
  const sandbox = {};
  vm.runInNewContext(`${app.slice(start, end)}\nthis.__api = { syncErpEventReasonToggles, toggleErpEventReason };`, sandbox);
  const makeRow = (scrollHeight, clientHeight) => {
    const detailCls = new Set(['is-clamped']);
    const detail = {
      scrollHeight, clientHeight,
      classList: { toggle: (c, on) => on ? detailCls.add(c) : detailCls.delete(c), contains: c => detailCls.has(c) },
    };
    const btnCls = new Set(['hidden']);
    const attrs = { 'aria-expanded': 'false' };
    const btn = {
      classList: { toggle: (c, on) => on ? btnCls.add(c) : btnCls.delete(c), remove: c => btnCls.delete(c), contains: c => btnCls.has(c) },
      getAttribute: k => attrs[k] || null,
      setAttribute: (k, v) => { attrs[k] = String(v); },
      textContent: '展开',
    };
    detail.parentElement = { querySelector: () => btn };
    btn.closest = sel => sel === '[data-erp-event-reason-toggle]' ? btn : { querySelector: () => detail };
    return { detail, btn };
  };
  const short = makeRow(60, 60);
  const long = makeRow(120, 60);
  sandbox.__api.syncErpEventReasonToggles({ querySelectorAll: () => [short.detail, long.detail] });
  assert.equal(short.btn.classList.contains('hidden'), true, '未溢出不显示展开按钮');
  assert.equal(short.detail.classList.contains('is-clamped'), false, '未溢出不裁剪文本');
  assert.equal(long.btn.classList.contains('hidden'), false, '溢出才显示展开按钮');
  assert.equal(long.detail.classList.contains('is-clamped'), true, '溢出保持 3 行裁剪');
  sandbox.__api.toggleErpEventReason({ closest: () => long.btn });
  assert.equal(long.btn.getAttribute('aria-expanded'), 'true');
  assert.equal(long.btn.textContent, '收起');
  assert.equal(long.detail.classList.contains('is-clamped'), false, '点击后展开全文');
});

test('三份仓库副本同步：事件统一入口结构一致', () => {
  for (const copy of copies) {
    const copyHtml = readCopy(copy, 'web/index.html');
    const healthView = healthViewHtml(copyHtml);
    const erpView = copyHtml.slice(copyHtml.indexOf('id="view-erp"'), copyHtml.indexOf('id="view-health"'));
    assert.ok(healthView.includes('data-health-events-all="1"'), `${copy.name}: 健康页缺少查看全部事件入口`);
    assert.ok(!healthView.includes('data-health-tab'), `${copy.name}: 还留着健康页页签`);
    assert.ok(!erpView.includes('id="erpEventRows"'), `${copy.name}: ERP 页还留着事件表`);
    assert.ok(copyHtml.includes('id="healthEventsModal"'), `${copy.name}: 缺少事件弹窗`);
    const copyApp = readCopy(copy, 'web/app.js');
    assert.ok(copyApp.includes('function openHealthEvents'), `${copy.name}: 缺少 openHealthEvents`);
    assert.ok(copyApp.includes("document.querySelector('#view-health')?.addEventListener('click', erpViewClick)"), `${copy.name}: 健康页未挂点击委托`);
    assert.ok(copyApp.includes('lastHealthData = data;'), `${copy.name}: 未记录健康页数据`);
    const copyUi = readCopy(copy, 'web/shop-health-ui-v1.js');
    assert.ok(copyUi.includes('data-health-events-shop'), `${copy.name}: 健康表缺少按店钻取按钮`);
    assert.ok(readCopy(copy, 'web/styles.css').includes('.health-events-modal'), `${copy.name}: 缺少弹窗样式`);
  }
});
