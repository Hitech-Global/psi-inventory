'use strict';

/**
 * 回归测试：品牌主体经营接口给的销量、商品转化率与 5 项券指标，
 * 以及商品流量表的买家数 / 订单数，之前后端已能拿到但漏斗没有显示。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {
  METRIC_GROUPS,
  SOURCE_FETCH,
  SOURCE_LABELS,
  buildDayMetrics,
  buildFunnelRows,
} = require('../src/shop-funnel');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const EXTRA_KEYS = [
  'unitsSold', 'itemConversionRate', 'voucherSales',
  'voucherBuyers', 'voucherUsageRate', 'voucherCir', 'voucherCost',
];

test('漏斗新增「优惠券与转化」组，7 项都有中文标签、英文标签与来源', () => {
  const group = METRIC_GROUPS.find(item => item.key === 'voucher');
  assert.ok(group, '缺少优惠券与转化分组');
  assert.deepEqual(group.rows.map(row => row.key), EXTRA_KEYS);
  const zhLabels = {
    unitsSold: '销量', itemConversionRate: '商品转化率', voucherSales: '优惠券销售额',
    voucherBuyers: '用券买家数', voucherUsageRate: '用券率',
    voucherCir: '券折扣率', voucherCost: '券成本',
  };
  for (const row of group.rows) {
    assert.ok(SOURCE_LABELS[row.key], `${row.key} 缺少来源说明`);
    assert.equal(SOURCE_FETCH[row.key], 'import', `${row.key} 应标明取数方式`);
    assert.equal(row.label, zhLabels[row.key], `${row.key} 中文标签应本地化`);
    assert.ok(row.labelEn && !/[\u4e00-\u9fa5]/.test(row.labelEn), `${row.key} 应保留英文标签`);
  }
  const ui = read('web/funnel-ui-v1.js');
  assert.match(ui, /function localizedLabel\(key, fallback, english\)/, '漏斗标签未支持英文界面');
  assert.match(ui, /localizedLabel\(row\.key, row\.label, row\.labelEn\)/, '漏斗行未传英文标签');
});

test('buildDayMetrics 读出新增的券与转化指标，来源未到时不伪造 0', () => {
  const withData = buildDayMetrics({
    unitsSold: 12, itemConversionRate: 0.06, voucherSales: 300,
    voucherBuyers: 4, voucherUsageRate: 0.2, voucherCir: 0.15, voucherCost: 45,
  }, { shopReport: true });
  for (const key of EXTRA_KEYS) assert.ok(withData[key] !== null, `${key} 未读出`);
  assert.equal(withData.voucherUsageRate, 0.2);
  assert.equal(withData.voucherCost, 45);

  const noSource = buildDayMetrics({
    unitsSold: 12, voucherSales: 300,
  }, { shopReport: false });
  assert.equal(noSource.unitsSold, null, '来源未到时不应显示数值');
  assert.equal(noSource.voucherSales, null, '来源未到时不应显示数值');
});

test('漏斗行按天带出新增指标', () => {
  const { rows } = buildFunnelRows([{
    eventDate: '2026-12-01', unitsSold: 20, voucherSales: 500, voucherCost: 75,
  }], { shopReport: true });
  const byKey = Object.fromEntries(rows.map(row => [row.key, row]));
  assert.deepEqual(byKey.unitsSold.values, [20]);
  assert.deepEqual(byKey.voucherSales.values, [500]);
  assert.deepEqual(byKey.voucherCost.values, [75]);
  assert.equal(byKey.voucherBuyers.group, 'voucher');
});

test('商品流量表补上买家数与订单数列', () => {
  const ui = read('web/funnel-ui-v1.js');
  assert.match(ui, /\{ key: 'buyers', label: '买家数', kind: 'count' \}/);
  assert.match(ui, /\{ key: 'orders', label: '订单数', kind: 'count' \}/);
});

test('漏斗日表 SQL 读取品牌主体的新增列', () => {
  const repo = read('src/query-repository.js');
  for (const column of ['units_sold', 'item_conversion_rate', 'voucher_sales',
    'voucher_buyers', 'voucher_usage_rate', 'voucher_cir', 'voucher_cost']) {
    assert.match(repo, new RegExp(`SUM\\([^)]*${column}|MAX\\(${column}\\)`), `SQL 未读取 ${column}`);
  }
});
