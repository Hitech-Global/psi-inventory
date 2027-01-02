'use strict';

/**
 * TikTok 分析页汇率换算测试。
 *
 * 覆盖：
 *   1. 各 TikTok 接口响应挂 CNY 字段（经营数据 / 商品 / 广告 / 诊断 / 健康 / 达人 / 直播 / 商品档案）；
 *   2. 未配置汇率返回 null 并记入 missingCurrencies；
 *   3. 路由接线与页面切换条；
 *   4. 前端渲染在人民币口径下真的输出换算值、缺汇率时提示未配置。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const {
  buildRateMap,
  attachTikTokOverviewCny, attachTikTokDailyRowsCny, attachTikTokProductSummaryCny,
  attachTikTokRecentOrdersCny, attachTikTokAdsDiagnosisCny, attachTikTokHealthCny,
  attachTikTokLiveCny, attachTikTokCreatorsCny, attachTikTokProductCatalogCny,
  attachTikTokOrdersCny,
} = require('../src/exchange-rate-service');

// 口径：1 人民币 = 2000 IDR → 外币金额 ÷ 2000 = 人民币。
const rates = buildRateMap([{ currency: 'IDR', rate_per_cny: '2000' }]);

// ── 1. 后端 attach ──────────────────────────────────────
test('经营数据：byBasis 与 daily 都换算，原币金额不动', () => {
  const result = attachTikTokOverviewCny({
    byBasis: {
      order_level: { currency: 'IDR', gmvOrderTotal: 1000, gmvSubtotal: 800, gmvSettled: null, spend: null },
    },
    daily: [{ currency: 'IDR', gmvOrderTotal: 1000, refunds: 100, incrementalGmv: 200 }],
  }, rates);
  assert.equal(result.byBasis.order_level.gmvOrderTotal, 1000, '原币金额不能被覆盖');
  assert.equal(result.byBasis.order_level.gmvOrderTotalCny, 0.5);
  assert.equal(result.byBasis.order_level.gmvSubtotalCny, 0.4);
  assert.equal(result.byBasis.order_level.gmvSettledCny, null);
  assert.equal(result.daily[0].gmvOrderTotalCny, 0.5);
  assert.equal(result.daily[0].refundsCny, 0.05);
  assert.equal(result.daily[0].incrementalGmvCny, 0.1);
  assert.deepEqual(result.fx.missingCurrencies, []);
});

test('未配置币种：换算值为 null 并记入 missingCurrencies，不拿 0 顶替', () => {
  const result = attachTikTokOverviewCny({
    byBasis: { order_level: { currency: 'THB', gmvOrderTotal: 500 } },
    daily: [],
  }, rates);
  assert.equal(result.byBasis.order_level.gmvOrderTotalCny, null);
  assert.deepEqual(result.fx.missingCurrencies, ['THB']);
});

test('商品排行 / 最近订单 / 广告日明细按各自币种换算', () => {
  const products = attachTikTokProductSummaryCny({
    products: [{ productId: 'P1', currency: 'IDR', grossAmount: 2000, discounts: 100 }],
  }, rates);
  assert.equal(products.products[0].grossAmountCny, 1);
  assert.equal(products.products[0].discountsCny, 0.05);

  const orders = attachTikTokRecentOrdersCny({
    orders: [{ orderId: 'O1', currency: 'IDR', gmvOrderTotal: 1000, shippingFee: 200 }],
  }, rates);
  assert.equal(orders.orders[0].gmvOrderTotalCny, 0.5);
  assert.equal(orders.orders[0].shippingFeeCny, 0.1);

  const daily = attachTikTokDailyRowsCny({
    rows: [{ currency: 'IDR', attributionBasis: 'paid_only', spend: 1000, gmvOrderTotal: 4000 }],
  }, rates);
  assert.equal(daily.rows[0].spendCny, 0.5);
  assert.equal(daily.rows[0].gmvOrderTotalCny, 2);
});

test('广告诊断：只换金额指标，比值与口径说明不动', () => {
  const result = attachTikTokAdsDiagnosisCny({
    metrics: { platformRoas: 4, attributedSpend: 200, attributedGmv: 800, paidSpend: 100, netProceeds: 300, settledRevenue: 400 },
    signals: [],
    caliberNotes: [],
  }, rates, 'IDR');
  assert.equal(result.metrics.currency, 'IDR');
  assert.equal(result.metrics.attributedSpendCny, 0.1);
  assert.equal(result.metrics.attributedGmvCny, 0.4);
  assert.equal(result.metrics.paidSpendCny, 0.05);
  assert.equal(result.metrics.netProceedsCny, 0.15);
  assert.equal(result.metrics.settledRevenueCny, 0.2);
  assert.equal(result.metrics.platformRoas, 4, '比值不应被换算');
});

test('健康 / 直播 / 达人：汇总、按天行与店铺表现都挂换算值', () => {
  const health = attachTikTokHealthCny({
    performance: { currency: 'IDR', dayCount: 1, gmv: 1000, liveGmv: 400, creatorLiveGmv: 200, videoGmv: 300 },
  }, rates);
  assert.equal(health.performance.gmvCny, 0.5);
  assert.equal(health.performance.liveGmvCny, 0.2);
  assert.equal(health.performance.creatorLiveGmvCny, 0.1);
  assert.equal(health.performance.videoGmvCny, 0.15);

  const live = attachTikTokLiveCny({
    rows: [{ currency: 'IDR', liveGmv: 400, gmv: 1000, searchGmv: 100 }],
    summary: { currency: 'IDR', dayCount: 1, liveGmv: 400, liveAttributedGmv: 350, gmv: 1000 },
  }, rates);
  assert.equal(live.rows[0].liveGmvCny, 0.2);
  assert.equal(live.rows[0].gmvCny, 0.5);
  assert.equal(live.rows[0].searchGmvCny, 0.05);
  assert.equal(live.summary.liveGmvCny, 0.2);
  assert.equal(live.summary.liveAttributedGmvCny, 0.175);
  assert.equal(live.summary.gmvCny, 0.5);

  const creators = attachTikTokCreatorsCny({
    rows: [{ creatorUserId: 'C1', currency: 'IDR', gmv: 1000, gpm: 100, videoGmv: 600, liveGmv: 400 }],
    summary: { creatorCount: 1, gmv: 1000 },
    performance: { currency: 'IDR', dayCount: 1, creatorGmv: 1000, creatorLiveGmv: 400, creatorVideoGmv: 600 },
  }, rates);
  assert.equal(creators.rows[0].gmvCny, 0.5);
  assert.equal(creators.rows[0].gpmCny, 0.05);
  assert.equal(creators.rows[0].videoGmvCny, 0.3);
  assert.equal(creators.rows[0].liveGmvCny, 0.2);
  assert.equal(creators.summary.gmvCny, 0.5);
  assert.equal(creators.summary.currency, 'IDR');
  assert.equal(creators.performance.creatorGmvCny, 0.5);
});

test('商品档案：售价区间、SKU 单价与促销价都换算（SKU 用自己币种）', () => {
  const result = attachTikTokProductCatalogCny({
    rows: [{
      currency: 'IDR', priceMin: 1000, priceMax: 2000,
      promoPrice: 800, promoCurrency: 'IDR',
      skus: [
        { price: 1000, currency: 'IDR', promotions: [{ promoPrice: 500, promoCurrency: 'IDR' }] },
        { price: 50, currency: 'MYR', promotions: [{ promoPrice: 40, promoCurrency: 'MYR' }] },
        { price: null },
      ],
    }],
  }, rates);
  const row = result.rows[0];
  assert.equal(row.priceMinCny, 0.5);
  assert.equal(row.priceMaxCny, 1);
  assert.equal(row.promoPriceCny, 0.4, '商品级促销价（折扣算出来的）也要挂人民币口径');
  assert.equal(row.skus[0].priceCny, 0.5);
  assert.equal(row.skus[0].promotions[0].promoPriceCny, 0.25, 'SKU 级促销价也要挂人民币口径');
  assert.equal(row.skus[1].priceCny, null);
  assert.equal(row.skus[1].promotions[0].promoPriceCny, null);
  assert.ok(result.fx.missingCurrencies.includes('MYR'));
  assert.equal(row.skus[2].priceCny, null);
});

test('订单：按订单国家匹配币种，订单金额与商品单价 / 折扣一起换算', () => {
  const marketRates = buildRateMap([
    { currency: 'MYR', rate_per_cny: '0.68' },
    { currency: 'THB', rate_per_cny: '5.09' },
  ]);
  const result = attachTikTokOrdersCny({
    rows: [{
      orderId: 'O-MY', currency: 'UNKNOWN', countryCode: 'MY',
      gmvOrderTotal: 68, gmvSubtotal: 60, shippingFee: 8, cancellations: 0,
      items: [{ unitPrice: 60, discountAmount: 5 }],
    }, {
      orderId: 'O-TH', currency: null,
      rawJson: { recipient_address: { district_info: [{ address_level: 'L0', iso_code: 'TH' }] } },
      gmvOrderTotal: 509,
      items: [{ unitPrice: 509, discountAmount: null }],
    }],
    byCurrency: [
      { currency: 'MYR', amount: 68, paidOrders: 1 },
      { currency: 'THB', amount: 509, paidOrders: 1 },
    ],
    summary: { paidOrders: 2 },
  }, marketRates);
  assert.equal(result.rows[0].currency, 'MYR');
  assert.equal(result.rows[0].exchangeRate, 0.68);
  assert.ok(Math.abs(result.rows[0].gmvOrderTotalCny - 100) < 1e-9);
  assert.equal(result.rows[0].items[0].unitPriceCny, 60 / 0.68);
  assert.equal(result.rows[0].items[0].discountAmountCny, 5 / 0.68);
  assert.equal(result.rows[1].currency, 'THB');
  assert.equal(result.rows[1].countryCode, 'TH');
  assert.equal(result.rows[1].gmvOrderTotalCny, 100);
  assert.equal(result.summary.gmvCny, 200);
  assert.equal(result.summary.aovCny, 100);
  assert.deepEqual(result.fx.missingCurrencies, []);
});

test('订单：金额缺失显示空值，不冒称汇率未配置；真正缺汇率才记缺失', () => {
  const result = attachTikTokOrdersCny({
    rows: [
      { orderId: 'O-NULL', currency: 'USD', gmvOrderTotal: null, items: [{ unitPrice: null }] },
      { orderId: 'O-USD', currency: 'USD', gmvOrderTotal: 10, items: [{ unitPrice: 10 }] },
    ],
    byCurrency: [], summary: {},
  }, rates);
  assert.equal(result.rows[0].gmvOrderTotalCny, null);
  assert.equal(result.rows[1].gmvOrderTotalCny, null);
  assert.deepEqual(result.fx.missingCurrencies, ['USD']);
  assert.equal(result.summary.gmvCny, null);
});

// ── 2. 接线 ────────────────────────────────────────────
const router = fs.readFileSync(path.join(root, 'src/http-router.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const fxUi = fs.readFileSync(path.join(root, 'web/fx-ui-v1.js'), 'utf8');
const tiktokUi = fs.readFileSync(path.join(root, 'web/tiktok-ui-v1.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');

test('路由：TikTok 各分析接口都挂了换算函数', () => {
  for (const fn of [
    'attachTikTokOverviewCny', 'attachTikTokDailyRowsCny', 'attachTikTokProductSummaryCny',
    'attachTikTokRecentOrdersCny', 'attachTikTokAdsDiagnosisCny', 'attachTikTokHealthCny',
    'attachTikTokLiveCny', 'attachTikTokCreatorsCny', 'attachTikTokProductCatalogCny',
  ]) {
    assert.match(router, new RegExp(`${fn}\\([^)]*rateMapForOrders`), `路由未调用 ${fn}`);
  }
});

test('页面：每个 TikTok 视图都有金额口径切换条，且被 FxUi 统一挂载', () => {
  const ids = [
    ['fxModeSwitchTkOverview', 'fxModeHintTkOverview'],
    ['fxModeSwitchTkProducts', 'fxModeHintTkProducts'],
    ['fxModeSwitchTkStore', 'fxModeHintTkStore'],
    ['fxModeSwitchTkAds', 'fxModeHintTkAds'],
    ['fxModeSwitchTkHealth', 'fxModeHintTkHealth'],
    ['fxModeSwitchTkCreators', 'fxModeHintTkCreators'],
    ['fxModeSwitchTkFunnel', 'fxModeHintTkFunnel'],
  ];
  for (const [switchId, hintId] of ids) {
    assert.ok(html.includes(`id="${switchId}"`), `缺少 #${switchId}`);
    assert.ok(html.includes(`id="${hintId}"`), `缺少 #${hintId}`);
    assert.ok(fxUi.includes(`'#${switchId}'`), `FxUi 未挂载 #${switchId}`);
  }
  assert.match(appJs, /mountAll/);
  assert.match(appJs, /function reloadTikTokViewForFx/);
  assert.match(appJs, /fx:modechange[\s\S]{0,400}reloadTikTokViewForFx\(\)/);
});

test('TikTok 渲染：金额字段统一走 fxMoneyHtml，不再直接 formatMoney', () => {
  for (const field of [
    'row.gmvOrderTotal', 'row.gmvSubtotal', 'row.gmvSettled', 'row.refunds',
    'row.grossAmount', 'row.discounts', 'row.spend', 'row.liveGmv', 'row.videoGmv',
    'row.gmv', 'row.gpm', 'performance.gmv', 'performance.liveGmv',
  ]) {
    assert.ok(
      tiktokUi.includes(`fxMoneyHtml(${field},`),
      `${field} 应通过 fxMoneyHtml 渲染`,
    );
    assert.ok(
      !tiktokUi.includes(`escapeHtml(formatMoney(${field},`),
      `${field} 仍在直接 formatMoney`,
    );
  }
  assert.ok(!tiktokUi.includes('value: formatMoney('), 'KPI 卡片金额不应直接 formatMoney');
  assert.ok(!tiktokUi.includes('escapeHtml(formatMoney(summary.liveAttributedGmv'), '直播卡片的归因金额也应换算');
});

// ── 3. 前端渲染（人民币口径） ────────────────────────────
function loadTikTokUi(mode) {
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '',
    textContent: '',
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    appendChild() {},
    removeChild() {},
    click() {},
  });
  const document = {
    body: makeNode(),
    createElement() { return makeNode(); },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
  };
  const window = {
    localStorage: { getItem: () => mode, setItem() {} },
    addEventListener() {},
    dispatchEvent() {},
    CustomEvent: class CustomEvent {},
  };
  window.window = window;
  const sandbox = {
    window, document, console,
    Blob: class Blob { constructor(parts) { this.content = parts.join(''); } },
    URL: { createObjectURL() { return 'blob:stub'; }, revokeObjectURL() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(fxUi, sandbox, { filename: 'fx-ui-v1.js' });
  vm.runInContext(tiktokUi, sandbox, { filename: 'tiktok-ui-v1.js' });
  return { UI: window.TikTokUI, Fx: window.FxUi, nodes };
}

test('人民币口径：金额缺失只显示「—」，不误报未配置汇率', () => {
  const { Fx } = loadTikTokUi('cny');
  const html = Fx.money(null, 'MYR', null);
  assert.match(html, /—/);
  assert.doesNotMatch(html, /未配置汇率/);
});

test('人民币口径：直播 / 达人 / 漏斗 / 经营数据都显示换算后的 ¥ 金额', () => {
  const { UI, nodes } = loadTikTokUi('cny');

  UI.renderLive({
    rows: [{ eventDate: '2026-12-01', currency: 'IDR', liveGmv: 400000, creatorLiveGmv: 200000, sellerLiveGmv: 200000, videoGmv: 300000, creatorVideoGmv: 180000, sellerVideoGmv: 120000, gmv: 1000000, ordersCount: 5, liveGmvCny: 180, creatorLiveGmvCny: 90, sellerLiveGmvCny: 90, videoGmvCny: 135, creatorVideoGmvCny: 81, sellerVideoGmvCny: 54, gmvCny: 450 }],
    summary: { currency: 'IDR', dayCount: 1, liveGmv: 400000, liveGmvCny: 180, liveAttributedGmv: 350000, liveAttributedGmvCny: 157.5, creatorLiveGmv: 200000, creatorLiveGmvCny: 90, sellerLiveGmv: 200000, sellerLiveGmvCny: 90, videoGmv: 300000, videoGmvCny: 135, videoAttributedGmv: 300000, videoAttributedGmvCny: 135, creatorVideoGmv: 180000, creatorVideoGmvCny: 81, gmv: 1000000, gmvCny: 450 },
  });
  assert.match(nodes.get('#tiktokLiveSummary').innerHTML, /¥180/, '直播汇总应显示人民币');
  assert.match(nodes.get('#tiktokLiveSummary').innerHTML, /¥157\.5/, '归因金额也应换算');
  const liveBody = nodes.get('#tiktokLiveBody').innerHTML;
  assert.match(liveBody, /¥450/, '直播按天行应显示人民币');
  assert.doesNotMatch(liveBody, /1,000,000 IDR/, '人民币口径不应再显示原币数字');

  UI.renderCreators({
    rows: [{ creatorUserId: 'C1', nickname: '达人甲', followerCount: 1000, unitsSold: 5, gmv: 100000, currency: 'IDR', gpm: 10000, videoGmv: 60000, liveGmv: 40000, gmvCny: 45, gpmCny: 4.5, videoGmvCny: 27, liveGmvCny: 18, videoGpm: 1, liveGpm: 1 }],
    summary: { creatorCount: 1, gmv: 100000, gmvCny: 45, unitsSold: 5, followerCount: 1000, currency: 'IDR' },
  });
  assert.match(nodes.get('#tiktokCreatorsSummary').innerHTML, /¥45/, '达人汇总 GMV 应换算');
  assert.match(nodes.get('#tiktokCreatorsBody').innerHTML, /¥4\.5/, 'GPM 应换算');
  assert.match(nodes.get('#tiktokCreatorsBody').innerHTML, /¥27/, '视频 GMV 应换算');

  UI.renderFunnel({
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    rows: [{
      eventDate: '2026-12-01', currency: 'IDR', productImpressions: 100, productClicks: 10,
      avgVisitors: 5, ordersCount: 1, gmv: 1000000, gmvCny: 450,
      avgOrderValue: 1000000, avgOrderValueCny: 450, refunds: 0, refundsCny: 0,
      shippingFees: 10000, shippingFeesCny: 4.5, liveGmv: 400000, liveGmvCny: 180,
      creatorLiveGmv: 200000, creatorLiveGmvCny: 90, sellerLiveGmv: 200000, sellerLiveGmvCny: 90,
      videoGmv: 300000, videoGmvCny: 135, creatorVideoGmv: 180000, creatorVideoGmvCny: 81,
      sellerVideoGmv: 120000, sellerVideoGmvCny: 54, searchGmv: 220000, searchGmvCny: 99,
      shopTabGmv: 180000, shopTabGmvCny: 81, otherTrafficGmv: 100000, otherTrafficGmvCny: 45,
      sellerProductCardGmv: 90000, sellerProductCardGmvCny: 40.5,
      affiliateProductCardGmv: 60000, affiliateProductCardGmvCny: 27,
    }],
    summary: { currency: 'IDR' },
  });
  const funnelBody = nodes.get('#tiktokFunnelBody').innerHTML;
  assert.match(funnelBody, /¥450/, '漏斗 GMV 应换算');
  assert.match(funnelBody, /¥99/, '漏斗搜索成交应换算');
  assert.doesNotMatch(funnelBody, /1,000,000 IDR/, '人民币口径不应再显示原币数字');
});

test('人民币口径：经营数据 / 广告 / 诊断 / 健康 / 商品页也都换算', () => {
  const { UI, nodes } = loadTikTokUi('cny');

  UI.render({
    startDate: '2026-12-01',
    endDate: '2026-12-01',
    byBasis: { order_level: { currency: 'IDR', dayCount: 1, orders: 1, gmvOrderTotal: 1000000, gmvOrderTotalCny: 450 } },
    daily: [{ eventDate: '2026-12-01', attributionBasis: 'order_level', attributionLabel: '订单实付口径', sourceLabel: '订单数据', currency: 'IDR', orders: 1, units: 1, gmvOrderTotal: 1000000, gmvOrderTotalCny: 450, gmvSubtotal: 800000, gmvSubtotalCny: 360, gmvSettled: null, gmvSettledCny: null, refunds: 0, refundsCny: 0, cancellations: 0 }],
    products: [{ productId: 'P1', productName: '鼠标', orderCount: 1, units: 1, grossAmount: 200000, grossAmountCny: 90, discounts: 10000, discountsCny: 4.5, currency: 'IDR' }],
    orders: [{ orderId: 'O1', orderStatus: 'COMPLETED', attributionLabel: '订单实付口径', currency: 'IDR', orderDate: '2026-12-01', units: 1, gmvOrderTotal: 1000000, gmvOrderTotalCny: 450, gmvSubtotal: 800000, gmvSubtotalCny: 360 }],
    coverage: {},
  });
  assert.match(nodes.get('#tiktokSummary').innerHTML, /¥450/, '经营数据概览应换算');
  assert.match(nodes.get('#tiktokDailyBody').innerHTML, /¥360/, '日表货款小计应换算');
  assert.match(nodes.get('#tiktokProductBody').innerHTML, /¥90/, '商品表金额应换算');
  assert.match(nodes.get('#tiktokOrderBody').innerHTML, /¥450/, '最近订单金额应换算');

  UI.renderAds({
    rows: [
      { eventDate: '2026-12-01', attributionBasis: 'platform_attributed', attributionLabel: '平台归因', currency: 'IDR', spend: 100000, spendCny: 45, gmvOrderTotal: 400000, gmvOrderTotalCny: 180 },
      { eventDate: '2026-12-01', attributionBasis: 'paid_only', attributionLabel: '纯付费', currency: 'IDR', spend: 100000, spendCny: 45 },
    ],
  });
  assert.match(nodes.get('#tiktokAdsSummary').innerHTML, /¥180/, '广告归因 GMV 应换算');
  assert.match(nodes.get('#tiktokAdsBody').innerHTML, /¥45/, '广告花费应换算');

  UI.renderAdsDiagnosis({ metrics: { platformRoas: 4, attributedSpend: 200000, attributedSpendCny: 90, currency: 'IDR' }, signals: [] });
  assert.match(nodes.get('#tiktokAdsDiagnosisSummary').innerHTML, /¥90/, '广告诊断花费应换算');

  UI.renderHealth({ overview: {}, metrics: [], signals: [], performance: { currency: 'IDR', dayCount: 1, ordersCount: 3, gmv: 1000000, gmvCny: 450, liveGmv: 400000, liveGmvCny: 180, creatorLiveGmv: 200000, creatorLiveGmvCny: 90, videoGmv: 300000, videoGmvCny: 135 } });
  assert.match(nodes.get('#tiktokHealthPerformance').innerHTML, /¥450/, '健康页经营表现应换算');

  UI.renderProductCatalog({
    rows: [{
      productId: 'P1', title: '鼠标', status: 'ACTIVATE', currency: 'IDR',
      priceMin: 100000, priceMax: 200000, priceMinCny: 45, priceMaxCny: 90,
      skuCount: 2, stockTotal: 10,
      skus: [{ skuId: 'S1', sellerSku: 'SKU1', price: 100000, currency: 'IDR', priceCny: 45, stock: 5 }],
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    }],
    summary: { total: 1, active: 1, draft: 0, skuTotal: 2, stockTotal: 10 },
  });
  const productsBody = nodes.get('#tkPmBody').innerHTML;
  assert.match(productsBody, /¥45/, '商品档案售价应换算');
  assert.match(productsBody, /¥90/, '商品档案价格上限应换算');
});

test('人民币口径：未配置汇率时提示「未配置汇率」而不是 0', () => {
  const { UI, nodes } = loadTikTokUi('cny');
  UI.renderLive({
    rows: [{ eventDate: '2026-12-01', currency: 'THB', liveGmv: 400, creatorLiveGmv: null, sellerLiveGmv: null, videoGmv: null, creatorVideoGmv: null, sellerVideoGmv: null, gmv: 1000, ordersCount: 1, liveGmvCny: null, gmvCny: null }],
    summary: null,
  });
  assert.match(nodes.get('#tiktokLiveBody').innerHTML, /未配置汇率/, '缺汇率应提示未配置');
});
