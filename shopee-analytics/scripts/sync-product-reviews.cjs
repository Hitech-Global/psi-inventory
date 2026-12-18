'use strict';

/**
 * 同步商品级评价数/评分（第三方聚合服务，非 Shopee 官方能力）。
 *
 * ★ 背景：Shopee 官方 Seller API 不提供商品级评价数据（get_item_base_info /
 *   get_item_list 原始响应均无 rating 字段）。唯一官方评分是店铺级 shop_rating。
 *   商品级评分只能来自第三方服务（JustOneAPI / TMAPI / …），需付费 token。
 *
 * ★ 可配置（环境变量，不写死任何密钥）：
 *   SHOPEE_ITEM_REVIEW_API_TOKEN   第三方服务 token（必填，没有就跳过、不编造）
 *   SHOPEE_ITEM_REVIEW_API_BASE    API 根地址，默认 https://api.justoneapi.com
 *   SHOPEE_ITEM_REVIEW_API_PATH    路径模板，默认 JustOneAPI 商品详情：
 *                                  /api/shopee/get-item-detail/v1?token={token}&site={site}&itemId={itemId}
 *                                  {token}/{site}/{itemId}/{shopId} 会被替换。
 *   SHOPEE_ITEM_REVIEW_PROVIDER    服务商标识（写进 source 列），默认 justone
 *   SHOPEE_ITEM_REVIEW_SITES       支持的站点代码，逗号分隔，默认 ID,TW,TH
 *                                  ★ JustOneAPI 仅 ID/TW/TH；MY/SG 需另配服务或暂缺。
 *   SHOPEE_ITEM_REVIEW_DELAY_MS    每次请求间隔（毫秒），默认 500，防限流。
 *
 * ★ 容错：不同服务商返回结构不同，统一交给 product-review-normalizer 解析；
 *   拉不到 / 解析不出就跳过该商品，不写 0、不编造。
 * ★ 幂等：主键 (shop_id, item_id) 冲突就更新。
 * ★ 只处理库里有商品、且站点在支持列表内的店铺。
 *
 * Usage:
 *   node scripts/sync-product-reviews.cjs [--shop 1326456001] [--limit 50] [--dry-run]
 */
const { createAnalyticsPool } = require('../src/pg');
const { normalizeRating } = require('../src/product-review-normalizer');

const DEFAULT_BASE = 'https://api.justoneapi.com';
const DEFAULT_PATH = '/api/shopee/get-item-detail/v1?token={token}&site={site}&itemId={itemId}';
const DEFAULT_SITES = ['ID', 'TW', 'TH'];

function parseArgs(argv) {
  const args = { shopId: null, limit: 0, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--shop') args.shopId = Number(argv[++i]);
    else if (argv[i] === '--limit') args.limit = Number(argv[++i]);
    else if (argv[i] === '--dry-run') args.dryRun = true;
  }
  return args;
}

function buildUrl({ base, pathTemplate, token, site, itemId, shopId }) {
  const path = String(pathTemplate)
    .replace(/\{token\}/g, encodeURIComponent(token))
    .replace(/\{site\}/g, encodeURIComponent(site))
    .replace(/\{itemId\}/g, encodeURIComponent(String(itemId)))
    .replace(/\{shopId\}/g, encodeURIComponent(String(shopId)));
  return `${String(base).replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

const UPSERT = `
  INSERT INTO shopee_product_reviews
    (shop_id, item_id, rating_star, rating_count, rating_1, rating_2, rating_3, rating_4, rating_5,
     source, site, raw_json, synced_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb, now())
  ON CONFLICT (shop_id, item_id) DO UPDATE SET
    rating_star = EXCLUDED.rating_star,
    rating_count = EXCLUDED.rating_count,
    rating_1 = EXCLUDED.rating_1,
    rating_2 = EXCLUDED.rating_2,
    rating_3 = EXCLUDED.rating_3,
    rating_4 = EXCLUDED.rating_4,
    rating_5 = EXCLUDED.rating_5,
    source = EXCLUDED.source,
    site = EXCLUDED.site,
    raw_json = EXCLUDED.raw_json,
    synced_at = now()
`;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = String(process.env.SHOPEE_ITEM_REVIEW_API_TOKEN || '').trim();
  if (!token) {
    console.log('SKIP: SHOPEE_ITEM_REVIEW_API_TOKEN 未配置 —— 不拉商品评价，不编造数据。');
    return;
  }
  const base = String(process.env.SHOPEE_ITEM_REVIEW_API_BASE || DEFAULT_BASE);
  const pathTemplate = String(process.env.SHOPEE_ITEM_REVIEW_API_PATH || DEFAULT_PATH);
  const provider = String(process.env.SHOPEE_ITEM_REVIEW_PROVIDER || 'justone');
  const sites = String(process.env.SHOPEE_ITEM_REVIEW_SITES || DEFAULT_SITES.join(','))
    .split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  const delayMs = Math.max(0, Number(process.env.SHOPEE_ITEM_REVIEW_DELAY_MS || 500));

  const pool = createAnalyticsPool();

  // 目标商品：库里有 site 归属、且站点在支持列表内。
  const params = [sites];
  let shopClause = '';
  if (args.shopId && Number.isSafeInteger(args.shopId) && args.shopId > 0) {
    params.push(args.shopId);
    shopClause = ' AND p.shop_id = $2';
  }
  let limitClause = '';
  if (args.limit > 0) {
    params.push(args.limit);
    limitClause = ` LIMIT $${params.length}`;
  }
  const result = await pool.query(
    `SELECT p.shop_id, p.item_id, coalesce(sp.country_code,'') AS site
       FROM shopee_products p
       LEFT JOIN shopee_shop_profiles sp ON sp.shop_id = p.shop_id
      WHERE sp.country_code = ANY($1::text[])${shopClause}
      ORDER BY p.shop_id, p.item_id${limitClause}`,
    params,
  );
  const products = result.rows;
  console.log(`target products: ${products.length} (sites: ${sites.join(',')})`);

  let synced = 0;
  let skipped = 0;
  for (const product of products) {
    const itemId = Number(product.item_id);
    const shopId = Number(product.shop_id);
    const site = product.site || 'ID';
    const url = buildUrl({ base, pathTemplate, token, site, itemId, shopId });
    let payload;
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
      if (!res.ok) { skipped += 1; console.log(`  item ${itemId}: HTTP ${res.status}`); await sleep(delayMs); continue; }
      payload = await res.json();
    } catch (err) {
      skipped += 1;
      console.log(`  item ${itemId}: fetch error ${String((err && err.message) || err).slice(0, 80)}`);
      await sleep(delayMs);
      continue;
    }
    const rating = normalizeRating(payload);
    if (!rating) { skipped += 1; console.log(`  item ${itemId}: no rating parsed`); await sleep(delayMs); continue; }
    if (args.dryRun) {
      console.log(`  [dry-run] item ${itemId}: star=${rating.ratingStar} count=${rating.ratingCount}`);
    } else {
      await pool.query(UPSERT, [
        shopId, itemId, rating.ratingStar, rating.ratingCount,
        ...rating.breakdown, provider, site, JSON.stringify(payload),
      ]);
    }
    synced += 1;
    await sleep(delayMs);
  }
  console.log(`product reviews synced: ${synced}, skipped: ${skipped}${args.dryRun ? ' (dry-run)' : ''}`);
  await pool.end();
}

main().catch(err => { console.error(String((err && err.stack) || err)); process.exit(1); });
