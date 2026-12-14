'use strict';

class ShopeeOAuthStateRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  /**
   * Record an authorization in progress.
   *
   * When the reader is adding a shop that is not known yet, the details
   * they gave — where it trades, which brand it belongs to, what to call
   * it — travel with the request. The shop's own number is not known until
   * the code is exchanged, so it cannot be part of the request.
   */
  async create({
    stateHash,
    appRole,
    expectedShopId,
    redirectUri,
    expiresAt,
    registerMode = null,
    registerCountryCode = null,
    registerBrandCode = null,
    registerDisplayName = null,
  }) {
    await this.pool.query(
      `INSERT INTO shopee_oauth_states
       (state_hash,app_role,expected_shop_id,redirect_uri,expires_at,
        register_mode,register_country_code,register_brand_code,register_display_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        stateHash, appRole, expectedShopId, redirectUri, expiresAt,
        registerMode, registerCountryCode, registerBrandCode, registerDisplayName,
      ],
    );
  }

  async findActive({ stateHash, now }) {
    const result = await this.pool.query(
      `SELECT state_hash,app_role,expected_shop_id,redirect_uri,created_at,expires_at,consumed_at,
              register_mode,register_country_code,register_brand_code,register_display_name
       FROM shopee_oauth_states
       WHERE state_hash=$1 AND consumed_at IS NULL AND expires_at>$2`,
      [stateHash, now],
    );
    return result.rows[0] || null;
  }

  async consume({ stateHash, now }) {
    const result = await this.pool.query(
      `UPDATE shopee_oauth_states
       SET consumed_at=$2
       WHERE state_hash=$1 AND consumed_at IS NULL AND expires_at>$2
       RETURNING state_hash,app_role,expected_shop_id,redirect_uri,created_at,expires_at,consumed_at,
                 register_mode,register_country_code,register_brand_code,register_display_name`,
      [stateHash, now],
    );
    return result.rows[0] || null;
  }

  /**
   * 记下「回调回来了，但是败了」。
   *
   * ★ 「没走完」有两种，读者要分开看：
   *   · 浏览器根本没回来 —— 平台没把地址送到我们这儿；
   *   · 回来了，但是被我们挡了，或者令牌没换到。
   * ★ 前者 state 一行是空的，后者要写下来是哪一步败的 ——
   *   不然页面上只能笼统说一句「没有走完」，
   *   读者第二次点「连接」还是会撞同一堵墙。
   * ★ 这一行只写一次 —— 第一次败的原因留着，
   *   后面再来的回调不算数（code 只能用一次）。
   */
  async markFailed({ stateHash, code }) {
    if (!stateHash || !code) return null;
    const result = await this.pool.query(
      `UPDATE shopee_oauth_states
       SET failure_code=$2
       WHERE state_hash=$1 AND failure_code IS NULL
       RETURNING state_hash,app_role,expected_shop_id,created_at,consumed_at,failure_code`,
      [stateHash, String(code).slice(0, 80)],
    );
    return result.rows[0] || null;
  }
}

module.exports = { ShopeeOAuthStateRepository };
