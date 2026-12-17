'use strict';

/** Accounts API token 例行刷新；只更新凭据，不读取或写入业务数据。 */
const { createAnalyticsPool } = require('../src/pg');
const { loadMasterKey } = require('../src/token-crypto');
const { TikTokBusinessOAuthStateRepository } = require('../src/tiktok-business-oauth-state-repository');
const { TikTokAccountTokenRepository } = require('../src/tiktok-account-token-repository');
const { TikTokAccountOAuthService } = require('../src/tiktok-account-oauth-service');
const { assertOnlineOperationAllowed } = require('../src/deployment-mode');
const { SCHEDULED_SYNC_ENABLE_KEY } = require('../src/tiktok-scheduled-sync');

async function main() {
  if (String(process.env[SCHEDULED_SYNC_ENABLE_KEY] || '').trim() !== 'YES') {
    throw new Error(`Refusing TikTok account token refresh. Set ${SCHEDULED_SYNC_ENABLE_KEY}=YES explicitly.`);
  }
  assertOnlineOperationAllowed('TikTok account token refresh');
  const clientId = String(process.env.TIKTOK_ACCOUNTS_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.TIKTOK_ACCOUNTS_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    console.log(JSON.stringify({ event: 'tiktok-account-token-refresh-skipped', reason: 'Accounts API 尚未配置' }));
    return;
  }
  const pool = createAnalyticsPool();
  try {
    const tokenRepository = new TikTokAccountTokenRepository({ pool, masterKey: loadMasterKey(process.env) });
    const accounts = await tokenRepository.list({ clientId });
    if (!accounts.length) {
      console.log(JSON.stringify({ event: 'tiktok-account-token-refresh-skipped', reason: '没有已授权的自有 TikTok 账号' }));
      return;
    }
    const service = new TikTokAccountOAuthService({
      tokenRepository,
      stateRepository: new TikTokBusinessOAuthStateRepository({ pool }),
      env: process.env,
    });
    const result = await service.refreshExpiring({ clientId });
    console.log(JSON.stringify({
      event: 'tiktok-account-token-refresh-complete',
      accountCount: accounts.length,
      refreshedCount: result.refreshed.length,
      failedCount: result.failed.length,
      failedOpenIds: result.failed.map(item => item.openId),
      note: '只更新凭据，未读取或写入任何业务数据',
    }, null, 2));
    if (result.failed.length) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
}

module.exports = { main };
