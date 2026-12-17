'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { TikTokBusinessOAuthStateRepository } = require('../src/tiktok-business-oauth-state-repository');

test('OAuth state stores only a hash and consumes atomically once', async () => {
  const calls = [];
  const repository = new TikTokBusinessOAuthStateRepository({
    pool: { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } },
  });
  const created = await repository.create({
    provider: 'marketing', redirectUri: 'https://auth.example.com/callback', context: { appId: 'a' },
  });
  const insert = calls[0];
  assert.match(insert.sql, /INSERT INTO tiktok_business_oauth_states/);
  assert.notEqual(insert.params[0], created.state);
  assert.equal(insert.params[0].length, 64);

  let returned = true;
  const consuming = new TikTokBusinessOAuthStateRepository({
    pool: { query: async sql => {
      assert.match(sql, /consumed_at IS NULL AND expires_at > now\(\)/);
      assert.match(sql, /RETURNING/);
      return { rows: returned ? [{ provider: 'marketing', redirectUri: 'cb', context: {}, expiresAt: new Date() }] : [] };
    } },
  });
  assert.ok(await consuming.consume({ provider: 'marketing', state: created.state }));
  returned = false;
  assert.equal(await consuming.consume({ provider: 'marketing', state: created.state }), null);
});
