'use strict';

const crypto = require('crypto');

/**
 * Marketing / Accounts OAuth 共用的服务端 state 仓储。
 *
 * state 明文只存在于授权 URL 与回调参数中；数据库只保存 SHA-256。
 * consume() 使用单条 UPDATE ... RETURNING 原子消费，避免并发重放。
 */
class TikTokBusinessOAuthStateRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    this.pool = pool;
  }

  hash(state) {
    return crypto.createHash('sha256').update(String(state || '')).digest('hex');
  }

  async create({ provider, redirectUri, context = {}, ttlSeconds = 600 }) {
    if (!['marketing', 'account'].includes(provider)) throw new Error('unsupported OAuth provider');
    if (!redirectUri) throw new Error('redirectUri is required');
    const state = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + Math.max(60, Number(ttlSeconds) || 600) * 1000);
    await this.pool.query(
      `INSERT INTO tiktok_business_oauth_states
       (state_hash, provider, redirect_uri, context_json, expires_at)
       VALUES ($1,$2,$3,$4::jsonb,$5)`,
      [this.hash(state), provider, redirectUri, JSON.stringify(context), expiresAt],
    );
    return { state, expiresAt, ttlSeconds: Math.floor((expiresAt.getTime() - Date.now()) / 1000) };
  }

  async consume({ provider, state }) {
    if (!state) return null;
    const result = await this.pool.query(
      `UPDATE tiktok_business_oauth_states
          SET consumed_at = now()
        WHERE state_hash = $1 AND provider = $2
          AND consumed_at IS NULL AND expires_at > now()
        RETURNING provider, redirect_uri AS "redirectUri",
                  context_json AS context, expires_at AS "expiresAt"`,
      [this.hash(state), provider],
    );
    const row = result.rows[0];
    if (!row) return null;
    let context = row.context;
    if (typeof context === 'string') {
      try { context = JSON.parse(context); } catch { context = {}; }
    }
    return { ...row, context: context && typeof context === 'object' ? context : {} };
  }

  async purgeExpired() {
    await this.pool.query(
      'DELETE FROM tiktok_business_oauth_states WHERE expires_at < now() - interval \'1 day\'',
    );
  }
}

module.exports = { TikTokBusinessOAuthStateRepository };
