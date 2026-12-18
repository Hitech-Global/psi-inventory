'use strict';

/**
 * 回归测试：订单统计「按状态」表按国家分组渲染。
 *
 * 事故现象：按状态表里 ID 已完成、ID 待确认、ID 已发货、ID 已取消、MY 已完成、
 *           TH 已完成、MY 已发货 …… 各国状态按订单数混排，看不出某国各状态各占多少。
 * 修复：按币种推国家分组，组头写「国家 + 币种 + 合计 N 单 + 折人民币 ¥X」，
 *       组内状态行紧随其后；组间按订单数降序；认不出国家的归入最后一组显示「—」。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SHOP_DIR = '/Users/martin/shopee';
const COPIES = ['psi-inventory', 'psi-inventory-system-audit', 'psi-inventory-tiktok-marketing'];
const root = path.join(__dirname, '..');
const uiSrc = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');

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
  return {
    innerHTML: '', textContent: '', value: '', className: '',
    classList: makeClassList(),
    addEventListener() {}, setAttribute() {},
    querySelectorAll() { return []; }, querySelector() { return null; },
  };
}
function renderWith(byStatus) {
  const nodes = new Map();
  const document = {
    querySelector(sel) {
      if (!nodes.has(sel)) nodes.set(sel, makeNode());
      return nodes.get(sel);
    },
    querySelectorAll() { return []; },
  };
  const window = { addEventListener() {} };
  const sandbox = { window, document, URLSearchParams, console, fetch: async () => ({ ok: true, json: async () => ({}) }) };
  vm.createContext(sandbox);
  vm.runInContext(uiSrc, sandbox, { filename: 'shop-orders-ui-v1.js' });
  sandbox.window.ShopeeOrders.render({
    startDate: '2026-11-18', endDate: '2026-12-17',
    shops: [{ shopId: 1, countryCode: 'ID', currency: 'IDR' }],
    summary: { orders: 230, paidOrders: 200, cancelledOrders: 58 },
    byCurrency: [], byDay: [], rows: [], total: 0, page: 1, pageSize: 50,
    byStatus,
  });
  return nodes.get('#ordersStatusTable').innerHTML;
}

test('按状态表按国家分组：组头带合计，组内状态行不再跨国家交错', () => {
  const html = renderWith([
    { status: 'COMPLETED', currency: 'IDR', orders: 69, amount: 189208103, amountCny: 70077 },
    { status: 'TO_CONFIRM_RECEIVE', currency: 'IDR', orders: 52, amount: 125129737, amountCny: 46344 },
    { status: 'SHIPPED', currency: 'IDR', orders: 47, amount: 95695324, amountCny: 35443 },
    { status: 'CANCELLED', currency: 'IDR', orders: 41, amount: 1361059, amountCny: 504 },
    { status: 'COMPLETED', currency: 'MYR', orders: 10, amount: 7288.46, amountCny: 10718 },
    { status: 'TO_CONFIRM_RECEIVE', currency: 'MYR', orders: 53, amount: 3707.43, amountCny: 5452 },
    { status: 'COMPLETED', currency: 'THB', orders: 48, amount: 29217, amountCny: 5740 },
    { status: 'SHIPPED', currency: 'MYR', orders: 18, amount: 1200.79, amountCny: 1766 },
    { status: 'CANCELLED', currency: 'MYR', orders: 17, amount: 1136.27, amountCny: 1671 },
    { status: 'TO_CONFIRM_RECEIVE', currency: 'THB', orders: 17, amount: 7460, amountCny: 1466 },
    { status: 'CANCELLED', currency: 'THB', orders: 13, amount: 7071, amountCny: 1389 },
  ]);

  const heads = html.split('<tr class="orders-status-group-row">').length - 1;
  assert.equal(heads, 3, 'ID / MY / TH 应各有一个组头行');

  // 组头顺序按订单数降序：ID(209) > MY(98) > TH(78)
  const iId = html.indexOf('印度尼西亚');
  const iMy = html.indexOf('马来西亚');
  const iTh = html.indexOf('泰国');
  assert.ok(iId >= 0 && iMy > iId && iTh > iMy, '组顺序应按订单数降序 ID → MY → TH');

  // 组头合计：ID 69+52+47+41=209 单，折人民币 70077+46344+35443+504=152,368
  const groups = html.split('<tr class="orders-status-group-row">').slice(1);
  assert.match(groups[0], /印度尼西亚[\s\S]*IDR · 合计 209 单 · 折人民币 ¥152,368/, 'ID 组头应带 209 单与折人民币合计');
  assert.match(groups[1], /马来西亚[\s\S]*MYR · 合计 98 单 · 折人民币 ¥19,607/, 'MY 组头合计 10+53+18+17=98');
  assert.match(groups[2], /泰国[\s\S]*THB · 合计 78 单 · 折人民币 ¥8,595/, 'TH 组头合计 48+17+13=78');

  // ID 组内只应出现 ID 行的币种 IDR，直到下一个组头
  const firstGroup = groups[0].split('<tr class="orders-status-group-row">')[0].split('</table>')[0];
  const secondHeadAt = html.indexOf('<tr class="orders-status-group-row">', html.indexOf('<tr class="orders-status-group-row">') + 1);
  const firstBlock = html.slice(html.indexOf('<tr class="orders-status-group-row">'), secondHeadAt);
  assert.ok(!/MYR|THB/.test(firstBlock), 'ID 组块内不应混入 MYR / THB 行');
  assert.equal((firstBlock.match(/<tr>/g) || []).length, 4, 'ID 组应有 4 条状态行（完成后才接下一组）');
  assert.ok(firstGroup !== undefined, '组块解析正常');

  // 状态按钮仍可筛选
  assert.ok(html.includes('class="orders-status-filter"'), '状态按钮保留');
});

test('认不出国家的币种归入最后一组并显示「—」，不编造国家', () => {
  const html = renderWith([
    { status: 'COMPLETED', currency: 'IDR', orders: 5, amount: 1000, amountCny: 0.37 },
    { status: 'COMPLETED', currency: 'XYZ', orders: 1, amount: 10, amountCny: null },
  ]);
  const heads = html.split('<tr class="orders-status-group-row">').slice(1);
  assert.equal(heads.length, 2, '可识别国家一组 + 未知币种一组');
  assert.match(heads[0], /印度尼西亚/, '可识别国家排前面');
  assert.match(heads[1], /^[\s\S]*?—[\s\S]*XYZ · 合计 1 单 · 折人民币 —/, '未知币种组头国家显示「—」、折人民币显示「—」');
});

test('空态 colspan 与表头 6 列一致', () => {
  const html = renderWith([]);
  assert.match(html, /colspan="6"/, '按状态表有 6 列，空态 colspan 应为 6');
});

// ── 三副本静态守卫 ───────────────────────────────────────────
for (const d of COPIES) {
  test(`[${d}] 前端：分组渲染 + 样式 + 说明文案`, () => {
    const base = path.join(SHOP_DIR, d, 'shopee-analytics/web');
    const ui = fs.readFileSync(path.join(base, 'shop-orders-ui-v1.js'), 'utf8');
    const css = fs.readFileSync(path.join(base, 'styles.css'), 'utf8');
    const page = fs.readFileSync(path.join(base, 'index.html'), 'utf8');
    assert.match(ui, /group\.rows\.push\(row\)/, '应按国家聚合状态行');
    assert.match(ui, /groups\.values\(\)\]\.sort\(\(a, b\) => b\.orders - a\.orders\)/, '组间应按订单数降序');
    assert.match(ui, /orders-status-group-row/, '应有组头行');
    assert.match(css, /\.apps-table tbody tr\.orders-status-group-row td\{/, '应有组头行样式');
    assert.match(page, /按国家分组，组头是那个国家的合计/, '说明文案应写明按国家分组');
  });
}
