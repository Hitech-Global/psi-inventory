'use strict';

/**
 * 订单明细弹窗「页签化」回归测试（2026-12-19）：
 *
 * 用户反馈弹窗仍太长，且 15 列宽表「商品级售后与附加费用」列被压到竖排、
 * 金额和促销文本互相重叠（截图）。这里锁五件事：
 *   1. 弹窗顶部有 4 个页签（概览 / 商品明细 / 费用与付款 / 原始数据），
 *      默认只显示「概览」，其余 pane 带 hidden —— 不再一屏从上铺到下；
 *   2. 各板块各自归位：概览含状态/订单信息/买家/留言/最终金额；商品明细含
 *      商品窄表 + 完整商品明细 + 售后附加字段；费用含费用拆分/其余平台费用/
 *      订单调整/买家付款；原始数据含 JSON、只读说明与脚注；
 *   3. 15 列宽表改成「一商品一卡片 + 字段网格」，字段与值一字不丢；
 *   4. setDetailTab 能切换 active/hidden/aria-selected；
 *   5. 页签样式存在（fixed 在弹窗滚动容器顶部）。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildOrderDetail } = require('../src/order-detail');

const root = path.join(__dirname, '..');
const uiSource = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

function makeNode() {
  const classes = new Set(['hidden']);
  return {
    innerHTML: '', textContent: '', className: '', dataset: {}, style: {}, hidden: false,
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value),
    },
    addEventListener() {}, appendChild() {}, remove() {}, click() {}, focus() {},
    closest() { return null; }, setAttribute() {}, removeAttribute() {},
    querySelectorAll() { return []; }, disabled: false,
  };
}

const ORDER = {
  shop_id: 1520133690, order_sn: '261219TABS1', order_status: 'READY_TO_SHIP',
  create_time: 1797040000, update_time: 1797045000,
  currency: 'IDR', total_amount: '239800',
  raw_json: { currency: 'IDR', region: 'ID', cod: false, message_to_seller: '请加固包装' },
};

const DB_ITEMS = [{
  item_id: 1, model_id: 2, item_sku: 'SKU-1', model_sku: 'M-1',
  quantity: 1, original_price: 300, unit_price: 62.37, raw_json: {},
}];

const ESCROW = {
  order_sn: '261219TABS1',
  buyer_user_name: 'tabs buyer',
  order_income: {
    buyer_total_amount: 239800, escrow_amount: 220000, commission_fee: 3254,
    original_cost_of_goods_sold: 150000,
    shopee_shipping_rebate: 5000,
    custom_platform_fee: 7,
    custom_struct: { foo: 'bar' },
    invoice_data: { invoice_number: 'INV-TABS' },
    items: [{
      item_id: 1, model_id: 2, item_name: 'Netac MicroSDXC', model_sku: 'M-1',
      item_sku: 'SKU-1', quantity_purchased: 1, original_price: 300,
      selling_price: 70, discounted_price: 62.37,
      returned_quantity: 0, order_processing_fee: 12.5,
      discount_from_coin: 0, bcrs_deposit: 0,
      promotion_list: [{ promotion_type: 'seller_discount', promotion_id: 88 }],
      line_item_id: 10, order_item_id: 20, is_main_item: true,
    }],
  },
  buyer_payment_info: { buyer_payment_methods_list: ['QRIS', 'Credit Card'] },
};

const DETAIL = {
  payment_method: 'Credit Card',
  pay_time: 1797050000,
  package_list: [{
    shipping_carrier: 'SPX', tracking_number: 'SPX123456', package_number: 'PKG-9',
    logistics_info: [{ shipping_status: 'ORDER_CREATED', logistics_description: '已下单', update_time: 1797061000, operator_name: 'SPX-ID' }],
  }],
  note: '请加固包装',
};

function buildDetail() {
  return buildOrderDetail({
    order: ORDER, dbItems: DB_ITEMS, escrow: ESCROW, detail: DETAIL,
    fetchedAt: '2026-12-19T01:30:00.000Z',
  });
}

async function renderDetail() {
  const nodes = {};
  const document = {
    querySelector(selector) {
      if (!nodes[selector]) nodes[selector] = makeNode();
      return nodes[selector];
    },
    addEventListener() {}, createElement() { return makeNode(); }, body: makeNode(),
  };
  const window = { addEventListener() {} };
  window.window = window;
  const sandbox = {
    window, document, console, URLSearchParams,
    fetch: async () => ({ ok: true, status: 200, json: async () => buildDetail() }),
  };
  vm.createContext(sandbox);
  vm.runInContext(uiSource, sandbox, { filename: 'shop-orders-ui-v1.js' });
  await window.ShopeeOrders.openOrderDetail(1520133690, ORDER.order_sn, 'Netac Indonesia Official');
  return { html: nodes['#orderDetailBody'].innerHTML, nodes, api: window.ShopeeOrders };
}

test('弹窗顶部渲染 4 个页签，默认只显示「概览」', async () => {
  const { html } = await renderDetail();
  assert.match(html, /<div class="order-detail-tabs" role="tablist"/, '要有页签栏');
  const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*data-od-tab="([a-z]+)"/g)].map(m => m[1]);
  assert.deepEqual(tabs, ['overview', 'goods', 'fees', 'raw'], '页签顺序：概览 / 商品明细 / 费用与付款 / 原始数据');
  for (const key of ['overview', 'goods', 'fees', 'raw']) {
    assert.match(html, new RegExp(`data-od-pane="${key}"`), `缺少 ${key} pane`);
    assert.match(html, new RegExp(`aria-controls="odPane-${key}"`), `页签要声明 aria-controls=${key}`);
  }
  // 默认 overview 激活，其余 pane 带 hidden
  assert.match(html, /data-od-tab="overview"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-od-tab="overview"/);
  for (const key of ['goods', 'fees', 'raw']) {
    assert.match(html, new RegExp(`data-od-pane="${key}"[^>]*hidden`), `${key} pane 默认应收起`);
  }
  assert.doesNotMatch(html, /data-od-pane="overview"[^>]*hidden/, 'overview pane 默认应展示');
});

test('各板块按页签归位，原有字段与折叠区不丢', async () => {
  const { html } = await renderDetail();
  const pane = key => {
    const start = html.indexOf(`data-od-pane="${key}"`);
    const next = html.indexOf('data-od-pane="', start + 1);
    return next === -1 ? html.slice(start) : html.slice(start, next);
  };
  const overview = pane('overview');
  const goods = pane('goods');
  const fees = pane('fees');
  const raw = pane('raw');

  for (const marker of ['order-detail-status', 'order-detail-facts-grid', 'order-detail-info-more', 'order-detail-logistics-fold', 'order-detail-final', '请加固包装']) {
    assert.ok(overview.includes(marker), `概览页签缺 ${marker}`);
  }
  for (const marker of ['order-detail-compact-table', 'order-detail-items-fold', 'order-detail-items-table', 'order-detail-extra-list', '商品级售后与附加费用']) {
    assert.ok(goods.includes(marker), `商品明细页签缺 ${marker}`);
  }
  for (const marker of ['order-detail-fee-fold', 'order-detail-fee-extra', 'order-detail-buyer-fold', '订单调整', '费用拆分（平台原始字段）', '买家付款明细']) {
    assert.ok(fees.includes(marker), `费用与付款页签缺 ${marker}`);
  }
  for (const marker of ['order-detail-json-fold', 'invoice_data', 'order-detail-readonly-note', 'order-detail-footnote']) {
    assert.ok(raw.includes(marker), `原始数据页签缺 ${marker}`);
  }
  assert.ok(!overview.includes('order-detail-fee-fold'), '费用折叠不该再堆在概览里');
  assert.ok(!fees.includes('order-detail-compact-table'), '商品窄表不该再堆在费用里');
});

test('商品级售后与附加费用改为卡片 + 字段网格（不再 15 列挤压宽表），字段一字不丢', async () => {
  const { html } = await renderDetail();
  assert.match(html, /order-detail-extra-card/);
  assert.match(html, /order-detail-extra-grid/);
  assert.doesNotMatch(html, /order-detail-subtable/, '旧的 15 列宽表已不再输出');
  for (const label of ['已退', '退货申请', '取消', '重量', '订单处理费', '金币抵扣', 'BCRS 押金', '延保费用', '安装费', '促销活动', '行项目 ID', '订单行 ID', '主商品', '其他平台字段']) {
    assert.ok(html.includes(label), `字段名仍在：${label}`);
  }
  assert.ok(html.includes('seller_discount #88'), '促销活动原文保留');
});

test('setDetailTab 切换激活态与 hidden 属性', async () => {
  const { nodes, api } = await renderDetail();
  assert.equal(typeof api.setDetailTab, 'function');
  const makeTab = key => {
    const attrs = {};
    const classes = new Set();
    return {
      dataset: { odTab: key }, attributes: attrs,
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: name => classes.has(name) },
      setAttribute: (name, value) => { attrs[name] = value; },
    };
  };
  const makePane = key => {
    const classes = new Set();
    return {
      dataset: { odPane: key }, hidden: key !== 'overview',
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: name => classes.has(name) },
    };
  };
  const tabs = ['overview', 'goods', 'fees', 'raw'].map(makeTab);
  const panes = ['overview', 'goods', 'fees', 'raw'].map(makePane);
  nodes['#orderDetailBody'].querySelectorAll = selector => (selector === '[data-od-tab]' ? tabs : panes);

  api.setDetailTab('fees');
  assert.equal(tabs[2].classList.contains('is-active'), true);
  assert.equal(tabs[0].classList.contains('is-active'), false);
  assert.equal(tabs[2].attributes['aria-selected'], 'true');
  assert.equal(tabs[0].attributes['aria-selected'], 'false');
  assert.equal(panes[2].hidden, false);
  assert.equal(panes[0].hidden, true);

  api.setDetailTab('not-exist');
  assert.equal(panes[2].hidden, false, '未知页签不应改变当前状态');
});

test('页签样式与卡片网格样式存在', () => {
  assert.match(css, /\.order-detail-tabs\{display:flex/);
  assert.match(css, /\.order-detail-tab\.is-active\{/);
  assert.match(css, /\.order-detail-pane\[hidden\]\{display:none\}/);
  assert.match(css, /\.order-detail-extra-card\{/);
  assert.match(css, /\.order-detail-extra-grid\{display:grid/);
});
