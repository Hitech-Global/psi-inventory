'use strict';

/**
 * TikTok 订单行的币种回填。
 *
 * ★ 为什么要测这个
 *   2026-12-15 实测：TikTok 的 **orders 端点不带币种**，
 *   于是 25,890 行订单的 currency 全是 'UNKNOWN'，页面币种列显示成一串
 *   内部占位值。而同一家店在 tiktok_shop_daily 里的币种是 IDR ——
 *   那是 platform **report** 端点给的同一个事实。
 *
 *   所以规则是：**订单自带 > 该店最近的真实币种 > UNKNOWN**，
 *   第三级是「宁可标缺口，也不编一个币种」。
 */

const assert = require('assert');
const path = require('path');

const {
  TikTokDataRepository,
} = require(path.join(__dirname, '..', 'src', 'tiktok-data-repository.js'));

// ---------------------------------------------------------------------------
// 假 pool：只认「查币种」与「写订单」两类查询
// ---------------------------------------------------------------------------

function makePool({ shopCurrency = 'IDR', orderRows = null } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/FROM tiktok_shop_daily/i.test(sql)) {
        return { rows: shopCurrency ? [{ currency: shopCurrency }] : [] };
      }
      if (/INSERT INTO tiktok_orders/i.test(sql)) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
}

/**
 * 把 upsert 生成的 SQL 参数还原成行对象 —— buildUpsert 会把行摊平成参数数组。
 *
 * ★ 注意每行是 **16** 个参数，不是 17：
 *   `synced_at` 在 buildUpsert 里是 literal（now()），**不占参数位**。
 *
 * @param {object} pool
 * @returns {Array<object>}
 */
function capturedOrderRows(pool) {
  const call = pool.calls.find(c => /INSERT INTO tiktok_orders/i.test(c.sql));
  if (!call) return [];
  const columns = [
    'region_group', 'shop_id', 'shop_cipher', 'order_id', 'order_status',
    'attribution_basis', 'channel', 'currency', 'order_date', 'units',
    'gmv_order_total', 'gmv_subtotal', 'gmv_settled', 'shipping_fee',
    'cancellations', 'raw_json',
  ];
  const step = columns.length;
  const rows = [];
  for (let i = 0; i + step <= call.params.length; i += step) {
    const row = {};
    columns.forEach((col, idx) => { row[col] = call.params[i + idx]; });
    rows.push(row);
  }
  return rows;
}

const ORDER = {
  id: '587803196669003452',
  order_status: 'COMPLETED',
  create_time: 1765000000,
  sales: { order_total: { amount: '274464' } },
};

// ---------------------------------------------------------------------------
// 主体
// ---------------------------------------------------------------------------

async function main() {
  // ---------------------------------------------------------------------------
  // ① 订单自带币种 → 以它为准
  // ---------------------------------------------------------------------------
  {
    const pool = makePool({ shopCurrency: 'IDR' });
    const repo = new TikTokDataRepository({ pool });
    await repo.upsertOrders({
      regionGroup: 'ROW',
      shopId: '7496151954588993629',
      shopCipher: 'cipher-1',
      orders: [{ ...ORDER, currency: 'THB' }],
    });
    const rows = capturedOrderRows(pool);
    assert.strictEqual(rows.length, 1, '应该写了一行订单');
    assert.strictEqual(rows[0].currency, 'THB',
      '订单自带的币种优先于店铺币种');
  }

  // ---------------------------------------------------------------------------
  // ② 订单没有币种 → 用该店最近的真实币种
  // ---------------------------------------------------------------------------
  {
    const pool = makePool({ shopCurrency: 'IDR' });
    const repo = new TikTokDataRepository({ pool });
    await repo.upsertOrders({
      regionGroup: 'ROW',
      shopId: '7496151954588993629',
      shopCipher: 'cipher-1',
      orders: [ORDER],
    });
    const rows = capturedOrderRows(pool);
    assert.strictEqual(rows.length, 1, '应该写了一行订单');
    assert.strictEqual(rows[0].currency, 'IDR',
      '订单没带币种时，要用该店最近的真实币种 —— 这不是推断，是平台 report 端点给的事实');
  }

  // ---------------------------------------------------------------------------
  // ③ 店铺也没有币种 → UNKNOWN（宁可标缺口，也不编）
  // ---------------------------------------------------------------------------
  {
    const pool = makePool({ shopCurrency: null });
    const repo = new TikTokDataRepository({ pool });
    await repo.upsertOrders({
      regionGroup: 'ROW',
      shopId: '7496151954588993629',
      shopCipher: 'cipher-1',
      orders: [ORDER],
    });
    const rows = capturedOrderRows(pool);
    assert.strictEqual(rows.length, 1, '应该写了一行订单');
    assert.strictEqual(rows[0].currency, 'UNKNOWN',
      '两边都没有币种时必须写 UNKNOWN，不能编一个');
  }

  // ---------------------------------------------------------------------------
  // ④ 取「最近的非 UNKNOWN」，不是「最近的那条」
  // ---------------------------------------------------------------------------
  {
    const pool = makePool();
    const repo = new TikTokDataRepository({ pool });
    const currency = await repo.resolveShopCurrency('ROW', '7496151954588993629');
    assert.strictEqual(currency, 'IDR', '应该拿到该店的币种');

    const call = pool.calls.find(c => /FROM tiktok_shop_daily/i.test(c.sql));
    assert.ok(call, '必须查 tiktok_shop_daily');
    assert.match(call.sql, /currency <> 'UNKNOWN'/,
      '必须排除 UNKNOWN —— 否则最近一条 UNKNOWN 会把整批订单染成 UNKNOWN');
    assert.match(call.sql, /ORDER BY event_date DESC/,
      '要取最近的一条真实币种');
    assert.deepStrictEqual(call.params, ['ROW', '7496151954588993629'],
      '查询必须按店铺限定，不能拿到别家店的币种');
  }

  // ---------------------------------------------------------------------------
  // ⑤ 币种只查一次，不逐行查
  // ---------------------------------------------------------------------------
  {
    const pool = makePool({ shopCurrency: 'IDR' });
    const repo = new TikTokDataRepository({ pool });
    await repo.upsertOrders({
      regionGroup: 'ROW',
      shopId: '7496151954588993629',
      shopCipher: 'cipher-1',
      orders: [ORDER, { ...ORDER, id: '587803196669003453' }, { ...ORDER, id: '587803196669003454' }],
    });
    const currencyCalls = pool.calls.filter(c => /FROM tiktok_shop_daily/i.test(c.sql));
    assert.strictEqual(currencyCalls.length, 1,
      '一页订单只该查一次币种 —— 逐行查就是几十上百次同样的查询');
  }

  // ---------------------------------------------------------------------------
  // ⑥ 不写库时的前置校验保持不变
  // ---------------------------------------------------------------------------
  {
    const pool = makePool();
    const repo = new TikTokDataRepository({ pool });
    await assert.rejects(
      () => repo.upsertOrders({ regionGroup: 'ROW', shopId: '', shopCipher: 'c', orders: [] }),
      /shopId is required/,
    );
  }

  process.stdout.write('tiktok order currency tests passed\n');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
