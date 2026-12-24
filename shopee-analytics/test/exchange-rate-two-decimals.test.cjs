'use strict';

/**
 * 汇率设置：统一保留 2 位小数。
 *
 * 覆盖：
 *   1. NUMERIC(24,12) 的 ::text 尾零不进输入框；
 *   2. 保存时四舍五入到 2 位小数；
 *   3. 后端读取 / 写入同样按 2 位小数处理。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'web/fx-settings-ui-v1.js'), 'utf8');
const repo = fs.readFileSync(path.join(root, 'src/exchange-rate-repository.js'), 'utf8');
const router = fs.readFileSync(path.join(root, 'src/http-router.js'), 'utf8');

function loadUi(rows = []) {
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', className: '',
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
    querySelectorAll() { return rows; },
  });
  const document = { querySelector(sel) {
    if (!nodes.has(sel)) nodes.set(sel, makeNode());
    return nodes.get(sel);
  } };
  const window = { addEventListener() {} };
  const sandbox = { window, document, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(ui, sandbox, { filename: 'fx-settings-ui-v1.js' });
  return { FxSettings: window.FxSettings, nodes };
}

test('formatRate：库里的 12 位小数统一格式化为 2 位，空值仍为空', () => {
  const { FxSettings } = loadUi();
  assert.equal(FxSettings.formatRate('2700.000000000000'), '2700.00');
  assert.equal(FxSettings.formatRate('0.68000000000000'), '0.68');
  assert.equal(FxSettings.formatRate('0.19000000000000'), '0.19');
  assert.equal(FxSettings.formatRate('5.09000000000000'), '5.09');
  assert.equal(FxSettings.formatRate(''), '');
  assert.equal(FxSettings.formatRate(null), '');
  assert.equal(FxSettings.formatRate(undefined), '');
});

test('mergeRates 与 render：输入框只显示 2 位小数，step 为 0.01', () => {
  const { FxSettings, nodes } = loadUi();
  const rows = FxSettings.mergeRates(
    [
      { currency: 'IDR', rate_per_cny: '2700.000000000000', updated_at: '2026-12-15T13:04:49' },
      { currency: 'MYR', rate_per_cny: '0.68000000000000', updated_at: '2026-12-15T13:04:49' },
      { currency: 'SGD', rate_per_cny: '0.19000000000000', updated_at: '2026-12-15T13:04:49' },
      { currency: 'THB', rate_per_cny: '5.09000000000000', updated_at: '2026-12-15T13:04:49' },
    ],
    [
      { currency: 'IDR', orders: 50086 },
      { currency: 'MYR', orders: 1802 },
      { currency: 'SGD', orders: 97 },
      { currency: 'THB', orders: 4716 },
      { currency: 'USD', orders: 3 },
    ],
  );
  assert.deepEqual(Array.from(rows, row => row.ratePerCny), ['2700.00', '0.68', '0.19', '5.09', '']);
  FxSettings.render({ rates: [
    { currency: 'IDR', rate_per_cny: '2700.000000000000', updated_at: '2026-12-15T13:04:49' },
  ], currencies: [{ currency: 'IDR', orders: 50086 }] });
  const html = nodes.get('#fxSettingsRatesBody').innerHTML;
  assert.match(html, /value="2700\.00"/);
  assert.doesNotMatch(html, /2700\.000000000000/);
  assert.match(html, /step="0\.01"/);
});

test('collect：保存时四舍五入到 2 位小数，不写回长尾零', () => {
  const trs = [
    { dataset: { fxCurrency: 'IDR' }, querySelector: () => ({ value: '2700.006' }) },
    { dataset: { fxCurrency: 'MYR' }, querySelector: () => ({ value: '0.68000000000000' }) },
    { dataset: { fxCurrency: 'USD' }, querySelector: () => ({ value: '' }) },
  ];
  const { FxSettings } = loadUi(trs);
  FxSettings.render({ rates: [
    { currency: 'USD', rate_per_cny: '0.14', updated_at: '2026-12-15T13:04:49' },
  ], currencies: [] });
  const collected = FxSettings.collect();
  assert.deepEqual(JSON.parse(JSON.stringify(collected.upserts)), [
    { currency: 'IDR', ratePerCny: 2700.01 },
    { currency: 'MYR', ratePerCny: 0.68 },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(collected.deletes)), ['USD']);
});

test('后端读写同样按 2 位小数：GET 格式化输出，PUT 四舍五入入库', () => {
  assert.match(repo, /to_char\(round\(rate_per_cny, 2\), 'FM999999999990\.00'\)/, '读取应输出 2 位小数文本');
  assert.match(repo, /round\(\$2::numeric, 2\)/, '写入应四舍五入到 2 位小数');
  assert.match(router, /Math\.round\(rawRate \* 100\) \/ 100/, '接口应统一到 2 位小数');
});
