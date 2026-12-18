'use strict';

const express = require('express');
const { createAnalyticsPool } = require('./pg');
const { loadAppCredential } = require('./config');
const { loadMasterKey } = require('./token-crypto');
const { ShopeeTokenRepository } = require('./token-repository');
const { ShopeeOAuthStateRepository } = require('./oauth-state-repository');
const { ShopeeOAuthService } = require('./oauth-service');
const { createOAuthRouter } = require('./oauth-router');
const { TikTokBusinessOAuthStateRepository } = require('./tiktok-business-oauth-state-repository');
const { TikTokMarketingTokenRepository } = require('./tiktok-marketing-token-repository');
const { TikTokMarketingOAuthService } = require('./tiktok-marketing-oauth-service');
const { TikTokAccountTokenRepository } = require('./tiktok-account-token-repository');
const { TikTokAccountOAuthService } = require('./tiktok-account-oauth-service');

/**
 * 取 TikTok 回调里的授权码 —— 平台送回来时有两个名字，两个都收。
 *
 * ★ 新版 Login Kit（https://www.tiktok.com/v2/auth/authorize）回 `code`；
 *   老版 Business API 授权页回 `auth_code`。
 *   之前这里只认 auth_code，账号线用新版授权页走完，
 *   到这儿被当成「平台没给码」，页面只剩一行 TIKTOK_ACCOUNT_AUTH_CODE_MISSING。
 *
 * @param {Record<string, unknown>} [query]
 * @returns {string}
 */
function authorizationCodeFromQuery(query = {}) {
  for (const name of ['code', 'auth_code']) {
    const value = query && query[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function resolveOAuthBindAddress(env = process.env) {
  const requested = env.SHOPEE_OAUTH_HOST || '127.0.0.1';
  const isLoopback = requested === '127.0.0.1' || requested === 'localhost' || requested === '::1';
  if (!isLoopback && env.SHOPEE_OAUTH_ALLOW_REMOTE !== 'YES') {
    throw new Error('Refusing remote OAuth bind. Set SHOPEE_OAUTH_ALLOW_REMOTE=YES explicitly.');
  }
  return requested;
}

function resolveOAuthPort(env = process.env) {
  const value = Number(env.SHOPEE_OAUTH_PORT || 3091);
  if (!Number.isSafeInteger(value) || value < 1 || value > 65535) {
    throw new Error('SHOPEE_OAUTH_PORT must be 1..65535');
  }
  return value;
}

function createOAuthApp({ pool, env = process.env, logger = console, fetchImpl = global.fetch, now, randomBytes } = {}) {
  if (!pool) throw new Error('pool is required');
  const stateRepository = new ShopeeOAuthStateRepository({ pool });
  const service = new ShopeeOAuthService({
    stateRepository,
    tokenRepositoryFactory: () => new ShopeeTokenRepository({ pool, masterKey: loadMasterKey(env) }),
    credentialLoader: role => loadAppCredential(role, { requireToken: false }),
    env,
    logger,
    fetchImpl,
    now,
    randomBytes,
  });
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (req, res) => res.json({ ok: true, module: 'shopee-oauth', mode: 'oauth-only' }));
  app.use(createOAuthRouter({ oauthService: service, logger }));

  // auth.hitechanalysis.top 指向 3091，因此 TikTok 两个回调必须在这里落地。
  // state 已由 3090 起点写入数据库，这里只凭一次性 state 消费，不依赖跨域 cookie。
  const businessStateRepository = new TikTokBusinessOAuthStateRepository({ pool });
  const marketingService = new TikTokMarketingOAuthService({
    tokenRepository: new TikTokMarketingTokenRepository({ pool, masterKey: loadMasterKey(env) }),
    stateRepository: businessStateRepository, env, fetchImpl, now, randomBytes,
  });
  const accountService = new TikTokAccountOAuthService({
    tokenRepository: new TikTokAccountTokenRepository({ pool, masterKey: loadMasterKey(env) }),
    stateRepository: businessStateRepository, env, fetchImpl, now, randomBytes,
  });
  const appBase = String(env.PUBLIC_BASE_URL || env.FEISHU_EXTERNAL_BASE_URL || '').trim().replace(/\/$/, '');
  const successRedirect = path => appBase ? `${appBase}${path}` : path;
  /**
   * 授权失败后把浏览器送回前端首页（顺手打开「平台接入」窗口），
   * 只带错误码，不带平台原文 —— 中文说法由前端 oauthErrorSpoken 负责。
   * ★ 以前这里回一坨 JSON，读者在页面上只看到 {"error":"..."}，
   *   授权到底哪一步没走通，除了翻日志没有别的办法。
   */
  const failureRedirect = (path, code, error) => {
    const params = new URLSearchParams({ panel: 'connections', oauth_error: code });
    const label = error && error.code ? `${path} ${error.code}` : path;
    console.log(`[oauth-callback] ${label} result=${String(code).slice(0, 80)}`);
    const target = `/?${params.toString()}`;
    return appBase ? `${appBase}${target}` : target;
  };

  app.get('/api/shopee-analytics/tiktok/marketing/oauth/callback', async (req, res) => {
    try {
      const result = await marketingService.completeAuthorization({
        state: typeof req.query.state === 'string' ? req.query.state : '',
        // ★ 两个参数名都收：老版 Business 授权页回 auth_code，
        //   新版 Login Kit（www.tiktok.com/v2/auth/authorize）回 code。
        //   只收 auth_code 时，回 code 的那一半请求会被当成「平台没给码」。
        authCode: authorizationCodeFromQuery(req.query),
        providerError: req.query.error ? String(req.query.error) : null,
      });
      res.redirect(302, successRedirect('/?panel=connections&tiktok_marketing=connected&advertisers=' + encodeURIComponent(result.advertiserCount)));
    } catch (error) {
      const code = String((error && error.code) || 'TIKTOK_MARKETING_CALLBACK_FAILED').slice(0, 80);
      res.redirect(302, failureRedirect('tiktok-marketing', code, error));
    }
  });

  app.get('/api/shopee-analytics/tiktok/account/oauth/callback', async (req, res) => {
    try {
      await accountService.completeAuthorization({
        state: typeof req.query.state === 'string' ? req.query.state : '',
        authCode: authorizationCodeFromQuery(req.query),
        providerError: req.query.error ? String(req.query.error) : null,
      });
      res.redirect(302, successRedirect('/?panel=connections&tiktok_account=connected&accounts=1'));
    } catch (error) {
      const code = String((error && error.code) || 'TIKTOK_ACCOUNT_CALLBACK_FAILED').slice(0, 80);
      res.redirect(302, failureRedirect('tiktok-account', code, error));
    }
  });
  return app;
}

async function main() {
  const host = resolveOAuthBindAddress();
  const port = resolveOAuthPort();
  const pool = createAnalyticsPool();
  const app = createOAuthApp({ pool });
  const server = app.listen(port, host, () => console.log(`Shopee OAuth: http://${host}:${port}`));
  const close = signal => server.close(async () => { await pool.end(); process.exit(0); });
  process.on('SIGTERM', () => close('SIGTERM'));
  process.on('SIGINT', () => close('SIGINT'));
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = {
  authorizationCodeFromQuery,
  createOAuthApp,
  resolveOAuthBindAddress,
  resolveOAuthPort,
};
