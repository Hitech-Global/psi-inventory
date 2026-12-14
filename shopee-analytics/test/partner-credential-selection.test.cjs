'use strict';

/**
 * 一个角色可能配了不止一个 partner ——
 * 有的是测试号，有的是正式号（生产里 VIDEO 是 1241916,2042665，
 * ONLINE 是 1241853,2042602）。
 *
 * ★ 之前 loadAppCredential 把 env 的**整个值**原样拿了出来 ——
 *   于是 partner_id 变成「1241916,2042665」，
 *   平台回一句「Partner_id is invalid, should be an integer between
 *   0 and 4294967295」，于是视频与直播的每一个调用
 *   都在发出去的那一步就死了。
 *
 * ★ 授权那条路早就是按「取号最大的那个（正式号）」来选的，
 *   这里要跟它一致 ——
 *   否则授权用正式号、调用用测试号，令牌与签名对不上。
 */

const assert = require('assert');
const test = require('node:test');

const { loadAppCredential, loadAppCredentials } = require('../src/config');

function envFor(role, { ids, keys, tokens }) {
  const env = {};
  env[`SHOPEE_${role}_PARTNER_ID`] = ids;
  env[`SHOPEE_${role}_PARTNER_KEY`] = keys;
  env[`SHOPEE_${role}_ACCESS_TOKEN`] = tokens === undefined ? '' : tokens;
  env[`SHOPEE_${role}_REFRESH_TOKEN`] = '';
  env[`SHOPEE_${role}_TOKEN_EXPIRES_AT`] = '';
  return env;
}

test('a role with one partner is used as it is', () => {
  const credential = loadAppCredential('ERP', {
    env: envFor('ERP', { ids: '2045604', keys: 'erp-key', tokens: 'erp-token' }),
  });
  assert.strictEqual(credential.partnerId, '2045604');
  assert.strictEqual(credential.partnerKey, 'erp-key');
  assert.strictEqual(credential.accessToken, 'erp-token');
});

test('a role with several partners uses the live one — the biggest number', () => {
  const credential = loadAppCredential('VIDEO', {
    env: envFor('VIDEO', {
      ids: '1241916,2042665',
      keys: 'test-key,live-key',
      tokens: 'test-token,live-token',
    }),
  });
  assert.strictEqual(credential.partnerId, '2042665');
  assert.strictEqual(credential.partnerKey, 'live-key');
  assert.strictEqual(credential.accessToken, 'live-token');
});

test('the partner id is never a list — the platform wants one integer', () => {
  for (const role of ['VIDEO', 'ONLINE']) {
    const credential = loadAppCredential(role, {
      env: envFor(role, { ids: '1241916,2042665', keys: 'k1,k2', tokens: 't1,t2' }),
    });
    assert.ok(
      /^\d+$/.test(credential.partnerId),
      `${role} must send one partner id, not a list (${credential.partnerId})`,
    );
  }
});

test('the partner id and its key stay together', () => {
  // The key is what signs the request, so pairing the wrong one with an
  // id produces a signature the platform will not accept.
  const credentials = loadAppCredentials('ONLINE', {
    env: envFor('ONLINE', { ids: '1241853,2042602', keys: 'test-key,live-key' }),
  });
  assert.deepStrictEqual(
    credentials.map(item => [item.partnerId, item.partnerKey]),
    [['1241853', 'test-key'], ['2042602', 'live-key']],
  );
});

test('a role with no partner configured yields an empty credential rather than a throw', () => {
  const credential = loadAppCredential('BRAND_PORTAL', { env: {} });
  assert.strictEqual(credential.partnerId, '');
  assert.strictEqual(credential.partnerKey, '');
});

test('a role with no partner configured still throws when a token is required', () => {
  assert.throws(
    () => loadAppCredential('BRAND_PORTAL', { requireToken: true, env: {} }),
    /Missing environment variable/,
  );
});

test('when only the test partner has a key, that one is used', () => {
  // The live number is preferred only when it can actually be signed with.
  const credential = loadAppCredential('VIDEO', {
    env: envFor('VIDEO', { ids: '1241916,2042665', keys: 'test-key,', tokens: 'test-token,' }),
  });
  assert.strictEqual(credential.partnerId, '1241916');
  assert.strictEqual(credential.partnerKey, 'test-key');
});
