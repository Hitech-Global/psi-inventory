'use strict';

/**
 * 视频与直播页 · 表格列对齐。
 *
 * ★ 以前封面单元格自己带了 <td>，renderTable 又包了一层 —— 生成
 *   <td><td class="content-thumb-cell">…</td></td>。浏览器解析时会把每行
 *   拆出一个多余的单元格，数据整行比表头往右错一列（表头和内容对不上）。
 * ★ 这里直接数表头 <th> 与每行 <td> 的数量，并确保不再出现嵌套的 td。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'web/shop-content-ui-v1.js'), 'utf8');

function makeNode() {
  return {
    innerHTML: '', textContent: '', value: '', attrs: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, setAttribute() {}, click() {},
  };
}

function render(data) {
  const nodes = new Map();
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
    createElement() { return makeNode(); },
  };
  const window = { addEventListener() {}, dispatchEvent() {} };
  const sandbox = {
    window, document, console,
    Blob: class {}, URL: { createObjectURL() { return ''; }, revokeObjectURL() {} },
    Event: class {},
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  window.ShopeeShopContent.render(data);
  return {
    head: document.querySelector('#contentVideoHead').innerHTML,
    body: document.querySelector('#contentVideoBody').innerHTML,
  };
}

const SHOPS = [{ shopId: 1, displayName: 'Redragon Indonesia OS', currency: 'IDR' }];

test('vm：视频表现表 表头列数 = 每行单元格数，且没有嵌套 td', () => {
  const { head, body } = render({
    shops: SHOPS, fx: { missingCurrencies: [] },
    videos: [
      { shopId: 1, eventDate: '2026-12-03', videoId: 'v1', title: 'Mouse', durationSeconds: 16, views: 243, completionRate: 0.156, watchDurationSeconds: 5, likes: 0, shares: 1, comments: 1, unitsSold: 2, orders: 2, sales: 406200, salesCny: 180, coverImageUrl: 'https://example.com/c.jpg' },
      { shopId: 1, eventDate: '2026-12-03', videoId: 'v2', title: 'Keyboard', durationSeconds: 20, views: 33, completionRate: 0.152, watchDurationSeconds: 5, likes: 0, shares: 1, comments: 0, unitsSold: 0, orders: 0, sales: 0, salesCny: 0, coverImageUrl: null },
    ],
    videoDaily: [], sessions: [], shopLivestreamDaily: [],
    affiliateDaily: [], affiliateContent: [], affiliatePartners: [],
  });

  const thCount = (head.match(/<th\b/g) || []).length;
  const rows = body.match(/<tr>[\s\S]*?<\/tr>/g) || [];
  assert.equal(rows.length, 2, '两行数据');
  for (const row of rows) {
    assert.equal((row.match(/<td\b/g) || []).length, thCount, '每行的单元格数要和表头列数一致');
  }
  assert.ok(!/<td[^>]*>\s*<td/.test(body), '不能出现 <td><td> 嵌套（浏览器会多拆出一个单元格）');
  assert.match(rows[0], /^<tr><td>—<\/td><td class="content-thumb-cell"><a class="content-thumb-link"/, '首列是国家，封面内容落在第二个 <td> 里');
  assert.match(rows[1], /^<tr><td>—<\/td><td class="content-thumb-cell"><span class="content-thumb content-thumb--empty" title="[^"]*">暂无封面<\/span><\/td>/, '没有封面时占位块也在第二个 <td> 里，并显示「暂无封面」小字');
  assert.equal((head.match(/<th\b/g) || []).length, 19, '表头列数 = 19（国家 + 封面 + 视频 + 店铺 + 数据日期 + 时长/观看/完播/平均观看 + 点赞/分享/评论 + 销量/订单/销售额 + 确认订单/确认销量/确认销售额 + 类型）');
});
