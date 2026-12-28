'use strict';

/**
 * 汇率换算测试。
 *
 * 覆盖：
 *   1. 纯函数：汇率表归一化、单笔 / 多币种换算、缺失币种不编数；
 *   2. 各订单接口响应挂 CNY 字段；
 *   3. 系统设置页面 / 接口 / schema 的接线；
 *   4. FxUi 三种显示口径与未配置汇率提示。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const {
  buildRateMap, convertToCny, convertMoneyMap,
  attachSummaryCny, attachStatsCny, attachRegionsCny,
  attachCardsCny, attachTikTokOrdersCny,
} = require('../src/exchange-rate-service');
const { mergeRates } = (() => {
  // 用 vm 加载 UI 模块，同时拿到它的导出。
  const ui = fs.readFileSync(path.join(root, 'web/fx-settings-ui-v1.js'), 'utf8');
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '',
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, querySelectorAll() { return []; },
  });
  const document = { querySelector(sel) {
    if (!nodes.has(sel)) nodes.set(sel, makeNode());
    return nodes.get(sel);
  } };
  const window = { addEventListener() {} };
  const sandbox = { window, document, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(ui, sandbox, { filename: 'fx-settings-ui-v1.js' });
  return { mergeRates: window.FxSettings.mergeRates, nodes };
})();

// 口径：1 人民币 = X 外币（IDR 1 RMB = 2000 IDR；MYR 1 RMB = 0.5 MYR）。
const rates = buildRateMap([
  { currency: 'IDR', rate_per_cny: '2000' },
  { currency: 'MYR', rate_per_cny: '0.5' },
  { currency: 'CNY', rate_per_cny: '1' },
  { currency: 'BAD', rate_per_cny: '-1' },
  { currency: '', rate_per_cny: '1' },
]);

// ── 1. 纯函数 ───────────────────────────────────────────
test('汇率表：字符串转数字、CNY 与非法值不入库', () => {
  assert.equal(rates.IDR, 2000);
  assert.equal(rates.MYR, 0.5);
  assert.equal(rates.CNY, undefined);
  assert.equal(rates.BAD, undefined);
  // 旧口径字段（1 外币 = X 人民币）语义相反，不能被当成新口径读进来。
  assert.equal(buildRateMap([{ currency: 'USD', rate_to_cny: '0.14' }]).USD, undefined);
});

test('单笔换算：CNY 原样、外币除以汇率（1 RMB = X 外币）、没汇率返回 null', () => {
  const missing = new Set();
  assert.equal(convertToCny(1000, 'IDR', rates, missing), 0.5);
  assert.equal(convertToCny(10, 'MYR', rates, missing), 20);
  assert.equal(convertToCny(125, 'CNY', rates, missing), 125);
  assert.equal(convertToCny(10, 'THB', rates, missing), null);
  assert.deepEqual(Array.from(missing), ['THB']);
  assert.equal(convertToCny(null, 'IDR', rates, missing), null);
});

test('多币种合计：每币单独换算后相加，未配置币种只记缺失不凑数', () => {
  const missing = new Set();
  const result = convertMoneyMap({ IDR: 1000, MYR: 10, THB: 500 }, rates, missing);
  assert.ok(Math.abs(result.amount - (0.5 + 20)) < 1e-9);
  assert.deepEqual(Array.from(missing), ['THB']);
  assert.equal(convertMoneyMap({ THB: 500 }, rates, new Set()).amount, null);
});

// ── 2. 接口响应挂 CNY 字段 ──────────────────────────────
test('订单统计：summary / 按天 / 客单价都有换算值', () => {
  const result = attachStatsCny({
    summary: { revenueOrders: 2, gmvByCurrency: { IDR: 2000, MYR: 10 } },
    byDay: [{ date: '2026-12-15', gmvByCurrency: { IDR: 2000 } }],
  }, rates);
  assert.ok(Math.abs(result.summary.gmvCny - 21) < 1e-9);
  assert.equal(result.summary.aovCny, result.summary.gmvCny / 2);
  assert.equal(result.byDay[0].gmvCny, 1);
  assert.deepEqual(result.fx.rates.CNY, 1);
});

test('订单总览：每币种 / 每状态 / 每天都有换算值', () => {
  const result = attachSummaryCny({
    summary: { revenueOrders: 1 },
    byCurrency: [{ currency: 'IDR', amount: 1000, paidOrders: 2 }],
    byStatus: [{ status: 'COMPLETED', currency: 'IDR', amount: 1000 }],
    byDay: [{ date: '2026-12-15', currency: 'IDR', gmv: 1000 }],
  }, rates);
  assert.equal(result.byCurrency[0].amountCny, 0.5);
  assert.equal(result.byCurrency[0].averageOrderValueCny, 0.25);
  assert.equal(result.byStatus[0].amountCny, 0.5);
  assert.equal(result.byDay[0].gmvCny, 0.5);
  assert.equal(result.summary.gmvCny, 0.5);
});

test('订单卡片：订单总额与商品单价都换算，但不改原币金额', () => {
  const result = attachCardsCny({
    rows: [{
      currency: 'IDR', totalAmount: 552103,
      items: [{ unitPrice: 222900, originalPrice: 399000 }, { unitPrice: null, originalPrice: null }],
    }],
  }, rates);
  assert.equal(result.rows[0].totalAmount, 552103, '原币不能被换算覆盖');
  assert.ok(result.rows[0].totalAmountCny > 0);
  assert.equal(result.rows[0].items[0].unitPriceCny, 222900 / 2000);
  assert.equal(result.rows[0].items[1].unitPriceCny, null);
});

test('地区榜与 TikTok 订单：按各自币种换算', () => {
  const regions = attachRegionsCny({
    countries: [{ moneyByCurrency: { IDR: 1000, THB: 100 } }],
    provinces: [],
  }, rates);
  assert.equal(regions.countries[0].moneyCny, 0.5);
  assert.ok(regions.fx.missingCurrencies.includes('THB'));

  const tiktok = attachTikTokOrdersCny({
    rows: [{ currency: 'IDR', gmvOrderTotal: 1000, gmvSubtotal: 500, gmvSettled: 400, refunds: 0 }],
    byStatus: [{ status: 'COMPLETED', currency: 'IDR', amount: 1000 }],
    byCurrency: [{ currency: 'IDR', amount: 1000, paidOrders: 2 }],
    summary: { currency: 'IDR', gmvOrderTotal: 1000, revenue: 1000 },
  }, rates);
  assert.equal(tiktok.rows[0].gmvOrderTotalCny, 0.5);
  assert.equal(tiktok.byStatus[0].amountCny, 0.5);
  assert.equal(tiktok.summary.revenueCny, 0.5);
});

// ── 3. 接线 ─────────────────────────────────────────────
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const router = fs.readFileSync(path.join(root, 'src/http-router.js'), 'utf8');
const applySchema = fs.readFileSync(path.join(root, 'scripts/apply-schema.cjs'), 'utf8');
const settingsUi = fs.readFileSync(path.join(root, 'web/fx-settings-ui-v1.js'), 'utf8');
const fxUi = fs.readFileSync(path.join(root, 'web/fx-ui-v1.js'), 'utf8');

test('系统设置页与接口接线完整', () => {
  assert.match(html, /data-view="settings"[^>]*>系统设置<\/button>/);
  assert.match(html, /id="view-settings"/);
  for (const id of [
    'fxSettingsRatesBody', 'fxSettingsSaveBtn', 'fxSettingsReloadBtn',
    'fxSettingsNotice', 'fxSettingsCount', 'fxSettingsMode',
    'fxModeSwitch', 'fxModeHint', 'fxModeSwitchTikTok',
  ]) assert.ok(html.includes(`id="${id}"`), `缺少 #${id}`);
  assert.match(html, /<script src="\/fx-ui-v1\.js(?:\?[^"]*)?" defer><\/script>/);
  assert.match(html, /<script src="\/fx-settings-ui-v1\.js" defer><\/script>/);
  assert.match(router, /router\.get\('\/settings\/exchange-rates'/);
  assert.match(router, /router\.put\('\/settings\/exchange-rates'/);
  assert.match(router, /router\.delete\('\/settings\/exchange-rates\/:currency'/);
  assert.match(router, /ROLE_SUPER_ADMIN/, '写汇率必须校验超管');
  assert.match(applySchema, /'schema-exchange-rates\.sql'/);
  const schemaSql = fs.readFileSync(path.join(root, 'schema-exchange-rates.sql'), 'utf8');
  assert.match(schemaSql, /rate_per_cny/, '汇率列应为 1 人民币 = X 外币（rate_per_cny）');
  assert.doesNotMatch(schemaSql, /rate_to_cny/, '不能再保留 1 外币 = X 人民币 的旧列名');
  assert.match(router, /ratePerCny/, '写入接口应接收 ratePerCny');
  assert.match(html, /1 人民币/, '设置页说明应写明 1 人民币 = X 外币');
  assert.ok(fs.existsSync(path.join(root, 'schema-exchange-rates.sql')));
});

test('设置页合并：已配置 + 订单里出现但没配置的币种都会显示', () => {
  const rows = mergeRates(
    [{ currency: 'IDR', rate_per_cny: '2200', updated_at: '2026-12-15T10:00:00' }],
    [{ currency: 'IDR', orders: 100 }, { currency: 'THB', orders: 5 }, { currency: 'CNY', orders: 2 }],
  );
  assert.deepEqual(Array.from(rows, row => row.currency), ['IDR', 'THB']);
  assert.equal(rows[0].ratePerCny, '2200.00');
  assert.equal(rows[1].ratePerCny, '');
  assert.equal(rows[1].orders, 5);
});

// ── 4. FxUi 三态 ────────────────────────────────────────
function loadFxUi(stored) {
  const sandbox = {
    window: {
      localStorage: { getItem: () => stored, setItem() {} },
      addEventListener() {},
      dispatchEvent() {},
      CustomEvent: class CustomEvent {},
    },
    document: { querySelector() { return null; } },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(fxUi, sandbox, { filename: 'fx-ui-v1.js' });
  return sandbox.window.FxUi;
}

test('FxUi：原币 / 人民币 / 双显示，缺汇率时显示未配置', () => {
  assert.equal(loadFxUi('original').money(1000, 'IDR', 0.45), '1,000 <small>IDR</small>');
  assert.match(loadFxUi('cny').money(1000, 'IDR', 0.45), /¥0\.45/);
  const both = loadFxUi('both').money(1000, 'IDR', 0.45);
  assert.match(both, /¥0\.45/);
  assert.match(both, /IDR/);
  assert.match(loadFxUi('cny').money(1000, 'THB', null), /未配置汇率/);
  assert.match(loadFxUi('cny').money(1000, 'CNY', 1000), /¥1,000/);
  assert.ok(!settingsUi.includes('const RATES = {'), '设置页不能把汇率写死在前端');
});
