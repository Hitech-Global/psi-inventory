'use strict';

/**
 * 订单管理（卡片式列表）测试。
 *
 * 覆盖：
 *   1. 接线：第三个页签 / 面板容器 / 脚本 / 新接口；
 *   2. 纯函数 buildOrderCard：item_list 数组与字符串、SKU 回退、退货 / 取消件数；
 *   3. 前端 renderCards（vm 加载真实脚本）：卡片结构、金额、转义、空态。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const router = fs.readFileSync(path.join(root, 'src/http-router.js'), 'utf8');
const repo = fs.readFileSync(path.join(root, 'src/query-repository.js'), 'utf8');
const insights = fs.readFileSync(path.join(root, 'web/orders-insights-ui-v1.js'), 'utf8');
const manageUi = fs.readFileSync(path.join(root, 'web/orders-manage-ui-v1.js'), 'utf8');
const { buildOrderCard, parseItemList } = require('../src/order-cards-service');

// ── 1. 接线 ─────────────────────────────────────────────
assert.match(html, /data-orders-tab="manage"[^>]*>订单管理<\/button>/, '缺少「订单管理」页签');
for (const id of [
  'ordersManagePanel', 'ordersManageReturnTabs', 'ordersManageStatusTabs', 'ordersManageSearch', 'ordersManageQueryBtn',
  'ordersManageNotice', 'ordersManageList', 'ordersManageInfo', 'ordersManagePrev', 'ordersManageNext',
]) {
  assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
}
assert.match(html, /<script src="\/orders-manage-ui-v1\.js\?v=20261223-remove-returns-tab" defer><\/script>/, '缺少订单管理 UI 脚本或缓存版本');
assert.match(insights, /window\.OrdersManage\?\.load\(\)/, '筛选刷新未触发订单管理模块');
assert.match(router, /router\.get\('\/orders\/cards'/, '缺少订单卡片接口');
assert.match(router, /buildOrderCard\(row\)/, '订单卡片接口未使用归一化函数');
assert.match(router, /listOrderCards\(/, '订单卡片接口未调用查询');
assert.match(repo, /async listOrderCards\(/, 'query-repository 缺少 listOrderCards');
assert.match(repo, /returnFilter === 'with_returns'/, '订单查询缺少有退货退款筛选');
assert.match(repo, /returnFilter === 'without_returns'/, '订单查询缺少无退货退款筛选');
assert.match(repo, /returnCounts:/, '订单查询缺少售后筛选计数');
assert.match(router, /return_filter/, '订单卡片接口未接收售后筛选');
assert.match(router, /listForOrderCards\(/, '订单卡片接口未加载退货摘要');
const returnRepo = fs.readFileSync(path.join(root, 'src/return-repository.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
assert.match(returnRepo, /async listForOrderCards\(/, '退货仓库缺少订单卡片摘要查询');
assert.match(manageUi, /window\.OrdersManage\s*=\s*\{/, '订单管理模块未导出全局');

// ── 2. buildOrderCard ───────────────────────────────────
const rawRow = {
  shop_id: '1200242732',
  order_sn: '2612150T5FCT58',
  order_status: 'READY_TO_SHIP',
  currency: 'IDR',
  total_amount: '552103.000000',
  created_at: '2026-12-15T17:01',
  updated_at: '2026-12-15T17:30',
  ship_by_at: '2026-12-16T23:59',
  days_to_ship: '2',
  cod: 'false',
  message_to_seller: '',
  item_list: JSON.stringify([{
    item_name: 'Redragon M916 Mouse',
    model_name: 'Black',
    item_sku: 'RDM916',
    model_sku: 'RDM916-BK',
    model_quantity_purchased: 2,
    model_discounted_price: 222900,
    model_original_price: 399000,
    image_info: { image_url: 'https://cf.shopee.co.id/file/x_tn' },
    returned_qty: 1,
    return_requested_qty: 0,
    cancelled_qty: 0,
  }]),
};

test('item_list 字符串会被解析；SKU 优先 model_sku；退货件数累加', () => {
  const card = buildOrderCard(rawRow);
  assert.equal(card.shopId, 1200242732);
  assert.equal(card.orderSn, '2612150T5FCT58');
  assert.equal(card.orderStatus, 'READY_TO_SHIP');
  assert.equal(card.isRefundStatus, false);
  assert.equal(card.totalAmount, 552103);
  assert.equal(card.createdAt, '2026-12-15T17:01');
  assert.equal(card.shipByAt, '2026-12-16T23:59');
  assert.equal(card.daysToShip, 2);
  assert.equal(card.isCod, false);
  assert.equal(card.items.length, 1);
  assert.equal(card.items[0].name, 'Redragon M916 Mouse');
  assert.equal(card.items[0].modelName, 'Black');
  assert.equal(card.items[0].sku, 'RDM916-BK');
  assert.equal(card.items[0].quantity, 2);
  assert.equal(card.items[0].unitPrice, 222900);
  assert.equal(card.items[0].originalPrice, 399000);
  assert.equal(card.items[0].imageUrl, 'https://cf.shopee.co.id/file/x_tn');
  assert.equal(card.totalQuantity, 2);
  assert.equal(card.refundQty, 1);
  assert.equal(card.cancelledQty, 0);
});

test('model_sku 为空时回退 item_sku；TO_RETURN 标记退款状态', () => {
  const card = buildOrderCard({
    ...rawRow,
    order_status: 'TO_RETURN',
    cod: 'true',
    item_list: [{
      item_name: '键盘', item_sku: 'ITEM-1', model_sku: '',
      model_quantity_purchased: 1, return_requested_qty: 3, returned_qty: 0, cancelled_qty: 2,
    }],
  });
  assert.equal(card.items[0].sku, 'ITEM-1');
  assert.equal(card.refundQty, 3);
  assert.equal(card.cancelledQty, 2);
  assert.equal(card.isRefundStatus, true);
  assert.equal(card.isCod, true);
});

test('item_list 缺失 / 坏 JSON 时给空数组与 0 件，不抛错、不编数', () => {
  assert.deepEqual(Array.from(parseItemList(null)), []);
  assert.deepEqual(Array.from(parseItemList('{bad json')), []);
  const card = buildOrderCard({ order_sn: 'X1', order_status: 'CANCELLED', currency: 'IDR', total_amount: null });
  assert.equal(card.items.length, 0);
  assert.equal(card.itemCount, 0);
  assert.equal(card.totalQuantity, 0);
  assert.equal(card.refundQty, 0);
  assert.equal(card.totalAmount, null);
});

// ── 3. 前端 renderCards（vm 加载真实脚本）─────────────────
function loadManage() {
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '', disabled: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, setAttribute() {}, querySelectorAll() { return []; },
    querySelector() { return null; },
  });
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
  };
  const window = { addEventListener() {} };
  const sandbox = { window, document, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(manageUi, sandbox, { filename: 'orders-manage-ui-v1.js' });
  return { api: window.OrdersManage, nodes };
}

const { api, nodes } = loadManage();

test('卡片渲染：状态、订单号、商品图、规格 / SKU、数量、金额、退货标签', () => {
  assert.ok(api && typeof api.renderCards === 'function', 'OrdersManage.renderCards 未导出');
  api.renderCards({
    total: 1, page: 1, pageSize: 20,
    statusCounts: [{ status: 'READY_TO_SHIP', count: 1 }],
    rows: [{
      ...buildOrderCard(rawRow),
      shopName: 'Redragon Official ID',
    }],
  });
  const out = nodes.get('#ordersManageList').innerHTML;
  assert.match(out, /class="order-card"/);
  assert.match(out, /待出货/, '状态应显示中文');
  assert.match(out, /2612150T5FCT58/);
  assert.match(out, /Redragon Official ID/);
  assert.match(out, /下单 2026-12-15 17:01/);
  assert.match(out, /Redragon M916 Mouse/);
  assert.match(out, /https:\/\/cf\.shopee\.co\.id\/file\/x_tn/);
  assert.match(out, /规格：Black/);
  assert.match(out, /SKU：RDM916-BK/);
  assert.match(out, /× 2/);
  assert.match(out, /222,900/, '单价应按千分位显示');
  assert.match(out, /552,103/);
  assert.match(out, /IDR/);
  // ★ 商品行退货件数按 returnedQty / returnRequestedQty / cancelledQty 分别标注
  //   （以前合成一个「退货 N 件」，已退与申请中分不清）。
  assert.match(out, /已退 1 件/, '已退件数应按 returnedQty 显示');
  assert.match(out, /出货时限/);
  assert.match(out, /2026-12-16 23:59/);
  assert.match(out, /order-card-detail/, '卡片应有查看详情按钮');

  // 状态筛选条：全部 + 待出货（计数来自接口）
  const tabs = nodes.get('#ordersManageStatusTabs').innerHTML;
  assert.match(tabs, /全部/);
  assert.match(tabs, /data-manage-status="READY_TO_SHIP"/);
  assert.match(tabs, /订单管理|待出货/);
});

test('卡片渲染：商品名里的 HTML 会被转义', () => {
  api.renderCards({
    total: 1, page: 1, pageSize: 20, statusCounts: [],
    rows: [{
      ...buildOrderCard({
        ...rawRow,
        item_list: [{ item_name: '<img src=x onerror=alert(1)>', model_quantity_purchased: 1 }],
      }),
      shopName: '<b>店</b>',
    }],
  });
  const out = nodes.get('#ordersManageList').innerHTML;
  assert.ok(!out.includes('<img src=x onerror=alert(1)>'), '商品名未转义');
  assert.ok(out.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!out.includes('<b>店</b>'), '店铺名未转义');
});

test('空列表显示空态而非 0 张卡片', () => {
  api.renderCards({ total: 0, page: 1, pageSize: 20, statusCounts: [], rows: [] });
  const out = nodes.get('#ordersManageList').innerHTML;
  assert.match(out, /orders-manage-empty/);
  assert.ok(!out.includes('class="order-card"'));
});

test('statusText：已取消 / 待付款显示中文，未知状态原样返回', () => {
  assert.equal(api.statusText('CANCELLED'), '已取消');
  assert.equal(api.statusText('UNPAID'), '待付款');
  assert.equal(api.statusText('SOME_NEW'), 'SOME_NEW');
});

test('售后筛选条显示全部 / 有退货退款 / 无退货退款及接口计数', () => {
  api.renderCards({
    total: 1, page: 1, pageSize: 20, statusCounts: [], rows: [],
    returnCounts: { all: 9, withReturns: 4, withoutReturns: 5 },
  });
  const out = nodes.get('#ordersManageReturnTabs').innerHTML;
  assert.match(out, /全部订单/);
  assert.match(out, /data-manage-return="with_returns"/);
  assert.match(out, /data-manage-return="without_returns"/);
  assert.match(out, />4<\/span>/);
  assert.match(out, />5<\/span>/);
});

test('订单卡片展示关联退货单数、状态、分币种退款金额与明细入口', () => {
  api.renderCards({
    total: 1, page: 1, pageSize: 20, statusCounts: [], returnCounts: { all: 1, withReturns: 1, withoutReturns: 0 },
    rows: [{
      ...buildOrderCard(rawRow),
      shopName: 'Redragon Official ID',
      returnSummary: {
        count: 2,
        statuses: ['COMPLETED', 'ACCEPTED'],
        latestReturnSn: 'RET-2',
        latestStatus: 'COMPLETED',
        refunds: [
          { currency: 'IDR', amount: 125000, amountCny: 56.25, hasAmount: true },
          { currency: 'MYR', amount: 20, amountCny: 30, hasAmount: true },
        ],
      },
    }],
  });
  const out = nodes.get('#ordersManageList').innerHTML;
  assert.match(out, /关联退货 2 笔/);
  assert.match(out, /退货退款 2 笔/);
  assert.match(out, /已完成 \/ 已接受/);
  assert.match(out, /125,000/);
  assert.match(out, /MYR/);
  assert.match(out, /order-card-returns/);
  assert.match(out, /data-return-order-sn="2612150T5FCT58"/);

  // 布局：退货摘要移出侧栏、放在卡片主体下方的横向条，侧栏只留金额与标签；
  // 查看详情挪到卡片头部，避免侧栏把整张卡片撑高留下大片空白。
  const aside = out.match(/<aside class="order-card-side">[\s\S]*?<\/aside>/)[0];
  assert.doesNotMatch(aside, /order-card-return-summary/, '退货摘要不应再占用侧栏高度');
  assert.doesNotMatch(aside, /order-card-returns/, '退货明细按钮不应留在侧栏');
  assert.doesNotMatch(aside, /order-card-detail/, '查看详情按钮不应留在侧栏');
  assert.ok(out.indexOf('order-card-return-summary') > out.indexOf('</aside>'), '退货摘要应位于卡片主体之后');
  const head = out.match(/<header class="order-card-head">[\s\S]*?<\/header>/)[0];
  assert.match(head, /order-card-detail/, '查看详情按钮应在卡片头部');
  assert.match(css, /\.order-card-head-side\{display:flex/);
  assert.match(css, /\.order-card-return-summary\{display:flex;align-items:center;flex-wrap:wrap/);
  assert.match(css, /\.order-card-side\{[^}]*padding:10px 12px/);
  assert.match(css, /\.order-card-total\{display:flex;align-items:baseline;justify-content:space-between/);
});
