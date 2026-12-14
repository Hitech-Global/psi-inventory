'use strict';

/**
 * TikTok 订单页的**前端渲染行为**测试。
 *
 * 为什么单独测渲染（而不是只看 HTML 里有没有那几个 id）：
 *   tiktok-orders-page.test.cjs 已经查过「页面上有按状态表、按天表、明细表」，
 *   但那是**结构断言** —— 页面里摆一张空表也算数。
 *   真正要紧的性质是「后端给了数据，页面上就要**看得见**」：
 *   按状态表要有行、按天表要有行、明细表要有订单号、订单号点了要能打开详情。
 *   这四件事只存在于最终产出的 HTML 里，结构断言看不出来。
 *
 * 这里加载**真实的** tiktok-ui-v1.js，用一个极小的 DOM 替身渲染，
 * 再检查产出的标记 —— 与 tiktok-diagnosis-render.test.cjs 同一套路。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const uiSource = fs.readFileSync(path.join(__dirname, '..', 'web', 'tiktok-ui-v1.js'), 'utf8');

const registry = new Map();

function makeElement(tag = 'div') {
  return {
    tagName: tag.toUpperCase(),
    innerHTML: '',
    className: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    classList: {
      _set: new Set(),
      add(name) { this._set.add(name); },
      remove(name) { this._set.delete(name); },
      toggle(name, force) {
        if (force === undefined) {
          if (this._set.has(name)) this._set.delete(name); else this._set.add(name);
        } else if (force) {
          this._set.add(name);
        } else {
          this._set.delete(name);
        }
      },
      contains(name) { return this._set.has(name); },
    },
    addEventListener() {},
    appendChild() {},
    removeChild() {},
    click() {},
  };
}

function byId(id) {
  if (!registry.has(id)) registry.set(id, makeElement());
  return registry.get(id);
}

global.Blob = class { constructor(parts) { this.content = parts.join(''); } };
global.URL = { createObjectURL() { return 'blob:stub'; }, revokeObjectURL() {} };
global.document = {
  body: makeElement('body'),
  createElement(tag) { return makeElement(tag); },
  querySelector(selector) { return selector.startsWith('#') ? byId(selector.slice(1)) : null; },
};
global.window = {};

// eslint-disable-next-line no-new-func
new Function('window', 'document', 'Blob', 'URL', uiSource)(
  global.window, global.document, global.Blob, global.URL,
);

const { renderOrders, openTikTokOrderDetail, exportOrdersCsv } = global.window.TikTokUI;
assert.ok(renderOrders, 'tiktok-ui-v1.js 必须导出 renderOrders');
assert.ok(openTikTokOrderDetail, 'tiktok-ui-v1.js 必须导出 openTikTokOrderDetail');
assert.ok(exportOrdersCsv, 'tiktok-ui-v1.js 必须导出 exportOrdersCsv');

// ---------------------------------------------------------------------------
// 造一份与生产同形状的载荷
// ---------------------------------------------------------------------------

const PAYLOAD = {
  total: 2546,
  page: 1,
  pageSize: 5,
  statuses: ['DELIVERED', 'COMPLETED', 'CANCELLED'],
  summary: {
    orders: 2546,
    paidOrders: 2079,
    cancelledOrders: 467,
    cancelRate: 18.34,
    units: 0,
    gmvOrderTotal: 688100749,
    revenue: 555847153,
    averageOrderValue: 267362.75,
    currency: 'UNKNOWN',
  },
  byCurrency: [{ currency: 'UNKNOWN', amount: 555847153, orders: 2546, paidOrders: 2079, averageOrderValue: 267362.75 }],
  byStatus: [
    { status: 'DELIVERED', currency: 'UNKNOWN', orders: 996, amount: 259808319 },
    { status: 'COMPLETED', currency: 'UNKNOWN', orders: 905, amount: 246428150 },
    { status: 'CANCELLED', currency: 'UNKNOWN', orders: 467, amount: 132253596 },
  ],
  byDay: [
    { date: '2026-11-15', currency: 'UNKNOWN', orders: 57, paidOrders: 41, cancelledOrders: 16, gmv: 11266589 },
    { date: '2026-11-16', currency: 'UNKNOWN', orders: 106, paidOrders: 83, cancelledOrders: 23, gmv: 20246544 },
  ],
  rows: [
    {
      orderId: '587803196669003452',
      orderStatus: 'CANCELLED',
      attributionBasis: 'order',
      channel: 'SHOP',
      currency: 'UNKNOWN',
      orderDate: '2026-12-14',
      units: 1,
      gmvOrderTotal: 274464,
      gmvSubtotal: 274464,
      gmvSettled: 0,
      shippingFee: 0,
      cancellations: 274464,
      items: [
        {
          productId: '1731568405310506077',
          skuId: '1731568427313235037',
          productName: 'Redragon IMPACT M908 Wired gaming mouse',
          skuName: 'Default',
          quantity: 1,
          unitPrice: 599000,
          discountAmount: 248600,
        },
      ],
    },
    {
      orderId: '587803196669003453',
      orderStatus: 'COMPLETED',
      attributionBasis: 'order',
      channel: 'SHOP',
      currency: 'UNKNOWN',
      orderDate: '2026-12-13',
      units: 2,
      gmvOrderTotal: 100000,
      gmvSubtotal: 100000,
      gmvSettled: 100000,
      shippingFee: 0,
      cancellations: 0,
      items: [
        {
          productId: '1731568405310506078',
          skuId: '1731568427313235038',
          productName: 'Redragon G200 mouse',
          skuName: 'Black',
          quantity: 2,
          unitPrice: 50000,
          discountAmount: 0,
        },
      ],
    },
  ],
};

renderOrders(PAYLOAD);

// ---------------------------------------------------------------------------
// ① 按状态汇总表
// ---------------------------------------------------------------------------
const statusHtml = byId('tiktokOrdersStatusTable').innerHTML;
assert.match(statusHtml, /DELIVERED/, '按状态表要列出状态');
assert.match(statusHtml, /COMPLETED/, '按状态表要列出状态');
assert.match(statusHtml, /CANCELLED/, '按状态表要列出状态');
assert.match(statusHtml, /996/, '按状态表要给出该状态的订单数');
assert.match(statusHtml, /259,?808,?319/, '按状态表要给出该状态的金额');
assert.match(statusHtml, /%/, '按状态表要给出占比');
assert.doesNotMatch(statusHtml, /class="empty"/, '有数据时按状态表不能是空态');
// ★ 币种拿不到时显示「—」，**不能把 UNKNOWN 摆到页面上** ——
//   那是内部的占位值，用户看不懂；Shopee 订单页也是用「—」表示没有。
assert.doesNotMatch(statusHtml, /UNKNOWN/, '页面上不该出现 UNKNOWN 这种内部占位值');
assert.match(statusHtml, /—/, '币种未知时要用「—」占位');

// ---------------------------------------------------------------------------
// ② 按天汇总表
// ---------------------------------------------------------------------------
const dayHtml = byId('tiktokOrdersDayTable').innerHTML;
assert.match(dayHtml, /2026-11-15/, '按天表要列出日期');
assert.match(dayHtml, /2026-11-16/, '按天表要列出日期');
assert.match(dayHtml, /57/, '按天表要给出当天的订单数');
assert.match(dayHtml, /41/, '按天表要给出当天已付款的订单数');
assert.match(dayHtml, /16/, '按天表要给出当天已取消的订单数');
assert.match(dayHtml, /11,?266,?589/, '按天表要给出当天营业额');
assert.doesNotMatch(dayHtml, /class="empty"/, '有数据时按天表不能是空态');
assert.doesNotMatch(dayHtml, /UNKNOWN/, '页面上不该出现 UNKNOWN 这种内部占位值');

// ---------------------------------------------------------------------------
// ③ 订单明细表
// ---------------------------------------------------------------------------
const headHtml = byId('tiktokOrdersHead').innerHTML;
for (const column of ['订单号', '店铺', '状态', '下单时间', '金额', '商品数']) {
  assert.match(headHtml, new RegExp(column), '明细表要有「' + column + '」这一列');
}

const bodyHtml = byId('tiktokOrdersBody').innerHTML;
assert.match(bodyHtml, /587803196669003452/, '明细表要列出订单号');
assert.match(bodyHtml, /587803196669003453/, '明细表要列出订单号');
assert.match(bodyHtml, /tiktok-order-link/, '订单号要渲染成可点的链接');
assert.match(bodyHtml, /data-order-id="587803196669003452"/,
  '订单号链接要带上订单号，点了才知道打开哪一笔');
// ★ 明细表**只有「商品数」这一列**，不摆商品名 —— 一行摆不下那么长的商品名。
//   商品名在详情弹窗里才展开（见下面第 ④ 段）。
assert.match(bodyHtml, /<td class="num">1<\/td>/, '明细表要给出该订单的商品数');
assert.doesNotMatch(bodyHtml, /Redragon/, '明细表不该把商品名摊开占版面');
assert.doesNotMatch(bodyHtml, /class="empty"/, '有数据时明细表不能是空态');

// ★ 空态也要说人话 —— 用户得知道是没数据，还是没同步
renderOrders({ ...PAYLOAD, total: 0, rows: [], byStatus: [], byDay: [] });
assert.match(byId('tiktokOrdersBody').innerHTML, /这个区间没有订单/,
  '没有订单时要说清楚是空区间，并提示可以同步');

// ---------------------------------------------------------------------------
// ④ 点击订单号 → 订单详情
// ---------------------------------------------------------------------------
renderOrders(PAYLOAD);
byId('orderDetailModal').classList.add('hidden');
openTikTokOrderDetail('587803196669003452');
assert.ok(!byId('orderDetailModal').classList.contains('hidden'),
  '点了订单号，详情弹窗必须打开');
const detailHtml = byId('orderDetailBody').innerHTML;
assert.match(detailHtml, /Redragon IMPACT M908/, '详情里要有商品名');
assert.match(detailHtml, /Default/, '详情里要有 SKU');
assert.match(detailHtml, /599,?000/, '详情里要有单价');
assert.match(detailHtml, /248,?600/, '详情里要有折扣');

// ★ 不存在的订单号不能把弹窗打开（否则会弹一个空壳）
byId('orderDetailModal').classList.add('hidden');
openTikTokOrderDetail('not-a-real-order-id');
assert.ok(byId('orderDetailModal').classList.contains('hidden'),
  '订单号不在当前页数据里时，不应该打开详情弹窗');

// ---------------------------------------------------------------------------
// ⑤ 分页与导出
// ---------------------------------------------------------------------------
renderOrders(PAYLOAD);
assert.match(byId('tiktokOrdersListInfo').textContent, /共 2,?546 笔/,
  '明细表上方要给出总笔数');
assert.match(byId('tiktokOrdersPageInfo').textContent, /第 1 \/ 510 页/,
  '分页信息要给出总页数');
assert.strictEqual(byId('tiktokOrdersPrevBtn').disabled, true, '第 1 页的「上一页」要禁用');
assert.strictEqual(byId('tiktokOrdersNextBtn').disabled, false, '还有下一页时「下一页」不能禁用');

const blobs = [];
global.Blob = class { constructor(parts) { this.content = parts.join(''); blobs.push(this.content); } };
new Function('window', 'document', 'Blob', 'URL', uiSource)(
  global.window, global.document, global.Blob, global.URL,
);
global.window.TikTokUI.renderOrders(PAYLOAD);
global.window.TikTokUI.exportOrdersCsv();
assert.ok(blobs.length > 0, '导出 CSV 应该产生一个文件');
const csv = blobs[blobs.length - 1];
assert.match(csv, /订单号/, 'CSV 要有表头');
assert.match(csv, /587803196669003452/, 'CSV 要含当前页的订单号');
assert.match(csv, /Redragon IMPACT M908/, 'CSV 要含商品名');

process.stdout.write('tiktok orders render tests passed\n');
