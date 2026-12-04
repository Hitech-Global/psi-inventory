'use strict';

/**
 * 审阅通行证：一次性的、限时的、能限店铺的。
 *
 * ★ 这是替代密码的东西 ——
 *   密码是长期凭据，发出去就撒不掉。
 *   ★ 而且这套机制的密码明文已经没了 ——
 *     只剩哈希，谁都不知道当初是什么，
 *     → 说明「靠密码分发」这个流程本来就不成立。
 *
 * ★ 所以这里要盯住的性质是 ——
 *   · 用一次就作废（同一个链接再点必须是 401）
 *   · 过期就作废
 *   · 只给哪几家店，就只能看哪几家
 *   · 库里只存哈希
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const schema = read('schema-review-grants.sql');
const script = read('scripts/issue-review-grant.cjs');
const auth = read('src/reviewer-auth.js');

// ── 表 ──
assert(/CREATE TABLE IF NOT EXISTS shopee_review_grants/.test(schema), 'the table must exist');
assert(/token_hash TEXT NOT NULL UNIQUE/.test(schema), 'the token must be unique');
assert(/expires_at TIMESTAMPTZ NOT NULL/.test(schema), 'and it must expire');
assert(/used_at TIMESTAMPTZ/.test(schema), 'and it must record that it was used');
// ★ 只存哈希，不存令牌本身 ——
assert(!/token TEXT/.test(schema), 'the token itself must not be stored');

// ── 脚本 ──
assert(/crypto\.createHash\('sha256'\)/.test(script), 'it must store only the hash');
assert(/randomBytes\(24\)/.test(script), 'the token must be long enough');
assert(/--revoke/.test(script), 'it must be possible to call one back');
assert(/--list/.test(script), 'and to see what is still open');
assert(/used_at = now\(\)[\s\S]*?WHERE left\(token_hash, 8\)/.test(script), 'the revoke must work');

// ── 入口 ──
assert(auth.includes("req.query.grant"), 'the entry must accept a grant');
assert(auth.includes('consumeGrant'), 'and use it');
assert(/UPDATE shopee_review_grants[\s\S]*?SET used_at = now\(\)[\s\S]*?used_at IS NULL[\s\S]*?expires_at > now\(\)[\s\S]*?RETURNING/.test(auth),
  'the grant must be consumed by marking it used — one UPDATE, so it cannot be spent twice');
assert(auth.includes('grant-shop-ids') === false, 'no placeholder left behind');

// ★ 令牌里的店铺 ——
//   通行证说是一家，就只能看一家。
assert(auth.includes('const granted = parseCsvIds(row.shop_ids)'), 'the grant must say which shops');
assert(auth.includes('makeSession(config, now(), shops)'), 'and that must go into the session');
assert(/parsed\.s/.test(auth), 'and the session must carry it');
assert(/shopIds:shops/.test(auth), 'and the permissions must use it');

// ── 真的跑一遍 ──
function request(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** 一个会记住「用掉了」的假库 */
function fakePool(rows) {
  return {
    async query(sql, params) {
      if (/UPDATE shopee_review_grants/.test(sql)) {
        const found = rows.find(row => row.token_hash === params[0] && !row.used_at && row.expires_at > Date.now());
        if (!found) return { rows: [] };
        found.used_at = new Date();
        return { rows: [{ id: found.id, shop_ids: found.shop_ids }] };
      }
      return { rows: [] };
    },
  };
}

(async () => {
  const { createReviewerAuth } = require('../src/reviewer-auth');
  const tokenHash = crypto.createHash('sha256').update('the-token').digest('hex');
  const rows = [{
    id: 1,
    token_hash: tokenHash,
    shop_ids: '1101364305',
    used_at: null,
    expires_at: Date.now() + 3600000,
  }];

  const instance = createReviewerAuth({
    env: {
      SHOPEE_REVIEW_ENABLE: 'YES',
      SHOPEE_REVIEW_USERNAME: 'shopee_review',
      SHOPEE_REVIEW_PASSWORD_SALT: 'EGJ1aEEmT7SSvZuJtK6zPQ==',
      SHOPEE_REVIEW_PASSWORD_HASH: 'ycoQIEUERnP6QCkIlK9HRNZLEvnRn44/M3QvwtFaShMV0rQLclg9QMoDhRAiC38DKgqSC+dbmU6l7TZOOyqmOw==',
      SHOPEE_REVIEW_SESSION_SECRET: 'ljNwxlrfmMGqlIyjgC6XRZAeardcjucb9CjrRB4TAWE=',
      SHOPEE_REVIEW_SHOP_IDS: '1326456001',
    },
    pool: fakePool(rows),
  });

  const app = require('express')();
  app.get('/review', instance.handleEntry);
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  const port = server.address().port;
  try {
    // ★ 第一次用 —— 该成
    const first = await request(port, '/review?grant=the-token');
    assert.strictEqual(first.status, 302, 'the grant must open the session');
    const cookie = String(first.headers['set-cookie'] || '');
    assert(cookie.includes('shopee_review_session'), 'and set the session');

    // ★ 同一个链接再用 —— 该不成
    const second = await request(port, '/review?grant=the-token');
    assert.strictEqual(second.status, 401, 'the same link must not work twice');
    assert(/已经不能用/.test(second.body), 'and it must say why');

    // ★ 会话里带的店铺是通行证说的那一家
    const session = decodeCookie(cookie);
    assert(session.includes('1101364305'), 'the session must carry the granted shop');
    assert(!session.includes('1326456001'), 'and not the default one');

    // ★ 过期的通行证 ——
    rows.push({
      id: 2,
      token_hash: crypto.createHash('sha256').update('old').digest('hex'),
      shop_ids: '',
      used_at: null,
      expires_at: Date.now() - 1000,
    });
    const expired = await request(port, '/review?grant=old');
    assert.strictEqual(expired.status, 401, 'an expired grant must not work');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  console.log('A grant opens once, and only once: ok');
})().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});

function decodeCookie(cookie) {
  const match = /shopee_review_session=([^;]+)/.exec(cookie);
  if (!match) return '';
  return Buffer.from(decodeURIComponent(match[1]).split('.')[0], 'base64url').toString('utf8');
}
