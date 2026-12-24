'use strict';

const { ShopeeAuthClient } = require('./auth-client');
const { ShopeeOAuthStateRepository } = require('./oauth-state-repository');
const { ShopeeTokenRepository, tokenNeedsReauthorization } = require('./token-repository');
const { loadMasterKey } = require('./token-crypto');
const { loadAppCredential } = require('./config');
const {
  generateState,
  hashState,
  validateOAuthStateTtl,
  oauthError,
  safeError,
} = require('./oauth-security');

const BRAND_PORTAL_COOKIE = 'shopee_brand_portal_oauth_state';
const BRAND_PORTAL_CALLBACK_PATH = '/api/shopee-analytics/brand-portal/oauth/callback';

function buildBrandPortalAuthorizationUrl({ partnerId, redirectUri, state = '' }) {
  const normalizedPartnerId = String(partnerId || '').trim();
  if (!/^\d+$/.test(normalizedPartnerId)) throw new Error('Brand Portal partner_id is required');
  const url = new URL('https://open.shopee.com/auth');
  url.searchParams.set('partner_id', normalizedPartnerId);
  url.searchParams.set('auth_type', 'principal');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  if (state) url.searchParams.set('state', state);
  return url.toString();
}

function resolveBrandPortalRedirectUrl(env = process.env) {
  const explicit = String(env.SHOPEE_BRAND_PORTAL_REDIRECT_URL || '').trim();
  const base = String(env.FEISHU_EXTERNAL_BASE_URL || '').trim().replace(/\/$/, '');
  const raw = explicit || (base ? `${base}${BRAND_PORTAL_CALLBACK_PATH}` : '');
  if (!raw) throw new Error('SHOPEE_BRAND_PORTAL_REDIRECT_URL or FEISHU_EXTERNAL_BASE_URL is required');
  let url;
  try { url = new URL(raw); } catch { throw new Error('Brand Portal redirect URL must be absolute HTTPS'); }
  if (url.protocol !== 'https:' || url.pathname !== BRAND_PORTAL_CALLBACK_PATH || url.username || url.password || url.hash) {
    throw new Error(`Brand Portal redirect URL must be HTTPS and end in ${BRAND_PORTAL_CALLBACK_PATH}`);
  }
  return url.toString();
}

function stateCookie(state, ttlSeconds) {
  return `${BRAND_PORTAL_COOKIE}=${encodeURIComponent(state)}; Max-Age=${ttlSeconds}; Path=/api/shopee-analytics/brand-portal/oauth; HttpOnly; Secure; SameSite=Lax`;
}

function clearStateCookie() {
  return `${BRAND_PORTAL_COOKIE}=; Max-Age=0; Path=/api/shopee-analytics/brand-portal/oauth; HttpOnly; Secure; SameSite=Lax`;
}

function parseCookie(header, name) {
  for (const pair of String(header || '').split(';')) {
    const index = pair.indexOf('=');
    if (index < 1) continue;
    if (pair.slice(0, index).trim() !== name) continue;
    try { return decodeURIComponent(pair.slice(index + 1).trim()); } catch { return ''; }
  }
  return '';
}

class BrandPortalOAuthService {
  constructor({ pool, env = process.env, now = () => new Date(), randomBytes, fetchImpl = global.fetch } = {}) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    this.pool = pool;
    this.env = env;
    this.now = now;
    this.randomBytes = randomBytes;
    this.fetchImpl = fetchImpl;
    this.stateRepository = new ShopeeOAuthStateRepository({ pool });
  }

  credentialsConfigured() {
    return Boolean(String(this.env.SHOPEE_BRAND_PORTAL_PARTNER_ID || '').trim()) &&
      Boolean(String(this.env.SHOPEE_BRAND_PORTAL_PARTNER_KEY || '').trim());
  }

  authClient() {
    const credential = loadAppCredential('BRAND_PORTAL', { requireToken: false, env: this.env });
    return new ShopeeAuthClient({
      partnerId: credential.partnerId,
      partnerKey: credential.partnerKey,
      fetchImpl: this.fetchImpl,
    });
  }

  async status({ shopId }) {
    const id = Number(shopId);
    const result = await this.pool.query(
      `SELECT p.brand_portal_principal_id,p.brand_portal_timezone,
              EXISTS(SELECT 1 FROM shopee_app_tokens t
                     WHERE t.app_role='BRAND_PORTAL' AND t.shop_id=p.brand_portal_principal_id) AS token_present,
              (SELECT t.refresh_error FROM shopee_app_tokens t
                WHERE t.app_role='BRAND_PORTAL' AND t.shop_id=p.brand_portal_principal_id) AS token_refresh_error
       FROM shopee_shop_profiles p WHERE p.shop_id=$1`,
      [id],
    );
    if (!result.rows.length) throw oauthError('SHOP_NOT_CONFIGURED', 404);
    const row = result.rows[0];

    // ★ 上一次尝试的结果 ——
    //   这一项的价值在于区分两种「没成」：
    //     · 回调回来了但失败 → failure_code 有值
    //     · 压根没回到回调   → consumed_at 是空
    //   ★ 而「压根没回到回调」几乎总是**登录页上就卡住了**
    //     （那一页要的是 Brand Portal 专用账号，
    //      卖家中心的邮箱登不进去）——
    //     这时读者看到的是「授权页还没走完」，
    //     而不是「系统拒绝了你的授权」，
    //     两者要走的下一步完全不同。
    let lastAttempt = null;
    try {
      const attempt = await this.pool.query(
        `SELECT created_at, expires_at, consumed_at, failure_code
           FROM shopee_oauth_states
          WHERE app_role='BRAND_PORTAL' AND expected_shop_id=$1
          ORDER BY created_at DESC LIMIT 1`,
        [id],
      );
      if (attempt.rows.length) {
        const a = attempt.rows[0];
        lastAttempt = {
          createdAt: a.created_at ? new Date(a.created_at).toISOString() : null,
          expiresAt: a.expires_at ? new Date(a.expires_at).toISOString() : null,
          expired: a.expires_at ? new Date(a.expires_at).getTime() < Date.now() : null,
          callbackReceived: Boolean(a.consumed_at),
          failureCode: a.failure_code || null,
          // ★ 三种说法，读者一眼能分辨 ——
          outcome: a.failure_code ? 'failed'
            : a.consumed_at ? 'connected'
            : 'not_returned',
        };
      }
    } catch (error) {
      // ★ 查不到这一次尝试不该让整个状态查询失败 ——
      //   它只是给人看的补充信息。
      lastAttempt = null;
    }

    return {
      shopId: id,
      credentialConfigured: this.credentialsConfigured(),
      principalId: row.brand_portal_principal_id == null ? null : Number(row.brand_portal_principal_id),
      timezoneConfigured: Boolean(row.brand_portal_timezone),
      tokenPresent: Boolean(row.token_present),
      tokenRefreshError: row.token_refresh_error || null,
      tokenNeedsReauthorization: tokenNeedsReauthorization(row.token_refresh_error),
      redirectUrl: (() => { try { return resolveBrandPortalRedirectUrl(this.env); } catch { return null; } })(),
      lastAttempt,
    };
  }

  async beginAuthorization({ shopId }) {
    const id = Number(shopId);
    if (!Number.isSafeInteger(id) || id <= 0) throw oauthError('INVALID_SHOP_ID', 400);
    const exists = await this.pool.query('SELECT 1 FROM shopee_shop_profiles WHERE shop_id=$1 AND active=true', [id]);
    if (!exists.rows.length) throw oauthError('SHOP_NOT_CONFIGURED', 404);
    const redirectUri = resolveBrandPortalRedirectUrl(this.env);
    const ttlSeconds = validateOAuthStateTtl(this.env);
    const authClient = this.authClient();
    const state = generateState(this.randomBytes);
    const now = this.now();
    await this.stateRepository.create({
      stateHash: hashState(state),
      appRole: 'BRAND_PORTAL',
      expectedShopId: id,
      redirectUri,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    });
    return {
      state,
      ttlSeconds,
      authorizationUrl: buildBrandPortalAuthorizationUrl({ partnerId: authClient.partnerId, redirectUri, state }),
      shopId: id,
    };
  }

  async completeAuthorization({ state, code, providerError = null }) {
    const stateHash = hashState(state);
    const now = this.now();
    const active = await this.stateRepository.findActive({ stateHash, now });
    if (!active || active.app_role !== 'BRAND_PORTAL') {
      // ★ 回调是回来了的，只是这个链接对不上或者过期了 ——
      //   记下来，页面才能说清是哪一种。
      await this.stateRepository.markFailed({ stateHash, code: 'BRAND_PORTAL_OAUTH_INVALID_OR_EXPIRED_STATE' }).catch(() => {});
      throw oauthError('BRAND_PORTAL_OAUTH_INVALID_OR_EXPIRED_STATE', 400);
    }
    if (providerError) throw oauthError('BRAND_PORTAL_OAUTH_PROVIDER_ERROR', 400);
    if (!code || typeof code !== 'string') throw oauthError('BRAND_PORTAL_OAUTH_MISSING_CODE', 400);
    const consumed = await this.stateRepository.consume({ stateHash, now });
    if (!consumed) throw oauthError('BRAND_PORTAL_OAUTH_INVALID_OR_REPLAYED_STATE', 400);

    try {
      const response = await this.authClient().exchangeAuthorizationCode({ code });
      const principalIds = Array.isArray(response && response.principal_id_list)
        ? [...new Set(response.principal_id_list.map(Number).filter(Number.isSafeInteger))]
        : [];
      if (principalIds.length !== 1 || principalIds[0] <= 0) {
        throw oauthError(principalIds.length > 1 ? 'BRAND_PORTAL_MULTIPLE_PRINCIPALS' : 'BRAND_PORTAL_INVALID_PRINCIPAL_RESPONSE', 409);
      }
      const expireIn = Number(response && response.expire_in);
      if (!response.access_token || !response.refresh_token || !Number.isFinite(expireIn) || expireIn <= 0) {
        throw oauthError('BRAND_PORTAL_INVALID_TOKEN_RESPONSE', 502);
      }
      const principalId = principalIds[0];
      const shopId = Number(active.expected_shop_id);
      // The shops of the same brand that this authorization covered as
      // well. It is declared out here because the answer is given after
      // the transaction is closed.
      let sameBrand = { rows: [] };
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const tokenRepository = new ShopeeTokenRepository({ pool: client, masterKey: loadMasterKey(this.env) });
        await tokenRepository.save({
          appRole: 'BRAND_PORTAL',
          shopId: principalId,
          accessToken: response.access_token,
          refreshToken: response.refresh_token,
          expiresAt: new Date(now.getTime() + expireIn * 1000),
          lastRefreshAt: now,
          refreshError: null,
        });
        const mapped = await client.query(
          `UPDATE shopee_shop_profiles
           SET brand_portal_principal_id=$2,updated_at=now()
           WHERE shop_id=$1 RETURNING shop_id, brand_code`,
          [shopId, principalId],
        );
        if (!mapped.rows.length) throw oauthError('SHOP_NOT_CONFIGURED', 404);
        const brandCode = mapped.rows[0].brand_code || null;
        // A brand is authorized once, not shop by shop. The seller ticks
        // the brand, and every shop under it is covered by that one
        // authorization, so the other shops of the same brand are given
        // the same principal rather than being asked for it again.
        sameBrand = brandCode
          ? await client.query(
            `UPDATE shopee_shop_profiles
             SET brand_portal_principal_id=$2,updated_at=now()
             WHERE brand_code=$3 AND active=true AND brand_portal_principal_id IS DISTINCT FROM $2
             RETURNING shop_id`,
            [shopId, principalId, brandCode],
          )
          : { rows: [] };
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
      return {
        shopId,
        principalId,
        alsoAuthorized: sameBrand.rows.map(row => Number(row.shop_id)),
      };
    } catch (error) {
      const failure = safeError(error, 'BRAND_PORTAL_OAUTH_TOKEN_EXCHANGE_FAILED');
      // ★ 记下败在哪一步 ——
      //   页面要说得清是「没回来」还是「回来了没成」。
      await this.stateRepository.markFailed({ stateHash, code: failure.code }).catch(() => {});
      throw failure;
    }
  }
}

module.exports = {
  BRAND_PORTAL_COOKIE,
  BRAND_PORTAL_CALLBACK_PATH,
  buildBrandPortalAuthorizationUrl,
  resolveBrandPortalRedirectUrl,
  stateCookie,
  clearStateCookie,
  parseCookie,
  BrandPortalOAuthService,
};
