'use strict';

/**
 * The authorization of a shop for one of the other applications.
 *
 * The shop side and the ERP each have their own service, because each
 * was written when its application was the only one of its kind. The
 * applications that came afterwards — the affiliate marketing, the
 * videos, the online shops — are all authorized the same way: the shop
 * signs in on Shopee's own page, ticks the shops, and comes back with a
 * code. So one service does that for whichever application asked for it.
 *
 * Which application a callback belongs to is not carried in the query:
 * it is read back from the state, which is where it was put when the
 * authorization began.
 */

const { ShopeeAuthClient } = require('./auth-client');
const { ShopeeOAuthStateRepository } = require('./oauth-state-repository');
const { ShopeeTokenRepository, tokenNeedsReauthorization } = require('./token-repository');
// ★ 哪些应用的令牌记在「人」身上 ——
//   视频与直播替的是店主本人，不是店。
const { SHOP_ROLES } = require('./shop-oauth-service');
const { loadMasterKey } = require('./token-crypto');
const { loadAppCredential, loadAppCredentials } = require('./config');
const {
  generateState,
  hashState,
  validateOAuthStateTtl,
  oauthError,
  safeError,
} = require('./oauth-security');

const APP_CALLBACK_PATH = '/api/shopee-analytics/app/oauth/callback';
const APP_STATE_COOKIE = 'shopee_app_oauth_state';

/**
 * The applications this service may authorize a shop for.
 *
 * The shop side and the ERP are not here: they have services of their
 * own, and an authorization that went through the wrong one would store
 * its token against the wrong application.
 */
// ★ ADS 也在里面。
//   以前广告这个应用没有授权入口 —— 令牌是别的路子灌进来的，
//   过期了没人能重新连上。而它没有失效期长的那一种可用：
//   订单和广告读的是同一个 partner，广告的令牌一过期，订单也跟着停了。
const SUPPORTED_ROLES = Object.freeze(['ADS', 'MARKETING', 'VIDEO', 'ONLINE', 'STORE_OPS_BRAIN', 'ORDER_ANALYSIS', 'PRODUCT']);

function rolePrefix(role) {
  return `SHOPEE_${String(role || '').trim().toUpperCase()}`;
}

/**
 * Where the application is told to send the seller back.
 *
 * The domain has to be the one the application declared in the console,
 * and the path is counted as part of it — a trailing slash is a
 * different path.
 */
function resolveAppRedirectUrl(role, env = process.env) {
  const prefix = rolePrefix(role);
  const explicit = String(env[`${prefix}_REDIRECT_URL`] || '').trim();
  const raw = explicit;
  if (!raw) throw new Error(`${prefix}_REDIRECT_URL is required for ${role}`);
  let url;
  try { url = new URL(raw); } catch { throw new Error(`${role} redirect URL must be absolute`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error(`${role} redirect URL must be HTTPS and carry no credentials`);
  }
  return url.toString();
}

function stateCookie(state, ttlSeconds) {
  return `${APP_STATE_COOKIE}=${encodeURIComponent(state)}; Max-Age=${ttlSeconds}; Path=/api/shopee-analytics/app/oauth; HttpOnly; Secure; SameSite=Lax`;
}

function clearStateCookie() {
  return `${APP_STATE_COOKIE}=; Max-Age=0; Path=/api/shopee-analytics/app/oauth; HttpOnly; Secure; SameSite=Lax`;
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

/**
 * The shops a token reaches.
 */
function authorizedShopIdsFrom(response) {
  const raw = response && (response.authorized_shops || response.shop_id_list);
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map(Number).filter(Number.isSafeInteger).filter(id => id > 0))];
}

class AppOAuthService {
  constructor({ pool, env = process.env, now = () => new Date(), randomBytes, fetchImpl = global.fetch } = {}) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    this.pool = pool;
    this.env = env;
    this.now = now;
    this.randomBytes = randomBytes;
    this.fetchImpl = fetchImpl;
    this.stateRepository = new ShopeeOAuthStateRepository({ pool });
  }

  credentialsConfigured(role) {
    const prefix = rolePrefix(role);
    return Boolean(String(this.env[`${prefix}_PARTNER_ID`] || '').trim()) &&
      Boolean(String(this.env[`${prefix}_PARTNER_KEY`] || '').trim());
  }

  /**
   * 拿这个应用去跟 Shopee 说话用的凭据。
   *
   * ★ 授权链接里只能有一个 partner_id。
   *   有的应用配了不止一个 —— 那是给接口调用轮换用的，
   *   谁先谁后不确定。授权只用第一个，而且要拿它自己那把 key：
   *   key 是按位置配的，取错了就签不出签名。
   * ★ 之前这里把整个 env 值原样拿了出来 —— VIDEO 配的是
   *   「1241916,2042665」，于是链接里就带着一个逗号，
   *   Shopee 回一句 invalid_partner_id，读者只看到一句英文。
   */
  authClient(role) {
    const credentials = loadAppCredentials(role, { requireToken: false, env: this.env });
    // ★ 有的应用配了两个：一个是测试的，一个是正式的 ——
    //   正式的那个号更大（跟 /shop-connections 里挑 partner id 是同一个规矩）。
    //   授权要用正式的那个，而且要拿它自己那把 key。
    //   之前这里取的是第一个，于是链接里带上了测试的那个号，
    //   Shopee 回一句 invalid_partner_id。
    const live = credentials.slice().sort((a, b) => Number(b.partnerId) - Number(a.partnerId))[0];
    const credential = (live && live.partnerKey) ? live : (credentials.find(item => item.partnerKey) || credentials[0]);
    if (!credential || !credential.partnerId) {
      throw oauthError('APP_CREDENTIAL_MISSING', 400, `这个应用还没有配置 partner id。`);
    }
    return new ShopeeAuthClient({
      partnerId: credential.partnerId,
      partnerKey: credential.partnerKey,
      fetchImpl: this.fetchImpl,
    });
  }

  async status({ role, shopId }) {
    const id = Number(shopId);
    // ★ 视频与直播的令牌记在**人**身上 ——
    //   那两个应用替的是店主本人，不是店。
    // ★ 所以问「这家店授权了没有」，
    //   得先看这家店背后那个人有没有令牌；
    //   按店号去问，答案永远是「没有」——
    //   读者于是刚授权完就被告知「还是需要重新授权」。
    const personRole = SHOP_ROLES[String(role || '').toUpperCase()] || null;
    if (personRole && personRole.userColumn) {
      const personColumn = personRole.userColumn;
      const result = await this.pool.query(
        `SELECT EXISTS(SELECT 1 FROM shopee_app_tokens t
                        JOIN shopee_shop_profiles p ON p.${personColumn}=t.shop_id
                       WHERE t.app_role=$1 AND p.shop_id=$2) AS token_present,
                (SELECT t.refresh_error FROM shopee_app_tokens t
                   JOIN shopee_shop_profiles p ON p.${personColumn}=t.shop_id
                  WHERE t.app_role=$1 AND p.shop_id=$2 LIMIT 1) AS token_refresh_error`,
        [role, id],
      );
      const personRow = result.rows[0] || {};
      return {
        role,
        shopId: id,
        credentialConfigured: this.credentialsConfigured(role),
        tokenPresent: Boolean(personRow.token_present),
        tokenRefreshError: personRow.token_refresh_error || null,
        tokenNeedsReauthorization: tokenNeedsReauthorization(personRow.token_refresh_error),
        redirectUrl: (() => { try { return resolveAppRedirectUrl(role, this.env); } catch { return null; } })(),
      };
    }
    const result = await this.pool.query(
      `SELECT EXISTS(SELECT 1 FROM shopee_app_tokens t
                WHERE t.app_role=$1 AND t.shop_id=$2) AS token_present,
              (SELECT t.refresh_error FROM shopee_app_tokens t
                WHERE t.app_role=$1 AND t.shop_id=$2) AS token_refresh_error`,
      [role, id],
    );
    const row = result.rows[0] || {};
    return {
      role,
      shopId: id,
      credentialConfigured: this.credentialsConfigured(role),
      tokenPresent: Boolean(row.token_present),
      tokenRefreshError: row.token_refresh_error || null,
      tokenNeedsReauthorization: tokenNeedsReauthorization(row.token_refresh_error),
      redirectUrl: (() => { try { return resolveAppRedirectUrl(role, this.env); } catch { return null; } })(),
    };
  }

  /**
   * 平台认不认这个回调地址。
   *
   * ★ 每个应用在后台**各自**登记了一个 Redirect URL Domain，
   *   而我们发给平台的回调地址只有一个 ——
   *   于是有的应用认，有的不认。
   *
   * ★ 不认的时候，平台是在**登录页上**回一句 JSON：
   *   「The domain of redirect is not consistent with the Redirect URL Domain
   *   declared in console.」
   *   读者看到的是一屏英文，
   *   而他刚点的明明是「连接」——
   *   不知道该去后台改什么，更不知道改哪个应用。
   *
   * ★ 所以在把人送过去之前先问一句 ——
   *   平台在跳转到登录页之前就会答，
   *   答了「一致」才把人送去。
   *   不一致就把话说明白：哪个应用、它要的是哪个域名、我们现在发的是哪个。
   *
   * @returns {Promise<{ok: boolean, declaredDomain: string|null, ourDomain: string}>}
   */
  async checkRedirectDomain(role) {
    const appRole = String(role || '').trim().toUpperCase();
    const redirectUri = resolveAppRedirectUrl(appRole, this.env);
    const ourDomain = new URL(redirectUri).host;
    const authClient = this.authClient(appRole);
    // ★ 两条链接，各问一件事 ——
    //
    //   ① **我们真正发出去的那条** ——
    //      问它「能不能走通」。
    //      问错了等于没问：预检问的跟发出去的不是一个东西，
    //      那预检说的就不作数。
    //
    //   ② **新版那条** ——
    //      问它「域名对不对」。
    //      ★ 老的那条把地址丢掉、转到平台自己的回调上去，
    //        所以域名对不上时它**不会报错** ——
    //        预检永远答「一致」，
    //        人被放过去撞墙，回来只看见一句英文。
    //      ★ 新版会当场答一句 JSON，
    //        而且平台会把自己的话说清楚 ——
    //        「The domain of redirect_uri is not consistent with the
    //        Redirect URL Domain declared in console.」
    //      ★ 把这句话原样带回去，
    //        读者就知道该去改后台的哪一个框。
    const sentUrl = authClient.buildAuthorizationUrl({ redirectUri });
    const probeUrl = authClient.buildOpenPlatformAuthorizationUrl({
      redirectUri,
      authType: 'seller',
    });

    const ask = async (url) => {
      try {
        const response = await this.fetchImpl(url, { redirect: 'manual' });
        // 平台一致时会跳到登录页（302）；不一致时留在原地答一句 JSON。
        if (response.status >= 300 && response.status < 400) {
          return { ok: true, declaredDomain: null, platformSaid: null };
        }
        let body = '';
        try { body = await response.text(); } catch { /* the answer may be empty */ }
        let declared = null;
        let platformSaid = null;
        try {
          const parsed = JSON.parse(body);
          declared = parsed.declared_domain || parsed.domain || null;
          platformSaid = parsed.msg || parsed.message || parsed.error || null;
        } catch { /* the answer was not JSON */ }
        return { ok: false, declaredDomain: declared, platformSaid };
      } catch (error) {
        // 问不出来不是拒绝 —— 别因为网络问题把人拦住。
        return { ok: true, declaredDomain: null, platformSaid: null };
      }
    };

    const sent = await ask(sentUrl);
    const probe = await ask(probeUrl);
    const ok = sent.ok && probe.ok;
    return {
      ok,
      declaredDomain: probe.declaredDomain || sent.declaredDomain,
      ourDomain,
      // ★ 平台原话 —— 读者照着这句话就知道去改哪一条。
      platformSaid: probe.platformSaid || sent.platformSaid || null,
    };
  }

  async beginAuthorization({ role, shopId }) {
    const appRole = String(role || '').trim().toUpperCase();
    if (!SUPPORTED_ROLES.includes(appRole)) throw oauthError('UNSUPPORTED_APP_ROLE', 400);
    const id = Number(shopId);
    if (!Number.isSafeInteger(id) || id <= 0) throw oauthError('INVALID_SHOP_ID', 400);
    const exists = await this.pool.query('SELECT 1 FROM shopee_shop_profiles WHERE shop_id=$1 AND active=true', [id]);
    if (!exists.rows.length) throw oauthError('SHOP_NOT_CONFIGURED', 404);
    const redirectUri = resolveAppRedirectUrl(appRole, this.env);
    const ttlSeconds = validateOAuthStateTtl(this.env);
    const authClient = this.authClient(appRole);

    // ★ 送过去之前先问一句平台认不认 ——
    //   不认的话，读者会看到一屏英文，
    //   而他刚点的明明是「连接」。
    const domainCheck = await this.checkRedirectDomain(appRole);
    if (!domainCheck.ok) {
      throw oauthError(
        'APP_REDIRECT_DOMAIN_MISMATCH',
        400,
        `这个应用在后台登记的回调域名不是 ${domainCheck.ourDomain} —— `
        + '去开放平台把这个应用的 Redirect URL Domain 改成它，'
        + '或者把系统的回调地址改成它登记的那个。'
        + `（现在系统发的是 ${domainCheck.ourDomain}）`,
      );
    }

    const state = generateState(this.randomBytes);
    const now = this.now();
    await this.stateRepository.create({
      stateHash: hashState(state),
      appRole,
      expectedShopId: id,
      redirectUri,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    });
    return {
      state,
      ttlSeconds,
      authorizationUrl: authClient.buildAuthorizationUrl({ redirectUri }),
      shopId: id,
      role: appRole,
    };
  }

  async completeAuthorization({ state, code, providerError = null }) {
    const stateHash = hashState(state);
    const now = this.now();
    const active = await this.stateRepository.findActive({ stateHash, now });
    if (!active || !SUPPORTED_ROLES.includes(active.app_role)) {
      // ★ 回调是回来了的，只是这个链接对不上或者过期了 ——
      //   记下来，页面才能说清是哪一种。
      await this.stateRepository.markFailed({ stateHash, code: 'APP_OAUTH_INVALID_OR_EXPIRED_STATE' }).catch(() => {});
      throw oauthError('APP_OAUTH_INVALID_OR_EXPIRED_STATE', 400);
    }
    if (providerError) throw oauthError('APP_OAUTH_PROVIDER_ERROR', 400);
    if (!code || typeof code !== 'string') throw oauthError('APP_OAUTH_MISSING_CODE', 400);
    const consumed = await this.stateRepository.consume({ stateHash, now });
    if (!consumed) throw oauthError('APP_OAUTH_INVALID_OR_REPLAYED_STATE', 400);

    const appRole = active.app_role;
    try {
      const response = await this.authClient(appRole).exchangeAuthorizationCode({ code });
      const authorizedShopIds = authorizedShopIdsFrom(response);
      if (!authorizedShopIds.length) throw oauthError('APP_OAUTH_INVALID_TOKEN_RESPONSE', 502);
      const expireIn = Number(response && response.expire_in);
      if (!response.access_token || !response.refresh_token || !Number.isFinite(expireIn) || expireIn <= 0) {
        throw oauthError('APP_OAUTH_INVALID_TOKEN_RESPONSE', 502);
      }
      const expectedShopId = Number(active.expected_shop_id);
      const tokenRepository = new ShopeeTokenRepository({
        pool: this.pool,
        masterKey: loadMasterKey(this.env),
      });
      // A main account authorizes its shops in one go and the token it
      // returns reaches every shop the seller ticked, so each shop that
      // is both authorized and known here gets a copy of it.
      const known = await this.pool.query(
        'SELECT shop_id FROM shopee_shop_profiles WHERE shop_id = ANY($1::bigint[])',
        [authorizedShopIds],
      );
      const targetShopIds = known.rows.map(row => Number(row.shop_id));
      if (!targetShopIds.includes(expectedShopId)) targetShopIds.push(expectedShopId);
      for (const shopId of targetShopIds) {
        await tokenRepository.save({
          appRole,
          shopId,
          accessToken: response.access_token,
          refreshToken: response.refresh_token,
          expiresAt: new Date(now.getTime() + expireIn * 1000),
          lastRefreshAt: now,
          refreshError: null,
        });
      }
      return { role: appRole, shopId: expectedShopId, shopIds: targetShopIds };
    } catch (error) {
      const failure = safeError(error, 'APP_OAUTH_TOKEN_EXCHANGE_FAILED');
      // ★ 记下败在哪一步 ——
      //   页面要说得清是「没回来」还是「回来了没成」。
      await this.stateRepository.markFailed({ stateHash, code: failure.code }).catch(() => {});
      throw failure;
    }
  }
}

module.exports = {
  APP_CALLBACK_PATH,
  APP_STATE_COOKIE,
  SUPPORTED_ROLES,
  resolveAppRedirectUrl,
  stateCookie,
  clearStateCookie,
  parseCookie,
  AppOAuthService,
};
