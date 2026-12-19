'use strict';

/**
 * 订单详情页要照着 Shopee 后台订单详情页的排法改。
 *
 * 覆盖四组约束：
 *   1. **区块齐全** —— 状态 → 订单信息 → 买家 → 留言 → 付款信息
 *      → 订单调整 → 最终金额 → 买家付款；
 *   2. **拿不到就说拿不到** —— 收货地址、物流、留言拿不到时
 *      要写清「未采集 / 未同步」，不能留空，也不能编；
 *   3. **金额只用平台给的** —— 预计订单收入、最终金额、买家付款合计
 *      都取平台字段，不自己加总、不用费率反推；
 *   4. **地址不取** —— recipient_address 属于个人资料，
 *      后端不能把它放进请求字段里。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const webDir = path.join(__dirname, '..', 'web');
const ui = fs.readFileSync(path.join(webDir, 'shop-orders-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(webDir, 'styles.css'), 'utf8');
const service = fs.readFileSync(path.join(__dirname, '..', 'src', 'order-detail-service.js'), 'utf8');
const detail = fs.readFileSync(path.join(__dirname, '..', 'src', 'order-detail.js'), 'utf8');

// ---------------------------------------------------------------------------
// 1. 区块齐全
// ---------------------------------------------------------------------------

function testAllBlocksRender() {
  const order = [
    ['状态区', 'renderOrderStatusPanel'],
    ['订单信息', 'renderOrderInfoCard'],
    ['买家', 'renderBuyerCard'],
    ['买家留言', 'renderBuyerNote'],
    ['付款信息', 'renderPaymentInfo'],
    ['订单调整', 'renderOrderAdjustment'],
    ['最终金额', 'renderFinalAmount'],
    ['买家付款', 'renderBuyerPayment'],
  ];
  for (const [label, fn] of order) {
    assert.match(ui, new RegExp(`function ${fn}\\(`), `缺少${label}区块（${fn}）`);
  }
  // ★ 它们得真的被 renderOrderDetail 用上 —— 光定义不用，等于没做。
  const render = ui.match(/function renderOrderDetail\([\s\S]*?\n  \}/);
  assert.ok(render, '找不到 renderOrderDetail');
  for (const [, fn] of order) {
    assert.match(render[0], new RegExp(`${fn}\\(`), `renderOrderDetail 没有调用 ${fn}`);
  }
  // 顺序也要跟后台一致：先状态，再信息，再钱。
  const positions = order.map(([, fn]) => render[0].indexOf(fn + '('));
  assert.deepStrictEqual(
    positions.slice().sort((a, b) => a - b), positions,
    '区块顺序要与后台一致：状态 → 订单信息 → 买家 → 留言 → 付款信息 → 订单调整 → 最终金额 → 买家付款',
  );
}

function testShopeeStyleClassesAreUsed() {
  // ★ 复用后台那一套排法，而不是另起一套。
  for (const cls of ['order-detail-card', 'order-detail-card-title', 'order-detail-line',
    'order-detail-line-label', 'order-detail-line-value', 'order-detail-row']) {
    assert.match(ui, new RegExp(cls), `页面里没有用到 ${cls}`);
    assert.match(css, new RegExp(`\\.${cls}`), `样式里没有 ${cls}`);
  }
}

// ---------------------------------------------------------------------------
// 2. 拿不到就说拿不到
// ---------------------------------------------------------------------------

function testMissingThingsAreLabelled() {
  // 收货地址：写明是「未采集」并说清原因 —— 不是「平台没返回」。
  assert.match(ui, /未采集/, '收货地址要写明未采集');
  assert.match(ui, /系统不采集买家个人地址/, '要说明为什么不采集');
  // 物流 / 留言没有时要写「未同步」。
  assert.match(ui, /未同步 —— 平台这次没有返回物流信息/, '物流没拿到要写明未同步');
  assert.match(ui, /买家没有留言/, '平台返回空值时要明确说没有留言');
  assert.match(ui, /无法确认是否留言/, '字段未同步时不能说成没有留言');
  // 订单调整没有时要写明。
  assert.match(ui, /平台没有返回调整记录/, '订单调整没有时要写明');
}

function testNoAddressFieldRequested() {
  // ★ recipient_address 属于个人资料 —— 后端不能去取它。
  // ★ 要查**字段常量那块**，不能查 request 的 query ——
  //   常量写在文件上面，query 在下面，从 query 往后找是找不到的。
  const fields = service.match(/const DETAIL_FIELDS = \[([\s\S]*?)\]/);
  assert.ok(fields, '找不到 DETAIL_FIELDS');
  // ★ 只查**引号里的字面量** ——
  //   注释里当然要写明为什么不取它，那句话里也有 recipient_address。
  assert.doesNotMatch(
    fields[1],
    /'recipient_address'/,
    'DETAIL_FIELDS 里不能有 recipient_address —— 那是个人资料',
  );
  assert.match(service, /recipient_address（收货地址）\*\*仍然不取\*\*/, '要写明为什么不取');
}

// ---------------------------------------------------------------------------
// 3. 金额只用平台给的
// ---------------------------------------------------------------------------

function testTotalsComeFromPlatform() {
  // 最终金额 = 平台的订单总额，不是自己加总。
  const finalBlock = ui.match(/function renderFinalAmount\([\s\S]*?\n  \}/);
  assert.ok(finalBlock, '找不到 renderFinalAmount');
  assert.match(finalBlock[0], /data\.totalAmount/, '最终金额要用平台给的订单总额');
  assert.doesNotMatch(finalBlock[0], /reduce\(|\.sum\(/, '不能自己加总');

  // 预计订单收入 = escrow_amount（平台给的结算额）。
  const pay = ui.match(/function renderPaymentInfo\([\s\S]*?\n  \}/);
  assert.ok(pay, '找不到 renderPaymentInfo');
  assert.match(pay[0], /escrow_amount/, '预计订单收入要用平台的 escrow_amount');

  // 买家付款合计 = buyer_total_amount。
  const buyer = ui.match(/function renderBuyerPayment\([\s\S]*?\n  \}/);
  assert.ok(buyer, '找不到 renderBuyerPayment');
  assert.match(buyer[0], /buyer_total_amount/, '买家付款合计要用平台的 buyer_total_amount');
  assert.doesNotMatch(buyer[0], /reduce\(|\.sum\(/, '不能自己加总');
}

function testCompactItemTableHasItsOwnStyles() {
  // ★ 窄表**不挂 apps-table** —— 那套的 min-width:1060px 会把「数量」列
  //   顶到容器外面去（而且 overflow:hidden 把它藏起来，像这一列根本没有）。
  const compact = ui.match(/function renderItemsCompact\([\s\S]*?\n  \}/);
  assert.ok(compact, '找不到 renderItemsCompact');
  assert.match(compact[0], /order-detail-compact-table/, '窄表要有自己的 class');
  assert.doesNotMatch(compact[0], /apps-table/, '窄表不要挂 apps-table');
  assert.match(css, /\.order-detail-table-wrap\.order-detail-compact-wrap table\{min-width:0\}/,
    '窄表必须盖掉宽表的 min-width —— 还要两个 class 一起写，后写的规则才会赢');
  // ★ 弹窗容器带 white-space:nowrap，窄表得自己撤掉，
  //   否则长商品名一个字不换地横着铺，把另外两列压住。
  assert.match(css, /\.order-detail-compact-table tbody td[\s\S]{0,200}white-space:normal/,
    '窄表必须把 nowrap 撤掉');
}

// ---------------------------------------------------------------------------
// 4. 后端字段
// ---------------------------------------------------------------------------

function testBackendRequestsLogisticsAndNote() {
  for (const field of ['shipping_carrier', 'package_list', 'pickup_done_time',
    'note', 'note_update_time', 'pay_time', 'cancel_reason']) {
    assert.match(service, new RegExp(`'${field}'`), `请求字段里缺 ${field}`);
  }
}

function testLogisticsIsDefensive() {
  assert.match(detail, /function buildLogistics\(/, '缺少 buildLogistics');
  const build = detail.match(/function buildLogistics\([\s\S]*?\n\}/);
  assert.ok(build, '找不到 buildLogistics');
  // ★ 包裹结构各市场不一样 —— 不假设它长什么样，只挑认得的。
  assert.match(build[0], /Array\.isArray\(row\.package_list\)/, 'package_list 要防御性读取');
  assert.match(build[0], /Array\.isArray\(info\.logistics_info\)/, 'logistics_info 要防御性读取');
  // 空的也要给出结构，不能是 undefined。
  assert.match(detail, /logistics: buildLogistics\(detailRow\)/, '要把物流挂到返回结果上');
}

function testDetailExposesNewFields() {
  for (const field of ['logistics', 'buyerNote', 'buyerNoteUpdatedAt',
    'pickupDoneTime', 'payTime', 'cancelReason', 'cancelBy']) {
    // ★ 用字符串包含，不用正则 ——
    //   正则里的 \s 要在字符串和正则两层各转义一次，很容易写错，
    //   错出来的正则不报错，只是不匹配，很难查。
    assert.ok(
      detail.includes(`${field}:`),
      `返回结果里缺 ${field}`,
    );
  }
  // 买家名只能有一处 —— 两个同名 key，后者会覆盖前者，读代码的人会懵。
  const count = (detail.match(/buyerUserName:/g) || []).length;
  assert.strictEqual(count, 1, `buyerUserName 出现了 ${count} 次`);
}

// ---------------------------------------------------------------------------
// 装配
// ---------------------------------------------------------------------------

const tests = [
  ['八个区块都在且顺序正确', testAllBlocksRender],
  ['用的是后台那一套排版', testShopeeStyleClassesAreUsed],
  ['拿不到的都写明原因', testMissingThingsAreLabelled],
  ['收货地址不进请求字段', testNoAddressFieldRequested],
  ['金额只取平台给的', testTotalsComeFromPlatform],
  ['窄表有自己的样式', testCompactItemTableHasItsOwnStyles],
  ['后端请求物流与留言', testBackendRequestsLogisticsAndNote],
  ['物流读取是防御性的', testLogisticsIsDefensive],
  ['返回结果带上了新字段', testDetailExposesNewFields],
];

async function main() {
  let passed = 0;
  const failures = [];
  for (const [name, fn] of tests) {
    try {
      await fn();
      passed += 1;
    } catch (error) {
      failures.push({ name, error });
    }
  }
  if (failures.length) {
    for (const f of failures) {
      process.stderr.write(`❌ ${f.name}\n   ${f.error && f.error.message}\n`);
    }
    throw new Error(`${failures.length} 个测试失败（共 ${tests.length} 个）`);
  }
  process.stdout.write(`order detail shopee layout tests passed (${passed} cases)\n`);
}

main().catch((error) => {
  process.stderr.write(`${error && error.stack ? error.stack : error}\n`);
  process.exit(1);
});
