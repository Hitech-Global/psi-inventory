'use strict';

/**
 * TikTok Marketing token 例行刷新（由 sync-scheduler.cjs 在 daily 窗口调用）。
 * ============================================================================================
 * ★ 为什么单独一个脚本
 *   Marketing 的 access_token 固定 24 小时过期，refresh_token 有效期长得多。
 *   刷新是**例行任务**而不是例外。之前只有 syncAdvertiser 里「用到才刷」，
 *   一旦某天没有任何报表同步，token 就会悄悄过期，第二天整批失败。
 *
 * ★ 只换凭据，不写任何业务数据
 *   这个脚本只更新 tiktok_marketing_tokens 表里的 token 字段，
 *   不碰 tiktok_shop_daily 等任何业务表。没有已授权广告主时显式跳过，
 *   不报错、不写值 —— 与数据真实性铁律一致。
 *
 * ★ 单个广告主刷新失败不中断整批
 *   TikTokMarketingOAuthService.refreshExpiring() 内部已逐个 try/catch
 *   并把失败写进 refresh_error，这里只负责如实输出。
 */

const { createAnalyticsPool } = require('../src/pg');
const { loadMasterKey } = require('../src/token-crypto');
const { TikTokMarketingTokenRepository } = require('../src/tiktok-marketing-token-repository');
const { TikTokMarketingOAuthService } = require('../src/tiktok-marketing-oauth-service');
const { TikTokBusinessOAuthStateRepository } = require('../src/tiktok-business-oauth-state-repository');
const { assertOnlineOperationAllowed } = require('../src/deployment-mode');
const { SCHEDULED_SYNC_ENABLE_KEY } = require('../src/tiktok-scheduled-sync');

async function main() {
  if (String(process.env[SCHEDULED_SYNC_ENABLE_KEY] || '').trim() !== 'YES') {
    throw new Error(`Refusing TikTok marketing token refresh. Set ${SCHEDULED_SYNC_ENABLE_KEY}=YES explicitly.`);
  }
  assertOnlineOperationAllowed('TikTok marketing token refresh');

  const appId = String(process.env.TIKTOK_MARKETING_APP_ID || '').trim();
  const appSecret = String(process.env.TIKTOK_MARKETING_APP_SECRET || '').trim();
  if (!appId || !appSecret) {
    console.log(JSON.stringify({
      event: 'tiktok-marketing-token-refresh-skipped',
      reason: '未同步 · TIKTOK_MARKETING_APP_ID / _APP_SECRET 未配置或广告线未完成授权',
      note: '这是正常的「尚未授权」状态，不写任何值',
    }));
    return;
  }

  const pool = createAnalyticsPool();
  try {
    const tokenRepository = new TikTokMarketingTokenRepository({
      pool,
      masterKey: loadMasterKey(process.env),
    });
    const advertisers = await tokenRepository.listAdvertisers({ appId });
    if (!advertisers.length) {
      console.log(JSON.stringify({
        event: 'tiktok-marketing-token-refresh-skipped',
        reason: '未同步 · 没有任何已授权的 Marketing 广告主',
        note: '先走一次广告线 OAuth 授权；不写任何值',
      }));
      return;
    }

    const service = new TikTokMarketingOAuthService({
      tokenRepository,
      stateRepository: new TikTokBusinessOAuthStateRepository({ pool }),
      env: process.env,
    });
    const result = await service.refreshExpiring({ appId });
    console.log(JSON.stringify({
      event: 'tiktok-marketing-token-refresh-complete',
      advertiserCount: advertisers.length,
      refreshedCount: result.refreshed.length,
      failedCount: result.failed.length,
      failedAdvertisers: result.failed.map(item => item.advertiserId),
      note: '只更新凭据，未写入任何业务数据',
    }, null, 2));

    if (result.failed.length) process.exitCode = 1;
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
