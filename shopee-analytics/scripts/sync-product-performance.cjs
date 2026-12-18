'use strict';

/**
 * 同步商品经营指标（联盟营销 AMS 口径）：get_product_performance 按商品按天入库。
 *
 * ★ 数据来源：官方 AMS 商品绩效接口，字段实测（2026-12-18）：
 *   item_id / item_name / sales / items_sold / orders / clicks /
 *   est_commission / roi / total_buyers / new_buyers
 *   ★ 口径：联盟推广带来的转化，不是全店商品的完整自然销量；
 *     全口径浏览/曝光/加购/转化率在卖家中心导出的 shopee_product_traffic_daily。
 *
 * ★ 平台数据 T+N 延迟：只拉「已经出数」的日子，遇到 "cannot be later than
 *   latest data date" 就往前跳一天，不把没出的日子写成 0。
 * ★ 每店每天翻完所有页（page_size=20 是平台上限），受 client 自带限流退避保护。
 * ★ 幂等：主键 (shop_id, item_id, event_date) 冲突就更新。
 *
 * Usage:
 *   node scripts/sync-product-performance.cjs [--shop 1326456001] [--days 7]
 */
const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ENDPOINTS } = require('../src/catalog');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function compactDate(date) {
  return String(date).replace(/-/g, '');
}

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isoDate(compact) {
  const s = String(compact || '');
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return null;
}

function parseArgs(argv) {
  const args = { shopId: null, days: 7 };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--shop') args.shopId = Number(argv[++i]);
    else if (argv[i] === '--days') args.days = Number(argv[++i]);
  }
  return args;
}

/** 一天的可达性探测：平台没出数的日子返回 null，不写成 0。 */
function isDataNotReady(error) {
  return /cannot be later than latest data date|latest data date/i.test(String((error && error.message) || ''));
}

async function fetchDay({ client, shopId, accessToken, date }) {
  const base = {
    period_type: 'Day',
    start_date: compactDate(date), end_date: compactDate(date),
    order_type: 'ConfirmedOrder', channel: 'AllChannel',
  };
  const rows = [];
  let pageNo = 1;
  let hasMore = false;
  for (; pageNo <= 50; pageNo += 1) {
    let payload;
    try {
      payload = await client.shopRequest({
        path: ENDPOINTS.amsProductPerformance.path,
        shopId, accessToken,
        method: ENDPOINTS.amsProductPerformance.method,
        query: { ...base, page_no: pageNo, page_size: 20 },
      });
    } catch (error) {
      if (isDataNotReady(error)) return null;
      throw error;
    }
    const response = unwrap(payload);
    const list = Array.isArray(response.list) ? response.list : [];
    rows.push(...list);
    hasMore = response.has_more === true;
    if (!hasMore || !list.length) break;
  }
  return rows;
}

const UPSERT = `
  INSERT INTO shopee_product_performance_daily
    (shop_id, item_id, event_date, sales, items_sold, orders, clicks,
     est_commission, roi, total_buyers, new_buyers, raw_json, synced_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb, now())
  ON CONFLICT (shop_id, item_id, event_date) DO UPDATE SET
    sales = EXCLUDED.sales,
    items_sold = EXCLUDED.items_sold,
    orders = EXCLUDED.orders,
    clicks = EXCLUDED.clicks,
    est_commission = EXCLUDED.est_commission,
    roi = EXCLUDED.roi,
    total_buyers = EXCLUDED.total_buyers,
    new_buyers = EXCLUDED.new_buyers,
    raw_json = EXCLUDED.raw_json,
    synced_at = now()
`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  const runtime = createSyncRuntime({ pool });
  const marketing = runtime.roleClients.MARKETING;
  if (!marketing) throw new Error('MARKETING client not configured; check SHOPEE_MARKETING_* env');

  // 目标店铺：显式指定，或所有有 MARKETING token 的店。
  let shopIds = [];
  if (args.shopId && Number.isSafeInteger(args.shopId) && args.shopId > 0) {
    shopIds = [args.shopId];
  } else {
    const r = await pool.query(
      "SELECT DISTINCT shop_id FROM shopee_app_tokens WHERE app_role='MARKETING' ORDER BY shop_id",
    );
    shopIds = r.rows.map(row => Number(row.shop_id));
  }

  const today = new Date();
  const dates = [];
  for (let d = 1; d <= args.days; d += 1) {
    const day = new Date(today.getTime() - d * 24 * 3600 * 1000).toISOString().slice(0, 10);
    dates.push(day);
  }

  let totalRows = 0;
  for (const shopId of shopIds) {
    let token;
    try {
      token = await marketing.getAccessToken(shopId);
    } catch (error) {
      console.log(`shop ${shopId}: skip (no token: ${String((error && error.message) || error).slice(0, 100)})`);
      continue;
    }
    const client = marketing.client;
    for (const date of dates) {
      let rows;
      try {
        rows = await fetchDay({ client, shopId, accessToken: token, date });
      } catch (error) {
        console.log(`shop ${shopId} ${date}: ERROR ${String((error && error.message) || error).slice(0, 120)}`);
        continue;
      }
      if (rows === null) {
        // 平台还没出这一天，跳过（不写 0）。
        continue;
      }
      const eventDate = isoDate(date) || date;
      for (const row of rows) {
        const itemId = num(row.item_id);
        if (itemId === null) continue;
        await pool.query(UPSERT, [
          shopId, itemId, eventDate,
          num(row.sales), num(row.items_sold), num(row.orders), num(row.clicks),
          num(row.est_commission), num(row.roi), num(row.total_buyers), num(row.new_buyers),
          JSON.stringify(row),
        ]);
        totalRows += 1;
      }
      console.log(`shop ${shopId} ${date}: ${rows.length} rows`);
    }
  }
  console.log(`product performance synced: ${totalRows} rows across ${shopIds.length} shops`);
  await pool.end();
}

main().catch(error => { console.error(String((error && error.stack) || error)); process.exit(1); });
