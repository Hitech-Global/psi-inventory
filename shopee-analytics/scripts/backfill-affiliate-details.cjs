'use strict';

/**
 * 联盟营销明细回填：把「达人明细」「内容明细」两张表补上历史。
 *
 * 按天汇总（shopee_affiliate_daily）早就有了；逐条明细是后加的，
 * 只有新同步的日子才带。这个脚本把老日子重新问一遍 AMS，只写明细表，
 * 不碰按天表（按天的数没变，raw_json 里只补一个 details_synced 标记）。
 *
 * 用法（在 worker 容器里跑，令牌与库连接都在环境变量里）：
 *   node scripts/backfill-affiliate-details.cjs --days 14 --run
 *   node scripts/backfill-affiliate-details.cjs --shop 1326456001 --days 30 --run
 * 不带 --run 只列出要回填的日子，不调接口、不写库。
 */

const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { fetchAmsDay } = require('../src/sync-ams');

function parseArgs(argv) {
  const args = { days: 14, shopId: null, run: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--run') args.run = true;
    else if (arg === '--days') { args.days = Math.max(1, Number(argv[i + 1]) || 14); i += 1; }
    else if (arg === '--shop') { args.shopId = Number(argv[i + 1]) || null; i += 1; }
  }
  return args;
}

function isoDay(date) { return new Date(date.getTime()).toISOString().slice(0, 10); }

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  try {
    const since = new Date();
    since.setUTCDate(since.getUTCDate() - args.days);
    const params = [isoDay(since)];
    let sql = `SELECT shop_id, event_date::text AS event_date
                 FROM shopee_affiliate_daily
                WHERE raw_json->>'data_source' = 'PLATFORM_API'
                  AND COALESCE(raw_json->>'details_synced', 'false') <> 'true'
                  AND event_date >= $1`;
    if (args.shopId) { params.push(args.shopId); sql += ` AND shop_id = $${params.length}`; }
    sql += ' ORDER BY shop_id, event_date DESC';
    const { rows } = await pool.query(sql, params);
    console.log(`[affiliate-details] 待回填 ${rows.length} 天（近 ${args.days} 天${args.shopId ? `，店铺 ${args.shopId}` : ''}）`);
    if (!args.run) {
      for (const row of rows.slice(0, 30)) console.log(`  ${row.shop_id} ${row.event_date}`);
      console.log('未带 --run，只预览，不调接口、不写库。');
      return;
    }
    const runtime = createSyncRuntime({ pool });
    const entry = runtime.roleClients.MARKETING;
    if (!entry) throw new Error('MARKETING 应用未配置');
    const repo = runtime.affiliateRepository;
    let ok = 0;
    let failed = 0;
    for (const row of rows) {
      const shopId = Number(row.shop_id);
      const day = row.event_date;
      try {
        const accessToken = await entry.getAccessToken(shopId);
        const result = await fetchAmsDay({ client: entry.client, shopId, accessToken, date: day });
        if (result.notReadyYet) { console.log(`  ${shopId} ${day} 平台还没有这一天，跳过`); continue; }
        const contentCount = await repo.replaceContentRows({ shopId, eventDate: day, rows: result.contentRows || [] });
        const partnerCount = await repo.replacePartnerRows({ shopId, eventDate: day, rows: result.affiliateRows || [] });
        await repo.markDetailsSynced({ shopId, eventDate: day, contentCount, partnerCount });
        ok += 1;
        console.log(`  ${shopId} ${day} 内容 ${contentCount} 条 / 达人 ${partnerCount} 位`);
      } catch (error) {
        failed += 1;
        console.log(`  ${shopId} ${day} 失败：${String((error && error.message) || error).slice(0, 160)}`);
      }
    }
    console.log(`[affiliate-details] 完成：成功 ${ok} 天，失败 ${failed} 天`);
  } finally {
    await pool.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
