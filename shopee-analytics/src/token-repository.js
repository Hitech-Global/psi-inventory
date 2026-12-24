'use strict';

const { encryptTokenBundle, decryptTokenBundle } = require('./token-crypto');
const { sanitizeForPersistence } = require('./oauth-security');

// access_token 每 4 小时到期是正常轮换，不代表授权失效。
// 只有平台明确拒绝令牌、店铺解绑等错误才要求重新授权；
// 网络、限流、临时 5xx 只标记为续期失败，等待自动重试。
function tokenNeedsReauthorization(refreshError) {
  const text = String(refreshError || '');
  if (!text) return false;
  return /invalid[_ ]?(?:access|refresh)?[_ ]?token|refresh[_ ]token.{0,40}(?:invalid|expired|revoked)|access[_ ]token.{0,40}(?:invalid|expired|revoked)|error_token|not_authorized|authorization.{0,30}(?:expired|revoked)|invalid_grant/i.test(text);
}

function tokenAuthorizationState({ tokenPresent, refreshError, expiresAt }) {
  if (!tokenPresent) return 'none';
  if (tokenNeedsReauthorization(refreshError)) return 'reauth_required';
  return 'authorized';
}

function tokenAccessState({ expiresAt, now = new Date() }) {
  if (!expiresAt || new Date(expiresAt).getTime() <= now.getTime()) return 'refresh_due';
  return 'valid';
}

class ShopeeTokenRepository {
  constructor({ pool, masterKey }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    if (!masterKey || masterKey.length !== 32) throw new Error('32-byte token master key is required');
    this.pool = pool;
    this.masterKey = masterKey;
  }

  async save({
    appRole,
    shopId,
    accessToken,
    refreshToken,
    expiresAt,
    lastRefreshAt = null,
    refreshError = null,
  }) {
    const encrypted = encryptTokenBundle({ accessToken, refreshToken }, this.masterKey);
    await this.pool.query(
      `INSERT INTO shopee_app_tokens
       (app_role, shop_id, token_blob, token_iv, token_tag, expires_at, last_refresh_at, refresh_error, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
       ON CONFLICT (app_role, shop_id) DO UPDATE SET
        token_blob=EXCLUDED.token_blob,
        token_iv=EXCLUDED.token_iv,
        token_tag=EXCLUDED.token_tag,
        expires_at=EXCLUDED.expires_at,
        last_refresh_at=EXCLUDED.last_refresh_at,
        refresh_error=EXCLUDED.refresh_error,
        updated_at=now()`,
      [
        appRole, shopId, encrypted.tokenBlob, encrypted.tokenIv, encrypted.tokenTag,
        expiresAt, lastRefreshAt, refreshError,
      ],
    );
  }

  async load({ appRole, shopId }) {
    const result = await this.pool.query(
      `SELECT token_blob, token_iv, token_tag, expires_at, last_refresh_at, refresh_error, updated_at
       FROM shopee_app_tokens
       WHERE app_role=$1 AND shop_id=$2`,
      [appRole, shopId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const bundle = decryptTokenBundle({
      tokenBlob: row.token_blob,
      tokenIv: row.token_iv,
      tokenTag: row.token_tag,
    }, this.masterKey);
    return {
      ...bundle,
      expiresAt: new Date(row.expires_at),
      lastRefreshAt: row.last_refresh_at ? new Date(row.last_refresh_at) : null,
      refreshError: row.refresh_error,
      updatedAt: row.updated_at ? new Date(row.updated_at) : null,
    };
  }

  async exists({ appRole, shopId }) {
    const result = await this.pool.query(
      'SELECT 1 FROM shopee_app_tokens WHERE app_role=$1 AND shop_id=$2 LIMIT 1',
      [appRole, shopId],
    );
    return result.rows.length > 0;
  }

  /**
   * 令牌现在是什么状态。
   *
   * ★ 「有没有这一行」和「能不能用」是两回事 ——
   *   一条过期了的记录照样在表里。拿 exists 当成「有令牌」，
   *   就会拿着一个过期的令牌去调，Shopee 拒了，
   *   而这一步本来是可选的，失败就被吞掉：
   *   数据停了一天，同步却报「成功」。
   *
   * ★ 所以这里分三种：
   *   没有      —— 这家店压根没授权，跳过是对的，不是错。
   *   过期      —— 该跑。过期了它会自己续，续不上才是真问题。
   *   有效      —— 直接跑。
   *
   * 只看到期时间，不解密令牌 —— 每次同步都要问，不必每次都解一遍。
   */
  async state({ appRole, shopId, now = new Date() }) {
    const result = await this.pool.query(
      `SELECT expires_at, refresh_error FROM shopee_app_tokens
       WHERE app_role=$1 AND shop_id=$2 LIMIT 1`,
      [appRole, shopId],
    );
    if (!result.rows.length) {
      return { state: 'none', expiresAt: null, refreshError: null, accessTokenState: 'none', authorizationState: 'none', tokenNeedsReauthorization: false };
    }
    const expiresAt = result.rows[0].expires_at ? new Date(result.rows[0].expires_at) : null;
    const refreshError = result.rows[0].refresh_error || null;
    const accessTokenState = tokenAccessState({ expiresAt, now });
    return {
      // 保留旧字段给同步器：它需要知道是否该主动刷新。
      state: accessTokenState === 'refresh_due' ? 'expired' : 'valid',
      expiresAt,
      refreshError,
      accessTokenState,
      authorizationState: tokenAuthorizationState({ tokenPresent: true, refreshError, expiresAt }),
      tokenNeedsReauthorization: tokenNeedsReauthorization(refreshError),
    };
  }

  /**
   * 一次问清多个角色的令牌状态 —— ERP 页要按「店铺 × 应用角色」画一张状态表。
   *
   * ★ 以前页面按角色、按店铺逐个 await state()：10 家店 × 7 个角色 = 70 次串行查询，
   *   每次打开 ERP 页都要跑一遍。
   *   这里改成「一个角色一条 SQL、查这批店铺」，7 条并行就够 ——
   *   返回 Map<shopId, { state, expiresAt }>，没有记录的店铺不在 Map 里（等于是 none）。
   */
  async states({ appRole, shopIds = [], now = new Date() }) {
    const ids = (Array.isArray(shopIds) ? shopIds : [])
      .map(Number)
      .filter(id => Number.isFinite(id) && id > 0);
    const map = new Map();
    if (!ids.length) return map;
    const result = await this.pool.query(
      `SELECT shop_id, expires_at, refresh_error FROM shopee_app_tokens
       WHERE app_role=$1 AND shop_id = ANY($2::bigint[])`,
      [appRole, ids],
    );
    for (const row of result.rows || []) {
      const expiresAt = row.expires_at ? new Date(row.expires_at) : null;
      const refreshError = row.refresh_error || null;
      const accessTokenState = tokenAccessState({ expiresAt, now });
      map.set(Number(row.shop_id), {
        state: accessTokenState === 'refresh_due' ? 'expired' : 'valid',
        expiresAt,
        refreshError,
        accessTokenState,
        authorizationState: tokenAuthorizationState({ tokenPresent: true, refreshError, expiresAt }),
        tokenNeedsReauthorization: tokenNeedsReauthorization(refreshError),
      });
    }
    return map;
  }

  async markRefreshError({ appRole, shopId, error }) {
    await this.pool.query(
      `UPDATE shopee_app_tokens
       SET refresh_error=$3, updated_at=now()
       WHERE app_role=$1 AND shop_id=$2`,
      [appRole, shopId, sanitizeForPersistence(error)],
    );
  }
}

module.exports = { ShopeeTokenRepository, tokenNeedsReauthorization, tokenAuthorizationState, tokenAccessState };
