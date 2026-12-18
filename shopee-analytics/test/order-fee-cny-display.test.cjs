'use strict';

/**
 * 回归测试：订单详情「费用拆分」在汇率已配置时，必须显示人民币换算值，
 * 不能误报「未配置汇率」。
 *
 * 根因复盘：
 *   后端 attachDetailCny() 已给 feeGroups[].rows[].valueCny 赋值；
 *   但前端 flattenFeeRows() 过去只透传 {key,label,value,kind,group}，
 *   把 valueCny 丢了 —— 于是 feeValueCell() 拿不到换算值，
 *   FxUi.money() 判定为缺汇率，整列误报「未配置汇率」。
 *
 * 本测试把真实 fx-ui-v1.js + shop-orders-ui-v1.js 放进沙箱，
 * 用真实 attachDetailCny() 注入换算值，走完整渲染链路验证。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildOrderDetail } = require('../src/order-detail');
const { attachDetailCny } = require('../src/exchange-rate-service');

const root = path.join(__dirname, '..');
const ordersSource = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');
const fxSource = fs.readFileSync(path.join(root, 'web/fx-ui-v1.js'), 'utf8');

function makeNode() {
  const classes = new Set(['hidden']);
  return {
    innerHTML: '', textContent: '', className: '', dataset: {}, style: {},
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value),
    },
    addEventListener() {}, appendChild() {}, remove() {}, click() {},
    closest() { return null; }, setAttribute() {}, removeAttribute() {},
    querySelectorAll() { return []; },
    disabled: false,
  };
}

/** 建沙箱：先加载真实 FxUi（localStorage 预设为 both），再加载订单 UI。 */
function createSandbox(fetchImpl) {
  const nodes = {};
  const document = {
    querySelector(selector) {
      if (!nodes[selector]) nodes[selector] = makeNode();
      return nodes[selector];
    },
    addEventListener() {}, createElement() { return makeNode(); }, body: makeNode(),
  };
  // 预置「双显示」口径 —— 只有 cny/both 模式才会走换算分支。
  const localStorage = { getItem: () => 'both', setItem() {}, removeItem() {} };
  const window = { addEventListener() {}, localStorage, dispatchEvent() {} };
  window.window = window;
  const sandbox = { window, document, console, URLSearchParams, fetch: fetchImpl, localStorage };
  vm.createContext(sandbox);
  vm.runInContext(fxSource, sandbox, { filename: 'fx-ui-v1.js' });
  vm.runInContext(ordersSource, sandbox, { filename: 'shop-orders-ui-v1.js' });
  assert.ok(window.FxUi, 'FxUi 没有暴露出来');
  assert.equal(window.FxUi.mode(), 'both', '测试口径应为双显示');
  assert.ok(window.ShopeeOrders, 'ShopeeOrders 没有暴露出来');
  return { nodes, api: window.ShopeeOrders };
}

const ORDER = {
  shop_id: '1520133690', order_sn: '2612077X6S57YQ', order_status: 'READY_TO_SHIP',
  create_time: 1764977700, update_time: 1764977700,
  currency: 'IDR', total_amount: '283535',
  raw_json: { currency: 'IDR', region: 'ID', cod: false },
};
const DB_ITEMS = [{
  item_id: 1, model_id: 2, item_sku: 'SKU-1', model_sku: 'M-1',
  quantity: 1, original_price: 300, unit_price: 62.37, raw_json: {},
}];
const INCOME = {
  buyer_total_amount: 283535,
  escrow_amount: 270000,
  commission_fee: 32.15,
  service_fee: 0,
  seller_transaction_fee: 7.08,
  order_ams_commission_fee: 5.3,
  buyer_payment_method: 'Online Banking',
  items: [{
    item_id: 1, model_id: 2, item_name: 'Redragon M612', model_sku: 'M-1',
    quantity_purchased: 1, original_price: 300, selling_price: 63,
    discounted_price: 62.37, ams_commission_fee: 1.61,
  }],
};

function okResponse(data) {
  return { ok: true, status: 200, json: async () => data };
}

/** 构造「后端已按 IDR=2700 换算好」的订单详情，模拟真实接口返回。 */
function detailWithCny() {
  const raw = buildOrderDetail({
    order: ORDER, dbItems: DB_ITEMS,
    escrow: { order_income: INCOME, buyer_payment_info: { buyer_paid_shipping_fee: 11.5 } },
    detail: { payment_method: 'Online Banking' },
    fetchedAt: '2026-12-07T01:36:00.000Z',
  });
  return attachDetailCny(raw, { IDR: 2700 });
}

test('汇率已配置时，费用拆分显示人民币，不再误报「未配置汇率」', async () => {
  const detail = detailWithCny();
  // 前置：确认后端确实给费用行注入了换算值（否则本测试失去意义）。
  let feeRowWithCny = null;
  for (const group of detail.feeGroups || []) {
    for (const row of group.rows || []) {
      if (row.kind === 'money' && row.valueCny !== null && row.valueCny !== undefined) {
        feeRowWithCny = row;
        break;
      }
    }
    if (feeRowWithCny) break;
  }
  assert.ok(feeRowWithCny, '前置失败：后端没有给任何费用行注入 valueCny');

  const { nodes, api } = createSandbox(async () => okResponse(detail));
  await api.openOrderDetail(1520133690, '2612077X6S57YQ', 'Redragon Indonesia OS');
  const html = nodes['#orderDetailBody'].innerHTML;

  // 关键断言：出现人民币符号，且不出现误报文案。
  assert.match(html, /¥/, '费用行应显示换算后的人民币金额');
  assert.doesNotMatch(html, /未配置汇率/, '汇率已配置（IDR=2700），整列不能再误报未配置汇率');
});

test('前端确实透传了 valueCny（静态守卫，防止再次漏字段）', () => {
  assert.match(
    ordersSource,
    /rows\.push\(\{[^}]*valueCny:\s*row\.valueCny[^}]*\}\)/,
    'flattenFeeRows 必须把 valueCny 透传给摊平后的费用行',
  );
});
