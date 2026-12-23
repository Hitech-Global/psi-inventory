'use strict';

/**
 * 回填 AMS 商品绩效多周期与分渠道快照（get_product_performance）。
 *
 * ★ 同步 Last7d / Last30d × ConfirmedOrder × 四渠道，以及
 *   Last7d / Last30d × PlacedOrder × AllChannel（用于算下单→确认率），
 *   写入 shopee_product_performance_period。
 * ★ 日常同步（shop-sync-runner daily 模式）也会跑这一步；本脚本用于首次回填
 *   或手动重抓指定店铺/周期。幂等：相同维度覆盖更新。
 *
 * Usage:
 *   node scripts/sync-product-performance-period.cjs [--shop 1326456001]
 *     [--periods Last7d,Last30d] [--channels AllChannel,SocialMedia,ShopeeVideo,LiveStreaming]
 *     [--end-date 2026-12-22]
 */
const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ShopeeSyncService } = require('../src/sync-service');

function parseArgs(argv) {
  const args = { shopId: null, periods: ['Last7d', 'Last30d'], channels: ['AllChannel', 'SocialMedia', 'ShopeeVideo', 'LiveStreaming'], endDate: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--shop') args.shopId = Number(argv[++i]);
    else if (argv[i] === '--periods') args.periods = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else if (argv[i] === '--channels') args.channels = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else if (argv[i] === '--end-date') args.endDate = String(argv[++i] || '');
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  const runtime = createSyncRuntime({ pool });
  if (!runtime.roleClients.MARKETING) throw new Error('MARKETING client not configured; check SHOPEE_MARKETING_* env');

  let shopIds;
  if (args.shopId && Number.isSafeInteger(args.shopId) && args.shopId > 0) {
    shopIds = [args.shopId];
  } else {
    const r = await pool.query(
      "SELECT DISTINCT shop_id FROM shopee_app_tokens WHERE app_role='MARKETING' ORDER BY shop_id",
    );
    shopIds = r.rows.map(row => Number(row.shop_id));
  }

  let totalRows = 0;
  let failures = 0;
  for (const shopId of shopIds) {
    const service = new ShopeeSyncService({
      shopId,
      roleClients: runtime.roleClients,
      productRepository: runtime.productRepository,
    });
    try {
      const result = await service.syncProductPerformancePeriod({
        endDate: args.endDate || undefined,
        periods: args.periods,
        channels: args.channels,
      });
      totalRows += result.rows;
      console.log(`shop ${shopId}: rows=${result.rows} combos=${(result.finished || []).length} notReady=${(result.notReady || []).length} errors=${(result.errors || []).length}`);
      if ((result.errors || []).length) {
        failures += 1;
        console.log('  errors:', JSON.stringify(result.errors.slice(0, 3)));
      }
    } catch (error) {
      failures += 1;
      console.log(`shop ${shopId}: ERROR ${String((error && error.message) || error).slice(0, 200)}`);
    }
  }
  console.log(`done: totalRows=${totalRows} shops=${shopIds.length} failures=${failures}`);
  await pool.end();
  if (failures) process.exitCode = 1;
}

main().catch(err => { console.error(String((err && err.stack) || err)); process.exit(1); });
