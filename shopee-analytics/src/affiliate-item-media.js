'use strict';

/**
 * 联盟营销 · 下架商品主图补全。
 *
 * AMS 的活动商品 / 优化建议 / 建议佣金率接口只给 item_id，不给图片；
 * 页面缩略图统一走 shopee_products.image_urls，但每日商品同步只拉在售
 * （NORMAL）商品，已下架的活动商品查不到图，只剩灰底占位。
 *
 * 这里用 ADS 的 get_item_base_info 按 item_id 直接取主图（实测对
 * SELLER_DELETE 的下架商品仍返回 image_url_list），落进独立的小表
 * shopee_affiliate_item_media，attachProductMedia 查不到 shopee_products 时
 * 回退到这里。不污染商品管理列表。
 */

const { REGION_DOMAINS, normalizeRegion } = require('./shopee-product-media');

const CHUNK_SIZE = 50;

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

/** image_url_list 里第一张可用的 http(s) 图；拿不到时退回 image_id_list + 站点域名。 */
function firstImageUrl(row, region) {
  const image = (row && row.image) || {};
  for (const url of (Array.isArray(image.image_url_list) ? image.image_url_list : [])) {
    const text = typeof url === 'string' ? url.trim() : '';
    if (/^https?:\/\//i.test(text)) return text;
  }
  for (const id of (Array.isArray(image.image_id_list) ? image.image_id_list : [])) {
    const text = typeof id === 'string' ? id.trim() : '';
    if (/^id-[A-Za-z0-9_-]+$/.test(text)) {
      return `https://cf.shopee.${REGION_DOMAINS[normalizeRegion(region)].replace(/^shopee\./, '')}/file/${text}`;
    }
  }
  return null;
}

/**
 * 列出联盟各表里「 shopee_products 查不到图」的商品引用。
 * 只取一次 distinct，按店铺归并，避免重复请求同一 item_id。
 */
async function listMissingItemRefs(pool, { shopIds = null, limit = 2000 } = {}) {
  if (!pool || typeof pool.query !== 'function') return [];
  const ids = (shopIds || []).map(Number).filter(value => Number.isSafeInteger(value) && value > 0);
  const result = await pool.query(
    `WITH refs AS (
       SELECT shop_id, item_id, max(item_name) AS item_name FROM shopee_affiliate_targeted_campaign_item GROUP BY shop_id, item_id
       UNION SELECT shop_id, item_id, max(item_name) FROM shopee_affiliate_targeted_campaign_addable_product GROUP BY shop_id, item_id
       UNION SELECT shop_id, item_id, max(item_name) FROM shopee_affiliate_open_campaign_not_added_product GROUP BY shop_id, item_id
       UNION SELECT shop_id, item_id, max(item_name) FROM shopee_affiliate_open_campaign_product GROUP BY shop_id, item_id
       UNION SELECT shop_id, item_id, max(item_name) FROM shopee_affiliate_optimization_suggestion GROUP BY shop_id, item_id
       UNION SELECT shop_id, item_id, max(item_name) FROM shopee_affiliate_product_suggested_rate GROUP BY shop_id, item_id
     )
     SELECT r.shop_id, r.item_id, r.item_name, s.region AS shop_region
       FROM refs r
       LEFT JOIN shopee_shops s ON s.shop_id = r.shop_id
       LEFT JOIN shopee_products p ON p.shop_id = r.shop_id AND p.item_id = r.item_id
      WHERE ($1::bigint[] IS NULL OR $1::bigint[] = '{}'::bigint[] OR r.shop_id = ANY($1::bigint[]))
        AND (p.item_id IS NULL OR p.image_urls IS NULL OR p.image_urls::text IN ('[]','null'))
        AND r.item_id IS NOT NULL AND r.item_id > 0
      ORDER BY r.shop_id, r.item_id
      LIMIT $2`,
    [ids, Math.max(1, Number(limit) || 2000)],
  );
  return (result && result.rows || []).map(row => ({
    shopId: Number(row.shop_id),
    itemId: Number(row.item_id),
    itemName: row.item_name || null,
    region: row.shop_region || 'ID',
  }));
}

/** 把补全结果写入独立小表；空图片不写（留待下次重试）。 */
async function saveMedia(pool, rows) {
  const valid = (rows || []).filter(row => row && Number.isSafeInteger(row.shopId) && row.shopId > 0
    && Number.isSafeInteger(row.itemId) && row.itemId > 0 && row.imageUrl);
  let saved = 0;
  for (const row of valid) {
    await pool.query(
      `INSERT INTO shopee_affiliate_item_media (shop_id, item_id, image_url, product_url, item_name, synced_at)
       VALUES ($1,$2,$3,$4,$5,now())
       ON CONFLICT (shop_id, item_id) DO UPDATE SET
         image_url=EXCLUDED.image_url,
         product_url=COALESCE(EXCLUDED.product_url, shopee_affiliate_item_media.product_url),
         item_name=COALESCE(EXCLUDED.item_name, shopee_affiliate_item_media.item_name),
         synced_at=now()`,
      [row.shopId, row.itemId, row.imageUrl, row.productUrl || null, row.itemName || null],
    );
    saved += 1;
  }
  return saved;
}

/**
 * 补全入口。roleClients 需含 ADS（get_item_base_info 属商品应用）。
 * fetchImpl 便于测试注入；onResult 逐条回报进度。
 */
async function backfillAffiliateItemMedia({
  pool,
  roleClients,
  shopIds = null,
  limit = 2000,
  resolveRole: resolveRoleFn,
  fetchBaseInfo,
  onResult = null,
} = {}) {
  const summary = { refs: 0, shops: 0, checked: 0, resolved: 0, saved: 0, failed: 0, skipped: null };
  if (!pool || typeof pool.query !== 'function') { summary.skipped = 'NO_POOL'; return summary; }
  const refs = await listMissingItemRefs(pool, { shopIds, limit });
  summary.refs = refs.length;
  if (!refs.length) return summary;

  const byShop = new Map();
  for (const ref of refs) {
    if (!byShop.has(ref.shopId)) byShop.set(ref.shopId, []);
    byShop.get(ref.shopId).push(ref);
  }

  const fetcher = typeof fetchBaseInfo === 'function' ? fetchBaseInfo : async ({ client, accessToken, shopId, itemIds }) => {
    const endpoint = '/api/v2/product/get_item_base_info';
    const rows = [];
    for (let i = 0; i < itemIds.length; i += CHUNK_SIZE) {
      const chunk = itemIds.slice(i, i + CHUNK_SIZE);
      const payload = await client.shopRequest({
        path: endpoint, shopId, accessToken, method: 'GET',
        query: { item_id_list: chunk },
      });
      const data = unwrap(payload);
      rows.push(...(Array.isArray(data.item_list) ? data.item_list : []));
    }
    return rows;
  };

  for (const [shopId, shopRefs] of byShop) {
    let client;
    let accessToken;
    try {
      if (typeof resolveRoleFn === 'function') {
        ({ client, accessToken } = await resolveRoleFn(roleClients, 'ADS', shopId));
      } else {
        const entry = roleClients && roleClients.ADS;
        if (!entry || !entry.client) throw new Error('Missing ADS role client');
        client = entry.client;
        accessToken = typeof entry.getAccessToken === 'function'
          ? await entry.getAccessToken(shopId) : entry.accessToken;
      }
      if (!client || !accessToken) throw new Error('Missing ADS client / token');
    } catch (error) {
      summary.failed += shopRefs.length;
      if (onResult) onResult({ shopId, status: 'failed', error: error && error.message ? error.message : String(error) });
      continue;
    }
    summary.shops += 1;
    const region = shopRefs[0] && shopRefs[0].region || 'ID';
    const refsById = new Map(shopRefs.map(ref => [String(ref.itemId), ref]));
    const found = [];
    try {
      const rows = await fetcher({ client, accessToken, shopId, itemIds: shopRefs.map(ref => ref.itemId) });
      for (const row of rows) {
        const ref = refsById.get(String(row.item_id));
        if (!ref) continue;
        const imageUrl = firstImageUrl(row, ref.region || region);
        if (!imageUrl) continue;
        const host = REGION_DOMAINS[normalizeRegion(ref.region || region)];
        found.push({
          shopId, itemId: ref.itemId, imageUrl, itemName: row.item_name || ref.itemName,
          productUrl: `https://${host}/product/${shopId}/${ref.itemId}`,
        });
      }
      summary.checked += shopRefs.length;
      summary.resolved += found.length;
    } catch (error) {
      summary.failed += shopRefs.length;
      if (onResult) onResult({ shopId, status: 'failed', error: error && error.message ? error.message : String(error) });
      continue;
    }
    if (found.length) summary.saved += await saveMedia(pool, found);
    if (onResult) {
      for (const ref of shopRefs) {
        const hit = found.find(row => row.itemId === ref.itemId);
        onResult(hit
          ? { shopId, itemId: ref.itemId, status: 'resolved', imageUrl: hit.imageUrl }
          : { shopId, itemId: ref.itemId, status: 'not_found' });
      }
    }
  }
  return summary;
}

module.exports = {
  CHUNK_SIZE,
  firstImageUrl,
  listMissingItemRefs,
  saveMedia,
  backfillAffiliateItemMedia,
};
