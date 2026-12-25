'use strict';

/**
 * 用已落库的 raw_json 重算 metric_source 事件的可读「原因」明细。
 *
 * ★ 不调用 Shopee 接口，只读本地 raw_json，幂等可重跑：
 *   以前 describeMetricRow 只认固定几个字段，未命中就写整行 JSON，
 *   现在补全字段映射后，把历史行一并改成人话，避免重新同步店铺数据。
 *
 * 用法：
 *   node scripts/backfill-health-event-details.cjs [--dry-run] [--limit 5000]
 */

const { createAnalyticsPool } = require('../src/pg');
const { describeMetricRow } = require('../src/sync-account-health-events');

function argValue(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  return process.argv[index + 1];
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const limit = Number(argValue('--limit') || 5000);
  const pool = createAnalyticsPool();
  try {
    const { rows } = await pool.query(
      `SELECT shop_id, event_date, event_id, detail, raw_json
         FROM shopee_shop_health_events
        WHERE event_kind = 'metric_source'
        ORDER BY event_date DESC
        LIMIT $1`,
      [limit],
    );
    let scanned = 0;
    let updated = 0;
    let cleared = 0;
    for (const row of rows) {
      scanned += 1;
      let raw = row.raw_json;
      if (typeof raw === 'string') {
        try { raw = JSON.parse(raw); } catch (_) { continue; }
      }
      if (!raw || typeof raw !== 'object') continue;
      const next = describeMetricRow(raw);
      const prev = row.detail == null ? null : String(row.detail);
      const isRawJson = prev && /^\s*[\{\[]/.test(prev);
      if (next === prev) continue;
      if (next == null && !isRawJson) continue;
      if (!dryRun) {
        await pool.query(
          `UPDATE shopee_shop_health_events
              SET detail = $1
            WHERE shop_id = $2 AND event_date = $3 AND event_kind = 'metric_source' AND event_id = $4`,
          [next, row.shop_id, row.event_date, row.event_id],
        );
      }
      if (next == null) cleared += 1;
      else updated += 1;
    }
    console.log(`${dryRun ? '[dry-run] ' : ''}scanned=${scanned} updated=${updated} cleared=${cleared}`);
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
