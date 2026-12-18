'use strict';

/**
 * 一次性回填商品级促销活动（get_item_promotion → shopee_product_promotions）。
 *
 * 背景：daily 商品同步 syncProducts 现在会顺带拉促销活动，但只覆盖本次
 * get_item_list 命中的商品（增量窗口内变动的）；历史已入库的商品促销为空。
 * 本脚本直接用库里已有的 shopee_products.item_id 列表按店铺拉一遍，补齐历史。
 *
 * ★ 不需要重拉商品本体（不调 get_item_list / get_item_base_info / get_model_list）。
 * ★ 逐店顺序执行；角色用 ADS（与 syncProducts 同一把令牌）。
 * ★ 接口失败/部分失败：失败商品保留旧促销记录，不拿「没拉到」当「没有活动」。
 *
 * 用法：
 *   node shopee-analytics/scripts/backfill-product-promotions.cjs --shop-id 102291996
 *   node shopee-analytics/scripts/backfill-product-promotions.cjs
 */

const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ShopeeShopProfileRepository } = require('../src/shop-profile-repository');
const { fetchItemPromotions } = require('../src/sync-product');

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const rawShopId = arg('shop-id', null);
  const onlyShopId = rawShopId === null ? null : Number(rawShopId);
  if (onlyShopId !== null && (!Number.isSafeInteger(onlyShopId) || onlyShopId <= 0)) {
    throw new Error('--shop-id must be a positive integer');
  }
  const pool = createAnalyticsPool();
  try {
    const runtime = createSyncRuntime({ pool });
    const profileRepo = new ShopeeShopProfileRepository({ pool });
    const shops = await profileRepo.list({ activeOnly: true });
    const targets = shops
      .filter(shop => onlyShopId === null || Number(shop.shopId) === onlyShopId)
      .map(shop => ({ shopId: Number(shop.shopId), displayName: shop.displayName || shop.shopName || '' }));

    const ads = runtime.roleClients.ADS;
    let okCount = 0;
    let failCount = 0;
    for (const target of targets) {
      const startedAt = Date.now();
      try {
        const itemsResult = await pool.query(
          'SELECT item_id FROM shopee_products WHERE shop_id = $1 ORDER BY item_id',
          [target.shopId],
        );
        const itemIds = itemsResult.rows.map(row => Number(row.item_id)).filter(Number.isSafeInteger);
        const accessToken = await ads.getAccessToken(target.shopId);
        const result = await fetchItemPromotions({
          client: ads.client,
          shopId: target.shopId,
          accessToken,
          itemIds,
        });
        let promotionCount = 0;
        let withPromotion = 0;
        for (const row of result.rows) {
          if (row.promotions.length) withPromotion += 1;
          promotionCount += row.promotions.length;
          await runtime.productRepository.replacePromotions({
            shopId: target.shopId,
            itemId: row.itemId,
            promotions: row.promotions,
          });
        }
        okCount += 1;
        console.log(JSON.stringify({
          shopId: target.shopId,
          displayName: target.displayName,
          ok: true,
          itemCount: itemIds.length,
          fetchedItemCount: result.rows.length,
          withPromotion,
          promotionCount,
          ms: Date.now() - startedAt,
        }));
      } catch (error) {
        failCount += 1;
        console.error(JSON.stringify({
          shopId: target.shopId,
          displayName: target.displayName,
          ok: false,
          error: error && error.message,
        }));
      }
    }
    console.log(JSON.stringify({ event: 'backfill-product-promotions-done', okCount, failCount }));
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
