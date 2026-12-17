'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  TikTokMarketingOAuthService, MARKETING_TOKEN_URL, MARKETING_REFRESH_URL,
} = require('../src/tiktok-marketing-oauth-service');

const env = {
  TIKTOK_MARKETING_APP_ID: 'test-app',
  TIKTOK_MARKETING_APP_SECRET: 'test-only',
  TIKTOK_MARKETING_REDIRECT_URL: 'https://auth.example.com/api/shopee-analytics/tiktok/marketing/oauth/callback',
};

function reply(data) {
  return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data }) };
}

function stateRepo() {
  return { consume: async () => ({ redirectUri: env.TIKTOK_MARKETING_REDIRECT_URL, context: { appId: 'test-app' } }) };
}

test('official v1.3 exchange uses only documented fields and atomically saves all advertisers', async () => {
  const calls = [];
  const saved = [];
  const service = new TikTokMarketingOAuthService({
    env, stateRepository: stateRepo(),
    tokenRepository: { saveMany: async rows => saved.push(...rows) },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return reply({ access_token: 'mock-access', refresh_token: 'mock-refresh', advertiser_ids: ['100', '200'], expires_in: 86400 });
    },
  });
  const result = await service.completeAuthorization({ state: 'valid-state', authCode: 'mock-code' });
  assert.equal(calls[0].url, 'https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/');
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    app_id: 'test-app', secret: 'test-only', auth_code: 'mock-code',
  });
  assert.equal(result.advertiserCount, 2);
  assert.equal(saved.length, 2);
});

test('shared token is refreshed once and every advertiser row is updated together', async () => {
  const calls = [];
  const saved = [];
  const rows = ['100', '200'].map(advertiserId => ({
    advertiserId, accessToken: 'shared-access', refreshToken: 'shared-refresh',
  }));
  const service = new TikTokMarketingOAuthService({
    env, stateRepository: stateRepo(),
    tokenRepository: {
      listAdvertisers: async () => rows.map(row => ({ advertiserId: row.advertiserId })),
      load: async ({ advertiserId }) => rows.find(row => row.advertiserId === advertiserId),
      saveMany: async items => saved.push(...items),
    },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return reply({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 86399 });
    },
  });
  const result = await service.refresh({ advertiserId: '100' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://business-api.tiktok.com/open_api/v1.3/oauth2/refresh_token/');
  assert.equal(calls[0].options.headers['Access-Token'], 'shared-access');
  assert.deepEqual(result.advertiserIds, ['100', '200']);
  assert.equal(saved.length, 2);
  assert.ok(saved.every(row => row.accessToken === 'new-access'));
});

test('invalid or replayed state prevents network call and persistence', async () => {
  const service = new TikTokMarketingOAuthService({
    env, stateRepository: { consume: async () => null },
    tokenRepository: { saveMany: async () => assert.fail('unexpected save') },
    fetchImpl: async () => assert.fail('unexpected request'),
  });
  await assert.rejects(
    service.completeAuthorization({ state: 'wrong', authCode: 'mock-code' }),
    { code: 'TIKTOK_MARKETING_STATE_INVALID' },
  );
});

test('official long-lived Marketing token is stored without invented expiry or refresh token', async () => {
  let saved;
  const service = new TikTokMarketingOAuthService({
    env, stateRepository: stateRepo(),
    tokenRepository: { saveMany: async rows => { saved = rows; } },
    fetchImpl: async () => reply({ access_token: 'mock-access', advertiser_ids: ['100'] }),
  });
  const result = await service.completeAuthorization({ state: 'valid', authCode: 'mock-code' });
  assert.equal(result.expiresAt, null);
  assert.equal(saved[0].expiresAt, null);
  assert.equal(saved[0].refreshToken, null);
});
