'use strict';

/**
 * TikTok Marketing 报表同步（由 sync-scheduler.cjs 在 daily 窗口调用）。
 * ============================================================================================
 * ★ 数据真实性铁律在这一条链上最吃紧
 *   TikTokMarketingSyncRunner.syncAll() 需要 advertiserId → (storeIds, shopCipher)。
 *   系统授权时只保存了 advertiser_id，没有持久化 shop_cipher —— runner 在
 *   storeIds 为空时会显式拒绝，绝不能把广告账户 ID 写成店铺 ID。
 *   而且 syncAll 会遍历**所有**已授权广告主，无映射的那些会拿到空 shopCipher，
 *   被记成「失败」，把「缺口」误报成「故障」。
 *
 *   所以本脚本不用 syncAll，而是自己显式控制范围：
 *     - 只接受 TIKTOK_MARKETING_ADVERTISER_STORE_MAP 里**显式人工配置**的映射；
 *     - 用 parseAdvertiserStoreMap() 严格校验，缺 shopCipher / storeIds[0] 一律跳过；
 *     - 只对「已授权 且 有合法映射」的广告主逐个调 syncAdvertiser；
 *     - 已授权但没映射的广告主**显式列为缺口**，不尝试、不写值；
 *     - 一条合法映射都没有就**直接退出，不写任何业务数据**，并显式告警；
 *     - 日志里标注映射是「人工配置，非 API 抓取结果」。
 *
 *   报表数据本身全部来自真实 API（TikTokMarketingClient 的 gmvMaxReport /
 *   integratedReport），不估算、不倒填、不用其它日期或其它广告主填充。
 *
 * ★ 只读窗口与 Shop 侧一致：复用 sync-tiktok.cjs 的 resolveSyncWindow()，
 *   结束日取昨天，回看默认 3 天，跨度不超过报表端点的 30 天上限。
 */

const { createAnalyticsPool } = require('../src/pg');
const { loadMasterKey } = require('../src/token-crypto');
const { TikTokMarketingTokenRepository } = require('../src/tiktok-marketing-token-repository');
const { TikTokMarketingSyncRunner } = require('../src/tiktok-marketing-sync-runner');
const { assertOnlineOperationAllowed } = require('../src/deployment-mode');
const {
  ADVERTISER_STORE_MAP_KEY,
  MAPPING_SOURCE,
  SCHEDULED_SYNC_ENABLE_KEY,
  parseAdvertiserStoreMap,
} = require('../src/tiktok-scheduled-sync');
const { resolveSyncWindow } = require('./sync-tiktok.cjs');

async function main() {
  if (String(process.env[SCHEDULED_SYNC_ENABLE_KEY] || '').trim() !== 'YES') {
    throw new Error(`Refusing TikTok marketing report sync. Set ${SCHEDULED_SYNC_ENABLE_KEY}=YES explicitly.`);
  }
  assertOnlineOperationAllowed('TikTok marketing report sync');

  const mapping = parseAdvertiserStoreMap(process.env[ADVERTISER_STORE_MAP_KEY]);
  if (mapping.error) {
    console.error(JSON.stringify({
      event: 'tiktok-marketing-reports-skipped',
      reason: mapping.error,
      note: '映射配置无效，未写入任何业务数据',
    }));
    return;
  }
  if (!Object.keys(mapping.map).length) {
    console.log(JSON.stringify({
      event: 'tiktok-marketing-reports-skipped',
      reason: `未同步 · 缺 advertiserId → (shopId, shopCipher) 映射（${ADVERTISER_STORE_MAP_KEY} 未配置或无合法条目）；授权时系统只保存 advertiser_id，无法自动推导`,
      warnings: mapping.warnings,
      note: '绝不拿 advertiserId 冒充 shopId 写库；本轮未写入任何业务数据',
    }));
    return;
  }

  const { startDate, endDate } = resolveSyncWindow({ env: process.env });
  const pool = createAnalyticsPool();
  try {
    const tokenRepository = new TikTokMarketingTokenRepository({
      pool,
      masterKey: loadMasterKey(process.env),
    });
    const runner = new TikTokMarketingSyncRunner({ pool, tokenRepository, env: process.env });

    // 与 runner.appId() 用同一套取值，避免「映射配了但应用 ID 没配」时静默跑空。
    const appId = String(process.env.TIKTOK_MARKETING_APP_ID || '').trim();
    if (!appId) {
      console.error(JSON.stringify({
        event: 'tiktok-marketing-reports-skipped',
        reason: '未同步 · TIKTOK_MARKETING_APP_ID 未配置，广告线未完成授权',
        note: '未写入任何业务数据',
      }));
      return;
    }
    const advertisers = await tokenRepository.listAdvertisers({ appId });
    const authorizedIds = new Set(advertisers.map(entry => String(entry.advertiserId)));

    // 「已授权但没映射」显式列为缺口，绝不尝试同步。
    const gaps = advertisers
      .map(entry => String(entry.advertiserId))
      .filter(advertiserId => !mapping.map[advertiserId]);

    // 只跑「已授权 且 有合法映射」的广告主；映射里配了但未授权的 ID 也列为缺口。
    const orphanMappings = Object.keys(mapping.map)
      .filter(advertiserId => !authorizedIds.has(advertiserId));

    // 同一家店可能绑多个广告账户，交给 runner 批量同步并在落库前按主键汇总，
    // 避免后写的账户覆盖先写的同一天数据。
    const entries = [];
    for (const [advertiserId, entry] of Object.entries(mapping.map)) {
      if (!authorizedIds.has(advertiserId)) continue;
      entries.push({
        advertiserId,
        storeIds: entry.storeIds,
        shopCipher: entry.shopCipher,
        regionGroup: entry.regionGroup,
      });
    }
    const batch = await runner.syncAdvertisers({ entries, startDate, endDate });
    const summaries = batch.summaries;

    // ★ 每个广告主的逐报表错误（summary.errors）也必须算失败：
    //   网络不可达 / API 报错时 runner 会吞掉单条报表异常并继续，
    //   如果只看 summary.error，会出现「written=0、failedCount=0」的假成功，
    //   让调度器把连续多天的同步失败误记为成功。
    const failed = summaries.filter(item => item.error || (Array.isArray(item.errors) && item.errors.length));
    const reportErrors = summaries.flatMap(item => (Array.isArray(item.errors) ? item.errors : []));
    const written = batch.written;
    console.log(JSON.stringify({
      event: 'tiktok-marketing-reports-complete',
      startDate,
      endDate,
      mappingSource: MAPPING_SOURCE,
      mappingWarnings: mapping.warnings,
      authorizedAdvertiserCount: advertisers.length,
      mappedAdvertiserCount: Object.keys(mapping.map).length,
      syncedAdvertiserCount: summaries.length,
      unsyncedGaps: [
        ...gaps.map(advertiserId => ({ advertiserId, reason: '未同步 · 缺 advertiserId → (shopId, shopCipher) 映射' })),
        ...orphanMappings.map(advertiserId => ({ advertiserId, reason: '未同步 · 映射存在但该广告主未授权' })),
      ],
      written,
      failedCount: failed.length,
      reportErrorCount: reportErrors.length,
      lastErrorSample: reportErrors.length ? reportErrors[0].message || String(reportErrors[0]) : null,
      summaries,
    }, null, 2));

    if (failed.length) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { main };
