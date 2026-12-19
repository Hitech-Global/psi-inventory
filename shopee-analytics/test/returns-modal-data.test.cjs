'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function makeClassList() {
  const set = new Set();
  return {
    add(...n) { n.forEach(x => set.add(x)); },
    remove(...n) { n.forEach(x => set.delete(x)); },
    toggle(n, f) { const on = f === undefined ? !set.has(n) : !!f; if (on) set.add(n); else set.delete(n); return on; },
    contains(n) { return set.has(n); },
  };
}
function makeNode(id) {
  const node = {
    id, value: '', textContent: '', innerHTML: '', dataset: {}, classList: makeClassList(),
    listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; },
    removeAttribute() {}, setAttribute() {}, querySelectorAll() { return []; },
    querySelector() { return null; }, closest() { return null; }, contains() { return false; },
  };
  return node;
}

test('退货明细弹窗读取 /order-returns 的 returns 字段（而非空 rows）', async () => {
  const src = read('web/orders-manage-ui-v1.js');
  const nodes = new Map();
  nodes.set('#orderReturnsModal', makeNode('orderReturnsModal'));
  nodes.set('#orderReturnsBody', makeNode('orderReturnsBody'));
  nodes.set('#orderReturnsSource', makeNode('orderReturnsSource'));
  nodes.set('#orderReturnsTitle', makeNode('orderReturnsTitle'));
  nodes.get('#orderReturnsModal').classList.add('hidden');
  const $ = sel => nodes.get(sel) || null;
  const requests = [];
  const rendered = [];
  const payload = {
    shops: [{ shopId: 1, shopName: 'Netac Indonesia Official', countryCode: 'ID', currency: 'IDR', timezone: 'Asia/Jakarta' }],
    returns: [
      { shopId: 1, returnSn: 'R-1', orderSn: '2612162AC6B41E', status: 'PROCESSED', currency: 'IDR', refundAmount: 5000, createTime: 1788000000, updateTime: 1788003600, textReason: '不想要了', items: [{ name: 'Lampu', quantity: 1 }] },
      { shopId: 1, returnSn: 'R-2', orderSn: '2612162AC6B41EX', status: 'PROCESSED', currency: 'IDR', refundAmount: 1000, createTime: 1788000000, updateTime: null, items: [] },
    ],
    pagination: { page: 1, pageSize: 100, total: 2, totalPages: 1 },
  };
  const sandbox = {
    window: { addEventListener() {}, currentFilters: null },
    document: { querySelector: $, querySelectorAll() { return []; }, addEventListener() {} },
    URLSearchParams, console, setTimeout, clearTimeout,
    fetch: async (url) => {
      requests.push(String(url));
      return { ok: true, status: 200, json: async () => payload };
    },
  };
  sandbox.window.renderErpReturnsInto = (data, options) => {
    rendered.push({ data, options });
    const tbody = makeNode('orderReturnsRows');
    tbody.innerHTML = (data.returns || []).map(r => `<tr><td>${r.returnSn}</td></tr>`).join('');
    nodes.set('#orderReturnsRows', tbody);
  };
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'orders-manage-ui-v1.js' });
  await sandbox.window.OrdersManage.openReturnsModal('2612162AC6B41E');
  assert.match(requests[0], /\/api\/shopee-analytics\/order-returns\?/);
  assert.match(requests[0], /search=2612162AC6B41E/);
  const html = nodes.get('#orderReturnsBody').innerHTML;
  assert.doesNotMatch(html, /没有查到该订单的退货退款记录/);
  // 弹窗使用与 ERP 退货表一致的表头。
  for (const label of ['国家', '店铺', '退货单 / 订单', '状态', '原因', '退款金额', '退货商品', '申请 / 更新']) {
    assert.ok(html.includes(`<th scope="col">${label}</th>`), `弹窗表头缺少 ${label}`);
  }
  assert.match(html, /<tbody id="orderReturnsRows"><\/tbody>/);
  // 列宽按内容分配（8 列总和 = 表格最小宽度 1266）。
  const widths = [...html.matchAll(/<col style="width:(\d+)px">/g)].map(m => Number(m[1]));
  assert.deepEqual(widths, [112, 150, 220, 84, 190, 140, 260, 110]);
  assert.equal(widths.reduce((a, b) => a + b, 0), 1266);
  // 精确过滤后交给 ERP 表格渲染器：只含本订单 R-1，相似订单号 R-2 被剔除。
  assert.equal(rendered.length, 1, '应调用一次 ERP 退货表渲染器');
  assert.equal(rendered[0].options.standalone, true);
  assert.equal(rendered[0].options.rowsSelector, '#orderReturnsRows');
  assert.deepEqual([...rendered[0].data.returns].map(r => r.returnSn), ['R-1']);
  assert.equal(rendered[0].data.shops.length, 1);
  assert.equal(rendered[0].data.shops[0].shopId, 1);
  assert.match(nodes.get('#orderReturnsRows').innerHTML, /R-1/);
  assert.match(nodes.get('#orderReturnsSource').textContent, /共关联 1 笔退货退款/);
});

test('弹窗样式：单元格换行、列宽与弹窗宽度约束齐全', () => {
  const css = read('web/styles.css');
  assert.match(css, /\.order-returns-modal\{width:min\(1360px,96vw\)\}/);
  assert.match(css, /\.order-returns-modal \.apps-table\{min-width:1266px\}/);
  assert.match(css, /\.order-returns-modal \.apps-table tbody td\{[^}]*white-space:normal/);
  assert.match(css, /\.order-returns-modal \.apps-table tbody td\{[^}]*vertical-align:top/);
  assert.match(css, /\.order-returns-modal \.erp-return-item strong\{flex:0 0 100%/);
});

test('首页引用的订单管理脚本版本已更新', () => {
  const html = read('web/index.html');
  assert.match(html, /orders-manage-ui-v1\.js\?v=20261219-return-modal-layout2/);
  assert.match(read('web/orders-manage-ui-v1.js'), /data\.returns \|\| data\.rows/);
});
