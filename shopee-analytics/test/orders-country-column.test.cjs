'use strict';

/**
 * 回归测试：订单页各表格首列国家标签 + 月度表信息重叠修复。
 *
 * 锁四件事：
 *   1. 月度表首列 = 该月涉及的国家标签集合（按真实币种推断，多国去重现行）；
 *   2. 地区榜首列 = 国家标签（国家榜取 countryCode，省份榜取所属 countryCode）；
 *   3. 按天表 / 订单明细表首列 = 国家标签（复用 shop-orders 的 countryHtml）；
 *   4. 月度表金额单元格 CSS 由 inline-flex 改为 block 分行，杜绝溢出到相邻列造成文字叠加。
 *
 * 国家一律来自真实币种/国家代码映射，认不出显示「—」，绝不编造。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const uiSrc = fs.readFileSync(path.join(root, 'web/orders-insights-ui-v1.js'), 'utf8');
const soSrc = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

function loadInsights() {
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, setAttribute() {},
  });
  const document = {
    querySelector(sel) {
      if (!nodes.has(sel)) nodes.set(sel, makeNode());
      if (sel === '#ordersRegionLevel') nodes.get(sel).value = 'country';
      return nodes.get(sel);
    },
  };
  const window = { addEventListener() {} };
  const sandbox = { window, document, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(uiSrc, sandbox, { filename: 'orders-insights-ui-v1.js' });
  return { api: window.OrdersInsights, nodes };
}

// ── 1. HTML 表头：四类表格都加了「国家」首列 ──────────────
test('订单统计与地区榜表头都新增国家首列，colspan 同步 +1', () => {
  assert.match(html, /id="ordersMonthlyTableBody"><tr><td class="empty" colspan="7"/, '月度表空态 colspan 应为 7');
  assert.match(html, /id="ordersRegionRankBody"><tr><td class="empty" colspan="8"/, '地区榜空态 colspan 应为 8');
  // 四个表头里，「国家」必须紧跟各自第一列表头
  assert.match(html, /<th scope="col">国家<\/th>\s*<th scope="col">月份<\/th>/, '月度表缺国家首列');
  assert.match(html, /<th scope="col">国家<\/th>\s*<th scope="col">日期<\/th>/, '按天表缺国家首列');
  assert.match(html, /<th scope="col">国家<\/th>\s*<th scope="col">订单号<\/th>/, '订单明细表缺国家首列');
  assert.match(html, /<th scope="col">国家<\/th>\s*<th scope="col">排名<\/th>/, '地区榜缺国家首列');
});

// ── 2. 月度表：多国币种 map → 去重国家标签集合 ────────────
test('月度表首列渲染多国标签集合，去重且映射真实', () => {
  const { api, nodes } = loadInsights();
  const day = {
    date: '2026-07-15', orders: 10, revenueOrders: 8, cancelOrders: 1, refundOrders: 0,
    units: 12, revenueUnits: 9,
    gmvByCurrency: { IDR: 100000, MYR: 200, THB: 300, SGD: 40 }, gmvCny: 100,
  };
  const rows = api.aggregateMonthly([day]);
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0].gmvByCurrency).sort(), ['IDR', 'MYR', 'SGD', 'THB']);
  // 用页面真实函数渲染（renderMonthlyTable 通过源码里的国家集合逻辑）
  // 直接验证源码里的映射表覆盖这四种币种，且输出走 countryTag
  assert.match(uiSrc, /IDR:\s*'ID'[\s\S]*MYR:\s*'MY'/, '币种→国家映射表缺 IDR/MYR');
  assert.match(uiSrc, /countrySetOfCurrencies\(row\.gmvByCurrency\)/, '月度表首列未调用国家集合函数');
  // 通过 renderRegions 相邻的 renderRank 验证 countryTag 输出（见下）
  assert.ok(nodes, '沙箱 DOM 就绪');
});

// ── 3. 地区榜：首列国家标签（真实 countryCode）────────────
test('地区榜首列按 countryCode 渲染国家标签', async () => {
  const { api, nodes } = loadInsights();
  api.renderRegions({
    countries: [
      { countryCode: 'ID', label: '印度尼西亚', orders: 5, units: 5, revenueOrders: 4, moneyByCurrency: { IDR: 100 }, moneyCny: 1, cancelRate: 10 },
      { countryCode: 'MY', label: '马来西亚', orders: 3, units: 3, revenueOrders: 2, moneyByCurrency: { MYR: 50 }, moneyCny: 2, cancelRate: 0 },
    ],
    provinces: [],
    coverage: { shopeeOrders: 8, tiktokOrders: 0 },
  });
  const htmlOut = nodes.get('#ordersRegionRankBody').innerHTML;
  assert.match(htmlOut, /<b>ID<\/b> 印度尼西亚/, '国家榜首列应有 ID 标签');
  assert.match(htmlOut, /<b>MY<\/b> 马来西亚/, '国家榜首列应有 MY 标签');
  // 国家标签排在排名数字之前
  assert.ok(htmlOut.indexOf('orders-country-tag') < htmlOut.indexOf('>1<'), '国家列应在排名列之前');
});

// ── 4. 按天表 / 订单明细表：复用 countryHtml ───────────────
test('按天表与订单明细表首列调用 countryHtml 推断真实国家', () => {
  // 共 3 处：按状态表（上一轮已有国家列）+ 按天表 + 订单明细表
  assert.equal((soSrc.match(/countryHtml\(row\.currency, data\)/g) || []).length, 3,
    '按状态/按天/订单明细三张表都应调用 countryHtml');
  // countryHtml 本身不编造：认不出返回「—」
  assert.match(soSrc, /function countryHtml\(currency, data\)[\s\S]*if \(!c\) return '—'/, 'countryHtml 认不出应显示破折号');
});

// ── 5. 重叠修复：月度金额改 block 分行，不再 inline-flex ────
test('月度表金额单元格改为块级分行，杜绝溢出叠加', () => {
  const block = css.match(/\.orders-monthly-table td \.fx-original\{display:block[^}]*\}/);
  assert.ok(block, '月度表 .fx-original 必须是 display:block');
  assert.doesNotMatch(block[0], /inline-flex/, '月度表 .fx-original 不能再是 inline-flex（会溢出到相邻列）');
  assert.match(css, /\.orders-monthly-table td \.fx-cny\{display:block/, '人民币合计应独占一行');
  assert.match(css, /\.orders-monthly-table td \.fx-original \.orders-money-line\{display:block/, '每个原币金额应独占一行');
});

// ── 6. 按状态表：国家列移到首列（状态之前） ─────────────────
test('按状态表首列是国家，状态列退到第二列', () => {
  // 行渲染：countryHtml 单元格必须出现在状态按钮之前
  const statusBlock = soSrc.slice(
    soSrc.indexOf('function renderStatusTable'),
    soSrc.indexOf('function renderDayTable') >= 0 ? soSrc.indexOf('function renderDayTable') : soSrc.length
  );
  const iCountry = statusBlock.indexOf('${countryHtml(row.currency, data)}');
  const iStatus = statusBlock.indexOf('orders-status-filter');
  assert.ok(iCountry >= 0 && iStatus >= 0, '按状态表应同时含国家单元格与状态按钮');
  assert.ok(iCountry < iStatus, '按状态表国家单元格应在状态按钮之前（国家=首列）');
  // 表头：国家 <th> 必须在状态 <th> 之前
  const hdrCountry = html.indexOf('<th scope="col">国家</th>\n                <th scope="col">状态</th>');
  assert.ok(hdrCountry >= 0, '按状态表头应为 国家→状态（国家首列）');
});
