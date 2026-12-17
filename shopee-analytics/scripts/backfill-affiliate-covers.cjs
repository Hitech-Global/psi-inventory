'use strict';

/**
 * 联盟营销内容封面回填。
 *
 * AMS 的 get_content_performance 只给内容编号、标题和业绩，不给封面。
 * 封面从 Shopee Video 公开分享页读 og:image（内容编号就是分享页 post_id
 * 的前 8 字节，见 src/affiliate-content-cover.js），存进
 * shopee_affiliate_content_media，内容明细查询时接回来。
 *
 * 用法（在 app / worker 容器里跑，库连接与环境变量都在）：
 *   node scripts/backfill-affiliate-covers.cjs --limit 200 --run
 *   node scripts/backfill-affiliate-covers.cjs --shop 1520133690 --run
 * 不带 --run 只列出待补条数，不联网、不写库。
 */

const { createAnalyticsPool } = require('../src/pg');
const { ShopeeAffiliateRepository } = require('../src/affiliate-repository');
const { backfillAffiliateContentCovers } = require('../src/affiliate-content-cover');

function parseArgs(argv) {
  const args = { limit: 200, shopId: null, delay: 900, run: false, retry: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--run') args.run = true;
    else if (arg === '--retry') args.retry = true;
    else if (arg === '--limit') { args.limit = Math.max(1, Number(argv[i + 1]) || 200); i += 1; }
    else if (arg === '--shop') { args.shopId = Number(argv[i + 1]) || null; i += 1; }
    else if (arg === '--delay') { args.delay = Math.max(0, Number(argv[i + 1]) || 0); i += 1; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  try {
    const repository = new ShopeeAffiliateRepository({ pool });
    const shopIds = args.shopId ? [args.shopId] : null;
    if (!args.run) {
      const candidates = await repository.listContentCoverCandidates({ shopIds, limit: args.limit, retry: args.retry });
      console.log(`[affiliate-covers] 待补封面 ${candidates.length} 条（上限 ${args.limit}${args.shopId ? `，店铺 ${args.shopId}` : ''}${args.retry ? '，忽略重试间隔' : ''}）`);
      for (const row of candidates.slice(0, 20)) {
        console.log(`  ${row.shopId} ${row.region || 'ID'} ${row.contentId} ${row.channel || ''} @${row.affiliateUsername || '-'}`);
      }
      console.log('未带 --run，只预览，不联网、不写库。');
      return;
    }
    const summary = await backfillAffiliateContentCovers({
      repository,
      shopIds,
      limit: args.limit,
      delayMs: args.delay,
      retry: args.retry,
      onResult: item => {
        const tail = item.status === 'resolved' ? item.coverImageUrl : (item.error || '');
        console.log(`  ${item.shopId} ${item.contentId} ${item.status} ${tail}`);
      },
    });
    console.log(`[affiliate-covers] 完成：检查 ${summary.checked} 条，成功 ${summary.resolved}，不存在 ${summary.notFound}，失败 ${summary.failed}`);
  } finally {
    await pool.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
