'use strict';

const assert = require('assert');
const {
  ShopeeTokenRepository,
  tokenNeedsReauthorization,
  tokenAuthorizationState,
  tokenAccessState,
} = require('../src/token-repository');

const now = new Date('2026-12-24T04:00:00.000Z');

const test = async () => {
  const expiredAccess = new Date('2026-12-24T03:00:00.000Z');
  assert.strictEqual(tokenAccessState({ expiresAt: expiredAccess, now }), 'refresh_due');
  assert.strictEqual(tokenAccessState({ expiresAt: new Date('2026-12-24T05:00:00.000Z'), now }), 'valid');
  assert.strictEqual(
    tokenAuthorizationState({ tokenPresent: true, refreshError: null, expiresAt: expiredAccess }),
    'authorized',
    '4 小时访问令牌到期不能判定为授权失效',
  );
  assert.strictEqual(tokenAuthorizationState({ tokenPresent: false }), 'none');
  assert.strictEqual(
    tokenAuthorizationState({ tokenPresent: true, refreshError: 'invalid refresh token' }),
    'reauth_required',
  );
  assert.strictEqual(tokenNeedsReauthorization('invalid refresh token'), true);
  assert.strictEqual(tokenNeedsReauthorization('invalid_grant'), true);
  assert.strictEqual(tokenNeedsReauthorization('upstream timeout'), false);
  assert.strictEqual(tokenNeedsReauthorization('HTTP 429 rate limited'), false);

  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [{ shop_id: 102291996, expires_at: expiredAccess, refresh_error: null }] };
    },
  };
  const repository = new ShopeeTokenRepository({ pool, masterKey: 'x'.repeat(32) });
  const state = await repository.state({ appRole: 'PRODUCT', shopId: 102291996, now });
  assert.strictEqual(state.state, 'expired', '同步器仍需识别访问令牌等待刷新');
  assert.strictEqual(state.accessTokenState, 'refresh_due');
  assert.strictEqual(state.authorizationState, 'authorized');
  assert.strictEqual(state.tokenNeedsReauthorization, false);
  assert.match(calls[0].sql, /refresh_error/);

  const batch = await repository.states({ appRole: 'PRODUCT', shopIds: [102291996], now });
  assert.strictEqual(batch.get(102291996).authorizationState, 'authorized');
  assert.strictEqual(batch.get(102291996).accessTokenState, 'refresh_due');
  console.log('Access token expiry status tests: ok');
};

test().catch(error => { console.error(error); process.exitCode = 1; });
