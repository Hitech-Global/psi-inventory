'use strict';

/**
 * 「店铺诊断」并入「流量诊断」页签栏的契约。
 *
 * ★ 一级导航不再单列店铺诊断，但 view-store 与它的数据加载不能丢：
 *   它变成第三个页签，与广告诊断 / 流量漏斗共用侧边栏高亮、
 *   店铺筛选和页签栏显隐；从经营总览的店铺行下钻仍落到这一页签。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const html = read('web/index.html');
const app = read('web/app.js');

// ── 用真实源码片段 + 假 DOM 跑一遍 isTrafficView / syncTrafficTabs ────────
class FakeClassList {
  constructor() { this.values = new Set(['hidden']); }
  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : Boolean(force);
    if (enabled) this.values.add(name); else this.values.delete(name);
    return enabled;
  }
  contains(name) { return this.values.has(name); }
}

class FakeTab {
  constructor(name) {
    this.dataset = { trafficTab: name };
    this.attrs = {};
    this.classList = new FakeClassList();
    this.classList.values.clear();
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
}

function createHarness() {
  const tabs = ['ads', 'funnel', 'store'].map(name => new FakeTab(name));
  const bar = new FakeElement();
  function FakeElement() {
    this.classList = new FakeClassList();
    this.querySelectorAll = selector => selector === '[data-traffic-tab]' ? tabs : [];
  }
  const context = { document: { querySelector: selector => selector === '#trafficTabs' ? bar : null } };
  const start = app.indexOf('const TRAFFIC_TAB_VIEWS');
  const end = app.indexOf('\nfunction updateSingleShopPrompts', start);
  assert.ok(start > 0 && end > start, 'app.js 需保留页签栏视图常量与显隐函数');
  vm.runInNewContext(app.slice(start, end) + '\nthis.__api = { isTrafficView, syncTrafficTabs, TRAFFIC_TAB_VIEWS };', context, { filename: 'app.js#traffic-tabs' });
  return { api: context.__api, bar, tabs };
}

test('三个页签共用视图名，店铺诊断在列', () => {
  const { api } = createHarness();
  assert.deepEqual(Array.from(api.TRAFFIC_TAB_VIEWS), ['ads', 'funnel', 'store']);
  for (const view of ['ads', 'funnel', 'store']) assert.equal(api.isTrafficView(view), true);
  for (const view of ['overview', 'traffic', 'orders', 'tiktok-store']) assert.equal(api.isTrafficView(view), false);
});

test('进入店铺诊断时页签栏显示、只高亮店铺诊断且 tabindex 同步', () => {
  const { api, bar, tabs } = createHarness();
  api.syncTrafficTabs('store');
  assert.equal(bar.classList.contains('hidden'), false);
  assert.deepEqual(tabs.map(tab => tab.classList.contains('active')), [false, false, true]);
  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')), ['false', 'false', 'true']);
  assert.deepEqual(tabs.map(tab => tab.getAttribute('tabindex')), ['-1', '-1', '0']);
});

test('切回广告诊断与离开流量诊断时状态正确', () => {
  const { api, bar, tabs } = createHarness();
  api.syncTrafficTabs('store');
  api.syncTrafficTabs('ads');
  assert.equal(bar.classList.contains('hidden'), false);
  assert.deepEqual(tabs.map(tab => tab.classList.contains('active')), [true, false, false]);
  api.syncTrafficTabs('overview');
  assert.equal(bar.classList.contains('hidden'), true);
});

// ── 页面结构 ─────────────────────────────────────────────────────────────
test('页签栏有三个页签，店铺诊断为第三个', () => {
  const bar = html.slice(html.indexOf('id="trafficTabs"'), html.indexOf('</div>', html.indexOf('id="trafficTabs"')));
  const names = [...bar.matchAll(/data-traffic-tab="([a-z]+)"/g)].map(match => match[1]);
  assert.deepEqual(names, ['ads', 'funnel', 'store']);
  assert.match(bar, /id="trafficTabStore"[^>]*>店铺诊断<\/button>/);
  assert.ok(html.includes('id="view-store"'), 'view-store 内容区块不能删');
  assert.ok(html.indexOf('id="trafficTabs"') < html.indexOf('id="view-overview"'), '页签栏必须排在所有视图区块之前');
  assert.ok(html.indexOf('id="trafficTabs"') < html.indexOf('id="view-store"'), '否则店铺诊断页签会落在内容下方');
});

test('Shopee 一级导航不再单列店铺诊断，TikTok 侧不受影响', () => {
  const shopeeGroup = html.slice(html.indexOf('<div class="side-group-title">Shopee</div>'), html.indexOf('<div class="side-group-title">TikTok</div>'));
  assert.doesNotMatch(shopeeGroup, /data-view="store"/, 'Shopee 侧边栏不应再有店铺诊断一级入口');
  assert.match(shopeeGroup, /data-view="traffic"[^>]*>流量诊断<\/button>/);
  assert.match(html, /data-view="tiktok-store"[^>]*>店铺诊断<\/button>/);
});

test('下钻入口、默认页签、视图恢复与数据加载都保留', () => {
  assert.ok(app.includes("if (view === 'traffic') view = 'ads';"), '点侧边栏流量诊断仍默认打开广告诊断');
  assert.equal((app.match(/switchView\('store'\)/g) || []).length, 2, '经营总览两处店铺行下钻仍落到店铺诊断');
  assert.ok(app.includes('state.view === \'store\' && selectedShop()'), '店铺诊断的数据加载分支要保留');
  assert.ok(app.includes("const view = ['overview', 'store', 'ads'"), '视图恢复白名单要保留 store');
  assert.ok(app.includes("button.dataset.view === 'traffic' && isTrafficView(view)"), '侧边栏高亮要走统一的页签视图判断');
  assert.ok(app.includes("$$('#trafficTabs [data-traffic-tab]')"), '页签点击绑定要覆盖新增页签');
});

test('静态资源版本已升级，绕开 immutable 缓存', () => {
  assert.ok(html.includes('/app.js?v=20261228-store-diagnosis-traffic-tab-v2'));
  assert.ok(html.includes('/styles.css?v=20261228-store-diagnosis-traffic-tab-v2'));
});
