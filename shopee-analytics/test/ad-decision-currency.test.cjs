'use strict';

/**
 * 回归测试：广告决策台「浪费花费 / 放量候选」的花费必须按店铺原币折算人民币。
 *
 * 事故现象：花费列统一带 ¥，把 IDR 店的两千万盾直接显示成 ¥22139897.00。
 * 根因：shopee_ad_item_daily.expense 是店铺所在市场的原币，
 *       buildAdDecisionBoard 原样返回，前端 fmtMoney 一律加 ¥，跨币种还按原币排序。
 *
 * 修复口径：按店铺档案推币种（没填按国家推）→ 逐行按 exchange_rates 折人民币；
 *           没配汇率 / 认不出币种的行不折算（expenseCny = null），原币保留；
 *           浪费榜按折人民币后的花费降序排序。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const SHOP_DIR = '/Users/martin/shopee';
const COPIES = ['psi-inventory', 'psi-inventory-system-audit', 'psi-inventory-tiktok-marketing'];
const { buildAdDecisionBoard } = require('../src/optimization-router');

function makePool() {
  return {
    async query(sql) {
      if (sql.includes('FROM shopee_ad_item_daily')) {
        return {
          rows: [
            // 印尼店：2,700,000 IDR → ¥1000
            { shop_id: 1, item_id: 101, impressions: 1000, clicks: 50, expense: 2700000, orders: 0, gmv: 0 },
            // 马来店：1700 MYR → ¥2500（原币数字小，折人民币更大）
            { shop_id: 2, item_id: 201, impressions: 1000, clicks: 50, expense: 1700, orders: 0, gmv: 0 },
            // 新加坡店：汇率未配置 → 不折算
            { shop_id: 3, item_id: 301, impressions: 100, clicks: 5, expense: 200, orders: 0, gmv: 0 },
            // 国家/币种都认不出 → 不折算
            { shop_id: 4, item_id: 401, impressions: 100, clicks: 5, expense: 80, orders: 0, gmv: 0 },
            // 放量候选：ROAS = 1500 / 3400 MYR 折算不参与 ROAS（比值同币种）
            { shop_id: 2, item_id: 202, impressions: 900, clicks: 40, expense: 340, orders: 4, gmv: 1020 },
          ],
        };
      }
      if (sql.includes('FROM shopee_shop_profiles')) {
        return {
          rows: [
            { shop_id: 1, country_code: 'ID', currency: '' },
            { shop_id: 2, country_code: 'MY', currency: 'MYR' },
            { shop_id: 3, country_code: 'SG', currency: '' },
            { shop_id: 4, country_code: 'ZZ', currency: '' },
          ],
        };
      }
      if (sql.includes('FROM exchange_rates')) {
        return {
          rows: [
            { currency: 'IDR', rate_per_cny: '2700' },
            { currency: 'MYR', rate_per_cny: '0.68' },
          ],
        };
      }
      return { rows: [] };
    },
  };
}

test('广告花费按店铺币种折人民币，浪费榜按折算后金额降序', async () => {
  const board = await buildAdDecisionBoard({ pool: makePool(), days: 30, shopIds: [] });
  assert.equal(board.waste.length, 4, '四条零订单花费都应保留（含无法折算的）');

  const byItem = Object.fromEntries(board.waste.map(r => [r.itemId, r]));
  assert.equal(byItem[101].currency, 'IDR', '档案没填币种时按国家 ID 推出 IDR');
  assert.ok(Math.abs(byItem[101].expenseCny - 1000) < 1e-6, '2700000 / 2700 = 1000');
  assert.equal(byItem[101].expense, 2700000, '原币金额保持不变');

  assert.equal(byItem[201].currency, 'MYR');
  assert.ok(Math.abs(byItem[201].expenseCny - 2500) < 1e-6, '1700 / 0.68 = 2500');

  assert.equal(byItem[301].currency, 'SGD');
  assert.equal(byItem[301].expenseCny, null, '未配置汇率不能当 0，也不能用别的币种顶替');
  assert.equal(byItem[301].expense, 200, '原币金额仍可展示');

  assert.equal(byItem[401].currency, null);
  assert.equal(byItem[401].expenseCny, null);

  assert.deepEqual(board.waste.map(r => r.itemId), [201, 101, 301, 401],
    '应按折人民币后的花费降序（马来店 2500 > 印尼店 1000），折算不出的排最后');
  assert.deepEqual(board.fx.missingCurrencies, ['SGD'], '缺汇率币种应明确列出');
  assert.equal(board.unknownCurrencyCount, 1, '认不出币种的行单独计数');
  assert.equal(board.scale.length, 1, 'ROAS ≥ 3 的放量候选不受影响');
  assert.equal(board.scale[0].currency, 'MYR');
  assert.ok(Math.abs(board.scale[0].expenseCny - 500) < 1e-6, '340 / 0.68 = 500');
});

test('汇率表读不到时全部不折算，不显示假人民币金额', async () => {
  const base = makePool();
  const pool = {
    async query(sql) {
      if (sql.includes('FROM exchange_rates')) return { rows: [] };
      return base.query(sql);
    },
  };
  const board = await buildAdDecisionBoard({ pool, days: 30, shopIds: [] });
  for (const row of board.waste) {
    assert.equal(row.expenseCny, null, '没有汇率时 expenseCny 必须为 null');
  }
  assert.deepEqual(board.fx.missingCurrencies, ['IDR', 'MYR', 'SGD']);
  assert.equal(board.fx.rates.CNY, 1, '汇率元信息仍带 CNY=1');
});

// ── 前端 / 后端静态守卫（三副本） ─────────────────────────────
for (const d of COPIES) {
  test(`[${d}] 前端：花费列显示折人民币主值 + 原币备注，未配置汇率显示「—」`, () => {
    const ui = fs.readFileSync(path.join(SHOP_DIR, `${d}/shopee-analytics/web/optimization-ui.js`), 'utf8');
    assert.match(ui, /function moneyCell\(row\)/, '花费单元格统一走 moneyCell');
    assert.match(ui, /row\.expenseCny === null/, 'expenseCny 为 null 不能当 ¥0.00');
    assert.match(ui, /未配置汇率/, '缺汇率应提示');
    assert.match(ui, /花费（折人民币）/, '表头写明折人民币口径');
    assert.match(ui, /\$\{moneyCell\(r\)\}/, '浪费榜 / 放量榜都使用 moneyCell');
    assert.ok(!/fmtMoney\(r\.expense\)/.test(ui), '不应再把原币花费直接用 fmtMoney 标 ¥');
  });
  test(`[${d}] 后端：buildAdDecisionBoard 按店铺币种折算并按折算值排序`, () => {
    const src = fs.readFileSync(path.join(SHOP_DIR, `${d}/shopee-analytics/src/optimization-router.js`), 'utf8');
    assert.match(src, /expenseCny: currency \? convertToCny\(expense, currency, rateMap, missing\) : null/,
      '应逐行按店铺币种折算');
    assert.match(src, /resolveShopCurrency\(shopById\.get\(shopId\)\)/, '币种应来自店铺档案/国家推断');
    assert.match(src, /expenseRank\(b\) - expenseRank\(a\)/, '跨币种按折人民币后排序');
  });
}
