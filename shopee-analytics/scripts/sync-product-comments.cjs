'use strict';

/**
 * 同步商品评论详情（官方 /api/v2/product/get_comment）。
 *
 * ★ 2026-12-18 实测：PRODUCT / ERP 类型 token 有权限，ADS / MARKETING 无权限。
 *   参数 item_id + page_size(1~100) + cursor，返回
 *   item_comment_list / more / next_cursor；评论含 comment_id / comment /
 *   rating_star / buyer_username / order_sn / model_id / create_time /
 *   media（image_url_list / video_url_list）。
 * ★ 幂等：主键 (shop_id, item_id, comment_id) 冲突就更新。
 * ★ 只同步 shopee_product_extra.comment_count > 0 的商品；每个商品默认拉最近
 *   --pages 页（每页 --page-size 条），避免对评论数上万的老品做全量翻页。
 *
 * Usage:
 *   node scripts/sync-product-comments.cjs [--shop 1763801092] [--limit 50]
 *        [--pages 2] [--page-size 50] [--delay 0] [--dry-run]
 */
const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ENDPOINTS } = require('../src/catalog');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parseArgs(argv) {
  const args = { shopId: null, limit: null, pages: 2, pageSize: 50, delay: 0, dryRun: false, minCount: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--shop') args.shopId = Number(argv[++i]);
    else if (argv[i] === '--limit') args.limit = Number(argv[++i]);
    else if (argv[i] === '--min-count') args.minCount = Math.max(0, Number(argv[++i]) || 0);
    else if (argv[i] === '--pages') {
      const value = Number(argv[++i]);
      // 0 = 自动：按该商品 comment_count 计算需要翻的页数（拉到底）
      args.pages = value === 0 ? 0 : Math.max(1, value || 2);
    }
    else if (argv[i] === '--page-size') args.pageSize = Math.min(100, Math.max(1, Number(argv[++i]) || 50));
    else if (argv[i] === '--delay') args.delay = Math.max(0, Number(argv[++i]) || 0);
    else if (argv[i] === '--dry-run') args.dryRun = true;
  }
  return args;
}

const UPSERT = `
  INSERT INTO shopee_product_comments
    (shop_id, item_id, comment_id, rating_star, comment, buyer_username, order_sn,
     model_id, media, comment_time, hidden, raw_json, synced_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,
          CASE WHEN $10::bigint IS NULL THEN NULL ELSE to_timestamp($10::bigint) END,
          $11,$12::jsonb, now())
  ON CONFLICT (shop_id, item_id, comment_id) DO UPDATE SET
    rating_star = EXCLUDED.rating_star,
    comment = EXCLUDED.comment,
    buyer_username = EXCLUDED.buyer_username,
    order_sn = EXCLUDED.order_sn,
    model_id = EXCLUDED.model_id,
    media = EXCLUDED.media,
    comment_time = EXCLUDED.comment_time,
    hidden = EXCLUDED.hidden,
    raw_json = EXCLUDED.raw_json,
    synced_at = now()
`;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  const runtime = createSyncRuntime({ pool });
  // PRODUCT 类型有权限；ERP 也能调，作为兜底。
  const client = runtime.roleClients.PRODUCT || runtime.roleClients.ERP;
  if (!client) throw new Error('PRODUCT/ERP client not configured');

  let shopIds = [];
  if (args.shopId && Number.isSafeInteger(args.shopId) && args.shopId > 0) {
    shopIds = [args.shopId];
  } else {
    const r = await pool.query(
      'SELECT DISTINCT shop_id FROM shopee_product_extra WHERE comment_count > 0 ORDER BY shop_id',
    );
    shopIds = r.rows.map(row => Number(row.shop_id));
  }

  let totalComments = 0;
  let totalItems = 0;
  let scannedItems = 0;
  for (const shopId of shopIds) {
    let accessToken;
    try {
      accessToken = await client.getAccessToken(shopId);
    } catch (error) {
      console.log(`shop ${shopId}: skip (no token: ${String((error && error.message) || error).slice(0, 100)})`);
      continue;
    }
    const limitClause = args.limit ? ` LIMIT ${Number(args.limit) || 50}` : '';
    const minClause = args.minCount !== null ? ` AND comment_count > ${Number(args.minCount)}` : '';
    const items = await pool.query(
      `SELECT item_id, comment_count FROM shopee_product_extra
        WHERE shop_id = $1 AND comment_count > 0${minClause}
        ORDER BY comment_count DESC, item_id${limitClause}`,
      [shopId],
    );
    const rows = items.rows.map(row => ({ itemId: Number(row.item_id), commentCount: Number(row.comment_count) || 0 }))
      .filter(row => Number.isSafeInteger(row.itemId));
    let shopComments = 0;
    let shopItems = 0;
    for (const item of rows) {
      const itemId = item.itemId;
      scannedItems += 1;
      let cursor = null;
      let itemComments = 0;
      const maxPages = args.pages > 0 ? args.pages : Math.max(1, Math.ceil(item.commentCount / args.pageSize));
      for (let page = 1; page <= maxPages; page += 1) {
        const query = { item_id: itemId, page_size: args.pageSize };
        if (cursor) query.cursor = cursor;
        let payload;
        try {
          payload = await client.client.shopRequest({
            path: ENDPOINTS.productComments.path,
            shopId,
            accessToken,
            method: ENDPOINTS.productComments.method,
            query,
          });
        } catch (error) {
          console.log(`shop ${shopId} item ${itemId} page ${page}: ERROR ${String((error && error.message) || error).slice(0, 120)}`);
          break;
        }
        if (payload && payload.error) {
          console.log(`shop ${shopId} item ${itemId} page ${page}: API ERROR ${payload.error} ${String(payload.message || '').slice(0, 120)}`);
          break;
        }
        const resp = unwrap(payload);
        const list = Array.isArray(resp.item_comment_list) ? resp.item_comment_list : [];
        for (const row of list) {
          const commentId = num(row.comment_id);
          if (commentId === null) continue;
          const images = row.media && Array.isArray(row.media.image_url_list) ? row.media.image_url_list : [];
          const videos = row.media && Array.isArray(row.media.video_url_list) ? row.media.video_url_list : [];
          const media = (images.length || videos.length) ? { images, videos } : null;
          if (!args.dryRun) {
            await pool.query(UPSERT, [
              shopId,
              itemId,
              commentId,
              num(row.rating_star),
              row.comment === undefined || row.comment === null ? '' : String(row.comment),
              row.buyer_username || null,
              row.order_sn || null,
              num(row.model_id),
              media ? JSON.stringify(media) : null,
              num(row.create_time),
              row.hidden === undefined || row.hidden === null ? null : Boolean(row.hidden),
              JSON.stringify(row),
            ]);
          }
          itemComments += 1;
        }
        const nextCursor = resp.next_cursor === undefined || resp.next_cursor === null ? '' : String(resp.next_cursor);
        if (!resp.more || !nextCursor || !list.length) break;
        cursor = nextCursor;
        if (args.delay) await sleep(args.delay);
      }
      if (itemComments > 0) shopItems += 1;
      shopComments += itemComments;
      if (args.delay) await sleep(args.delay);
    }
    totalComments += shopComments;
    totalItems += shopItems;
    console.log(`shop ${shopId}: ${shopItems}/${rows.length} items, ${shopComments} comments${args.dryRun ? ' (dry-run)' : ''}`);
  }
  console.log(`product comments synced: ${totalComments} comments / ${totalItems} items (scanned ${scannedItems} items) across ${shopIds.length} shops`);
  await pool.end();
}

main().catch(error => { console.error(String((error && error.stack) || error)); process.exit(1); });
