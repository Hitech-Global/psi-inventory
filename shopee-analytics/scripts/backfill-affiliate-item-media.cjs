'use strict';

/**
 * 联盟营销 · 下架商品主图回填。
 *
 * AMS 活动商品 / 优化建议 / 建议佣金率接口只给 item_id，不给图片；
 * 页面缩略图统一从 shopee_products.image_urls 取，但每日商品同步只拉
 * 在售（NORMAL）商品，已下架商品查不到图。
 * 本脚本用 ADS get_item_base_info 按 item_id 取主图，存进
 * shopee_affiliate_item_media，attachProductMedia 会回退到这里。
 *
 * 用法（在 app 容器里跑，库连接与凭证都在）：
 *   node scripts/backfill-affiliate-item-media.cjs                 # 全店
 *   node scripts/backfill-affiliate-item-media.cjs --shop 1101364305
 *   node scripts/backfill-affiliate-item-media.cjs                 # 不带 --run 只预览
 *   node scripts/backfill-affiliate-item-media.cjs --run
 */

const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { listMissingItemRefs } = require('../src/affiliate-item-media');

function parseArgs(argv) {
  const args = { limit: 2000, shopId: null, run: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--run') args.run = true;
    else if (arg === '--limit') { args.limit = Math.max(1, Number(argv[i + 1]) || 2000); i += 1; }
    else if (arg === '--shop') { args.shopId = Number(argv[i + 1]) || null; i += 1; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  try {
    const shopIds = args.shopId ? [args.shopId] : null;
    const refs = await listMissingItemRefs(pool, { shopIds, limit: args.limit });
    const byShop = new Map();
    for (const ref of refs) byShop.set(ref.shopId, (byShop.get(ref.shopId) || 0) + 1);
    console.log(`[affiliate-item-media] 待补 ${refs.length} 个商品，覆盖 ${byShop.size} 家店`);
    for (const [shopId, count] of byShop) console.log(`  ${shopId}: ${count}`);
    if (!args.run) { console.log('未带 --run，只预览，不联网、不写库。'); return; }

    const runtime = createSyncRuntime({ pool });
    const { backfillAffiliateItemMedia } = require('../src/affiliate-item-media');
    const summary = await backfillAffiliateItemMedia({
      pool,
      roleClients: runtime.roleClients,
      shopIds,
      limit: args.limit,
      resolveRole: (clients, role, shopId) => {
        const entry = clients && clients[role];
        if (!entry || !entry.client) throw new Error(`Missing ${role} client`);
        return Promise.resolve({
          client: entry.client,
          accessToken: typeof entry.getAccessToken === 'function'
            ? entry.getAccessToken(shopId) : entry.accessToken,
        });
      },
      onResult: item => {
        if (item.status === 'resolved') console.log(`  ${item.shopId} ${item.itemId} resolved ${item.imageUrl}`);
      },
    });
    console.log(`[affiliate-item-media] 完成：引用 ${summary.refs}，检查 ${summary.checked}，取到图 ${summary.resolved}，落库 ${summary.saved}，失败 ${summary.failed}`);
  } finally {
    await pool.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
