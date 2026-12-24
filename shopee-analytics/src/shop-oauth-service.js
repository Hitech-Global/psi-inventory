'use strict';

const { ShopeeOAuthStateRepository } = require('./oauth-state-repository');
const { ShopeeShopProfileRepository } = require('./shop-profile-repository');
const { ShopeeTokenRepository, tokenNeedsReauthorization } = require('./token-repository');
const { ShopeeAuthClient } = require('./auth-client');
const { loadAppCredentials } = require('./config');
const { loadMasterKey } = require('./token-crypto');
const {
  generateState,
  hashState,
  validateOAuthStateTtl,
  oauthError,
  safeError,
} = require('./oauth-security');

const SHOP_OAUTH_COOKIE = 'shopee_shop_oauth_state';
// ★ 路径与后端注册的路由必须一致 ——
//   后端注册的是 /shop/oauth/callback，
//   这里原来写成 shop-oauth，差一个斜杠。
//   ★ 而发给 Shopee 的 redirect_uri 就是这个路径 ——
//   两者不一致的话，卖家被送回来时是 404，
//   授权断链，令牌拿不到。
const SHOP_OAUTH_CALLBACK_PATH = '/api/shopee-analytics/shop/oauth/callback';

/**
 * The applications a shop may be connected to, and how each is named.
 *
 * Each of them is a partner of its own, so each has its own application
 * in the console, its own credentials here, and its own line in the panel
 * where the reader connects a shop. They all work the same way: the shop
 * signs in at the platform and ticks the shops, and the token that comes
 * back is stored against the shop.
 */
const SHOP_ROLES = Object.freeze({
  VIDEO: {
    role: 'VIDEO',
    label: '视频',
    labelEn: 'Video',
    scope: '店铺视频与视频表现',
    scopeEn: 'shop videos and their performance',
    // The videos belong to the person behind the shop rather than to the
    // shop itself, so the token is kept against that person and the
    // calls are made in their name.
    identity: 'user',
    userColumn: 'video_user_id',
  },
  ONLINE: {
    role: 'ONLINE',
    label: '直播',
    labelEn: 'Livestream',
    scope: '店铺直播与直播表现',
    scopeEn: 'shop livestreams and their performance',
    identity: 'user',
    userColumn: 'livestream_user_id',
    // The livestream endpoints are signed with the person's number, and
    // the authorization says which kind of person is being authorized:
    // a seller streamer keeps the shop, an affiliate streamer does not.
    authType: 'seller',
  },
});

/**
 * Where the platform sends the seller back to.
 *
 * Each application may have its own address, and where one is set it is
 * the one used — the address declared in the console for that application
 * is the one the platform will send the seller back to.
 */
function resolveShopOAuthRedirectUrl(env = process.env, role = null) {
  const explicit = role
    ? String(env[`SHOPEE_${String(role).toUpperCase()}_REDIRECT_URL`] || '').trim()
    : '';
  const base = String(env.FEISHU_EXTERNAL_BASE_URL || '').trim().replace(/\/$/, '');
  const raw = explicit || (base ? `${base}${SHOP_OAUTH_CALLBACK_PATH}` : '');
  if (!raw) throw new Error('FEISHU_EXTERNAL_BASE_URL is required');
  let url;
  try { url = new URL(raw); } catch { throw new Error('redirect URL must be absolute HTTPS'); }
  if (url.protocol !== 'https:' || url.pathname !== SHOP_OAUTH_CALLBACK_PATH || url.username || url.password || url.hash) {
    throw new Error(`redirect URL must be HTTPS and end in ${SHOP_OAUTH_CALLBACK_PATH}`);
  }
  return url.toString();
}

function stateCookie(state, ttlSeconds) {
  return `${SHOP_OAUTH_COOKIE}=${encodeURIComponent(state)}; Max-Age=${ttlSeconds}; Path=/api/shopee-analytics/shop/oauth; HttpOnly; Secure; SameSite=Lax`;
}

function clearStateCookie() {
  return `${SHOP_OAUTH_COOKIE}=; Max-Age=0; Path=/api/shopee-analytics/shop/oauth; HttpOnly; Secure; SameSite=Lax`;
}

function parseCookie(header, name) {
  for (const pair of String(header || '').split(';')) {
    const index = pair.indexOf('=');
    if (index < 1 || pair.slice(0, index).trim() !== name) continue;
    try { return decodeURIComponent(pair.slice(index + 1).trim()); } catch { return ''; }
  }
  return '';
}

/**
 * The shops a token reaches.
 *
 * Shopee answers with a single shop when one shop was authorized, and with
 * a list when a main account authorized several. Reading only the list
 * meant that the single-shop case looked like nothing had been authorized.
 */
function authorizedShopIdsFrom(response) {
  const ids = [];
  // ★ 平台在不同版本里用过不同的名字 ——
  //   单店授权给 shop_id，
  //   主账号一次授权多家给一个列表，
  //   而那个列表的名字不止一个。
  // ★ 认全了，别因为名字对不上而把一次成功的授权当成没有。
  for (const name of ['shop_id_list', 'authorized_shop_ids', 'authorized_shops']) {
    if (response && Array.isArray(response[name])) ids.push(...response[name]);
  }
  if (response && response.shop_id !== undefined && response.shop_id !== null) ids.push(response.shop_id);
  const normalized = ids
    .map(entry => Number(entry))
    .filter(number => Number.isSafeInteger(number) && number > 0);
  return [...new Set(normalized)];
}

/**
 * The people a token speaks for.
 *
 * The videos and the livestreams belong to the person behind the shop,
 * so the token that comes back carries their number rather than the
 * shop's.
 */
function authorizedUserIdsFrom(response) {
  const ids = [];
  for (const name of ['user_id_list', 'authorized_user_ids']) {
    if (response && Array.isArray(response[name])) ids.push(...response[name]);
  }
  if (response && response.user_id !== undefined && response.user_id !== null) ids.push(response.user_id);
  const normalized = ids
    .map(entry => Number(entry))
    .filter(number => Number.isSafeInteger(number) && number > 0);
  return [...new Set(normalized)];
}

/**
 * The applications that may be connected this way.
 */
function shopRoleSpec(role) {
  const spec = SHOP_ROLES[String(role || '').toUpperCase()];
  if (!spec) throw oauthError('SHOP_OAUTH_UNKNOWN_APPLICATION', 400);
  return spec;
}

class ShopOAuthService {
  constructor({
    pool,
    env = process.env,
    now = () => new Date(),
    randomBytes,
    fetchImpl = global.fetch,
    profileRepository = null,
  } = {}) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    this.pool = pool;
    this.env = env;
    this.now = now;
    this.randomBytes = randomBytes;
    this.fetchImpl = fetchImpl;
    this.stateRepository = new ShopeeOAuthStateRepository({ pool });
    this.profileRepository = profileRepository || new ShopeeShopProfileRepository({ pool });
  }

  /**
   * The credentials of an application.
   *
   * There may be more than one pair here — a test one and a live one — and
   * the live one is the one with the larger partner number. The seller
   * signs in at the platform for real, so the live one is the one that has
   * to be used.
   */
  liveCredential(role) {
    const list = loadAppCredentials(role, { requireToken: false, env: this.env });
    if (!list.length) throw oauthError('SHOP_OAUTH_CREDENTIALS_NOT_CONFIGURED', 503);
    const live = list
      .slice()
      .sort((a, b) => Number(b.partnerId || 0) - Number(a.partnerId || 0))[0];
    if (!live.partnerId || !live.partnerKey) {
      throw oauthError('SHOP_OAUTH_CREDENTIALS_NOT_CONFIGURED', 503);
    }
    return live;
  }

  credentialsConfigured(role) {
    try {
      const credential = this.liveCredential(role);
      return Boolean(credential.partnerId && credential.partnerKey);
    } catch {
      return false;
    }
  }

  authClient(role) {
    const credential = this.liveCredential(role);
    return new ShopeeAuthClient({
      partnerId: credential.partnerId,
      partnerKey: credential.partnerKey,
      fetchImpl: this.fetchImpl,
    });
  }

  /**
   * Whether a shop is connected to one of these applications.
   */
  async status({ role, shopId }) {
    const spec = shopRoleSpec(role);
    const id = Number(shopId);
    // ★ 视频与直播的令牌记在**人**身上 ——
    //   那两个应用替的是店主本人，不是店。
    // ★ 所以问「这家店授权了没有」，
    //   得先看这家店背后那个人有没有令牌；
    //   按店号去问，答案永远是「没有」——
    //   读者于是刚授权完就被告知「还是需要重新授权」。
    const tokenJoin = spec.userColumn
      ? `LEFT JOIN shopee_app_tokens t ON t.app_role=$2 AND t.shop_id=p.${spec.userColumn}`
      : `LEFT JOIN shopee_app_tokens t ON t.app_role=$2 AND t.shop_id=p.shop_id`;
    const result = await this.pool.query(
      `SELECT p.shop_id,
              t.expires_at AS token_expires_at,
              t.refresh_error AS token_refresh_error
       FROM shopee_shop_profiles p
       ${tokenJoin}
       WHERE p.shop_id=$1`,
      [id, spec.role],
    );
    if (!result.rows.length) throw oauthError('SHOP_NOT_CONFIGURED', 404);
    const row = result.rows[0];
    return {
      appRole: spec.role,
      shopId: id,
      credentialConfigured: this.credentialsConfigured(spec.role),
      tokenPresent: Boolean(row.token_expires_at),
      tokenExpiresAt: row.token_expires_at || null,
      tokenRefreshError: row.token_refresh_error || null,
      tokenNeedsReauthorization: tokenNeedsReauthorization(row.token_refresh_error),
      redirectUrl: (() => { try { return resolveShopOAuthRedirectUrl(this.env, spec.role); } catch { return null; } })(),
    };
  }

  /**
   * Begin an authorization.
   *
   * The shop signs in at the platform and ticks the shops; the token that
   * comes back reaches every shop that was ticked, and each of those shops
   * that is known here is given a copy of it.
   */
  async beginAuthorization({ role, shopId }) {
    const spec = shopRoleSpec(role);
    const id = Number(shopId);
    if (!Number.isSafeInteger(id) || id <= 0) throw oauthError('INVALID_SHOP_ID', 400);
    const exists = await this.pool.query(
      'SELECT 1 FROM shopee_shop_profiles WHERE shop_id=$1 AND active=true',
      [id],
    );
    if (!exists.rows.length) throw oauthError('SHOP_NOT_CONFIGURED', 404);
    const redirectUri = resolveShopOAuthRedirectUrl(this.env, spec.role);
    const ttlSeconds = validateOAuthStateTtl(this.env);
    const state = generateState(this.randomBytes);
    const now = this.now();
    await this.stateRepository.create({
      stateHash: hashState(state),
      appRole: spec.role,
      expectedShopId: id,
      redirectUri,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    });
    return {
      state,
      ttlSeconds,
      appRole: spec.role,
      // ★ 用开放平台的新版授权链接 ——
      //   老的那条（/api/v2/shop/auth_partner）会把 redirect 丢掉，
      //   把读者停在平台自己的中间回调上，
      //   那边只答一行 JSON，授权链接一次也回不到我们。
      // ★ 新版直接收 redirect_uri，授权完就跳我们这儿，
      //   带上 code 和 shop_id / main_account_id。
      // ★ state 也一起带过去 ——
      //   平台会原样带回来，
      //   这样回调认的不只是 cookie（跨站跳转时它未必在）。
      authorizationUrl: this.authClient(spec.role).buildOpenPlatformAuthorizationUrl({
        redirectUri,
        authType: spec.authType || 'seller',
        state,
      }),
      shopId: id,
    };
  }

  async completeAuthorization({ state, code, providerError = null }) {
    const stateHash = hashState(state);
    const now = this.now();
    const active = await this.stateRepository.findActive({ stateHash, now });
    if (!active || !SHOP_ROLES[active.app_role]) {
      // ★ 回调是回来了的，只是这个链接对不上或者过期了 ——
      //   记下来，页面才能说清是哪一种，
      //   而不是笼统说一句「浏览器没回来」。
      await this.stateRepository.markFailed({ stateHash, code: 'SHOP_OAUTH_INVALID_OR_EXPIRED_STATE' }).catch(() => {});
      throw oauthError('SHOP_OAUTH_INVALID_OR_EXPIRED_STATE', 400);
    }
    const spec = SHOP_ROLES[active.app_role];
    if (providerError) throw oauthError('SHOP_OAUTH_PROVIDER_ERROR', 400);
    if (!code || typeof code !== 'string') throw oauthError('SHOP_OAUTH_MISSING_CODE', 400);
    const consumed = await this.stateRepository.consume({ stateHash, now });
    if (!consumed) throw oauthError('SHOP_OAUTH_INVALID_OR_REPLAYED_STATE', 400);

    try {
      const response = await this.authClient(spec.role).exchangeAuthorizationCode({ code });
      const authorizedShopIds = authorizedShopIdsFrom(response);
      const authorizedUserIds = authorizedUserIdsFrom(response);
      if (!authorizedShopIds.length) throw oauthError('SHOP_OAUTH_INVALID_TOKEN_RESPONSE', 502);
      const shopId = Number(active.expected_shop_id);
      const expireIn = Number(response && response.expire_in);
      if (!response.access_token || !response.refresh_token || !Number.isFinite(expireIn) || expireIn <= 0) {
        throw oauthError('SHOP_OAUTH_INVALID_TOKEN_RESPONSE', 502);
      }
      const tokenRepository = new ShopeeTokenRepository({
        pool: this.pool,
        masterKey: loadMasterKey(this.env),
      });
      // A main account authorizes its shops in one go, and the token it
      // returns reaches every shop the seller ticked. Storing it against
      // one shop would leave the others unable to fetch anything, so each
      // shop that is both authorized and known here gets a copy.
      const known = await this.pool.query(
        'SELECT shop_id FROM shopee_shop_profiles WHERE shop_id = ANY($1::bigint[]) AND active=true',
        [authorizedShopIds],
      );
      const targetShopIds = known.rows.map(row => Number(row.shop_id));
      if (!targetShopIds.length) {
        throw oauthError(
          'SHOP_OAUTH_SHOP_NOT_ALLOWED',
          403,
          `授权的店铺（${authorizedShopIds.join('、')}）不在本系统已配置的店铺里，请在授权页勾选已配置的店铺后重试。`,
        );
      }
      // Where the application speaks for a person rather than for a shop,
      // the token belongs to that person: it is kept against their
      // number, and each shop that was authorized records who it was
      // that spoke for it.
      if (spec.identity === 'user') {
        const userId = authorizedUserIds[0];
        if (!userId) throw oauthError('SHOP_OAUTH_INVALID_TOKEN_RESPONSE', 502);
        await tokenRepository.save({
          appRole: spec.role,
          shopId: userId,
          accessToken: response.access_token,
          refreshToken: response.refresh_token,
          expiresAt: new Date(now.getTime() + expireIn * 1000),
          lastRefreshAt: now,
          refreshError: null,
        });
        if (spec.userColumn) {
          await this.pool.query(
            `UPDATE shopee_shop_profiles
             SET ${spec.userColumn}=$2,updated_at=now()
             WHERE shop_id = ANY($1::bigint[])`,
            [targetShopIds, userId],
          );
        }
      } else {
        for (const targetShopId of targetShopIds) {
          await tokenRepository.save({
            appRole: spec.role,
            shopId: targetShopId,
            accessToken: response.access_token,
            refreshToken: response.refresh_token,
            expiresAt: new Date(now.getTime() + expireIn * 1000),
            lastRefreshAt: now,
            refreshError: null,
          });
        }
      }
      const connectedExpected = targetShopIds.includes(shopId);
      return {
        appRole: spec.role,
        shopId: connectedExpected ? shopId : targetShopIds[0],
        authorizedShopIds,
        authorizedUserIds,
        connectedShopIds: targetShopIds,
        expectedShopId: shopId,
        expectedShopConnected: connectedExpected,
      };
    } catch (error) {
      const failure = safeError(error, 'SHOP_OAUTH_TOKEN_EXCHANGE_FAILED');
      // ★ 记下败在哪一步 ——
      //   页面要说得清是「没回来」还是「回来了没成」。
      await this.stateRepository.markFailed({ stateHash, code: failure.code }).catch(() => {});
      throw failure;
    }
  }
}

module.exports = {
  SHOP_OAUTH_COOKIE,
  SHOP_OAUTH_CALLBACK_PATH,
  SHOP_ROLES,
  resolveShopOAuthRedirectUrl,
  stateCookie,
  clearStateCookie,
  parseCookie,
  authorizedShopIdsFrom,
  authorizedUserIdsFrom,
  shopRoleSpec,
  ShopOAuthService,
};
