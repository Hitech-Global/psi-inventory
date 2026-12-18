'use strict';

const crypto = require('crypto');
const express = require('express');
const { ShopeeShopScopeRepository } = require('./shop-scope-repository');

const ROLE_SUPER_ADMIN = 'SUPER_ADMIN';
const ROLE_OPERATOR = 'OPERATOR';
const ROLE_REVIEWER = 'REVIEWER';
const STATUS_ACTIVE = 'ACTIVE';
const STATUS_DISABLED = 'DISABLED';
const DEFAULT_COOKIE = 'shopee_ops_session';
const DAY_MS = 24 * 60 * 60 * 1000;

function csvSet(value, { lower = false } = {}) {
  return new Set(String(value || '').split(',').map(v => v.trim()).filter(Boolean).map(v => lower ? v.toLowerCase() : v));
}

function authEnabled(env = process.env) {
  return env.FEISHU_AUTH_ENABLE === 'YES';
}

function normalizeReturnPath(value) {
  const path = String(value || '/').trim();
  if (!path.startsWith('/') || path.startsWith('//') || path.length > 2000) return '/';
  return path;
}

function loadFeishuAuthConfig(env = process.env) {
  const enabled = authEnabled(env);
  const externalBaseUrl = String(env.FEISHU_EXTERNAL_BASE_URL || '').trim().replace(/\/$/, '');
  const config = {
    enabled,
    appId: String(env.FEISHU_APP_ID || '').trim(),
    appSecret: String(env.FEISHU_APP_SECRET || '').trim(),
    externalBaseUrl,
    cookieName: String(env.FEISHU_SESSION_COOKIE || DEFAULT_COOKIE).trim() || DEFAULT_COOKIE,
    cookieSecure: env.FEISHU_COOKIE_SECURE === 'NO' ? false : true,
    sessionDays: Math.max(1, Number(env.FEISHU_SESSION_DAYS || 30)),
    absoluteDays: Math.max(1, Number(env.FEISHU_SESSION_MAX_DAYS || 90)),
    authorizeUrl: String(env.FEISHU_AUTHORIZE_URL || 'https://open.feishu.cn/open-apis/authen/v1/index').trim(),
    appTokenUrl: String(env.FEISHU_APP_TOKEN_URL || 'https://open.feishu.cn/open-apis/auth/v3/app_access_token/internal').trim(),
    userTokenUrl: String(env.FEISHU_USER_TOKEN_URL || 'https://open.feishu.cn/open-apis/authen/v1/access_token').trim(),
    userInfoUrl: String(env.FEISHU_USER_INFO_URL || 'https://open.feishu.cn/open-apis/authen/v1/user_info').trim(),
    bootstrapEmails: csvSet(env.FEISHU_BOOTSTRAP_SUPER_ADMIN_EMAILS, { lower: true }),
    bootstrapOpenIds: csvSet(env.FEISHU_BOOTSTRAP_SUPER_ADMIN_OPEN_IDS),
    bootstrapFirstUser: String(env.FEISHU_BOOTSTRAP_FIRST_USER || 'NO').trim().toUpperCase() === 'YES',
    // ★ TikTok 店铺有自己的一套 ID（字符串），跟 Shopee 的数字店铺 ID 不是一回事，
    //   不能塞进 Shopee 的授权名单去比 —— 两者永远不相等，
    //   结果就是所有 TikTok 店铺都被过滤掉（页面显示"尚未接入店铺"）。
    //   留空 = 已接入的 TikTok 店铺全部可见。
    tiktokShopIds: csvSet(env.FEISHU_TIKTOK_SHOP_IDS),
  };
  if (enabled) {
    if (!config.appId) throw new Error('FEISHU_APP_ID is required when FEISHU_AUTH_ENABLE=YES');
    if (!config.appSecret) throw new Error('FEISHU_APP_SECRET is required when FEISHU_AUTH_ENABLE=YES');
    if (!externalBaseUrl) throw new Error('FEISHU_EXTERNAL_BASE_URL is required when FEISHU_AUTH_ENABLE=YES');
    const parsed = new URL(externalBaseUrl);
    if (parsed.protocol !== 'https:' && env.FEISHU_ALLOW_INSECURE_HTTP !== 'YES') {
      throw new Error('FEISHU_EXTERNAL_BASE_URL must use HTTPS');
    }
  }
  return config;
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function hashToken(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

/**
 * 本地账号（测试账号）的用户名与密码。
 *
 * ★ 用户名统一转小写后比较；密码只保存 scrypt 派生值，格式
 *   `scrypt$<saltBase64>$<hashBase64>`。校验用 timingSafeEqual，
 *   不因为比较耗时泄露差异。
 */
function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

function isValidUsername(value) {
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(String(value || ''));
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password || ''), salt, 64);
  return 'scrypt$' + salt.toString('base64') + '$' + derived.toString('base64');
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'base64');
  const expected = Buffer.from(parts[2], 'base64');
  if (salt.length < 16 || expected.length !== 64) return false;
  let derived;
  try { derived = crypto.scryptSync(String(password || ''), salt, 64); } catch { return false; }
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function parseCookies(header) {
  const result = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) result[key] = decodeURIComponent(value);
  }
  return result;
}

function cookieHeader(name, value, { secure = true, maxAgeSeconds = null } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (secure) parts.push('Secure');
  if (maxAgeSeconds != null) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  return parts.join('; ');
}

function forbidden(message = 'You do not have access to this shop') {
  const error = new Error(message);
  error.code = 'SHOP_ACCESS_DENIED';
  error.status = 403;
  return error;
}

function toShopId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function requestedShopIds(req) {
  const values = [];
  const add = value => {
    if (Array.isArray(value)) { value.forEach(add); return; }
    if (value == null || value === '') return;
    String(value).split(',').forEach(part => {
      const id = toShopId(part.trim());
      if (id) values.push(id);
    });
  };
  for (const key of ['shop_id', 'shopId', 'target_shop_id', 'targetShopId', 'shop_ids', 'shopIds']) {
    add(req.query && req.query[key]);
    add(req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body[key] : null);
  }
  const match = String(req.path || '').match(/^\/shops\/(\d+)(?:\/|$)/);
  if (match) add(match[1]);
  return Array.from(new Set(values));
}

function assertShopAccess(req, shopId) {
  if (!req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN) return true;
  const id = toShopId(shopId);
  if (!id || !req.auth.shopIds.includes(id)) throw forbidden(`Shop ${shopId} is not assigned to this operator`);
  return true;
}

function authorizedShopIds(req, requested = []) {
  const ids = Array.from(new Set((requested || []).map(toShopId).filter(Boolean)));
  if (!req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN) return ids;
  if (ids.length) { ids.forEach(id => assertShopAccess(req, id)); return ids; }
  return [...req.auth.shopIds];
}

class FeishuAuthRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  async resolveSession(tokenHash) {
    const result = await this.pool.query(
      `SELECT s.token_hash,s.expires_at,s.absolute_expires_at,s.last_seen_at,
              u.id,u.feishu_open_id,u.feishu_union_id,u.feishu_user_id,u.email,u.name,u.avatar_url,u.role,u.status,
              COALESCE(array_agg(us.shop_id) FILTER (WHERE us.shop_id IS NOT NULL),'{}') AS shop_ids
       FROM shopee_auth_sessions s
       JOIN shopee_users u ON u.id=s.user_id
       LEFT JOIN shopee_user_shops us ON us.user_id=u.id
       WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND s.absolute_expires_at>now()
       GROUP BY s.token_hash,s.expires_at,s.absolute_expires_at,s.last_seen_at,u.id`,
      [tokenHash],
    );
    if (!result.rows.length) return null;
    const row = result.rows[0];
    if (row.status !== STATUS_ACTIVE) return null;
    return {
      tokenHash: row.token_hash,
      expiresAt: row.expires_at,
      absoluteExpiresAt: row.absolute_expires_at,
      lastSeenAt: row.last_seen_at,
      user: {
        id: Number(row.id), openId: row.feishu_open_id, unionId: row.feishu_union_id,
        userId: row.feishu_user_id, email: row.email, name: row.name, avatarUrl: row.avatar_url,
        role: row.role, status: row.status, shopIds: (row.shop_ids || []).map(Number),
      },
    };
  }

  async touchSession(tokenHash, { sessionDays = 30 } = {}) {
    await this.pool.query(
      `UPDATE shopee_auth_sessions
       SET last_seen_at=now(),
           expires_at=LEAST(absolute_expires_at, now() + ($2::text || ' days')::interval)
       WHERE token_hash=$1 AND last_seen_at < now() - interval '12 hours'`,
      [tokenHash, String(sessionDays)],
    );
  }

  async createSession({ userId, tokenHash, sessionDays, absoluteDays }) {
    await this.pool.query(
      `INSERT INTO shopee_auth_sessions(token_hash,user_id,expires_at,absolute_expires_at)
       VALUES ($1,$2,now() + ($3::text || ' days')::interval,now() + ($4::text || ' days')::interval)`,
      [tokenHash, userId, String(sessionDays), String(absoluteDays)],
    );
  }

  async revokeSession(tokenHash) {
    if (!tokenHash) return;
    await this.pool.query('UPDATE shopee_auth_sessions SET revoked_at=now() WHERE token_hash=$1', [tokenHash]);
  }

  async createLoginState({ stateHash, returnPath }) {
    await this.pool.query(
      `INSERT INTO shopee_auth_login_states(state_hash,return_path,expires_at)
       VALUES ($1,$2,now() + interval '10 minutes')`,
      [stateHash, normalizeReturnPath(returnPath)],
    );
  }

  async consumeLoginState(stateHash) {
    const result = await this.pool.query(
      `UPDATE shopee_auth_login_states SET consumed_at=now()
       WHERE state_hash=$1 AND consumed_at IS NULL AND expires_at>now()
       RETURNING return_path`,
      [stateHash],
    );
    return result.rows[0] ? result.rows[0].return_path : null;
  }

  async findMatchingUser(profile) {
    const values = [profile.openId || null, profile.unionId || null, profile.userId || null, profile.email || null];
    const result = await this.pool.query(
      `SELECT id,feishu_open_id,feishu_union_id,feishu_user_id,email,name,avatar_url,role,status
       FROM shopee_users
       WHERE ($1::text IS NOT NULL AND feishu_open_id=$1)
          OR ($2::text IS NOT NULL AND feishu_union_id=$2)
          OR ($3::text IS NOT NULL AND feishu_user_id=$3)
          OR ($4::text IS NOT NULL AND lower(email)=lower($4))
       ORDER BY CASE WHEN feishu_open_id=$1 THEN 0 WHEN feishu_union_id=$2 THEN 1 WHEN feishu_user_id=$3 THEN 2 ELSE 3 END
       LIMIT 1`,
      values,
    );
    return result.rows[0] || null;
  }

  async bindFeishuIdentity(userId, profile) {
    const result = await this.pool.query(
      `UPDATE shopee_users SET
         feishu_open_id=COALESCE(feishu_open_id,$2),
         feishu_union_id=COALESCE(feishu_union_id,$3),
         feishu_user_id=COALESCE(feishu_user_id,$4),
         email=COALESCE(NULLIF($5,''),email),
         name=COALESCE(NULLIF($6,''),name),
         avatar_url=COALESCE(NULLIF($7,''),avatar_url),
         last_login_at=now(),updated_at=now()
       WHERE id=$1 RETURNING id,feishu_open_id,feishu_union_id,feishu_user_id,email,name,avatar_url,role,status`,
      [userId, profile.openId || null, profile.unionId || null, profile.userId || null,
        profile.email || null, profile.name || null, profile.avatarUrl || null],
    );
    return result.rows[0] || null;
  }

  async bootstrapSuperAdmin(profile) {
    const result = await this.pool.query(
      `INSERT INTO shopee_users(feishu_open_id,feishu_union_id,feishu_user_id,email,name,avatar_url,role,status,last_login_at)
       VALUES ($1,$2,$3,$4,$5,$6,'SUPER_ADMIN','ACTIVE',now())
       RETURNING *`,
      [profile.openId || null, profile.unionId || null, profile.userId || null,
        profile.email || null, profile.name || profile.email || 'Feishu Admin', profile.avatarUrl || null],
    );
    return result.rows[0];
  }

  async bootstrapFirstUserIfEmpty(profile) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [20260929]);
      const existing = await client.query('SELECT count(*)::int AS count FROM shopee_users');
      if (Number(existing.rows[0]?.count || 0) !== 0) {
        await client.query('COMMIT');
        return null;
      }
      const result = await client.query(
        `INSERT INTO shopee_users(feishu_open_id,feishu_union_id,feishu_user_id,email,name,avatar_url,role,status,last_login_at)
         VALUES ($1,$2,$3,$4,$5,$6,'SUPER_ADMIN','ACTIVE',now()) RETURNING *`,
        [profile.openId || null, profile.unionId || null, profile.userId || null,
          profile.email || null, profile.name || profile.email || 'Feishu Admin', profile.avatarUrl || null],
      );
      await client.query('COMMIT');
      return result.rows[0] || null;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async registerPendingUser(profile) {
    const result = await this.pool.query(
      `INSERT INTO shopee_users(feishu_open_id,feishu_union_id,feishu_user_id,email,name,avatar_url,role,status,last_login_at)
       VALUES ($1,$2,$3,$4,$5,$6,'OPERATOR','DISABLED',now())
       ON CONFLICT (feishu_open_id) DO UPDATE SET name=EXCLUDED.name,email=COALESCE(EXCLUDED.email,shopee_users.email),avatar_url=COALESCE(EXCLUDED.avatar_url,shopee_users.avatar_url),updated_at=now()
       RETURNING *`,
      [profile.openId || null, profile.unionId || null, profile.userId || null,
        profile.email || null, profile.name || profile.email || 'Feishu User', profile.avatarUrl || null],
    );
    return result.rows[0];
  }

  async listUsers() {
    const result = await this.pool.query(
      `SELECT u.id,u.feishu_open_id,u.feishu_user_id,u.email,u.username,u.name,u.avatar_url,u.role,u.status,u.last_login_at,u.created_at,
              (u.password_hash IS NOT NULL AND u.password_hash <> '') AS has_password,
              COALESCE(array_agg(us.shop_id ORDER BY us.shop_id) FILTER (WHERE us.shop_id IS NOT NULL),'{}') AS shop_ids
       FROM shopee_users u LEFT JOIN shopee_user_shops us ON us.user_id=u.id
       GROUP BY u.id ORDER BY CASE WHEN u.role='SUPER_ADMIN' THEN 0 ELSE 1 END,u.name,u.id`,
    );
    return result.rows.map(row => ({
      id: Number(row.id), openId: row.feishu_open_id, userId: row.feishu_user_id,
      email: row.email, username: row.username || null, hasPassword: Boolean(row.has_password),
      name: row.name, avatarUrl: row.avatar_url, role: row.role,
      status: row.status, lastLoginAt: row.last_login_at, createdAt: row.created_at,
      shopIds: (row.shop_ids || []).map(Number),
    }));
  }

  /** 用户名 + 密码校验（本地测试账号）。成功时记录登录时间并返回用户。 */
  async authenticatePasswordUser(username, password) {
    const clean = normalizeUsername(username);
    if (!clean || !password) return null;
    const result = await this.pool.query(
      `SELECT id,feishu_open_id,feishu_user_id,email,username,name,avatar_url,role,status,password_hash
       FROM shopee_users
       WHERE username IS NOT NULL AND username <> '' AND lower(username)=lower($1)
       LIMIT 1`,
      [clean],
    );
    const row = result.rows[0];
    if (!row || !row.password_hash || row.status !== STATUS_ACTIVE) return null;
    if (!verifyPassword(password, row.password_hash)) return null;
    await this.pool.query('UPDATE shopee_users SET last_login_at=now(),updated_at=now() WHERE id=$1', [row.id]);
    return {
      id: Number(row.id), openId: row.feishu_open_id, userId: row.feishu_user_id,
      email: row.email, username: row.username, name: row.name, avatarUrl: row.avatar_url,
      role: row.role, status: row.status,
    };
  }

  async saveUser({ id = null, name, email = null, openId = null, role, status, shopIds = [], username = null, password = null }) {
    const cleanRole = role === ROLE_SUPER_ADMIN ? ROLE_SUPER_ADMIN : ROLE_OPERATOR;
    const cleanStatus = status === STATUS_DISABLED ? STATUS_DISABLED : STATUS_ACTIVE;
    const shops = Array.from(new Set(shopIds.map(toShopId).filter(Boolean)));
    const cleanUsername = normalizeUsername(username);
    const rawPassword = String(password || '');
    if (!String(name || '').trim()) throw new Error('name is required');
    if (cleanUsername && !isValidUsername(cleanUsername)) {
      const error = new Error('用户名需为 3-32 位小写字母、数字或 . _ -，且以字母或数字开头'); error.status = 422; throw error;
    }
    if (rawPassword && rawPassword.length < 8) {
      const error = new Error('密码至少 8 位'); error.status = 422; throw error;
    }
    if (!id && cleanUsername && !rawPassword) {
      const error = new Error('设置用户名时必须同时设置密码'); error.status = 422; throw error;
    }
    if (!id && rawPassword && !cleanUsername) {
      const error = new Error('设置密码时必须同时设置用户名'); error.status = 422; throw error;
    }
    if (cleanRole === ROLE_OPERATOR && shops.length === 0) {
      const error = new Error('Operator must be assigned at least one shop'); error.status = 422; throw error;
    }
    const newPasswordHash = rawPassword ? hashPassword(rawPassword) : null;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      let userId = id ? Number(id) : null;
      if (userId) {
        const existing = await client.query('SELECT username,password_hash FROM shopee_users WHERE id=$1', [userId]);
        if (!existing.rows.length) { const error = new Error('User not found'); error.status = 404; throw error; }
        const existingRow = existing.rows[0];
        const finalUsername = cleanUsername || existingRow.username || '';
        const finalPasswordHash = newPasswordHash || existingRow.password_hash || '';
        if (!String(email || '').trim() && !String(openId || '').trim() && !(finalUsername && finalPasswordHash)) {
          const error = new Error('请填写邮箱、飞书 Open ID，或同时设置用户名和密码'); error.status = 422; throw error;
        }
        const updated = await client.query(
          `UPDATE shopee_users SET name=$2,email=NULLIF($3,''),feishu_open_id=COALESCE(NULLIF($4,''),feishu_open_id),role=$5,status=$6,
                  username=COALESCE(NULLIF($7,''),username),password_hash=COALESCE(NULLIF($8,''),password_hash),updated_at=now()
           WHERE id=$1 RETURNING id`,
          [userId, String(name).trim(), String(email || '').trim(), String(openId || '').trim(), cleanRole, cleanStatus,
            cleanUsername, newPasswordHash || ''],
        );
        if (!updated.rows.length) { const error = new Error('User not found'); error.status = 404; throw error; }
      } else {
        if (!String(email || '').trim() && !String(openId || '').trim() && !(cleanUsername && newPasswordHash)) {
          const error = new Error('请填写邮箱、飞书 Open ID，或同时设置用户名和密码'); error.status = 422; throw error;
        }
        const inserted = await client.query(
          `INSERT INTO shopee_users(name,email,feishu_open_id,role,status,username,password_hash)
           VALUES ($1,NULLIF($2,''),NULLIF($3,''),$4,$5,NULLIF($6,''),NULLIF($7,'')) RETURNING id`,
          [String(name).trim(), String(email || '').trim(), String(openId || '').trim(), cleanRole, cleanStatus, cleanUsername, newPasswordHash || ''],
        );
        userId = Number(inserted.rows[0].id);
      }
      await client.query('DELETE FROM shopee_user_shops WHERE user_id=$1', [userId]);
      if (cleanRole === ROLE_OPERATOR) {
        for (const shopId of shops) {
          await client.query('INSERT INTO shopee_user_shops(user_id,shop_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, shopId]);
        }
      }
      await client.query('COMMIT');
      return userId;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') {
        const conflict = new Error('该飞书账号、邮箱或用户名已经被其他用户使用'); conflict.status = 409; conflict.code = 'USER_IDENTITY_CONFLICT'; throw conflict;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async activeSuperAdminCount() {
    const result = await this.pool.query("SELECT count(*)::int AS count FROM shopee_users WHERE role='SUPER_ADMIN' AND status='ACTIVE'");
    return Number(result.rows[0]?.count || 0);
  }
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let payload = {};
  try { payload = text ? JSON.parse(text) : {}; } catch { payload = {}; }
  if (!response.ok || payload.code && Number(payload.code) !== 0) {
    const error = new Error(payload.msg || payload.message || `Feishu HTTP ${response.status}`);
    error.status = response.status >= 400 ? response.status : 502;
    error.code = 'FEISHU_AUTH_UPSTREAM';
    throw error;
  }
  return payload;
}

async function fetchFeishuProfile({ code, config }) {
  const appTokenPayload = await fetchJson(config.appTokenUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app_id: config.appId, app_secret: config.appSecret }),
  });
  const appAccessToken = appTokenPayload.app_access_token || appTokenPayload.data?.app_access_token;
  if (!appAccessToken) throw new Error('Feishu app_access_token is missing');
  const userTokenPayload = await fetchJson(config.userTokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${appAccessToken}` },
    body: JSON.stringify({ grant_type: 'authorization_code', code: String(code || '') }),
  });
  const tokenData = userTokenPayload.data || userTokenPayload;
  const userAccessToken = tokenData.access_token || tokenData.user_access_token;
  if (!userAccessToken) throw new Error('Feishu user_access_token is missing');
  const userPayload = await fetchJson(config.userInfoUrl, { headers: { authorization: `Bearer ${userAccessToken}` } });
  const data = userPayload.data || userPayload;
  return {
    openId: data.open_id || null, unionId: data.union_id || null, userId: data.user_id || data.employee_id || null,
    email: data.email || data.enterprise_email || null, name: data.name || data.en_name || null,
    avatarUrl: data.avatar_url || data.avatar || data.avatar_big || null,
  };
}

function sessionTokenFromRequest(req, config) {
  return parseCookies(req.headers.cookie || '')[config.cookieName] || null;
}

/**
 * The paths that answer without a session.
 *
 * The callbacks are among them: the seller is on Shopee's page when they
 * come back, and whether this system has a session for them there is not
 * something the callback should depend on.
 */
const PUBLIC_API_PATHS = new Set([
  '/app/oauth/callback',
  '/erp/oauth/callback',
  '/brand-portal/oauth/callback',
  // ★ 视频与直播的回调也得在这儿 ——
  //   它跟别的一样是平台送回来的，
  //   而卖家这时候在 Shopee 的页面上，不在我们这里，
  //   他手上没有我们的会话。
  //   ★ 漏了它，授权最后一步会撞上 401 ——
  //   跟路径写错一样是断链，只是断在另一处。
  '/shop/oauth/callback',
  '/oauth/shopee/callback',
  // ★ TikTok Shop 的回调也得在这儿 ——
  //   2026-12-14：印尼红龙授权时最后一步撞上 401，
  //   页面停在 TikTok 的「Authorized / Done(2)」，
  //   系统的「已授权店铺」一直是空的。
  //   原因就是漏了这一条 —— 起点 /tiktok/oauth/start 在 OAUTH_START_PATHS 里，
  //   回调却不在豁免名单里，于是被鉴权中间件拦在门外。
  //   ★ 漏一条的后果跟路径写错一样是断链，只是断在另一处：
  //     授权在平台侧显示成功，我们这边一个台账都没建起来。
  '/tiktok/oauth/callback',
  // ★ TikTok Marketing（广告账户）的回调 —— 同一个坑的第二个实例。
  //   2026-12-14 扫路由时才发现它也漏了：授权照样在平台侧成功，
  //   我们这边一个广告账户台账都建不出来。
  '/tiktok/marketing/oauth/callback',
  '/tiktok/account/oauth/callback',
]);

/**
 * 授权的**起点** —— 读者在系统里点「连接」直接进来的那些地址。
 *
 * ★ 它们跟别的接口不一样：
 *   别的接口是页面里的脚本在问，
 *   而这几个是**浏览器的一次导航** ——
 *   页面上就是一个普通的链接。
 * ★ 所以没登录的时候要跳登录页，
 *   而不是答一段 JSON ——
 *   读者看见的是一屏代码，
 *   而他刚才点的明明是「连接」。
 * ★ 回调不在这一份里 ——
 *   回调是平台送回来的，那时读者手上可能没有会话，
 *   那一段是 public 的。
 */
const OAUTH_START_PATHS = new Set([
  '/app/oauth/start',
  '/shop/oauth/start',
  '/erp/oauth/start',
  '/brand-portal/oauth/start',
  '/tiktok/oauth/start',
  '/tiktok/marketing/oauth/start',
  '/tiktok/account/oauth/start',
]);

function createAuthContext(session, config) {
  if (session) {
    return {
      enabled: true,
      role: session.user.role,
      shopIds: session.user.shopIds,
      // ★ TikTok 店铺的可见范围：优先用会话里带的（审阅链接可以单独授权几家），
      //   否则用配置里的；都空 = 全部已接入的 TikTok 店铺可见。
      tiktokShopIds: Array.isArray(session.user.tiktokShopIds)
        ? session.user.tiktokShopIds
        : (config.tiktokShopIds ? [...config.tiktokShopIds] : []),
      user: session.user,
    };
  }
  if (!config.enabled) return { enabled: false, role: ROLE_SUPER_ADMIN, shopIds: [], tiktokShopIds: [], user: null };
  return null;
}

function createFeishuAuth({ pool, env = process.env, reviewerAuth = null } = {}) {
  const config = loadFeishuAuthConfig(env);
  const repository = new FeishuAuthRepository({ pool });
  const shopScopeRepository = new ShopeeShopScopeRepository({ pool });

  const resolveRequestSession = async req => {
    // ★ 先认飞书登录会话，再退回审阅会话。
    //   2026-12-18 的真事：浏览器里残留的 shopee_review_session
    //   （有效期最长 14 天）把已登录的飞书超管降级成了只读 REVIEWER，
    //   点「连接自有账号」直接 403 SUPER_ADMIN_REQUIRED。
    //   审阅者本来就没有飞书账号，所以反过来先认飞书不会影响他们。
    if (config.enabled) {
      const token = sessionTokenFromRequest(req, config);
      if (token) {
        const session = await repository.resolveSession(hashToken(token));
        if (session) {
          repository.touchSession(session.tokenHash, { sessionDays: config.sessionDays }).catch(() => {});
          return session;
        }
      }
    }
    const reviewSession = reviewerAuth && reviewerAuth.resolveSession ? reviewerAuth.resolveSession(req) : null;
    if (reviewSession) return reviewSession;
    return null;
  };

  /**
   * 这个请求是浏览器直接进来的，还是脚本发起来的。
   *
   * ★ 浏览器点链接会带 `Accept: text/html`，
   *   脚本发的请求不会 ——
   * ★ 于是同一件事（没登录）就能有两种答法：
   *   给人看的跳登录页，给程序看的答 JSON。
   */
  function wantsHtml(req) {
    const accept = String((req && req.headers && req.headers.accept) || '');
    if (!accept) return false;
    if (accept.includes('application/json')) return false;
    return accept.includes('text/html');
  }

  const requireApiSession = async (req, res, next) => {
    try {
      if (req.path === '/health') { next(); return; }
      // The seller comes back from Shopee's own page, and may well be on
      // a browser that has not been signed in to this system. What proves
      // the callback is ours is the state, which is single-use and has a
      // time on it — not a session that may or may not be there.
      if (PUBLIC_API_PATHS.has(req.path)) { next(); return; }
      const session = await resolveRequestSession(req);
      if (!config.enabled && !(reviewerAuth && reviewerAuth.config && reviewerAuth.config.enabled)) { req.auth = createAuthContext(null, config); next(); return; }
      if (!session) {
        // ★ 浏览器直接进来要跳登录页，不要答一坨 JSON ——
        //   读者是从系统里点「连接」过来的，
        //   他看到的应该是「请登录」，而不是一屏代码。
        // ★ 脚本发起的请求仍然要 JSON ——
        //   那是给程序看的，它拿到 401 自己会处理。
        if (OAUTH_START_PATHS.has(req.path) && wantsHtml(req)) {
          const back = encodeURIComponent(req.originalUrl || '/');
          res.redirect(302, `/login?return=${back}`);
          return;
        }
        res.status(401).json({ error: 'AUTH_REQUIRED', message: '请登录后继续。' });
        return;
      }
      req.auth = createAuthContext(session, config);
      next();
    } catch (error) { next(error); }
  };

  const enforceShopAccess = (req, res, next) => {
    try {
      if (!req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN) { next(); return; }
      for (const shopId of requestedShopIds(req)) assertShopAccess(req, shopId);
      next();
    } catch (error) { next(error); }
  };

  const requireWebSession = async (req, res, next) => {
    try {
      const session = await resolveRequestSession(req);
      if (!config.enabled && !(reviewerAuth && reviewerAuth.config && reviewerAuth.config.enabled)) { next(); return; }
      if (!session) {
        const returnPath = normalizeReturnPath(req.originalUrl || '/');
        res.redirect(`/login?return=${encodeURIComponent(returnPath)}`);
        return;
      }
      req.auth = createAuthContext(session, config);
      next();
    } catch (error) { next(error); }
  };

  const requireAdmin = (req, res, next) => {
    if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
      res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: '只有超级管理员可以执行此操作。' });
      return;
    }
    next();
  };

  const router = express.Router();
  router.use(express.json({ limit: '128kb' }));

  // 本地测试账号：用户名 + 密码登录。
  // ★ 和飞书登录走同一张会话表、同一个 Cookie —— 后续权限判断不用分两套。
  //   同一 IP 连续失败 10 次锁 15 分钟，避免公网被撞库。
  const loginFailures = new Map();
  router.post('/login', async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!config.enabled) { res.status(404).json({ error: 'AUTH_DISABLED', message: '登录未启用。' }); return; }
      const key = String(req.ip || req.socket?.remoteAddress || 'unknown');
      const ts = Date.now();
      const entry = loginFailures.get(key) || { count: 0, resetAt: 0 };
      if (entry.resetAt > ts && entry.count >= 10) {
        res.status(429).json({ error: 'TOO_MANY_ATTEMPTS', message: '尝试次数过多，请 15 分钟后再试。' });
        return;
      }
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      const user = username && password ? await repository.authenticatePasswordUser(username, password) : null;
      if (!user) {
        loginFailures.set(key, { count: (entry.resetAt > ts ? entry.count : 0) + 1, resetAt: ts + 15 * 60 * 1000 });
        res.status(401).json({ error: 'INVALID_CREDENTIALS', message: '用户名或密码错误，或账号未启用。' });
        return;
      }
      loginFailures.delete(key);
      const token = randomToken(32);
      await repository.createSession({
        userId: user.id, tokenHash: hashToken(token),
        sessionDays: config.sessionDays, absoluteDays: config.absoluteDays,
      });
      res.setHeader('Set-Cookie', cookieHeader(config.cookieName, token, {
        secure: config.cookieSecure, maxAgeSeconds: config.sessionDays * 86400,
      }));
      res.json({ ok: true, returnPath: normalizeReturnPath(req.body?.return) });
    } catch (error) { next(error); }
  });

  router.get('/me', async (req, res, next) => {
    try {
      const session = await resolveRequestSession(req);
      if (!config.enabled && !(reviewerAuth && reviewerAuth.config && reviewerAuth.config.enabled)) { res.json({ enabled: false, authenticated: false }); return; }
      if (!session) { res.status(401).json({ enabled: true, authenticated: false }); return; }
      req.auth = createAuthContext(session, config);
      res.json({ enabled: true, authenticated: true, user: session.user });
    } catch (error) { next(error); }
  });

  router.get('/login-url', async (req, res, next) => {
    try {
      if (!config.enabled) { res.json({ enabled: false, url: '/' }); return; }
      const returnPath = normalizeReturnPath(req.query.return);
      const existing = await resolveRequestSession(req);
      if (existing) { res.json({ enabled: true, authenticated: true, url: returnPath }); return; }
      const state = randomToken(24);
      await repository.createLoginState({ stateHash: hashToken(state), returnPath });
      const redirectUri = `${config.externalBaseUrl}/auth/feishu/callback`;
      const url = new URL(config.authorizeUrl);
      url.searchParams.set('app_id', config.appId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('state', state);
      res.json({ enabled: true, authenticated: false, url: url.toString() });
    } catch (error) { next(error); }
  });

  router.post('/logout', async (req, res, next) => {
    try {
      const token = sessionTokenFromRequest(req, config);
      if (token && config.enabled) await repository.revokeSession(hashToken(token));
      const cookies = [cookieHeader(config.cookieName, '', { secure: config.cookieSecure, maxAgeSeconds: 0 })];
      if (reviewerAuth && reviewerAuth.clearCookie) cookies.push(reviewerAuth.clearCookie());
      res.setHeader('Set-Cookie', cookies);
      res.json({ ok: true });
    } catch (error) { next(error); }
  });

  const hydrateAdmin = async (req, res, next) => {
    try {
      if (!config.enabled) { res.status(404).json({ error: 'AUTH_DISABLED' }); return; }
      const session = await resolveRequestSession(req);
      if (!session) { res.status(401).json({ error: 'AUTH_REQUIRED' }); return; }
      req.auth = createAuthContext(session, config);
      requireAdmin(req, res, next);
    } catch (error) { next(error); }
  };

  router.get('/admin/users', hydrateAdmin, async (req, res, next) => {
    try { res.json({ users: await repository.listUsers() }); } catch (error) { next(error); }
  });

  router.get('/admin/shops', hydrateAdmin, async (req, res, next) => {
    try { res.json({ shops: await shopScopeRepository.list() }); } catch (error) { next(error); }
  });

  router.get('/admin/roles', hydrateAdmin, (req, res) => {
    res.json({ roles: [
      { key: ROLE_SUPER_ADMIN, name: '超级管理员', allShops: true, manageUsers: true, manageRoles: true },
      { key: ROLE_OPERATOR, name: '运营', allShops: false, manageUsers: false, manageRoles: false },
    ] });
  });

  async function saveAdminUser(req, res, next, id = null) {
    try {
      const currentUserId = Number(req.auth.user.id);
      const role = req.body && req.body.role === ROLE_SUPER_ADMIN ? ROLE_SUPER_ADMIN : ROLE_OPERATOR;
      const status = req.body && req.body.status === STATUS_DISABLED ? STATUS_DISABLED : STATUS_ACTIVE;
      if (id && Number(id) === currentUserId && (role !== ROLE_SUPER_ADMIN || status !== STATUS_ACTIVE)) {
        const error = new Error('不能通过当前会话停用或降级自己的超级管理员账号'); error.status = 409; throw error;
      }
      if (id) {
        const existing = (await repository.listUsers()).find(user => user.id === Number(id));
        if (existing && existing.role === ROLE_SUPER_ADMIN && existing.status === STATUS_ACTIVE && (role !== ROLE_SUPER_ADMIN || status !== STATUS_ACTIVE)) {
          if (await repository.activeSuperAdminCount() <= 1) {
            const error = new Error('系统至少需要保留一个启用中的超级管理员'); error.status = 409; throw error;
          }
        }
      }
      const userId = await repository.saveUser({
        id, name: req.body && req.body.name, email: req.body && req.body.email,
        openId: req.body && req.body.openId, role, status,
        username: req.body && req.body.username, password: req.body && req.body.password,
        shopIds: Array.isArray(req.body && req.body.shopIds) ? req.body.shopIds : [],
      });
      const user = (await repository.listUsers()).find(row => row.id === userId);
      res.status(id ? 200 : 201).json({ ok: true, user });
    } catch (error) { next(error); }
  }

  router.post('/admin/users', hydrateAdmin, (req, res, next) => saveAdminUser(req, res, next));
  router.put('/admin/users/:id', hydrateAdmin, (req, res, next) => saveAdminUser(req, res, next, req.params.id));

  const handleLogin = async (req, res, next) => {
    try {
      if (!config.enabled) { res.redirect('/'); return; }
      const returnPath = normalizeReturnPath(req.query.return);
      const existing = await resolveRequestSession(req);
      if (existing) { res.redirect(returnPath); return; }
      const state = randomToken(24);
      await repository.createLoginState({ stateHash: hashToken(state), returnPath });
      const url = new URL(config.authorizeUrl);
      url.searchParams.set('app_id', config.appId);
      url.searchParams.set('redirect_uri', `${config.externalBaseUrl}/auth/feishu/callback`);
      url.searchParams.set('state', state);
      res.redirect(url.toString());
    } catch (error) { next(error); }
  };

  const handleCallback = async (req, res, next) => {
    try {
      if (!config.enabled) { res.redirect('/'); return; }
      const state = String(req.query.state || '');
      const code = String(req.query.code || '');
      if (!state || !code) { res.redirect('/login?reason=invalid_callback'); return; }
      const returnPath = await repository.consumeLoginState(hashToken(state));
      if (!returnPath) { res.redirect('/login?reason=invalid_state'); return; }
      const profile = await fetchFeishuProfile({ code, config });
      let user = await repository.findMatchingUser(profile);
      if (!user) {
        const email = String(profile.email || '').toLowerCase();
        const explicitlyBootstrapped = (email && config.bootstrapEmails.has(email)) || (profile.openId && config.bootstrapOpenIds.has(profile.openId));
        if (explicitlyBootstrapped) {
          user = await repository.bootstrapSuperAdmin(profile);
        } else if (config.bootstrapFirstUser) {
          user = await repository.bootstrapFirstUserIfEmpty(profile);
        }
        if (!user) user = await repository.registerPendingUser(profile);
      }
      if (!user || user.status !== STATUS_ACTIVE) { res.redirect('/login?reason=unauthorized'); return; }
      user = await repository.bindFeishuIdentity(user.id, profile);
      const token = randomToken(32);
      await repository.createSession({ userId: user.id, tokenHash: hashToken(token), sessionDays: config.sessionDays, absoluteDays: config.absoluteDays });
      res.setHeader('Set-Cookie', cookieHeader(config.cookieName, token, { secure: config.cookieSecure, maxAgeSeconds: config.sessionDays * 86400 }));
      res.redirect(normalizeReturnPath(returnPath));
    } catch (error) { next(error); }
  };

  return {
    config,
    repository,
    router,
    resolveRequestSession,
    requireApiSession,
    enforceShopAccess,
    requireWebSession,
    handleLogin,
    handleCallback,
  };
}

module.exports = {
  ROLE_SUPER_ADMIN,
  ROLE_OPERATOR,
  ROLE_REVIEWER,
  STATUS_ACTIVE,
  STATUS_DISABLED,
  FeishuAuthRepository,
  normalizeUsername,
  isValidUsername,
  hashPassword,
  verifyPassword,
  authEnabled,
  loadFeishuAuthConfig,
  normalizeReturnPath,
  randomToken,
  hashToken,
  parseCookies,
  cookieHeader,
  requestedShopIds,
  assertShopAccess,
  authorizedShopIds,
  fetchFeishuProfile,
  createFeishuAuth,
};
