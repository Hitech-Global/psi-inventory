'use strict';

/**
 * 回归测试：地区排名表「销售额」列显示的是金额 HTML，不是被转义的源码。
 *
 * 事故现象：地区排名表销售额列直接显示
 *   `<span class="fx-cny">¥51,936.29</span><span class="fx-original">...`
 * 根因：moneySummaryText(row) → fxTotal() 返回的是带 span 的 HTML 片段，
 *       渲染时又套了一层 esc()，标签被转成文字。
 * 修复：表格单元格直接插入 HTML（不 esc）；alert 用纯文本版去掉标签。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SHOP_DIR = '/Users/martin/shopee';
const COPIES = ['psi-inventory', 'psi-inventory-system-audit', 'psi-inventory-tiktok-marketing'];
const root = path.join(__dirname, '..');
const uiSrc = fs.readFileSync(path.join(root, 'web/orders-insights-ui-v1.js'), 'utf8');

function makeClassList() {
  const set = new Set();
  return { add() {}, remove() {}, toggle() {}, contains() { return false; } };
}
function makeNode() {
  return {
    innerHTML: '', textContent: '', value: '', className: '',
    classList: makeClassList(),
    addEventListener() {}, setAttribute() {},
    querySelectorAll() { return []; }, querySelector() { return null; },
  };
}
function loadUi(fxMode) {
  const nodes = new Map();
  const document = {
    querySelector(sel) {
      if (!nodes.has(sel)) nodes.set(sel, makeNode());
      if (sel === '#ordersRegionLevel') nodes.get(sel).value = 'country';
      return nodes.get(sel);
    },
    querySelectorAll() { return []; },
  };
  const window = {
    addEventListener() {},
    FxUi: { mode: () => fxMode, money: (a, c, cny) => `<span class="fx-cny">¥${cny}</span>` },
  };
  const sandbox = { window, document, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(uiSrc, sandbox, { filename: 'orders-insights-ui-v1.js' });
  return { api: window.OrdersInsights, nodes };
}

test('地区排名表金额列渲染真实标签（双显模式），不出现转义后的 &lt;span', () => {
  const { api, nodes } = loadUi('both');
  api.renderRegions({
    countries: [
      { countryCode: 'ID', label: '印度尼西亚', orders: 5117, units: 6564, revenueOrders: 4307, moneyByCurrency: { IDR: 189208103 }, moneyCny: 70077, cancelRate: 15.8 },
      { countryCode: 'MY', label: '马来西亚', orders: 898, units: 1000, revenueOrders: 811, moneyByCurrency: { MYR: 7288.46 }, moneyCny: 10718, cancelRate: 18.5 },
      { countryCode: 'TH', label: '泰国', orders: 171, units: 200, revenueOrders: 171, moneyByCurrency: { THB: 29217 }, moneyCny: 5740, cancelRate: 11.6 },
    ],
    provinces: [], coverage: { shopeeOrders: 2441, tiktokOrders: 853 },
  });
  const html = nodes.get('#ordersRegionRankBody').innerHTML;
  assert.ok(html.includes('<span class="fx-cny">¥'), '金额列应输出真实 fx-cny 标签');
  assert.ok(html.includes('<span class="fx-original">'), '金额列应输出原币标签');
  assert.ok(html.includes('189,208,103'), '原币金额应在页面可见');
  assert.ok(!html.includes('&lt;span'), '不得把标签转义成文字显示');
  assert.ok(!/class=&quot;fx-cny&quot;/.test(html), '不得出现引号被转义的源码');
});

test('未配置汇率时金额列同样输出标签（fx-missing + 原币）', () => {
  const { api, nodes } = loadUi('cny');
  api.renderRegions({
    countries: [
      { countryCode: 'VN', label: '越南', orders: 10, units: 10, revenueOrders: 10, moneyByCurrency: { VND: 123456 }, moneyCny: null, cancelRate: 0 },
    ],
    provinces: [], coverage: { shopeeOrders: 10, tiktokOrders: 0 },
  });
  const html = nodes.get('#ordersRegionRankBody').innerHTML;
  assert.ok(html.includes('<span class="fx-missing">'), '缺汇率应渲染 fx-missing 标签');
  assert.ok(html.includes('123,456'), '原币仍应展示');
  assert.ok(!html.includes('&lt;span'), '不得转义标签');
});

for (const d of COPIES) {
  test(`[${d}] 地区榜金额列不 esc，alert 用去标签纯文本`, () => {
    const src = fs.readFileSync(path.join(SHOP_DIR, d, 'shopee-analytics/web/orders-insights-ui-v1.js'), 'utf8');
    assert.ok(!/esc\(moneySummaryText\(row\)\)/.test(src), '金额单元格不能再套 esc');
    assert.match(src, /<td class="num">\$\{moneySummaryText\(row\)\}<\/td>/, '金额单元格应直接插入 HTML');
    assert.match(src, /function moneySummaryTextPlain\(row\)/, '应提供去标签的纯文本版给 alert');
    assert.match(src, /销售额 \$\{moneySummaryTextPlain\(row\)\}/, 'alert 不应带 span 标签');
  });
}
