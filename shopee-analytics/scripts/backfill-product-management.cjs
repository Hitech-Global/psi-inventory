'use strict';

/**
 * 一次性全量回填商品数据（所有店铺、全量、不按更新时间过滤）。
 *
 * 背景：daily 同步调 syncProducts 时传的是 update_time_from=now-3天，
 * 只拉最近 3 天有变动的商品；长期不更新的商品就逐渐从库里"消失"，
 * 导致页面商品数远少于店铺真实商品数（实测 Kimia 真实 53 个、库里仅 1 个）。
 * 本脚本走与 daily 完全相同的成熟链路（get_item_list → get_item_base_info →
 * get_model_list），只是不传时间窗口，做一次全量拉取补齐历史。
 *
 * ★ 不碰"商品管理应用"那套 get_product_list —— 那个端点在平台不存在（404 错误路径），
 *   商品权威数据实际由 get_item_list 链路提供（syncProducts）。
 *
 * 逐店顺序执行 + client 自带限流退避，避免触发平台风控。
 *
 * 用法（在有 runtime/.env 的部署环境里）：
 *   # 先单店试跑，确认能拉到数据
 *   node shopee-analytics/scripts/backfill-product-management.cjs --shop-id 102291996
 *   # 全店回填
 *   node shopee-analytics/scripts/backfill-product-management.cjs
 *   # 只看会处理哪些店，不实际拉取
 *   node shopee-analytics/scripts/backfill-product-management.cjs --dry-run
 */

const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ShopeeShopProfileRepository } = require('../src/shop-profile-repository');
const { ShopeeSyncService } = require('../src/sync-service');

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function buildService(runtime, shopId) {
  return new ShopeeSyncService({
    shopId,
    roleClients: runtime.roleClients,
    rawRepository: runtime.rawRepository,
    campaignRepository: runtime.campaignRepository,
    productRepository: runtime.productRepository,
    promotionRepository: runtime.promotionRepository,
    orderRepository: runtime.orderRepository,
    returnRepository: runtime.returnRepository,
    shopBiRepository: runtime.shopBiRepository,
    shopLivestreamRepository: runtime.shopLivestreamRepository,
    shopHealthRepository: runtime.shopHealthRepository,
    videoRepository: runtime.videoRepository,
    livestreamRepository: runtime.livestreamRepository,
    affiliateRepository: runtime.affiliateRepository,
    shopRepository: runtime.shopRepository,
  });
}

async function main() {
  const rawShopId = arg('shop-id', null);
  const onlyShopId = rawShopId === null ? null : Number(rawShopId);
  if (onlyShopId !== null && (!Number.isSafeInteger(onlyShopId) || onlyShopId <= 0)) {
    throw new Error('--shop-id must be a positive integer');
  }
  const dryRun = process.argv.includes('--dry-run');
  const pool = createAnalyticsPool();
  try {
    const runtime = createSyncRuntime({ pool });
    const profileRepo = new ShopeeShopProfileRepository({ pool });
    const shops = await profileRepo.list({ activeOnly: true });

    const targets = shops
      .filter(shop => onlyShopId === null || Number(shop.shopId) === onlyShopId)
      .map(shop => ({ shopId: Number(shop.shopId), displayName: shop.displayName || shop.shopName || '' }));

    console.log(JSON.stringify({
      event: 'backfill-products-plan',
      totalActive: shops.length,
      selected: targets.length,
      dryRun,
      shops: targets,
    }, null, 2));
    if (dryRun) return;

    let okCount = 0;
    let failCount = 0;
    for (const target of targets) {
      const startedAt = Date.now();
      try {
        const service = buildService(runtime, target.shopId);
        // ★ 不传 updateTimeFrom/To → 全量拉取（get_item_list 自动分页直到最后一页）。
        const result = await service.syncProducts({});
        okCount += 1;
        console.log(JSON.stringify({
          shopId: target.shopId,
          displayName: target.displayName,
          ok: true,
          ...result,
          ms: Date.now() - startedAt,
        }));
      } catch (error) {
        failCount += 1;
        console.error(JSON.stringify({
          shopId: target.shopId,
          displayName: target.displayName,
          ok: false,
          error: error && error.message ? error.message : String(error),
        }));
        // 单店失败不中断其余店。
      }
    }
    console.log(JSON.stringify({ event: 'backfill-products-done', okCount, failCount }, null, 2));
    if (failCount > 0) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
