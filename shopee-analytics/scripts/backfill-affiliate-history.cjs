'use strict';

/**
 * Affiliate-only historical backfill. This script never writes orders, ads,
 * products or other business tables; it only upserts AMS affiliate aggregates,
 * content/partner details and order-level conversion rows.
 *
 * Preview:
 *   node scripts/backfill-affiliate-history.cjs --start-date 2026-10-01 --end-date 2026-12-17
 * Run:
 *   SHOPEE_ANALYTICS_ENABLE_BACKFILL=YES node scripts/backfill-affiliate-history.cjs \
 *     --start-date 2026-10-01 --end-date 2026-12-17 --run
 */

const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ShopeeShopProfileRepository } = require('../src/shop-profile-repository');
const { ShopeeSyncService } = require('../src/sync-service');
const { isoDate, chunkDateRange } = require('../src/backfill-utils');

function parseArgs(argv) {
  const args = { startDate: null, endDate: null, run: false, shopIds: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--run') args.run = true;
    else if (argv[i] === '--start-date') { args.startDate = isoDate(argv[i + 1], '--start-date'); i += 1; }
    else if (argv[i] === '--end-date') { args.endDate = isoDate(argv[i + 1], '--end-date'); i += 1; }
    else if (argv[i] === '--shop-ids') {
      args.shopIds = new Set(String(argv[i + 1] || '').split(',').map(Number).filter(Number.isSafeInteger));
      i += 1;
    }
  }
  if (!args.startDate || !args.endDate) throw new Error('--start-date and --end-date are required');
  if (args.startDate > args.endDate) throw new Error('--start-date must be <= --end-date');
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  try {
    const profiles = await new ShopeeShopProfileRepository({ pool }).list({ activeOnly: true });
    const shops = profiles.filter(shop => !args.shopIds || args.shopIds.has(shop.shopId));
    if (!shops.length) throw new Error('No active shops matched');
    console.log(JSON.stringify({ mode: args.run ? 'run' : 'preview', startDate: args.startDate, endDate: args.endDate, shopCount: shops.length, shopIds: shops.map(shop => shop.shopId) }));
    if (!args.run) return;

    if (process.env.SHOPEE_ANALYTICS_ENABLE_BACKFILL !== 'YES') {
      throw new Error('Refusing affiliate backfill. Set SHOPEE_ANALYTICS_ENABLE_BACKFILL=YES explicitly.');
    }
    const runtime = createSyncRuntime({ pool });
    const summaries = [];
    for (const shop of shops) {
      const service = new ShopeeSyncService({
        shopId: shop.shopId,
        roleClients: runtime.roleClients,
        rawRepository: runtime.rawRepository,
        affiliateRepository: runtime.affiliateRepository,
        affiliateConversionRepository: runtime.affiliateConversionRepository,
        shopRepository: runtime.shopRepository,
      });
      const summary = { shopId: shop.shopId, affiliateDays: 0, notReadyDays: 0, affiliateErrors: [], conversionChunks: 0, conversionRows: 0, conversionErrors: [] };
      for (const chunk of chunkDateRange(args.startDate, args.endDate, 1)) {
        try {
          const result = await service.syncAffiliateDay({ eventDate: chunk.startDate, lookbackDays: 1 });
          summary.affiliateDays += (result.written || []).length + (result.detailed || []).length + (result.existing || []).length;
          summary.notReadyDays += (result.notReady || []).length;
          if ((result.errors || []).length) summary.affiliateErrors.push(...result.errors);
        } catch (error) {
          summary.affiliateErrors.push({ date: chunk.startDate, message: String(error && error.message || error).slice(0, 240) });
        }
      }
      for (const chunk of chunkDateRange(args.startDate, args.endDate, 7)) {
        try {
          const result = await service.syncAffiliateConversions({ startDate: chunk.startDate, endDate: chunk.endDate, timezone: shop.timezone });
          summary.conversionChunks += 1;
          summary.conversionRows += Number(result.written) || 0;
        } catch (error) {
          summary.conversionErrors.push({ startDate: chunk.startDate, endDate: chunk.endDate, message: String(error && error.message || error).slice(0, 240) });
        }
      }
      summaries.push(summary);
      console.log(JSON.stringify({ type: 'shop-complete', ...summary }));
    }
    const failed = summaries.filter(summary => summary.affiliateErrors.length || summary.conversionErrors.length);
    console.log(JSON.stringify({ type: 'complete', shopCount: summaries.length, failedShopCount: failed.length, summaries }));
    if (failed.length) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
