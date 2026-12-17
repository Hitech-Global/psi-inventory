'use strict';

const { decryptTokenBundle, encryptTokenBundle, loadMasterKey } = require('./token-crypto');

/** Accounts API（TikTok 自有账号）独立 token 存储，绝不与 Shop/Marketing 混表。 */
class TikTokAccountTokenRepository {
  constructor({ pool, masterKey = null }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    this.pool = pool;
    this.masterKey = masterKey || loadMasterKey(process.env);
  }

  async save({ clientId, openId, accessToken, refreshToken, expiresAt, refreshExpiresAt = null, scopes = [] }) {
    if (!clientId || !openId || !accessToken || !refreshToken || !expiresAt) {
      throw new Error('clientId, openId, accessToken, refreshToken and expiresAt are required');
    }
    const encrypted = encryptTokenBundle({ accessToken, refreshToken }, this.masterKey);
    await this.pool.query(
      `INSERT INTO tiktok_account_tokens
       (client_id, open_id, token_blob, token_iv, token_tag, scopes,
        expires_at, refresh_expires_at, last_refresh_at, refresh_error, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::text[],$7,$8,NULL,NULL,now())
       ON CONFLICT (client_id, open_id) DO UPDATE SET
        token_blob=EXCLUDED.token_blob, token_iv=EXCLUDED.token_iv, token_tag=EXCLUDED.token_tag,
        scopes=EXCLUDED.scopes, expires_at=EXCLUDED.expires_at,
        refresh_expires_at=EXCLUDED.refresh_expires_at, last_refresh_at=now(),
        refresh_error=NULL, updated_at=now()`,
      [clientId, openId, encrypted.tokenBlob, encrypted.tokenIv, encrypted.tokenTag,
        Array.isArray(scopes) ? scopes : String(scopes || '').split(',').map(v => v.trim()).filter(Boolean),
        expiresAt, refreshExpiresAt],
    );
  }

  async load({ clientId, openId }) {
    if (!clientId || !openId) throw new Error('clientId and openId are required');
    const result = await this.pool.query(
      `SELECT client_id AS "clientId", open_id AS "openId", token_blob AS "tokenBlob",
              token_iv AS "tokenIv", token_tag AS "tokenTag", scopes,
              expires_at AS "expiresAt", refresh_expires_at AS "refreshExpiresAt",
              last_refresh_at AS "lastRefreshAt", refresh_error AS "refreshError"
         FROM tiktok_account_tokens WHERE client_id=$1 AND open_id=$2`,
      [clientId, openId],
    );
    const row = result.rows[0];
    if (!row) return null;
    let bundle;
    try {
      bundle = decryptTokenBundle(
        { tokenBlob: row.tokenBlob, tokenIv: row.tokenIv, tokenTag: row.tokenTag }, this.masterKey,
      );
    } catch (error) {
      const failure = new Error(`TikTok account credential for ${openId} cannot be decrypted; authorize again`);
      failure.code = 'TIKTOK_ACCOUNT_CREDENTIAL_UNREADABLE';
      failure.cause = error;
      throw failure;
    }
    return { ...row, accessToken: bundle.accessToken, refreshToken: bundle.refreshToken };
  }

  async list({ clientId }) {
    if (!clientId) throw new Error('clientId is required');
    const result = await this.pool.query(
      `SELECT client_id AS "clientId", open_id AS "openId", scopes,
              expires_at AS "expiresAt", refresh_expires_at AS "refreshExpiresAt",
              last_refresh_at AS "lastRefreshAt", refresh_error AS "refreshError", updated_at AS "updatedAt"
         FROM tiktok_account_tokens WHERE client_id=$1 ORDER BY open_id`,
      [clientId],
    );
    return result.rows;
  }

  async listExpiring({ clientId, marginSeconds = 3600 }) {
    if (!clientId) throw new Error('clientId is required');
    const result = await this.pool.query(
      `SELECT client_id AS "clientId", open_id AS "openId", expires_at AS "expiresAt"
         FROM tiktok_account_tokens
        WHERE client_id=$1 AND expires_at <= now() + ($2::text || ' seconds')::interval
        ORDER BY expires_at`,
      [clientId, String(Math.max(0, Number(marginSeconds) || 0))],
    );
    return result.rows;
  }

  async markRefreshError({ clientId, openId, error }) {
    const message = String(error && error.message ? error.message : error || 'unknown error').slice(0, 500);
    await this.pool.query(
      'UPDATE tiktok_account_tokens SET refresh_error=$3, updated_at=now() WHERE client_id=$1 AND open_id=$2',
      [clientId, openId, message],
    );
  }
}

module.exports = { TikTokAccountTokenRepository };
