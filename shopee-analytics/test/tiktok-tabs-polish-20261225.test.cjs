'use strict';

/**
 * TikTok 各页签体验补强契约测试（P0/P1/P2）。
 *
 * 锁住本次补齐的能力，防止后续改版回退：
 *   1. 顶部统一的数据新鲜度条（已覆盖天数 / 最新订单日 / 缺口告警）；
 *   2. 表格加载骨架、失败重试与授权异常内联重新授权入口；
 *   3. 长口径说明折叠；金额口径条保留每页挂载（FxUi 契约）但视觉紧凑；
 *   4. 全页 CSV 导出（广告明细 / 直播 / 诊断 / 广告全量 / 健康 / 达人）；
 *   5. 不破坏既有口径纪律（缺失显示破折号、不合并口径）。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('web/index.html');
const css = read('web/styles.css');
const app = read('web/app.js');
const ui = read('web/tiktok-ui-v1.js');

test('顶部统一新鲜度条存在且只在 TikTok 视图展示', () => {
  assert.match(html, /<div id="tiktokFreshnessBar" class="tk-freshness-bar hidden" role="status"/);
  assert.ok(html.indexOf('id="tiktokFreshnessBar"') > html.indexOf('id="dataSyncNotice"'));
  assert.match(css, /\.tk-freshness-bar\{display:flex/);
  assert.match(css, /\.tk-freshness-bar \.tk-fresh-badge\.warn\{/);
  assert.match(app, /function renderTikTokFreshness\(coverage, filters\)/);
  assert.match(app, /async function refreshTikTokFreshness\(\)/);
  assert.match(app, /await loadTikTokShopList\(\);[\s\S]{0,260}refreshTikTokFreshness\(\)/);
  assert.match(app, /if \(!isTikTokView\(view\)\) document\.querySelector\('#tiktokFreshnessBar'\)\?\.classList\.add\('hidden'\)/);
  assert.match(app, /coverage\.coveredDayCount/);
  assert.match(app, /coverage\.lastOrderDate/);
});

test('加载骨架 / 失败重试 / 授权异常内联入口已接线', () => {
  assert.match(css, /\.tk-table-state\{padding:/);
  assert.match(css, /\.tk-table-state\.error\{/);
  assert.match(css, /\.tk-reauth-inline\{/);
  assert.match(app, /function isTikTokAuthError\(error\)/);
  assert.match(app, /function tiktokNoticeHtml\(title, detail/);
  assert.match(app, /function bindTiktokNoticeActions\(notice, retryFn\)/);
  assert.match(app, /data-tiktok-reauth/);
  assert.match(app, /goToPlatformConnections/);
  const loadingCalls = app.match(/setTableState\('tiktok\w+Body', 'loading'/g) || [];
  const errorCalls = app.match(/setTableState\('tiktok\w+Body', 'error'/g) || [];
  assert.ok(loadingCalls.length >= 7, `至少 7 张表要有加载态，实际 ${loadingCalls.length}`);
  assert.ok(errorCalls.length >= 7, `至少 7 张表要有失败重试态，实际 ${errorCalls.length}`);
});

test('长口径说明折叠；金额口径条保留每页挂载但视觉紧凑', () => {
  const details = html.match(/<details class="tk-caliber-note">/g) || [];
  assert.ok(details.length >= 3, `至少 3 处长口径说明应可折叠，实际 ${details.length}`);
  assert.match(css, /\.tk-caliber-note summary\{cursor:pointer/);
  assert.match(css, /section\[id\^="view-tiktok"\] \.fx-mode-bar\{margin-bottom:10px/);
  for (const id of ['fxModeSwitchTkOverview', 'fxModeSwitchTkStore', 'fxModeSwitchTkAds',
    'fxModeSwitchTkHealth', 'fxModeSwitchTkCreators', 'fxModeSwitchTkFunnel', 'fxModeSwitchTkProducts']) {
    assert.ok(html.includes(`id="${id}"`), `金额口径条 #${id} 不能删除（FxUi 契约）`);
  }
});

test('7 类新增 CSV 导出按钮与 TikTokUI 方法齐全', () => {
  const exports = [
    ['tiktokAdsExportBtn', 'exportAdsCsv'],
    ['tiktokLiveExportBtn', 'exportLiveCsv'],
    ['tiktokStoreDiagnosisExportBtn', 'exportStoreDiagnosisCsv'],
    ['tiktokAdsDiagnosisExportBtn', 'exportAdsDiagnosisCsv'],
    ['tiktokAdsDetailsExportBtn', 'exportAdsDetailsCsv'],
    ['tiktokHealthExportBtn', 'exportHealthCsv'],
    ['tiktokCreatorsExportBtn', 'exportCreatorsCsv'],
  ];
  for (const [buttonId, fn] of exports) {
    assert.ok(html.includes(`id="${buttonId}"`), `缺少导出按钮 #${buttonId}`);
    assert.ok(app.includes(`#${buttonId}`), `app.js 缺少 #${buttonId} 绑定`);
    assert.ok(new RegExp(`window\\.TikTokUI\\?\\.${fn}\\(\\)`).test(app), `app.js 未调用 ${fn}`);
    assert.match(ui, new RegExp(`window\\.TikTokUI = \\{[^}]*${fn}`), `TikTokUI 未导出 ${fn}`);
  }
  assert.match(ui, /window\.TikTokUI = \{[^}]*setTableState/, 'TikTokUI 未导出 setTableState');
  assert.match(ui, /const MISSING = '—'/, '缺失值仍必须显示破折号');
});

function loadUi() {
  const nodes = new Map();
  const makeNode = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    innerHTML: '',
    textContent: '',
    className: '',
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    appendChild() {},
    removeChild() {},
    click() {},
    querySelector() { return makeNode(); },
    querySelectorAll() { return []; },
    closest() { return makeNode(); },
  });
  const document = {
    body: makeNode(),
    createElement(tag) { return makeNode(tag); },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
  };
  const window = {
    localStorage: { getItem: () => 'original', setItem() {} },
    addEventListener() {},
    dispatchEvent() {},
    CustomEvent: class CustomEvent {},
  };
  window.window = window;
  const sandbox = {
    window, document, console,
    Blob: class Blob { constructor(parts) { this.content = parts.join(''); } },
    URL: { createObjectURL() { return 'blob:stub'; }, revokeObjectURL() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(ui, sandbox, { filename: 'tiktok-ui-v1.js' });
  return { UI: window.TikTokUI, nodes, document, sandbox };
}

test('setTableState 生成加载骨架与可重试错误态', () => {
  const { UI, nodes } = loadUi();
  UI.setTableState('#dummyBody'.slice(1), 'loading', '读取中…');
  assert.match(nodes.get('#dummyBody').innerHTML, /tk-skeleton-line/);
  UI.setTableState('dummyBody', 'error', '读取失败。', () => {});
  assert.match(nodes.get('#dummyBody').innerHTML, /tk-table-state error/);
  assert.match(nodes.get('#dummyBody').innerHTML, /tk-retry-btn/);
});

test('按屏幕可见表格导出 CSV：带 BOM、跳过占位行、转义引号', () => {
  const { UI, document, sandbox } = loadUi();
  const headRow = {
    querySelectorAll: () => [
      { textContent: '日期' }, { textContent: '花费' },
    ],
  };
  const dataRow = {
    querySelector: () => null,
    querySelectorAll: () => [
      { textContent: '2026-12-25' }, { textContent: '1,234' },
    ],
  };
  const placeholderRow = {
    querySelector: selector => selector === 'td.empty' ? {} : null,
    querySelectorAll: () => [{ textContent: '等待加载数据。' }],
  };
  const selectorMap = {
    '#tiktokAdsHead tr': [headRow],
    '#tiktokAdsBody tr': [placeholderRow, dataRow],
  };
  document.querySelectorAll = selector => selectorMap[selector] || [];
  let captured = null;
  sandbox.Blob = class Blob { constructor(parts) { captured = parts.join(''); } };

  const ok = UI.exportAdsCsv();
  assert.equal(ok, true);
  assert.ok(captured.startsWith('\ufeff'), '导出文件应带 BOM 以兼容 Excel');
  assert.match(captured, /"日期","花费"/);
  assert.match(captured, /"2026-12-25","1,234"/);
  assert.doesNotMatch(captured, /等待加载数据/);
});
