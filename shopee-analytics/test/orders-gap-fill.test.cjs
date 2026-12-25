'use strict';

/**
 * 回归测试：订单页「接口有、前端没显示」的 6 类字段全部补上。
 *
 *   1. 订单详情弹窗：createTime / updateTime + feeGroups 其余分组（含「其他平台字段」）；
 *   2. 订单洞察：按日/月销量、取消、退款、取消率、退款率、趋势图按汇率口径；
 *   3. 订单总览：gmvCny / aovCny + 每币种 orders / paidOrders；
 *   4. 订单明细：skuCount / updatedAt；
 *   5. 订单管理卡片：updatedAt；
 *   6. 地区榜：cancelledOrders + coverage 未标注地区 / 缺省市的单量。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const COPIES = [
  { name: 'psi-inventory', root },
  { name: 'psi-inventory-system-audit', root: path.join(__dirname, '..', '..', '..', 'psi-inventory-system-audit', 'shopee-analytics') },
  { name: 'psi-inventory-tiktok-marketing', root: path.join(__dirname, '..', '..', '..', 'psi-inventory-tiktok-marketing', 'shopee-analytics') },
];

const { buildOrderDetail } = require('../src/order-detail');
const { attachDetailCny, attachSummaryCny } = require('../src/exchange-rate-service');
const { buildOrderCard } = require('../src/order-cards-service');

// ── 通用沙箱 ─────────────────────────────────────────────
function makeNode() {
  const classes = new Set(['hidden']);
  const listeners = {};
  return {
    innerHTML: '', textContent: '', className: '', dataset: {}, style: {}, value: '',
    disabled: false, _listeners: listeners,
    classList: {
      add: v => classes.add(v), remove: v => classes.delete(v), contains: v => classes.has(v),
      toggle() {},
    },
    addEventListener(type, fn) { listeners[type] = fn; },
    appendChild() {}, remove() {}, click() {}, closest() { return null; },
    setAttribute() {}, removeAttribute() {}, querySelectorAll() { return []; }, querySelector() { return null; },
  };
}

const FX_BOTH = {
  mode: () => 'both',
  money: (amount, currency, cny) => (cny === null || cny === undefined
    ? `${amount} ${currency}`
    : `<span class="fx-cny">¥${Number(cny).toFixed(2)}</span><span class="fx-original">${amount} ${currency}</span>`),
};

function loadShopOrders(fetchImpl) {
  const nodes = {};
  const document = {
    querySelector(selector) {
      if (!nodes[selector]) nodes[selector] = makeNode();
      return nodes[selector];
    },
    addEventListener() {}, createElement() { return makeNode(); }, body: makeNode(),
  };
  const window = { addEventListener() {}, FxUi: FX_BOTH };
  window.window = window;
  const sandbox = { window, document, console, URLSearchParams, fetch: fetchImpl };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8'), sandbox, { filename: 'shop-orders-ui-v1.js' });
  return { nodes, api: window.ShopeeOrders };
}

function loadInsights(fxMode, fetchImpl) {
  const nodes = new Map();
  const document = {
    querySelector(sel) {
      if (!nodes.has(sel)) nodes.set(sel, makeNode());
      if (sel === '#ordersRegionLevel') nodes.get(sel).value = 'country';
      return nodes.get(sel);
    },
    querySelectorAll() { return []; },
  };
  let onLoad = null;
  const window = {
    addEventListener(type, fn) { if (type === 'load') onLoad = fn; },
    FxUi: fxMode ? { mode: () => fxMode } : undefined,
  };
  const sandbox = {
    window, document, URLSearchParams, console,
    fetch: fetchImpl || (async () => ({ ok: true, json: async () => ({ byDay: [] }) })),
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'web/orders-insights-ui-v1.js'), 'utf8'), sandbox, { filename: 'orders-insights-ui-v1.js' });
  return { api: window.OrdersInsights, nodes, fireLoad: onLoad };
}

function loadManage() {
  const nodes = new Map();
  const document = {
    querySelector(sel) {
      if (!nodes.has(sel)) nodes.set(sel, makeNode());
      return nodes.get(sel);
    },
  };
  const window = { addEventListener() {}, FxUi: FX_BOTH };
  const sandbox = { window, document, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'web/orders-manage-ui-v1.js'), 'utf8'), sandbox, { filename: 'orders-manage-ui-v1.js' });
  return { api: window.OrdersManage, nodes };
}

// ── 1. 详情弹窗：时间 + 其他平台费用字段 ───────────────────
test('详情弹窗渲染 createTime / updateTime 与 feeGroups 其余分组（含其他平台字段、双口径）', async () => {
  const INCOME = {
    buyer_total_amount: 283535,
    escrow_amount: 270000,
    commission_fee: 32.15,
    original_cost_of_goods_sold: 150000,
    shopee_shipping_rebate: 5000,
    reverse_shipping_fee: 2000,
    custom_platform_fee: 7,
    items: [],
  };
  const raw = buildOrderDetail({
    order: {
      shop_id: 1520133690, order_sn: '2612077X6S57YQ', order_status: 'READY_TO_SHIP',
      create_time: 1764977700, update_time: 1764978000,
      currency: 'IDR', total_amount: 283535, raw_json: { currency: 'IDR' },
    },
    dbItems: [],
    escrow: { order_income: INCOME },
    detail: {},
    fetchedAt: '2026-12-07T01:36:00.000Z',
  });
  const detail = attachDetailCny(raw, { IDR: 2700 });
  const utc = seconds => `${new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

  const { nodes, api } = loadShopOrders(async () => ({ ok: true, status: 200, json: async () => detail }));
  await api.openOrderDetail(1520133690, '2612077X6S57YQ', 'Shop');
  const html = nodes['#orderDetailBody'].innerHTML;

  assert.match(html, /下单时间/, '弹窗缺少下单时间');
  assert.ok(html.includes(utc(1764977700)), '下单时间应按平台 createTime 显示');
  assert.match(html, /更新时间/, '弹窗缺少更新时间');
  assert.ok(html.includes(utc(1764978000)), '更新时间应按平台 updateTime 显示');

  assert.match(html, /其余平台费用字段（4 项/, '未渲染 feeGroups 中精选清单之外的字段');
  assert.match(html, /original_cost_of_goods_sold/, '「其他平台字段」里的字段应带平台原始 key');
  assert.match(html, /商品原始成本/, '字段应有中文标签');
  assert.match(html, /shopee_shipping_rebate/, '运费分组里未精选的字段也要显示');
  assert.match(html, /reverse_shipping_fee/, '逆向运费也要显示');
  assert.match(html, /custom_platform_fee/, '未翻译的平台字段原样显示，不藏起来');
  assert.match(html, /<span class="fx-cny">¥55\.56<\/span>/, '其余费用字段同样按 FxUi 双口径折人民币');

  // 没抓到费用时，不渲染空的其他字段块
  const noFee = loadShopOrders(async () => ({
    ok: true, status: 200,
    json: async () => buildOrderDetail({
      order: {
        shop_id: 1520133690, order_sn: '2612077X6S57YQ', order_status: 'READY_TO_SHIP',
        create_time: 1764977700, update_time: 1764978000,
        currency: 'IDR', total_amount: 283535, raw_json: { currency: 'IDR' },
      },
      dbItems: [], escrow: null, detail: null, feeReason: 'token expired',
    }),
  }));
  await noFee.api.openOrderDetail(1520133690, '2612077X6S57YQ', 'Shop');
  const htmlNoFee = noFee.nodes['#orderDetailBody'].innerHTML;
  assert.match(htmlNoFee, /费用明细未同步/);
  assert.doesNotMatch(htmlNoFee, /其余平台费用字段/, '没费用时不能渲染空的其他字段块');
});

// ── 2. 总览：折人民币合计 + 每币种订单 / 已付款 ────────────
test('订单总览渲染 gmvCny / aovCny 与每币种 orders / paidOrders', () => {
  const { nodes, api } = loadShopOrders(async () => ({ ok: true, json: async () => ({}) }));
  api.render({
    startDate: '2026-12-01', endDate: '2026-12-07',
    summary: {
      orders: 10, paidOrders: 8, cancelledOrders: 1, cancelRate: 10,
      ordersWithAmount: 9, ordersWithoutAmount: 1, gmvCny: 1234.5, aovCny: 154.31,
    },
    byCurrency: [{
      currency: 'IDR', amount: 2700000, amountCny: 1000,
      orders: 10, paidOrders: 8, averageOrderValue: 337500, averageOrderValueCny: 125,
    }],
    byStatus: [], byDay: [],
    shops: [{ shopId: 1, currency: 'IDR', countryCode: 'ID' }],
  });
  const html = nodes['#ordersSummary'].innerHTML;
  assert.match(html, /营业额合计（折人民币）/, '总览缺折人民币合计卡');
  assert.ok(html.includes('¥1,234.5'), '应显示 summary.gmvCny');
  assert.ok(html.includes('¥154.31'), '应显示 summary.aovCny');
  assert.match(html, /订单 10 · 已付款 8/, '每币种卡应显示 orders / paidOrders');
  assert.match(html, /有金额 9 单 · 无金额 1 单/, '订单总数卡应显示 ordersWithAmount / ordersWithoutAmount');
});

test('attachSummaryCny 的 aovCny 兼容 paidOrders（总览接口字段名）', () => {
  const result = attachSummaryCny({
    summary: { paidOrders: 2 },
    byCurrency: [{ currency: 'IDR', amount: 5400, paidOrders: 2 }],
    byStatus: [], byDay: [],
  }, { IDR: 2700 });
  assert.ok(Math.abs(result.summary.gmvCny - 2) < 1e-9);
  assert.ok(Math.abs(result.summary.aovCny - 1) < 1e-9, 'aovCny 应为 gmvCny ÷ paidOrders');
});

// ── 3. 订单明细：skuCount / updatedAt ──────────────────────
test('订单明细表渲染 SKU 数与更新时间', () => {
  const { nodes, api } = loadShopOrders(async () => ({ ok: true, json: async () => ({}) }));
  api.render({
    startDate: '2026-12-01', endDate: '2026-12-07',
    summary: { orders: 1, paidOrders: 1, cancelledOrders: 0, cancelRate: 0 },
    byCurrency: [], byStatus: [], byDay: [],
    shops: [{ shopId: 1, currency: 'IDR', countryCode: 'ID' }],
    rows: [{
      orderSn: '2612077X6S57YQ', shopId: 1, shopName: 'Shop', orderStatus: 'READY_TO_SHIP',
      currency: 'IDR', totalAmount: 100, createdAt: '2026-12-06T23:15:00Z',
      updatedAt: '2026-12-07T01:02:00Z', itemCount: 2, skuCount: 3,
    }],
    total: 1, page: 1, pageSize: 50,
  });
  const html = nodes['#ordersListTable'].innerHTML;
  assert.match(html, /2026-12-07 01:02/, '应显示 updatedAt');
  assert.match(html, /<td class="num">3<\/td>/, '应显示 skuCount');
});

// ── 4. 订单洞察：按日指标、月度销量/退款率、趋势口径 ───────
test('aggregateByGranularity 汇总取消/退款/销量与 gmvCny', () => {
  const { api } = loadInsights('both');
  const rows = api.aggregateByGranularity([
    { date: '2026-12-01', orders: 10, revenueOrders: 8, cancelOrders: 1, refundOrders: 2, units: 12, revenueUnits: 9, gmvByCurrency: { IDR: 1000 }, gmvCny: 100 },
    { date: '2026-12-02', orders: 5, revenueOrders: 4, cancelOrders: 0, refundOrders: 1, units: 6, revenueUnits: 5, gmvByCurrency: { IDR: 500 }, gmvCny: 50 },
  ], 'month');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].orders, 15);
  assert.equal(rows[0].cancelOrders, 1);
  assert.equal(rows[0].refundOrders, 3);
  assert.equal(rows[0].units, 18);
  assert.equal(rows[0].revenueUnits, 14);
  assert.equal(rows[0].gmvCny, 150);
  assert.equal(rows[0].cancelRate, 6.67);
  assert.equal(rows[0].refundRate, 20);
});

test('趋势图按 FxUi 口径画折人民币销售额，提示含全部按日指标', () => {
  const { api, nodes } = loadInsights('both');
  api.renderTrend({
    byDay: [
      { date: '2026-12-01', orders: 10, revenueOrders: 8, cancelOrders: 1, refundOrders: 2, units: 12, revenueUnits: 9, gmvByCurrency: { IDR: 270000, MYR: 10 }, gmvCny: 100 },
    ],
  });
  assert.match(nodes.get('#ordersTrendLegend').innerHTML, /销售额（折人民币）/, '双显/人民币口径下应画折人民币销售额');
  const svg = nodes.get('#ordersTrend').innerHTML;
  assert.match(svg, /订单 10 单（有效 8）/, '悬停提示应含订单与有效订单');
  assert.match(svg, /销量 9 \/ 12 件/, '悬停提示应含有效销量与全部销量');
  assert.match(svg, /取消 1 单（10\.00%）/, '悬停提示应含取消单量与取消率');
  assert.match(svg, /退款 2 单（20\.00%）/, '悬停提示应含退款单量与退款率');
  assert.match(svg, /¥100/, '悬停提示的销售额应是折人民币值');
  assert.match(svg, /客单价 33,750 IDR/, '悬停提示应含每日客单价');

  const daily = nodes.get('#ordersDailyMetricsBody').innerHTML;
  assert.match(daily, /<td class="num">2026-12-01<\/td>/, '指标明细应有日期（YYYY-MM-DD）');
  assert.match(daily, /9 \/ 12/, '指标明细应显示有效销量 / 全部销量');
  assert.match(daily, /<td class="num">10%<\/td>/, '指标明细应显示取消率');
  assert.match(daily, /<td class="num">20%<\/td>/, '指标明细应显示退款率');
  assert.ok(daily.includes('33,750'), '指标明细应显示每日客单价');
  assert.match(daily, /33,750 <small>IDR<\/small>/, '每日客单价按币种显示');

  const original = loadInsights('original');
  original.api.renderTrend({
    byDay: [{ date: '2026-12-01', orders: 1, revenueOrders: 1, gmvByCurrency: { IDR: 270000 }, gmvCny: 100 }],
  });
  assert.match(original.nodes.get('#ordersTrendLegend').innerHTML, /原币口径/, '原币口径要如实标注');
});

test('月度明细表渲染销量与退款率', async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      byDay: [{
        date: '2026-11-05', orders: 10, revenueOrders: 8, cancelOrders: 1, refundOrders: 2,
        units: 12, revenueUnits: 9, gmvByCurrency: { IDR: 270000 }, gmvCny: 100,
      }],
    }),
  });
  const { nodes, fireLoad } = loadInsights('both', fetchImpl);
  fireLoad();
  nodes.get('#ordersGranularity')._listeners.click({ target: { closest: () => ({ dataset: { granularity: 'month' } }) } });
  await new Promise(resolve => setTimeout(resolve, 30));
  const html = nodes.get('#ordersMonthlyTableBody').innerHTML;
  assert.match(html, /9 \/ 12/, '月度表应显示有效销量 / 全部销量');
  assert.match(html, /10\.00%/, '月度表应显示取消率');
  assert.match(html, /20\.00%/, '月度表应显示退款率');
});

// ── 5. 地区榜：取消订单 + coverage ─────────────────────────
test('地区榜显示取消订单列与未标注地区 / 缺省市单量', () => {
  const { api, nodes } = loadInsights('both');
  api.renderRegions({
    countries: [{
      countryCode: 'ID', label: '印度尼西亚', orders: 5, units: 5, revenueOrders: 4,
      cancelledOrders: 1, moneyByCurrency: { IDR: 100000 }, moneyCny: 10, cancelRate: 20,
    }],
    provinces: [],
    coverage: { shopeeOrders: 8, tiktokOrders: 2, shopeeWithoutRegion: 2, tiktokWithoutCountry: 1 },
  });
  const html = nodes.get('#ordersRegionRankBody').innerHTML;
  // 新版地区榜（8 列）：有效订单单元格带 orders-region-value，取消订单紧随其后。
  assert.match(html, /<span class="orders-region-value">4<\/span><\/td>\s*<td class="num">1<\/td>/, '有效订单列之后应输出取消单量');
  const info = nodes.get('#ordersRegionRankInfo').textContent;
  assert.match(info, /Shopee 未标注地区 2 单/, '应显示 shopeeWithoutRegion');
  assert.match(info, /TikTok 未标注国家 1 单/, '应显示 tiktokWithoutCountry');
});

// ── 6. 订单管理卡片：updatedAt ─────────────────────────────
test('订单管理卡片显示更新时间', () => {
  const { api, nodes } = loadManage();
  const row = buildOrderCard({
    shop_id: '1200242732', order_sn: '2612150T5FCT58', order_status: 'READY_TO_SHIP',
    currency: 'IDR', total_amount: '552103', created_at: '2026-12-15T17:01',
    updated_at: '2026-12-15T17:30', item_list: '[]',
  });
  api.renderCards({ total: 1, page: 1, pageSize: 20, statusCounts: [], rows: [{ ...row, shopName: 'Shop' }] });
  const out = nodes.get('#ordersManageList').innerHTML;
  assert.match(out, /下单 2026-12-15 17:01/);
  assert.match(out, /更新 2026-12-15 17:30/, '卡片应显示 updatedAt');
});

test('订单管理卡片逐项区分已退 / 退货申请 / 取消件数', () => {
  const { api, nodes } = loadManage();
  api.renderCards({
    total: 1, page: 1, pageSize: 20, statusCounts: [],
    rows: [{
      shopId: 1, shopName: 'Shop', orderSn: 'SN1', orderStatus: 'COMPLETED', currency: 'IDR',
      totalAmount: 100000, createdAt: '2026-12-15T10:00', updatedAt: '2026-12-15T11:00',
      itemCount: 1, totalQuantity: 3, refundQty: 2, cancelledQty: 1,
      items: [{
        name: 'A', modelName: 'M', sku: 'S1', quantity: 3, unitPrice: 30000, originalPrice: 40000,
        returnedQty: 1, returnRequestedQty: 1, cancelledQty: 1, imageUrl: '',
      }],
    }],
  });
  const out = nodes.get('#ordersManageList').innerHTML;
  assert.match(out, /已退 1 件/, '商品行应显示已退件数');
  assert.match(out, /退货申请 1 件/, '商品行应显示退货申请件数');
  assert.match(out, /取消 1 件/, '商品行应显示该商品取消件数');
});

// ── 6.5 地区排名界面：地图与排名左右两栏、不横向滚动、未标注国家不空白 ──
test('地区排名：地图通栏在上、排名在下，colgroup 分配列宽，未标注国家显示「? 未标注」', () => {
  const { api, nodes } = loadInsights('both');
  api.renderRegions({
    countries: [
      {
        countryCode: 'ID', label: '印度尼西亚', orders: 5, units: 5, revenueOrders: 4,
        cancelledOrders: 1, moneyByCurrency: { IDR: 100000 }, moneyCny: 10, cancelRate: 20,
      },
      {
        countryCode: null, label: '未标注地区', orders: 2, units: 0, revenueOrders: 0,
        cancelledOrders: 2, moneyByCurrency: {}, moneyCny: null, cancelRate: 100,
      },
    ],
    provinces: [], coverage: { shopeeOrders: 5, tiktokOrders: 2, shopeeWithoutRegion: 0, tiktokWithoutDistrict: 2 },
  });
  const html = nodes.get('#ordersRegionRankBody').innerHTML;
  assert.ok(html.includes('orders-country-code is-unknown'), '未标注国家行应渲染 is-unknown 代码标签');
  assert.match(html, /<span class="orders-region-name">未标注地区<\/span>[\s\S]*<span class="orders-country-code is-unknown">\?<\/span>/, '未标注国家行应显示「未标注地区 + ?」而不是空白');

  for (const copy of COPIES) {
    const css = fs.readFileSync(path.join(copy.root, 'web/styles.css'), 'utf8');
    const ui = fs.readFileSync(path.join(copy.root, 'web/orders-insights-ui-v1.js'), 'utf8');
    const page = fs.readFileSync(path.join(copy.root, 'web/index.html'), 'utf8');
    assert.ok(!ui.includes('is-map-disabled'), `${copy.name}: 不应再切单栏布局`);
    assert.ok(!css.includes('is-map-disabled'), `${copy.name}: 不应残留单栏规则`);
    // 主线改为左地图 + 右紧凑榜单（简洁/紧凑/苹果风）；并行副本未跟进，仍保留旧布局。
    const layoutRe = copy.name === 'psi-inventory'
      ? /\.orders-region-grid\{grid-template-columns:minmax\(0,1\.5fr\) minmax\(340px,\.95fr\)/
      : /\.orders-region-grid\{display:grid;grid-template-columns:minmax\(0,320px\) minmax\(0,1fr\)/;
    assert.match(css, layoutRe, `${copy.name}: 地区分布布局应保持约定结构`);
    if (copy.name === 'psi-inventory') {
      assert.match(css, /\.orders-region-compact-meta\{/, '左右紧凑布局应有次级指标 meta 样式');
      assert.match(ui, /orders-region-compact-meta/, '左右紧凑布局应把销量/有效/取消收进次级 meta，不丢数据');
    }
    const regionCss = css.split('}').filter(rule => rule.includes('.orders-region')).join('}');
    assert.ok(!regionCss.includes('min-width:680px'), `${copy.name}: 地区榜不应残留把表撑宽的 min-width`);
    assert.match(css, /\.orders-region-rank-panel \.apps-table td \.fx-original\{display:block[^}]*white-space:nowrap\}/, `${copy.name}: 销售额原币应块级分行`);
    assert.match(css, /\.orders-region-rank-panel \.apps-table td \.fx-cny\{display:block[^}]*white-space:nowrap\}/, `${copy.name}: 销售额人民币应独占一行`);
    assert.match(css, /\.orders-country-tag\.is-unknown\{/, `${copy.name}: 缺未标注国家样式`);
    assert.match(page, /<table class="apps-table orders-region-table">\s*<colgroup>/, `${copy.name}: 地区榜缺 colgroup 列宽`);
    const block = page.match(/<table class="apps-table orders-region-table">[\s\S]*?<\/colgroup>/)[0];
    const cols = [...block.matchAll(/<col style="width:([\d.]+)%">/g)].map(m => parseFloat(m[1]));
    // 主线已并入退货功能分支的 8 列新版（排名徽章/指标条），并行副本仍为 9 列旧版。
    const expectedCols = copy.name === 'psi-inventory' ? 8 : 9;
    assert.equal(cols.length, expectedCols, `${copy.name}: 地区榜应有 ${expectedCols} 列宽度`);
    assert.ok(Math.abs(cols.reduce((a, b) => a + b, 0) - 100) < 0.01, `${copy.name}: 列宽应合计 100%`);
  }
});

// ── 7. 日期格式：pg DATE 必须输出 YYYY-MM-DD 字符串 ────────
test('按日 / 按天日期统一为 YYYY-MM-DD，不把 pg Date 序列化成带时间戳的字符串', async () => {
  const { loadOrderStats } = require('../src/order-stats-service');
  const calls = [];
  await loadOrderStats({
    pool: { async query(sql, params) { calls.push(sql); return { rows: [] }; } },
    shopIds: [1], startDate: '2026-12-01', endDate: '2026-12-02', timezone: 'Asia/Jakarta',
  });
  assert.match(calls[0], /to_char\(\(to_timestamp\(create_time\) AT TIME ZONE \$2\)::date, 'YYYY-MM-DD'\) AS date/, 'stats 按日日期应 to_char 成 YYYY-MM-DD');
  for (const copy of COPIES) {
    const repo = fs.readFileSync(path.join(copy.root, 'src/query-repository.js'), 'utf8');
    assert.match(repo, /to_char\(\(to_timestamp\((?:o\.)?create_time\) AT TIME ZONE \$4\)::date, 'YYYY-MM-DD'\) AS event_date/, `${copy.name}: summary 按天日期应 to_char`);
  }
});

// ── 8. 三副本静态守卫 ──────────────────────────────────────
test('三副本 HTML 表头 / 列数与前端代码同步补齐', () => {
  for (const copy of COPIES) {
    const html = fs.readFileSync(path.join(copy.root, 'web/index.html'), 'utf8');
    const shopUi = fs.readFileSync(path.join(copy.root, 'web/shop-orders-ui-v1.js'), 'utf8');
    const insights = fs.readFileSync(path.join(copy.root, 'web/orders-insights-ui-v1.js'), 'utf8');
    const manage = fs.readFileSync(path.join(copy.root, 'web/orders-manage-ui-v1.js'), 'utf8');
    const fx = fs.readFileSync(path.join(copy.root, 'src/exchange-rate-service.js'), 'utf8');

    assert.match(html, /<th scope="col">销量（有效 \/ 全部）<\/th>/, `${copy.name}: 月度表缺销量列`);
    assert.match(html, /<th scope="col">退款率<\/th>/, `${copy.name}: 月度表缺退款率列`);
    assert.match(html, /id="ordersMonthlyTableBody"><tr><td class="empty" colspan="9"/, `${copy.name}: 月度表 colspan 应为 9`);
    assert.match(html, /<th scope="col">更新时间<\/th>/, `${copy.name}: 明细表缺更新时间列`);
    assert.match(html, /<th scope="col">SKU 数<\/th>/, `${copy.name}: 明细表缺 SKU 数列`);
    assert.match(html, /<th scope="col">取消订单<\/th>/, `${copy.name}: 地区榜缺取消订单列`);
    const regionColspan = copy.name === 'psi-inventory' ? 8 : 9;
    assert.match(html, new RegExp(`id="ordersRegionRankBody"><tr><td class="empty" colspan="${regionColspan}"`), `${copy.name}: 地区榜 colspan 应为 ${regionColspan}`);
    assert.match(html, /id="ordersDailyMetricsBody"><tr><td class="empty" colspan="10"/, `${copy.name}: 指标明细表缺 10 列`);
    assert.ok(html.includes('指标明细（订单 / 销量 / 取消 / 退款 / 取消率 / 退款率 / 客单价'), `${copy.name}: 缺指标明细表标题`);

    assert.ok(shopUi.includes('formatCny(summary.gmvCny)'), `${copy.name}: 总览未渲染 gmvCny`);
    assert.ok(shopUi.includes('formatCny(summary.aovCny)'), `${copy.name}: 总览未渲染 aovCny`);
    assert.ok(shopUi.includes('row.orders') && shopUi.includes('row.paidOrders'), `${copy.name}: 总览缺每币种订单数`);
    assert.ok(shopUi.includes('formatNumber(row.skuCount)'), `${copy.name}: 明细缺 skuCount`);
    assert.ok(shopUi.includes('formatDateTime(row.updatedAt)'), `${copy.name}: 明细缺 updatedAt`);
    assert.ok(shopUi.includes('data.createTime') && shopUi.includes('data.updateTime'), `${copy.name}: 详情缺创建/更新时间`);
    assert.ok(shopUi.includes('extraFeeBlock'), `${copy.name}: 详情缺其余费用字段块`);
    assert.ok(shopUi.includes('ordersWithAmount'), `${copy.name}: 总览缺 ordersWithAmount`);

    assert.ok(insights.includes('row.gmvCny'), `${copy.name}: 趋势未用折算口径`);
    assert.ok(insights.includes('row.cancelledOrders'), `${copy.name}: 地区榜未用 cancelledOrders`);
    // 三个副本均已采用 tiktokWithoutCountry + tiktokFilledByShopRegion（店铺国家回填）。
    assert.ok(
      insights.includes('cover.shopeeWithoutRegion') && insights.includes('cover.tiktokWithoutCountry'),
      `${copy.name}: 地区榜未用 coverage`,
    );
    assert.ok(insights.includes('退款率'), `${copy.name}: 月度表缺退款率`);
    assert.ok(insights.includes('ordersDailyMetricsBody'), `${copy.name}: 未渲染指标明细表`);
    assert.ok(insights.includes('aovByCurrency'), `${copy.name}: 未渲染每日客单价`);

    assert.ok(manage.includes('row.updatedAt'), `${copy.name}: 卡片缺 updatedAt`);
    assert.ok(manage.includes('item.returnRequestedQty') && manage.includes('item.cancelledQty'), `${copy.name}: 卡片商品行缺逐项退货/取消件数`);
    assert.ok(fx.includes('summary.paidOrders'), `${copy.name}: aovCny 未兼容 paidOrders`);
  }
});
