'use strict';

/**
 * TikTok 两套授权（营销广告 / 自有账号）回调的行为测试。
 *
 * 背景：账号线授权页是 https://www.tiktok.com/v2/auth/authorize?...&response_type=code，
 * 平台回跳时把授权码放在 `code` 里；老版 Business 授权页放在 `auth_code` 里。
 * 3091 的 oauth-server 以前只读 `auth_code`，于是账号线走完授权页后
 * 只看到一页 {"error":"TIKTOK_ACCOUNT_AUTH_CODE_MISSING"}。
 * 这里锁住三件事：
 *   1. 两个参数名都收，且原样送进换令牌的请求体；
 *   2. 失败时 302 回首页并带 oauth_error 错误码（不再是 JSON 页面）；
 *   3. 成功时 302 回首页并带连接成功标记（参数不能在半路丢掉）。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { authorizationCodeFromQuery, createOAuthApp } = require('../src/oauth-server');

const REDIRECT_ACCOUNT = 'https://auth.example.com/api/shopee-analytics/tiktok/account/oauth/callback';
const REDIRECT_MARKETING = 'https://auth.example.com/api/shopee-analytics/tiktok/marketing/oauth/callback';

const testEnv = {
  SHOPEE_TOKEN_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
  PUBLIC_BASE_URL: 'https://app.example.com',
  TIKTOK_ACCOUNTS_CLIENT_ID: 'ACCOUNT-CLIENT',
  TIKTOK_ACCOUNTS_CLIENT_SECRET: 'ACCOUNT-SECRET',
  TIKTOK_ACCOUNTS_REDIRECT_URL: REDIRECT_ACCOUNT,
  TIKTOK_ACCOUNTS_AUTHORIZE_URL: 'https://www.tiktok.com/v2/auth/authorize?client_key=ACCOUNT-CLIENT&response_type=code',
  TIKTOK_MARKETING_APP_ID: 'MARKETING-APP',
  TIKTOK_MARKETING_APP_SECRET: 'MARKETING-SECRET',
  TIKTOK_MARKETING_REDIRECT_URL: REDIRECT_MARKETING,
};

function jsonReply(data) {
  return {
    ok: true, status: 200,
    text: async () => JSON.stringify({ code: 0, message: 'success', data }),
  };
}

/**
 * 轻量 pool：state 消费一律成功（返回 provider 对应的 redirectUri），
 * 其余 INSERT/UPDATE 一律忽略。这样回调能一路走到换令牌那一步。
 */
function fakePool() {
  const queries = [];
  return {
    queries,
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (/tiktok_business_oauth_states/.test(sql) && /RETURNING/i.test(sql)) {
        return {
          rows: [{
            provider: params[1],
            redirectUri: params[1] === 'marketing' ? REDIRECT_MARKETING : REDIRECT_ACCOUNT,
            context: {},
            expiresAt: new Date(Date.now() + 600000),
          }],
        };
      }
      return { rows: [] };
    },
  };
}

async function withServer(run) {
  const pool = fakePool();
  const fetchCalls = [];
  const fetchImpl = async (url, options = {}) => {
    fetchCalls.push({ url: String(url), options });
    if (String(url).includes('/tt_user/oauth2/token/')) {
      return jsonReply({
        access_token: 'ACCOUNT-AT', refresh_token: 'ACCOUNT-RT', open_id: 'OWNED-1',
        expires_in: 86400, refresh_token_expires_in: 0, scope: 'user.info.basic,video.list',
      });
    }
    if (String(url).includes('/oauth2/access_token/')) {
      return jsonReply({
        access_token: 'MARKETING-AT', advertiser_ids: ['7622924285014917140'], expires_in: 86400,
      });
    }
    return jsonReply({});
  };
  const app = createOAuthApp({ pool, env: testEnv, fetchImpl, now: () => new Date('2026-12-18T09:00:00Z') });
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, fetchCalls, pool });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function tokenRequestBody(fetchCalls) {
  const call = fetchCalls.find(item => item.options && item.options.body);
  assert.ok(call, '应当向平台发起换令牌请求');
  return JSON.parse(call.options.body);
}

test('授权码解析：code 与 auth_code 两个参数名都收', () => {
  assert.equal(authorizationCodeFromQuery({ code: 'FROM-CODE' }), 'FROM-CODE');
  assert.equal(authorizationCodeFromQuery({ auth_code: 'FROM-AUTH-CODE' }), 'FROM-AUTH-CODE');
  assert.equal(authorizationCodeFromQuery({ code: '  spaced  ' }), 'spaced');
  assert.equal(authorizationCodeFromQuery({ code: '', auth_code: 'FALLBACK' }), 'FALLBACK');
  assert.equal(authorizationCodeFromQuery({}), '');
  assert.equal(authorizationCodeFromQuery(undefined), '');
  assert.equal(authorizationCodeFromQuery({ code: ['a', 'b'] }), '', '数组参数不当授权码');
});

test('账号线回调：平台回 code（新版 Login Kit）也能换到令牌', async () => {
  await withServer(async ({ base, fetchCalls, pool }) => {
    const response = await fetch(`${base}/api/shopee-analytics/tiktok/account/oauth/callback?state=S1&code=CODE-NEW&scopes=user.info.basic`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    const location = response.headers.get('location');
    assert.equal(location, 'https://app.example.com/?panel=connections&tiktok_account=connected&accounts=1');
    assert.equal(tokenRequestBody(fetchCalls).auth_code, 'CODE-NEW');
    assert.equal(tokenRequestBody(fetchCalls).redirect_uri, REDIRECT_ACCOUNT);
    const insert = pool.queries.find(item => /INSERT INTO tiktok_account_tokens/.test(item.sql));
    assert.ok(insert, '拿到令牌后应写入账号令牌表');
    assert.equal(insert.params[0], 'ACCOUNT-CLIENT');
    assert.equal(insert.params[1], 'OWNED-1');
  });
});

test('账号线回调：老参数名 auth_code 不回归', async () => {
  await withServer(async ({ base, fetchCalls }) => {
    const response = await fetch(`${base}/api/shopee-analytics/tiktok/account/oauth/callback?state=S1&auth_code=CODE-OLD`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.match(response.headers.get('location'), /tiktok_account=connected/);
    assert.equal(tokenRequestBody(fetchCalls).auth_code, 'CODE-OLD');
  });
});

test('账号线回调：平台没给授权码时 302 回首页并带错误码，而不是一页 JSON', async () => {
  await withServer(async ({ base, fetchCalls }) => {
    const response = await fetch(`${base}/api/shopee-analytics/tiktok/account/oauth/callback?state=S1`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location'));
    assert.equal(location.origin + location.pathname, 'https://app.example.com/');
    assert.equal(location.searchParams.get('panel'), 'connections');
    assert.equal(location.searchParams.get('oauth_error'), 'TIKTOK_ACCOUNT_AUTH_CODE_MISSING');
    assert.equal(fetchCalls.length, 0, '没拿到授权码就不该去请求 TikTok 换令牌');
  });
});

test('账号线回调：平台拒绝授权时把 PROVIDER_ERROR 带回首页', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/api/shopee-analytics/tiktok/account/oauth/callback?state=S1&error=access_denied`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location'));
    assert.equal(location.searchParams.get('oauth_error'), 'TIKTOK_ACCOUNT_PROVIDER_ERROR');
  });
});

test('营销线回调：平台回 code 也能换到令牌并跳回带成功标记', async () => {
  await withServer(async ({ base, fetchCalls }) => {
    const response = await fetch(`${base}/api/shopee-analytics/tiktok/marketing/oauth/callback?state=S2&code=CODE-MKT`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location'));
    assert.equal(location.origin + location.pathname, 'https://app.example.com/');
    assert.equal(location.searchParams.get('panel'), 'connections');
    assert.equal(location.searchParams.get('tiktok_marketing'), 'connected');
    assert.equal(location.searchParams.get('advertisers'), '1', 'advertisers 是本次授权的广告账户数');
    assert.equal(tokenRequestBody(fetchCalls).auth_code, 'CODE-MKT');
  });
});

test('营销线回调：失败同样带回 oauth_error 错误码', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/api/shopee-analytics/tiktok/marketing/oauth/callback?state=S2&error=access_denied`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location'));
    assert.equal(location.searchParams.get('oauth_error'), 'TIKTOK_MARKETING_PROVIDER_ERROR');
  });
});

test('3090 路由的 TikTok 回调同样兼容 code / auth_code，失败回可读页面', () => {
  const router = fs.readFileSync(path.join(__dirname, '..', 'src', 'http-router.js'), 'utf8');
  const marketing = router.slice(router.indexOf("router.get('/tiktok/marketing/oauth/callback'"), router.indexOf("router.get('/tiktok/marketing/oauth/callback'") + 1600);
  assert.match(marketing, /authCode: authorizationCodeFrom\(req\)/, '营销回调必须兼容两个授权码参数名');
  assert.doesNotMatch(marketing, /req\.query\.auth_code/, '不能再只认 auth_code');
  assert.match(marketing, /respondWithOAuthOutcome\(res, error, 'TikTok 广告'\)/);
  assert.match(marketing, /\/\?panel=connections&tiktok_marketing=connected/, '成功跳转要带 panel 与成功标记，别在中转时丢掉');

  const account = router.slice(router.indexOf("router.get('/tiktok/account/oauth/callback'"), router.indexOf("router.get('/tiktok/account/oauth/callback'") + 1400);
  assert.match(account, /authCode: authorizationCodeFrom\(req\)/, '账号回调必须兼容两个授权码参数名');
  assert.doesNotMatch(account, /req\.query\.auth_code/, '不能再只认 auth_code');
  assert.match(account, /respondWithOAuthOutcome\(res, error, 'TikTok 账号'\)/);
  assert.match(account, /\/\?panel=connections&tiktok_account=connected/);
});

test('前端会把 TikTok 授权成功与失败都说给读者听', () => {
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'web', 'app.js'), 'utf8');
  assert.match(appJs, /params\.get\('tiktok_marketing'\) === 'connected'/);
  assert.match(appJs, /params\.get\('tiktok_account'\) === 'connected'/);
  assert.match(appJs, /TikTok 广告账户已连接/);
  assert.match(appJs, /TikTok 账号已连接/);
  assert.match(appJs, /TIKTOK_ACCOUNT_AUTH_CODE_MISSING: 'TikTok 没有把授权码送回来/, '错误码要有中文说法');
  assert.match(appJs, /'tiktok_marketing', 'tiktok_account', 'accounts', 'advertisers'/, '提示过一次后要把参数从地址栏清掉');
});
