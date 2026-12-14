'use strict';

/**
 * 回填订单费用明细（ERP payment/get_escrow_detail）。
 *
 * ★ 每日同步已经在抓了（shop-sync-runner 的 order-fees 步骤），
 *   这个脚本是给「上线时补历史」用的：
 *   把最近 N 天的订单费用一次性抓齐，之后每天只增量。
 *
 * ★ 抓不到就跳过并写明原因 —— 不写凑出来的数。
 *
 * 用法：
 *   node scripts/backfill-order-fees.cjs [--shop 1520133690] [--days 30] [--limit 500]
 */

const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');

function argValue(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  return process.argv[index + 1];
}

async function main() {
  const only = argValue('--shop') ? Number(argValue('--shop')) : null;
  const days = Number(argValue('--days') || 30);
  const limit = Number(argValue('--limit') || 500);
  const intervalMs = Number(argValue('--interval') || 80);

  const pool = createAnalyticsPool();
  try {
    const runtime = createSyncRuntime({ pool });
    const profiles = await runtime.queryRepository.listShops({ activeOnly: true });
    const shops = only ? profiles.filter(shop => shop.shopId === only) : profiles;
    if (!shops.length) {
      console.log(only ? `Shop ${only} is not configured.` : 'No shops are configured.');
      return;
    }

    let total = { scanned: 0, written: 0, failed: 0 };
    for (const shop of shops) {
      const summary = await runtime.orderFeeService.syncOrderFees({
        shopId: shop.shopId,
        lookbackDays: days,
        limit,
        intervalMs,
      });
      total.scanned += summary.scanned;
      total.written += summary.written;
      total.failed += summary.failed;
      const reasons = Object.entries(summary.reasons || {})
        .map(([reason, count]) => `${reason} ×${count}`).join(' | ');
      console.log(`- ${shop.shopId} ${shop.displayName || ''}: `
        + `scanned ${summary.scanned}, written ${summary.written}, failed ${summary.failed}`
        + (reasons ? ` (${reasons})` : ''));
    }
    const coverage = await runtime.orderFeeRepository.coverage({ shopId: only });
    console.log(`\nDone. scanned ${total.scanned}, written ${total.written}, failed ${total.failed}.`);
    console.log(`Stored fees: ${coverage.rows} rows, `
      + `last fetched ${coverage.lastFetchedAt ? coverage.lastFetchedAt.toISOString() : '—'}.`);
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
