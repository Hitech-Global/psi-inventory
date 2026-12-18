'use strict';

/**
 * 回归测试：订单费用与可算利润 —— 佣金合计不能跨币种裸加。
 *
 * 事故现象：佣金合计显示 ¥91425513.02（9142 万），实际约 ¥5.2 万。
 * 根因：buildFeeClosure 直接 SUM(commission_fee) 把 IDR / THB / MYR 原币相加，
 *       前端再统一加 ¥ —— 印尼盾 9 千万被当成 9 千万人民币。
 *
 * 修复口径：按（费用行 currency 优先 → 店铺所在市场币种）分组，
 *           逐币种按 exchange_rates 折算成人民币后相加；
 *           认定不出币种 / 没配汇率的币种不计入合计，并明确标出。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { buildFeeClosure } = require('../src/optimization-router');

const COPIES = ['psi-inventory', 'psi-inventory-system-audit', 'psi-inventory-tiktok-marketing'];
const SHOP_DIR = '/Users/martin/shopee';

test('佣金按币种分别折算人民币后相加（不跨币种裸加）', async () => {
  const fees = [
    // 费用行 currency 为空 → 用店铺 ID 推断出 IDR
    { shop_id: 1, fee_currency: '', cnt: 2, escrow: 200000, commission: 54000 },
    // currency 为空 → 店铺 MY 推断 MYR
    { shop_id: 2, fee_currency: '', cnt: 1, escrow: 100, commission: 68 },
    // 费用行自带 THB，优先于店铺推断
    { shop_id: 3, fee_currency: 'thb', cnt: 1, escrow: 509, commission: 50.9 },
    // 店铺档案缺失、费用行也没币种 → 不计入，不编造
    { shop_id: 4, fee_currency: '', cnt: 1, escrow: 500, commission: 500 },
  ];
  const pool = {
    async query(sql) {
      if (sql.includes('FROM shopee_orders')) return { rows: [{ cnt: 100 }] };
      if (sql.includes('FROM shopee_order_fees')) return { rows: fees };
      if (sql.includes('FROM shopee_shop_profiles')) {
        return { rows: [
          { shop_id: 1, country_code: 'ID', currency: '' },
          { shop_id: 2, country_code: 'MY', currency: 'MYR' },
          { shop_id: 3, country_code: 'TH', currency: '' },
        ] };
      }
      if (sql.includes('FROM exchange_rates')) {
        return { rows: [
          { currency: 'IDR', rate_per_cny: '2700' },
          { currency: 'MYR', rate_per_cny: '0.68' },
          { currency: 'THB', rate_per_cny: '5.09' },
        ] };
      }
      return { rows: [] };
    },
  };

  const out = await buildFeeClosure({ pool, shopIds: [] });
  assert.equal(out.feeCount, 5, 'feeCount 应包含所有费用行');
  assert.equal(out.ordersCount, 100);
  assert.deepEqual(out.commissionByCurrency, { IDR: 54000, MYR: 68, THB: 50.9 },
    '按币种分组的原币佣金应正确');
  // 54000/2700=20, 68/0.68=100, 50.9/5.09=10 → 130
  assert.ok(Math.abs(out.commissionTotal - 130) < 1e-6,
    `佣金合计应为 130 元人民币，实际 ${out.commissionTotal}`);
  // 900 万级错误值绝不能出现
  assert.ok(out.commissionTotal < 10000, '佣金合计不应出现跨币种裸加的量级');
  assert.equal(out.unknownCurrencyCount, 1, '认定不出币种的费用行应单独计数');
  // escrow: 200000/2700 + 127.0588... -> 74.074 + 147.0588 + 100 ≈ 321.13
  assert.ok(Math.abs(out.escrowTotal - (200000 / 2700 + 100 / 0.68 + 509 / 5.09)) < 1e-6);
  assert.ok(Array.isArray(out.fx && out.fx.missingCurrencies), '应带汇率换算元信息');
  assert.equal(out.fx.missingCurrencies.length, 0, '三种币种都已配汇率');
});

test('缺汇率的币种不计入合计，并在 missingCurrencies 里明确列出', async () => {
  const pool = {
    async query(sql) {
      if (sql.includes('FROM shopee_orders')) return { rows: [{ cnt: 10 }] };
      if (sql.includes('FROM shopee_order_fees')) {
        return { rows: [
          { shop_id: 1, fee_currency: 'IDR', cnt: 1, escrow: 2700, commission: 2700 },
          { shop_id: 2, fee_currency: 'MYR', cnt: 1, escrow: 68, commission: 68 },
        ] };
      }
      if (sql.includes('FROM shopee_shop_profiles')) return { rows: [] };
      if (sql.includes('FROM exchange_rates')) return { rows: [{ currency: 'IDR', rate_per_cny: '2700' }] };
      return { rows: [] };
    },
  };
  const out = await buildFeeClosure({ pool, shopIds: [] });
  assert.ok(Math.abs(out.commissionTotal - 1) < 1e-6, '仅 IDR 可换算：2700/2700=1');
  assert.deepEqual(out.fx.missingCurrencies, ['MYR'], '未配汇率的 MYR 应被列出');
});

test('费用行自带 currency 优先于店铺币种推断', async () => {
  const pool = {
    async query(sql) {
      if (sql.includes('FROM shopee_orders')) return { rows: [{ cnt: 1 }] };
      if (sql.includes('FROM shopee_order_fees')) {
        // 店铺档案说 MY，但费用行明确是 SGD
        return { rows: [{ shop_id: 9, fee_currency: 'SGD', cnt: 1, escrow: 19, commission: 19 }] };
      }
      if (sql.includes('FROM shopee_shop_profiles')) {
        return { rows: [{ shop_id: 9, country_code: 'MY', currency: 'MYR' }] };
      }
      if (sql.includes('FROM exchange_rates')) {
        return { rows: [{ currency: 'SGD', rate_per_cny: '0.19' }, { currency: 'MYR', rate_per_cny: '0.68' }] };
      }
      return { rows: [] };
    },
  };
  const out = await buildFeeClosure({ pool, shopIds: [] });
  assert.deepEqual(out.commissionByCurrency, { SGD: 19 });
  assert.ok(Math.abs(out.commissionTotal - 100) < 1e-6, '19/0.19=100（按 SGD，不按 MYR）');
});

// ── 前端展示守卫（三副本） ───────────────────────────────────
for (const d of COPIES) {
  test(`[${d}] 前端：佣金合计为 null 显示「—」，并带原币明细与缺汇率提示`, () => {
    const ui = fs.readFileSync(path.join(SHOP_DIR, `${d}/shopee-analytics/web/optimization-ui.js`), 'utf8');
    assert.match(ui, /data\.commissionTotal === null/, 'null 不能当 0 显示');
    assert.match(ui, /commissionByCurrency/, '应展示按币种的原币明细');
    assert.match(ui, /opt-kpi-note/, '明细/缺汇率提示应使用备注样式');
    assert.match(ui, /佣金合计（折人民币）/, '标签应写明折人民币口径');
  });
  test(`[${d}] 后端：buildFeeClosure 按币种分组换算，不再裸 SUM 跨币种`, () => {
    const src = fs.readFileSync(path.join(SHOP_DIR, `${d}/shopee-analytics/src/optimization-router.js`), 'utf8');
    assert.match(src, /GROUP BY f\.shop_id, f\.currency/, '必须按店铺+币种分组后再换算');
    assert.match(src, /convertMoneyMap\(commissionByCurrency, rateMap/, '佣金应用统一汇率换算');
    assert.match(src, /resolveShopCurrency/, '费用行没币种时按店铺市场币种推断');
    assert.ok(!/COALESCE\(SUM\(commission_fee\),0\)::float8 AS commission\s*\n\s*FROM shopee_order_fees/.test(src),
      '不应再出现跨币种直接 SUM(commission_fee) 的旧写法');
  });
}
