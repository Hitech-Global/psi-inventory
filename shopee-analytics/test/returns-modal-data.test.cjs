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
  const payload = {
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
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'orders-manage-ui-v1.js' });
  await sandbox.window.OrdersManage.openReturnsModal('2612162AC6B41E');
  assert.match(requests[0], /\/api\/shopee-analytics\/order-returns\?/);
  assert.match(requests[0], /search=2612162AC6B41E/);
  const html = nodes.get('#orderReturnsBody').innerHTML;
  assert.doesNotMatch(html, /没有查到该订单的退货退款记录/);
  assert.match(html, /R-1/, '应展示本订单的退货单');
  assert.doesNotMatch(html, /R-2/, '相似订单号的其它单不应混入');
  assert.match(nodes.get('#orderReturnsSource').textContent, /共关联 1 笔退货退款/);
});

test('首页引用的订单管理脚本版本已更新', () => {
  const html = read('web/index.html');
  assert.match(html, /orders-manage-ui-v1\.js\?v=20261219-return-modal-data/);
  assert.match(read('web/orders-manage-ui-v1.js'), /data\.returns \|\| data\.rows/);
});
