'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  TikTokAccountOAuthService, ACCOUNT_TOKEN_URL, ACCOUNT_REFRESH_URL,
} = require('../src/tiktok-account-oauth-service');

const env = {
  TIKTOK_ACCOUNTS_CLIENT_ID: 'client-1',
  TIKTOK_ACCOUNTS_CLIENT_SECRET: 'secret-1',
  TIKTOK_ACCOUNTS_AUTHORIZE_URL: 'https://business.tiktok.com/account/authorize?client_id=client-1',
  TIKTOK_ACCOUNTS_REDIRECT_URL: 'https://auth.example.com/api/shopee-analytics/tiktok/account/oauth/callback',
};
const stateRepository = {
  consume: async () => ({ redirectUri: env.TIKTOK_ACCOUNTS_REDIRECT_URL, context: { clientId: 'client-1' } }),
  create: async () => ({ state: 'server-state', ttlSeconds: 600 }),
};
const reply = data => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data }) });

test('Accounts exchange uses isolated client credentials and stores open_id', async () => {
  let call;
  let saved;
  const service = new TikTokAccountOAuthService({
    env, stateRepository,
    tokenRepository: { save: async row => { saved = row; } },
    fetchImpl: async (url, options) => { call = { url, options }; return reply({
      access_token: 'account-access', refresh_token: 'account-refresh', open_id: 'owned-1',
      expires_in: 86400, refresh_token_expires_in: 31536000, scope: 'user.insights,video.list',
    }); },
  });
  const result = await service.completeAuthorization({ state: 'server-state', authCode: 'code' });
  assert.equal(call.url, ACCOUNT_TOKEN_URL);
  assert.deepEqual(JSON.parse(call.options.body), {
    client_id: 'client-1', client_secret: 'secret-1', grant_type: 'authorization_code',
    auth_code: 'code', redirect_uri: env.TIKTOK_ACCOUNTS_REDIRECT_URL,
  });
  assert.equal(result.openId, 'owned-1');
  assert.equal(saved.openId, 'owned-1');
  assert.deepEqual(saved.scopes, ['user.insights', 'video.list']);
});

test('Accounts refresh rotates both tokens for the same owned account', async () => {
  let call;
  let saved;
  const service = new TikTokAccountOAuthService({
    env, stateRepository,
    tokenRepository: {
      load: async () => ({ accessToken: 'old', refreshToken: 'old-refresh', scopes: ['user.insights'] }),
      save: async row => { saved = row; },
    },
    fetchImpl: async (url, options) => { call = { url, options }; return reply({
      access_token: 'new', refresh_token: 'new-refresh', open_id: 'owned-1', expires_in: 86400,
      refresh_token_expires_in: 30000000,
    }); },
  });
  await service.refresh({ openId: 'owned-1' });
  assert.equal(call.url, ACCOUNT_REFRESH_URL);
  assert.equal(JSON.parse(call.options.body).grant_type, 'refresh_token');
  assert.equal(saved.accessToken, 'new');
  assert.equal(saved.refreshToken, 'new-refresh');
});

test('Accounts authorization rejects non-TikTok authorization hosts', async () => {
  const service = new TikTokAccountOAuthService({
    env: { ...env, TIKTOK_ACCOUNTS_AUTHORIZE_URL: 'https://evil.example.com/auth' },
    stateRepository, tokenRepository: {}, fetchImpl: async () => assert.fail('unexpected request'),
  });
  await assert.rejects(service.beginAuthorization(), { code: 'TIKTOK_ACCOUNTS_AUTHORIZE_URL_INVALID' });
});

test('Accounts authorization keeps client_key URL intact and only appends state', async () => {
  const service = new TikTokAccountOAuthService({
    env: {
      ...env,
      TIKTOK_ACCOUNTS_AUTHORIZE_URL:
        'https://www.tiktok.com/v2/auth/authorize?client_key=client-1&scope=user.info.basic%2Cvideo.list&response_type=code',
    },
    stateRepository, tokenRepository: {}, fetchImpl: async () => assert.fail('unexpected request'),
  });
  const result = await service.beginAuthorization();
  const url = new URL(result.authorizationUrl);
  assert.equal(url.searchParams.get('client_key'), 'client-1');
  assert.equal(url.searchParams.has('client_id'), false, 'must not inject client_id when client_key exists');
  assert.equal(url.searchParams.get('scope'), 'user.info.basic,video.list');
  assert.equal(url.searchParams.get('state'), 'server-state');
});

test('Accounts authorization rejects client_key mismatch against configured client id', async () => {
  const service = new TikTokAccountOAuthService({
    env: {
      ...env,
      TIKTOK_ACCOUNTS_AUTHORIZE_URL: 'https://www.tiktok.com/v2/auth/authorize?client_key=other-app',
    },
    stateRepository, tokenRepository: {}, fetchImpl: async () => assert.fail('unexpected request'),
  });
  await assert.rejects(service.beginAuthorization(), { code: 'TIKTOK_ACCOUNTS_CLIENT_MISMATCH' });
});
