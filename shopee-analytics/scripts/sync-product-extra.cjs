'use strict';

/**
 * 同步商品扩展信息（官方 get_item_extra_info）：
 *   一次最多 50 个 item_id，返回 sale（累计销量）/ views（浏览量）/
 *   likes（点赞）/ rating_star（平均评分）/ comment_count（评价数）。
 *
 * ★ 2026-12-18 实测：ADS / PRODUCT / MARKETING 三类 token 都返回同一组字段；
 *   缺数据时平台会给 0（如 rating_star:0, comment_count:0 表示尚无评价）。
 * ★ 幂等：主键 (shop_id, item_id) 冲突就更新。
 *
 * Usage:
 *   node scripts/sync-product-extra.cjs [--shop 1763801092] [--limit 50] [--dry-run]
 */
const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ENDPOINTS } = require('../src/catalog');

const BATCH = 50;

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parseArgs(argv) {
  const args = { shopId: null, limit: null, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--shop') args.shopId = Number(argv[++i]);
    else if (argv[i] === '--limit') args.limit = Number(argv[++i]);
    else if (argv[i] === '--dry-run') args.dryRun = true;
  }
  return args;
}

const UPSERT = `
  INSERT INTO shopee_product_extra
    (shop_id, item_id, sale, views, likes, rating_star, comment_count, raw_json, synced_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb, now())
  ON CONFLICT (shop_id, item_id) DO UPDATE SET
    sale = EXCLUDED.sale,
    views = EXCLUDED.views,
    likes = EXCLUDED.likes,
    rating_star = EXCLUDED.rating_star,
    comment_count = EXCLUDED.comment_count,
    raw_json = EXCLUDED.raw_json,
    synced_at = now()
`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  const runtime = createSyncRuntime({ pool });
  const ads = runtime.roleClients.ADS;
  if (!ads) throw new Error('ADS client not configured; check SHOPEE_ADS_* env');

  let shopIds = [];
  if (args.shopId && Number.isSafeInteger(args.shopId) && args.shopId > 0) {
    shopIds = [args.shopId];
  } else {
    const r = await pool.query(
      "SELECT DISTINCT shop_id FROM shopee_products ORDER BY shop_id",
    );
    shopIds = r.rows.map(row => Number(row.shop_id));
  }

  let total = 0;
  for (const shopId of shopIds) {
    let token;
    try {
      token = await ads.getAccessToken(shopId);
    } catch (error) {
      console.log(`shop ${shopId}: skip (no token: ${String((error && error.message) || error).slice(0, 100)})`);
      continue;
    }
    const limitClause = args.limit ? ` LIMIT ${Number(args.limit) || 50}` : '';
    const items = await pool.query(
      `SELECT item_id FROM shopee_products WHERE shop_id=$1 ORDER BY synced_at DESC, item_id${limitClause}`,
      [shopId],
    );
    const ids = items.rows.map(row => Number(row.item_id)).filter(Number.isSafeInteger);
    let shopRows = 0;
    for (let i = 0; i < ids.length; i += BATCH) {
      const batch = ids.slice(i, i + BATCH);
      let payload;
      try {
        payload = await ads.client.shopRequest({
          path: ENDPOINTS.productExtraInfo.path,
          shopId,
          accessToken: token,
          method: ENDPOINTS.productExtraInfo.method,
          query: { item_id_list: batch },
        });
      } catch (error) {
        console.log(`shop ${shopId} batch ${i / BATCH + 1}: ERROR ${String((error && error.message) || error).slice(0, 120)}`);
        continue;
      }
      if (payload && payload.error) {
        console.log(`shop ${shopId} batch ${i / BATCH + 1}: API ERROR ${payload.error} ${String(payload.message || '').slice(0, 120)}`);
        continue;
      }
      const list = (unwrap(payload).item_list) || [];
      for (const row of list) {
        const itemId = num(row.item_id);
        if (itemId === null) continue;
        if (!args.dryRun) {
          await pool.query(UPSERT, [
            shopId, itemId,
            num(row.sale), num(row.views), num(row.likes),
            num(row.rating_star), num(row.comment_count),
            JSON.stringify(row),
          ]);
        }
        shopRows += 1;
      }
    }
    total += shopRows;
    console.log(`shop ${shopId}: ${shopRows}/${ids.length} items${args.dryRun ? ' (dry-run)' : ''}`);
  }
  console.log(`product extra synced: ${total} rows across ${shopIds.length} shops`);
  await pool.end();
}

main().catch(error => { console.error(String((error && error.stack) || error)); process.exit(1); });
