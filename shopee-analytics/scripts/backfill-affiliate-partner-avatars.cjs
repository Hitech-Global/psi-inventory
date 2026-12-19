'use strict';

/**
 * 联盟营销 · 达人明细头像回填。
 *
 * get_affiliate_performance 不返回头像，达人明细表的 avatar_url 恒为空；
 * 真实头像只在 query_affiliate_list（写进 shopee_affiliate_profile.portrait_url）。
 * 本脚本取近 N 天达人明细里出现、但档案表还没有头像的达人 ID，
 * 按店铺批量查 query_affiliate_list 补进档案表；listAffiliatePartners 查询时
 * JOIN 档案表补出 avatar_url，前端达人明细表才能显示真头像。
 *
 * 用法（在 app 容器里跑，库连接与凭证都在环境变量里）：
 *   node scripts/backfill-affiliate-partner-avatars.cjs                 # 预览（不联网、不写库）
 *   node scripts/backfill-affiliate-partner-avatars.cjs --run            # 全店回填
 *   node scripts/backfill-affiliate-partner-avatars.cjs --shop 1101364305 --run
 *   node scripts/backfill-affiliate-partner-avatars.cjs --days 60 --limit 2000 --run
 */

const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { resolveRole } = require('../src/sync-service');

function parseArgs(argv) {
  const args = { days: 30, limit: 1000, shopId: null, run: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--run') args.run = true;
    else if (arg === '--days') { args.days = Math.max(1, Number(argv[i + 1]) || 30); i += 1; }
    else if (arg === '--limit') { args.limit = Math.max(1, Number(argv[i + 1]) || 1000); i += 1; }
    else if (arg === '--shop') { args.shopId = Number(argv[i + 1]) || null; i += 1; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  try {
    let sql = `SELECT DISTINCT d.shop_id
                 FROM shopee_affiliate_partner_daily d
                 LEFT JOIN shopee_affiliate_profile p
                   ON p.shop_id = d.shop_id AND p.affiliate_id::text = d.affiliate_id
                WHERE d.affiliate_id ~ '^[0-9]+$'
                  AND d.event_date >= (CURRENT_DATE - $1::int)
                  AND NULLIF(p.portrait_url, '') IS NULL`;
    const params = [args.days];
    if (args.shopId) { params.push(args.shopId); sql += ` AND d.shop_id = $${params.length}`; }
    sql += ' ORDER BY d.shop_id';
    const { rows: shops } = await pool.query(sql, params);
    console.log(`[partner-avatars] 待补 ${shops.length} 家店（近 ${args.days} 天）`);
    for (const s of shops) console.log(`  shop ${s.shop_id}`);
    if (!args.run) { console.log('未带 --run，只预览，不联网、不写库。'); return; }

    const runtime = createSyncRuntime({ pool });
    const campaignRepo = runtime.affiliateCampaignRepository;
    const { fetchAmsQueryAffiliates } = require('../src/sync-ams');
    let totalQueried = 0;
    let totalWritten = 0;
    for (const { shop_id: shopId } of shops) {
      try {
        const ids = await campaignRepo.listPartnerAffiliateIdsMissingAvatar({
          shopId, days: args.days, limit: args.limit,
        });
        if (!ids.length) { console.log(`  shop ${shopId}: 无待补达人`); continue; }
        const { client, accessToken } = await resolveRole(runtime.roleClients, 'MARKETING', shopId);
        const result = await fetchAmsQueryAffiliates({ client, shopId, accessToken, affiliateIds: ids });
        const written = await campaignRepo.upsertAffiliateProfiles({
          shopId, rows: result.rows, flag: 'is_queried',
        });
        totalQueried += ids.length;
        totalWritten += written;
        console.log(`  shop ${shopId}: 查询 ${ids.length}，返回 ${result.rows.length}，入库 ${written}`);
      } catch (error) {
        console.log(`  shop ${shopId}: 失败 ${String((error && error.message) || error).slice(0, 200)}`);
      }
    }
    console.log(`[partner-avatars] 完成：查询 ${totalQueried}，入库 ${totalWritten}`);
  } finally {
    await pool.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
