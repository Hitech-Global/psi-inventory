'use strict';

const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const path = require('path');

const REVIEW_COOKIE = 'shopee_review_session';
const ROLE_REVIEWER = 'REVIEWER';

function parseCsvIds(value) {
  return Array.from(new Set(String(value || '').split(',').map(x => Number(x.trim())).filter(Number.isSafeInteger).filter(x => x > 0)));
}

/**
 * TikTok 店铺 ID 是**字符串**，而且可能超出 JS 安全整数范围 ——
 * 所以不能走 parseCsvIds 那条路（它会把值转成 Number，精度直接丢）。
 *
 * ★ 这一点很要紧：TikTok 店铺和 Shopee 店铺是两套完全不同的 ID 体系，
 *   把 TikTok 的 ID 塞进 SHOPEE_REVIEW_SHOP_IDS 会被转成数字再被过滤掉，
 *   结果就是「授权名单里根本没法表达 TikTok 店铺」。
 */
function parseCsvStrings(value) {
  return Array.from(new Set(String(value || '').split(',').map(x => x.trim()).filter(Boolean)));
}

function hashReviewPassword(password, saltBase64) {
  const salt = Buffer.from(String(saltBase64 || ''), 'base64');
  if (!password || salt.length < 16) throw new Error('Reviewer password/salt is invalid');
  return crypto.scryptSync(String(password), salt, 64).toString('base64');
}

function loadReviewerConfig(env = process.env) {
  const enabled = env.SHOPEE_REVIEW_ENABLE === 'YES';
  const config = {
    enabled,
    username: String(env.SHOPEE_REVIEW_USERNAME || '').trim(),
    passwordSalt: String(env.SHOPEE_REVIEW_PASSWORD_SALT || '').trim(),
    passwordHash: String(env.SHOPEE_REVIEW_PASSWORD_HASH || '').trim(),
    sessionSecret: String(env.SHOPEE_REVIEW_SESSION_SECRET || '').trim(),
    shopIds: parseCsvIds(env.SHOPEE_REVIEW_SHOP_IDS),
    // ★ TikTok 店铺有自己的一套 ID（字符串），跟 Shopee 的数字店铺 ID 不是一回事。
    //   留空 = 已接入的 TikTok 店铺全部可见（TikTok 店铺是靠 OAuth 单独授权接入的，
    //   本来就是「系统级接入」，不是按 Shopee 店铺切分的）。
    tiktokShopIds: parseCsvStrings(env.SHOPEE_REVIEW_TIKTOK_SHOP_IDS),
    sessionHours: Math.min(336, Math.max(1, Number(env.SHOPEE_REVIEW_SESSION_HOURS || 72))),
    // ★ 密码这条路默认是关的 ——
    //   ★ 密码明文已经没了，只剩一个哈希 ——
    //     谁都不知道当初是什么，
    //     而它还开着，就等于一扇谁也开不了、
    //     但也没人知道该不该关的门。
    //   ★ 现在进来的方式是**一次性链接**：
    //     限时、用掉即废、事后能撤销、有记录。
    //   → 要临时把密码这条路打开（比如线上出急事），
    //     把这个设成 YES 就行，
    //     不用改代码，也不用发版。
    passwordEnabled: String(env.SHOPEE_REVIEW_PASSWORD_ENABLE || '').trim().toUpperCase() === 'YES',
  };
  if (!enabled) return config;
  if (!config.username) throw new Error('SHOPEE_REVIEW_USERNAME is required when review access is enabled');
  // ★ 密码不在必需之列 ——
  //   它现在是可选的一条路，默认关着。
  if (config.passwordEnabled && (!config.passwordSalt || !config.passwordHash)) {
    throw new Error('Reviewer password hash configuration is required when the password route is enabled');
  }
  if (Buffer.from(config.sessionSecret, 'base64').length < 32) throw new Error('SHOPEE_REVIEW_SESSION_SECRET must be at least 32 random bytes in base64');
  if (!config.shopIds.length) throw new Error('SHOPEE_REVIEW_SHOP_IDS requires at least one shop');
  return config;
}

function parseCookies(header) {
  return String(header || '').split(';').reduce((out, pair) => {
    const i = pair.indexOf('='); if (i < 1) return out;
    try { out[pair.slice(0,i).trim()] = decodeURIComponent(pair.slice(i+1).trim()); } catch {}
    return out;
  }, {});
}

function signPayload(payloadB64, secretB64) {
  return crypto.createHmac('sha256', Buffer.from(secretB64, 'base64')).update(payloadB64).digest('base64url');
}

/**
 * 会话令牌。
 *
 * ★ 店铺**写在令牌里** ——
 *   通行证可能只准看一家店，
 *   而这要一路带到权限判断那儿。
 *   ★ 不写进令牌，就得另找地方存 ——
 *     那样这个令牌就不是「拿着就能用」的了，
 *     而审阅的会话本来就是短命的，没必要复杂。
 */
function makeSession(config, now = Date.now(), shopIds = null) {
  const shops = Array.isArray(shopIds) && shopIds.length ? shopIds : [...config.shopIds];
  const payload = Buffer.from(JSON.stringify({
    u: config.username,
    exp: now + config.sessionHours * 3600000,
    // ★ 没有这一项的旧令牌（比如密码登进来的）→ 用默认那几家。
    s: shops,
    // ★ TikTok 店铺的可见范围单独一份。旧令牌没有 ts → 视为不限制。
    ts: [...(config.tiktokShopIds || [])],
  }), 'utf8').toString('base64url');
  return payload + '.' + signPayload(payload, config.sessionSecret);
}

function verifySession(value, config, now = Date.now()) {
  const parsed = readSession(value, config);
  if (!parsed) return false;
  return parsed.u === config.username && Number(parsed.exp) > now;
}

/** 把令牌解出来 —— 解不出就 null */
function readSession(value, config) {
  const [payload, signature] = String(value || '').split('.');
  if (!payload || !signature) return null;
  const expected = signPayload(payload, config.sessionSecret);
  const a = Buffer.from(signature); const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a,b)) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch { return null; }
}

function reviewCookie(value, maxAgeSeconds) {
  return REVIEW_COOKIE + '=' + encodeURIComponent(value) + '; Max-Age=' + maxAgeSeconds + '; Path=/; HttpOnly; Secure; SameSite=Lax';
}
function clearReviewCookie() { return REVIEW_COOKIE + '=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax'; }

/**
 * 公开的那一页 —— 审阅的人没有凭据时先给他看这个。
 *
 * ★ 它要说明三件事 ——
 *   这个系统是什么、能看什么、数据从哪儿来。
 *   ★ 尤其第三件 ——
 *     把「接口取的」和「导入的」分开写清楚，
 *     审阅的人才看得出数据是合规来的，
 *     而不是把两者混在一起说。
 */
function readAboutPage() {
  try {
    const file = path.join(__dirname, '..', 'web', 'about.html');
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '<!doctype html><meta charset="utf-8"><title>About</title>'
      + '<p style="font-family:system-ui;margin:40px">This system analyses seller-side operations data. '
      + 'Review access requires credentials.</p>';
  }
}

function createReviewerAuth({ env = process.env, now = () => Date.now(), pool = null } = {}) {
  const config = loadReviewerConfig(env);
  const failures = new Map();
  const router = express.Router();
  router.use(express.json({ limit: '16kb' }));
  router.get('/status', (req,res) => { res.set('Cache-Control','no-store'); res.json({ enabled: config.enabled }); });
  router.post('/login', (req,res) => {
    res.set('Cache-Control','no-store');
    if (!config.enabled) { res.status(404).json({ error:'REVIEW_ACCESS_DISABLED' }); return; }
    // ★ 密码这条路关着的时候，登录接口也不受理 ——
    //   留着它只会让人以为「有账号就能登」。
    if (!config.passwordEnabled) {
      res.status(404).json({ error:'REVIEW_PASSWORD_DISABLED', message:'Review access is by invitation link.' });
      return;
    }
    const key = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const entry = failures.get(key) || { count:0, resetAt:0 };
    const ts = now();
    if (entry.resetAt > ts && entry.count >= 8) { res.status(429).json({ error:'TOO_MANY_ATTEMPTS' }); return; }
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    let supplied = '';
    try { supplied = hashReviewPassword(password, config.passwordSalt); } catch {}
    const a = Buffer.from(supplied); const b = Buffer.from(config.passwordHash);
    const ok = username === config.username && a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a,b);
    if (!ok) {
      failures.set(key, { count: (entry.resetAt > ts ? entry.count : 0) + 1, resetAt: ts + 15 * 60 * 1000 });
      res.status(401).json({ error:'INVALID_REVIEW_CREDENTIALS' }); return;
    }
    failures.delete(key);
    const value = makeSession(config, ts);
    res.setHeader('Set-Cookie', reviewCookie(value, config.sessionHours * 3600));
    res.json({ ok:true, role:ROLE_REVIEWER });
  });
  router.post('/logout', (req,res) => { res.setHeader('Set-Cookie', clearReviewCookie()); res.json({ ok:true }); });

  function verifyCredentials(username, password) {
    if (!config.enabled) return false;
    // ★ 密码这条路关着 ——
    //   不是「密码错了」，是「没有这条路」。
    if (!config.passwordEnabled) return false;
    let supplied = '';
    try { supplied = hashReviewPassword(String(password || ''), config.passwordSalt); } catch {}
    const a = Buffer.from(supplied); const b = Buffer.from(config.passwordHash);
    return String(username || '').trim() === config.username && a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a,b);
  }

  function handleEntry(req, res) {
    if (!config.enabled) { res.status(404).send('Review access is disabled.'); return; }
    // ★ 通行证优先 ——
    //   它是一次性的、限时的，比密码适合发给别人。
    const grant = String(req.query.grant || '').trim();
    if (grant) {
      consumeGrant(req, res, grant);
      return;
    }
    const raw = String(req.headers.authorization || '');
    // ★ 没有凭据的访问者，先看介绍页 ——
    //   原来这里直接答 401 + Basic Auth 弹窗。
    //   ★ 而这个地址是登记在 Shopee 后台的
    //     「Live Version of Your Business Product's URL」里的 ——
    //     审阅的人会自己去点它。
    //   ★ 他手上没有凭据，点开只看到一个
    //     「Authentication required」——
    //     那看起来像是这个应用背后没有东西。
    //   → 所以先给他一页介绍：这个系统是什么、
    //     数据从哪儿来、怎么授权。
    //   → 要看数据的人，照旧走凭据那一步。
    if (!raw.startsWith('Basic ')) {
      res.status(200).type('html').send(readAboutPage());
      return;
    }
    // ★ 有人还在用 Basic Auth 进来 ——
    //   ★ 密码这条路已经关了 ——
    //     所以这里不再弹密码框，
    //     而是告诉他该走哪条路：
    //     有一张邀请链接。
    if (!config.passwordEnabled) {
      res.status(401).type('html').send(
        '<!doctype html><meta charset="utf-8"><title>Review access</title>'
        + '<body style="font-family:system-ui;margin:48px;max-width:520px;color:#1d1d1f">'
        + '<h1 style="font-size:20px;margin:0 0 10px">审阅访问现在走邀请链接</h1>'
        + '<p style="color:#6e6e73;line-height:1.6">密码这条路已经关了。'
        + '请向对方要一条带 <code>grant</code> 的链接 —— 它是限时的，而且只能用一次。</p>'
        + '</body>',
      );
      return;
    }
    let username = '', password = '';
    try {
      const decoded = Buffer.from(raw.slice(6), 'base64').toString('utf8');
      const i = decoded.indexOf(':'); username = i >= 0 ? decoded.slice(0,i) : ''; password = i >= 0 ? decoded.slice(i+1) : '';
    } catch {}
    if (!verifyCredentials(username,password)) { res.setHeader('WWW-Authenticate','Basic realm="Shopee Review"'); res.status(401).send('Invalid review credentials.'); return; }
    const value = makeSession(config, now());
    res.setHeader('Set-Cookie', reviewCookie(value, config.sessionHours * 3600));
    res.redirect(302, '/');
  }

  /**
   * 用通行证换会话。
   *
   * ★ 一次性的 ——
   *   用掉就把 used_at 记上，
   *   同一个链接再点就是 401。
   *   ★ 会话本身还能用几天（config.sessionHours），
   *   所以审阅的人不用在里头反复点。
   *
   * ★ 只认哈希 ——
   *   库里存的是哈希，
   *   所以这里比的是哈希跟哈希。
   */
  async function consumeGrant(req, res, token) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    let row = null;
    try {
      const result = await pool.query(
        `UPDATE shopee_review_grants
            SET used_at = now()
          WHERE token_hash = $1
            AND used_at IS NULL
            AND expires_at > now()
          RETURNING id, shop_ids`,
        [tokenHash],
      );
      row = result.rows[0] || null;
    } catch (error) {
      console.error('[Shopee Review] the grant could not be checked:', error.message);
    }
    if (!row) {
      res.status(401).type('html').send(
        '<!doctype html><meta charset="utf-8"><title>Review link</title>'
        + '<body style="font-family:system-ui;margin:48px;max-width:520px;color:#1d1d1f">'
        + '<h1 style="font-size:20px;margin:0 0 10px">这个审阅链接已经不能用了</h1>'
        + '<p style="color:#6e6e73;line-height:1.6">它要么已经被用过，要么已经过期。'
        + '请向对方再要一个。</p></body>',
      );
      return;
    }
    // ★ 这一张通行证能用哪几家店 ——
    //   没写就用默认的那几家，
    //   写了就只有写的那几家 —— 不多不少。
    const granted = parseCsvIds(row.shop_ids);
    const shops = granted.length ? granted : config.shopIds;
    const session = makeSession(config, now(), shops);
    res.setHeader('Set-Cookie', reviewCookie(session, config.sessionHours * 3600));
    res.redirect(302, '/');
  }

  function resolveSession(req) {
    if (!config.enabled) return null;
    const value = parseCookies(req.headers?.cookie)[REVIEW_COOKIE];
    const parsed = readSession(value, config);
    if (!parsed) return null;
    if (parsed.u !== config.username || Number(parsed.exp) <= now()) return null;
    // ★ 令牌里写了哪几家，就只能看哪几家 ——
    //   通行证说是一家，就是一家。
    const shops = Array.isArray(parsed.s) && parsed.s.length ? parsed.s : [...config.shopIds];
    // ★ 旧令牌没有 ts → 视为不限制（空数组 = 全部已接入的 TikTok 店铺可见）。
    const tiktokShopIds = Array.isArray(parsed.ts) ? parsed.ts : [...(config.tiktokShopIds || [])];
    return { tokenHash:null, user:{ id:null, name:'Shopee Reviewer', email:null, avatarUrl:null, role:ROLE_REVIEWER, status:'ACTIVE', shopIds:shops, tiktokShopIds } };
  }
  return { config, router, resolveSession, handleEntry, verifyCredentials, clearCookie: clearReviewCookie };
}

module.exports = { REVIEW_COOKIE, ROLE_REVIEWER, parseCsvIds, hashReviewPassword, loadReviewerConfig, makeSession, verifySession, createReviewerAuth, clearReviewCookie };
