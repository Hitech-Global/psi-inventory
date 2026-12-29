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
const fxSource = fs.readFileSync(path.join(__dirname, '..', 'web', 'fx-ui-v1.js'), 'utf8');
const shopOrdersSource = fs.readFileSync(path.join(__dirname, '..', 'web', 'shop-orders-ui-v1.js'), 'utf8');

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
global.window = { addEventListener() {}, dispatchEvent() {}, localStorage: { getItem() { return 'both'; }, setItem() {} } };
global.json = async () => new Promise(() => {});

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
    { status: 'DELIVERED', currency: 'MYR', orders: 996, amount: 259808319 },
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
      shopId: '7496151954588993629',
      shopName: '[TikTok] Shop 7496151954588993629',
      orderStatus: 'CANCELLED',
      attributionBasis: 'order',
      channel: 'SHOP',
      currency: 'UNKNOWN',
      countryCode: 'MY',
      exchangeRate: 0.68,
      orderDate: '2026-12-14',
      createdAt: '2026-12-14T08:30:00.000Z',
      updatedAt: '2026-12-14T09:15:00.000Z',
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
assert.match(statusHtml, /orders-status-group-row/, '按状态表要按国家显示分组头');
assert.match(statusHtml, /马来西亚/, '国家分组头要显示国家名称');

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
// ③ 统计页订单明细表（与参考截图 / Shopee 统计页同款）
// ---------------------------------------------------------------------------
const listTableHtml = byId('tiktokOrdersListTable').innerHTML;
assert.match(listTableHtml, /587803196669003452/, '订单明细表要列出订单号');
assert.match(listTableHtml, /587803196669003453/, '订单明细表要列出第二笔订单');
assert.match(listTableHtml, /tiktok-order-link/, '订单号要可点击打开详情');
assert.match(listTableHtml, /2026-12-14 08:30/, '下单时间要显示到分钟');
assert.match(listTableHtml, /2026-12-14 09:15/, '更新时间要显示到分钟');
assert.match(listTableHtml, /Shop 7496151954588993629/, '店铺列要显示店铺');
assert.match(listTableHtml, /马来西亚/, '国家列要显示国家标签');
assert.doesNotMatch(listTableHtml, /class="empty"/, '有数据时订单明细表不能是空态');

// ---------------------------------------------------------------------------
// ④ 订单管理卡片（与 Shopee 同款布局）
// ---------------------------------------------------------------------------
const bodyHtml = byId('tiktokOrdersManageList').innerHTML;
assert.match(bodyHtml, /587803196669003452/, '订单卡片要列出订单号');
assert.match(bodyHtml, /587803196669003453/, '订单卡片要列出订单号');
assert.match(bodyHtml, /tiktok-order-link/, '订单号要渲染成可点的链接');
assert.match(bodyHtml, /data-order-id="587803196669003452"/,
  '订单号链接要带上订单号，点了才知道打开哪一笔');
assert.match(bodyHtml, /order-card-head/, '订单卡片要有页头');
assert.match(bodyHtml, /order-card-items/, '订单卡片要有商品区');
assert.match(bodyHtml, /Redragon IMPACT M908/, '订单卡片要展示商品主图旁的名称');
assert.doesNotMatch(bodyHtml, /class="orders-manage-empty"/, '有数据时订单管理不能是空态');

renderOrders({ ...PAYLOAD, total: 0, rows: [], byStatus: [], byDay: [] });
assert.match(byId('tiktokOrdersManageList').innerHTML, /没有订单/,
  '没有订单时要说清楚是空区间');
assert.match(byId('tiktokOrdersListTable').innerHTML, /没有订单/,
  '统计页订单明细表也要显示空态');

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
assert.match(detailHtml, /订单国家/, '详情里要标明订单所属国家');
assert.match(detailHtml, /MY/, '详情里要显示订单国家代码');
assert.match(detailHtml, /换算汇率/, '详情里要显示实际采用的汇率');
assert.match(detailHtml, /tk-detail-table/, '详情表格必须使用防重叠的显式列宽布局');
assert.match(detailHtml, /正在读取买家、物流、退货与结算明细/, '详情要异步读取完整字段');

const { renderTikTokOrderDetailEnriched } = global.window.TikTokUI;
renderTikTokOrderDetailEnriched({
  ...PAYLOAD.rows[0],
  paidTime: '2026-12-14T08:31:00.000Z',
  paymentMethodName: 'Credit Card',
  buyerUserId: 'buyer-1',
  recipient: { name: 'Test Buyer', phone: '60123456789', addressLine1: 'No. 1, Test Road', postalCode: '50000' },
  logistics: { shippingProvider: 'J&T', trackingNumber: 'JT123456' },
  payment: { fees: [{ label: '平台折扣', value: 10, valueCny: 15 }] },
  returns: [{ return_id: 'R-1', return_status: 'REQUESTED', return_reason_text: 'Not needed', refund_amount: { currency: 'MYR', refund_total: '20' }, refundTotalCny: 30 }],
  settlement: { currency: 'MYR', revenue_amount: '100', fee_and_tax_amount: '-10', settlement_amount: '90', sku_transactions: [] },
  tracking: [{ description: 'Package delivered', occurredAt: '2026-12-29T08:00:00.000Z', actionCode: 50101 }],
  affiliateOrders: [{ orderId: PAYLOAD.rows[0].orderId, productId: 'P-1', contentType: 'VIDEO',
    settlementStatus: 'SETTLED', commissionRate: 15.5,
    estimatedPaidCommission: { amount: 15.5, currency: 'MYR', amountCny: 31 } }],
  productDetails: [{
    id: 'P-1',
    title: 'Test Product',
    packageWeight: { unit: 'KILOGRAM', value: 0.1 },
    packageDimensions: { unit: 'CENTIMETER', width: 10, height: 10, length: 10 },
  }],
}, 'Test Shop');
const enrichedHtml = byId('orderDetailBody').innerHTML;
assert.doesNotMatch(enrichedHtml, /order-detail-row-value>/, '详情行属性引号必须完整，避免字段值被吞进属性');
assert.match(enrichedHtml, /Test Buyer/, '完整详情要显示收件人');
assert.match(enrichedHtml, /60123456789/, '完整详情要显示联系电话');
assert.match(enrichedHtml, /No. 1, Test Road/, '完整详情要显示详细地址');
assert.match(enrichedHtml, /Credit Card/, '完整详情要显示支付方式');
assert.match(enrichedHtml, /JT123456/, '完整详情要显示物流单号');
assert.match(enrichedHtml, /平台折扣/, '完整详情要显示费用拆分');
assert.match(enrichedHtml, /Not needed/, '完整详情要显示退款原因');
assert.match(enrichedHtml, /净结算/, '完整详情要显示结算金额');
assert.match(enrichedHtml, /重量 0\.1 KILOGRAM/, '包装重量必须格式化为可读文本');
assert.match(enrichedHtml, /尺寸 长 10 × 宽 10 × 高 10 CENTIMETER/, '包装尺寸必须格式化为可读文本');
assert.doesNotMatch(enrichedHtml, /&quot;unit&quot;/, '包装信息不能直接展示原始 JSON');
assert.match(enrichedHtml, /Package delivered/, '完整详情要显示物流轨迹');
assert.match(enrichedHtml, /联盟推广与佣金/, '完整详情要显示联盟佣金区块');
assert.match(enrichedHtml, /15\.5%/, '联盟佣金率必须按百分比显示');
assert.match(enrichedHtml, /商品成本与利润未由当前平台接口提供/, '不可提供的字段必须如实说明');

// ★ 不存在的订单号不能把弹窗打开（否则会弹一个空壳）
byId('orderDetailModal').classList.add('hidden');
openTikTokOrderDetail('not-a-real-order-id');
assert.ok(byId('orderDetailModal').classList.contains('hidden'),
  '订单号不在当前页数据里时，不应该打开详情弹窗');

// ---------------------------------------------------------------------------
// ⑤ 分页与导出
// ---------------------------------------------------------------------------
renderOrders(PAYLOAD);
assert.match(byId('tiktokOrdersManageInfo').textContent, /共 2,?546 笔/,
  '订单管理上方要给出总笔数');
assert.match(byId('tiktokOrdersManageInfo').textContent, /第 1 \/ 510 页/,
  '分页信息要给出总页数');
assert.strictEqual(byId('tiktokOrdersPrevBtn').disabled, true, '第 1 页的「上一页」要禁用');
assert.strictEqual(byId('tiktokOrdersNextBtn').disabled, false, '还有下一页时「下一页」不能禁用');
assert.match(byId('tiktokOrdersListInfo').textContent, /共 2,?546 笔/, '统计页订单明细要显示总笔数');
assert.strictEqual(byId('tiktokOrdersListPrevBtn').disabled, true, '统计页第 1 页的「上一页」要禁用');
assert.strictEqual(byId('tiktokOrdersListNextBtn').disabled, false, '统计页还有下一页时「下一页」不能禁用');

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

// ---------------------------------------------------------------------------
// ⑥ 统计页全量 KPI：TikTok 复用 Shopee 的卡片渲染器
// ---------------------------------------------------------------------------
new Function('window', 'document', fxSource)(global.window, global.document);
new Function('window', 'document', shopOrdersSource)(global.window, global.document);
assert.strictEqual(typeof global.window.ShopeeOrders.renderSummary, 'function');
global.window.ShopeeOrders.renderSummary({
  ...PAYLOAD,
  byCurrency: [{ currency: 'MYR', amount: 680, orders: 10, paidOrders: 8, averageOrderValue: 85, amountCny: 1000, averageOrderValueCny: 125 }],
  summary: { ...PAYLOAD.summary, gmvCny: 1000, aovCny: 125 },
}, '#tiktokOrdersSummary');
const summaryHtml = byId('tiktokOrdersSummary').innerHTML;
assert.match(summaryHtml, /kpi-count-row/, '全量 KPI 组要与 Shopee 一样按订单量分组');
assert.match(summaryHtml, /kpi-revenue-row/, '全量 KPI 组要与 Shopee 一样按营业额分组');
assert.match(summaryHtml, /订单总数/, '全量 KPI 组要显示订单总数');
assert.match(summaryHtml, /已付款/, '全量 KPI 组要显示已付款');
assert.match(summaryHtml, /营业额合计（折人民币）/, '全量 KPI 组要显示人民币合计');
assert.ok(!byId('tiktokOrdersSummary').classList.contains('hidden'), '渲染后要取消隐藏');

process.stdout.write('tiktok orders render tests passed\n');
