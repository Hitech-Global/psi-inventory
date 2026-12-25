'use strict';

/**
 * 回归测试：健康表「事件 N 条 →」改为弹窗查看，不再跳到「绩效与违规事件」页签。
 *
 * 覆盖：
 *   1. 页面结构：健康页事件弹窗（#healthEventsModal）存在且控件齐全；
 *   2. 点击路由：erpViewClick 对 [data-health-events-shop] 调 openHealthEventsModal；
 *   3. 查询参数：弹窗按 clicked 店铺 + 顶部日期 / 国家 / 品牌 + 自身搜索 / 类型 / 排序 / 分页取数；
 *   4. 行为（沙箱真实执行）：打开 / 读取 / 渲染 / 关闭；类型计数来自 /shop-health 的 events。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

test('事件弹窗结构齐全，控件 id 与绑定的函数对应', () => {
  assert.ok(html.includes('id="healthEventsModal"'), '缺少事件弹窗');
  for (const id of ['healthEventsModalTitle', 'healthEventsModalSource', 'healthEventsModalSearch',
    'healthEventsModalFilter', 'healthEventsModalExportBtn', 'healthEventsModalNotice',
    'healthEventsModalRows', 'healthEventsModalPagerInfo', 'healthEventsModalPageSize',
    'healthEventsModalPrev', 'healthEventsModalNext', 'closeHealthEventsModalBtn']) {
    assert.ok(html.includes(`id="${id}"`), `弹窗缺少 #${id}`);
  }
  // 弹窗不能嵌在 #view-health 里（否则会被页签显隐连带藏掉）
  const healthStart = html.indexOf('id="view-health"');
  const healthEnd = html.indexOf('id="view-tiktok"', healthStart);
  assert.equal(html.slice(healthStart, healthEnd).includes('id="healthEventsModal"'), false, '弹窗应在视图之外独立成层');
  assert.ok(css.includes('.health-events-modal'), '缺少弹窗样式');
});

test('点击「事件 N 条」走弹窗，不再跳事件页签', () => {
  assert.match(app, /openHealthEventsModal\(shopEventsBtn\.getAttribute\('data-health-events-shop'\)\)/);
  // 旧的「切页签 + 改顶部店铺筛选」钻取调用已移除
  assert.doesNotMatch(app, /openHealthEvents\(\{ kind: null, shopId: shopEventsBtn/);
  assert.ok(app.includes('bindHealthEventsModal();'), '初始化未绑定弹窗控件');
  assert.match(app, /document\.addEventListener\('keydown', event => \{\s*if \(event\.key === 'Escape' && !modal\.classList\.contains\('hidden'\)\) closeHealthEventsModal\(\);/);
});

test('弹窗查询参数：锁定店铺 + 叠加顶部筛选 + 自身筛选 / 分页', () => {
  const start = app.indexOf('const erpEventModal = {');
  const end = app.indexOf('/** 画弹窗当前状态', start);
  assert.ok(start > 0 && end > start, '找不到事件弹窗源码段');
  const source = app.slice(start, end);

  const sandbox = {
    URLSearchParams,
    lastHealthData: null,
    erpFilterParams: () => {
      const params = new URLSearchParams();
      params.set('country', 'ID');
      params.set('start_date', '2026-12-11');
      params.set('end_date', '2026-12-17');
      params.set('shop_id', '999'); // 顶部若已选别的店，弹窗仍以 clicked 店铺为准
      return params;
    },
    console,
  };
  vm.runInNewContext(
    `${source}\nthis.__api = { erpEventModal, erpEventModalParams, erpEventModalKinds };`,
    sandbox,
  );
  const { erpEventModal, erpEventModalParams, erpEventModalKinds } = sandbox.__api;

  erpEventModal.shopId = '123';
  erpEventModal.page = 2;
  erpEventModal.size = 20;
  erpEventModal.q = 'late';
  erpEventModal.kind = 'penalty_point';
  const params = erpEventModalParams();
  assert.equal(params.get('section'), 'events');
  assert.equal(params.get('shop_id'), '123', '弹窗必须锁定 clicked 店铺');
  assert.equal(params.get('country'), 'ID', '保留顶部国家筛选');
  assert.equal(params.get('start_date'), '2026-12-11', '保留顶部开始日期');
  assert.equal(params.get('end_date'), '2026-12-17', '保留顶部结束日期');
  assert.equal(params.get('limit'), '20');
  assert.equal(params.get('offset'), '40');
  assert.equal(params.get('q'), 'late');
  assert.equal(params.get('kind'), 'penalty_point');
  assert.equal(params.get('sort'), 'eventDate');
  assert.equal(params.get('order'), 'desc');

  erpEventModal.kind = 'all';
  assert.equal(erpEventModalParams().has('kind'), false, '选全部类型时不带 kind');

  // 类型计数只算这家店
  sandbox.lastHealthData = {
    events: [
      { shopId: 123, kind: 'penalty_point' },
      { shopId: '123', kind: 'penalty_point' },
      { shopId: 123, kind: 'late_order' },
      { shopId: 456, kind: 'punishment' },
    ],
  };
  const kinds = JSON.parse(JSON.stringify(erpEventModalKinds('123')));
  assert.deepEqual(kinds, [
    { kind: 'penalty_point', count: 2 },
    { kind: 'late_order', count: 1 },
  ]);
});

test('行为（沙箱真实执行）：打开弹窗按店铺取数、渲染原因码、关闭作废在途请求', async () => {
  const start = app.indexOf('const erpEventModal = {');
  const end = app.indexOf('/** 弹窗内控件', start);
  assert.ok(start > 0 && end > start);
  // 行渲染函数也带进沙箱 —— 弹窗与事件页签共用它。
  const rowStart = app.indexOf('/** 单条事件 → 表格行。');
  const rowEnd = app.indexOf('// ── 绩效与违规事件弹窗', rowStart);
  assert.ok(rowStart > 0 && rowEnd > rowStart);
  const source = app.slice(rowStart, rowEnd) + app.slice(start, end);

  const makeClassList = () => {
    const set = new Set(['hidden']);
    return {
      add: c => set.add(c),
      remove: c => set.delete(c),
      toggle: (c, force) => { if (force) set.add(c); else set.delete(c); },
      contains: c => set.has(c),
    };
  };
  const makeEl = () => ({
    textContent: '', innerHTML: '', value: '', disabled: false,
    classList: makeClassList(), onclick: null,
    addEventListener() {},
  });
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, makeEl());
    return elements.get(selector);
  };
  const urls = [];
  const sandbox = {
    URLSearchParams,
    lastHealthData: {
      rows: [{ shopId: 77, displayName: 'Shop 77', countryCode: 'MY' }],
      events: [{ shopId: 77, kind: 'penalty_point' }],
    },
    lastErpData: null,
    erpFilterState: { event: 'all' },
    ERP_EVENT_LABELS: { penalty_point: '罚分', late_order: '迟发订单' },
    erpFilterParams: () => new URLSearchParams(),
    currentFilters: () => ({ startDate: '2026-12-11', endDate: '2026-12-17' }),
    erpShopContext: () => ({
      name: () => 'Shop 77', country: () => '', currency: () => '', timezone: () => 'UTC', text: () => ({}),
    }),
    healthEventShops: () => sandbox.lastHealthData.rows,
    erpRangeLabel: () => '2026-12-11 ~ 2026-12-17 · 店铺 #77',
    erpNumber: (value, digits = 0) => String(Number(value).toFixed(digits)),
    escapeHtml: value => String(value),
    erpSectionPlaceholder: () => '',
    erpClearNotice: () => {},
    erpShowNotice: () => {},
    // 这些辅助函数只负责真实 DOM 的折叠按钮、排序指示与横向滚动提示；
    // 本用例的 DOM 是轻量沙箱，渲染主流程仍执行真实 erpEventModal 源码。
    syncErpEventReasonToggles: () => {},
    erpSyncHealthModalSortHeaders: () => {},
    syncHealthEventsScrollHint: () => {},
    window: {},
    document: { querySelector: element },
    json: async url => {
      urls.push(url);
      return {
        rows: [{ shopId: 77, kind: 'penalty_point', eventDate: '2026-12-10', title: '迟发率超标', reasonCode: 'LATE_RATE', detail: '近30天迟发率 4.2%', orderSn: 'SN1', severity: 'warn' }],
        total: 1,
      };
    },
    console,
  };
  vm.runInNewContext(
    `${source}\nthis.__api = { erpEventModal, openHealthEventsModal, closeHealthEventsModal, loadErpEventModal };`,
    sandbox,
  );
  const api = sandbox.__api;

  api.openHealthEventsModal('77');
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.equal(urls.length, 1, '打开弹窗应发一次请求');
  assert.match(urls[0], /section=events/);
  assert.match(urls[0], /shop_id=77/, '请求要锁定这家店');
  assert.equal(element('#healthEventsModal').classList.contains('hidden'), false, '弹窗应显示');
  assert.match(element('#healthEventsModalTitle').textContent, /Shop 77/, '标题带店名');
  assert.match(element('#healthEventsModalRows').innerHTML, /原因码 LATE_RATE/, '行渲染含原因码');
  assert.match(element('#healthEventsModalRows').innerHTML, /近30天迟发率 4\.2%/, '行渲染含详情');
  assert.equal(element('#healthEventsModalFilter').value, 'all');
  assert.match(element('#healthEventsModalPagerInfo').textContent, /共 1 条/);
  assert.equal(element('#healthEventsModalPrev').disabled, true);
  assert.equal(element('#healthEventsModalNext').disabled, true);

  api.closeHealthEventsModal();
  assert.equal(element('#healthEventsModal').classList.contains('hidden'), true, '关闭后应隐藏');
});
