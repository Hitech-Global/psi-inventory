'use strict';

/**
 * 视频与直播的令牌是**那个人的** —— 刷新时必须用 user_id 去换。
 *
 * ★ 2026-12-05 用真令牌把两种口径都试过（生产印尼店，user=1520943469）：
 *   partner=2042665 + shop_id → 「Partner and shop has no linked.」（403）
 *   partner=2042665 + user_id → 「shop_id or merchant_id or supplier_id
 *     or user_id is required」（200）—— 说明 user_id 那一路是对的，
 *     只是这个接口一次只准传一个编号。
 * ★ 而令牌到期是每 4 小时一次 ——
 *   也就是说，在换对之前，视频与直播**每 4 小时就会彻底停摆**。
 */

const assert = require('assert');
const test = require('node:test');

const { ShopeeTokenManager } = require('../src/token-manager');

function fakeRepository(token) {
  return {
    async load() { return token; },
    async save() {},
    async markRefreshError() {},
  };
}

function expiredToken() {
  return {
    accessToken: 'old-access-token',
    refreshToken: 'the-refresh-token',
    expiresAt: new Date(Date.now() - 60_000),
  };
}

function managerCapturing(role, bodies) {
  return new ShopeeTokenManager({
    tokenRepository: fakeRepository(expiredToken()),
    credentialLoader: () => ({ role, partnerId: '2042665', partnerKey: 'k' }),
    now: () => new Date(),
    fetchImpl: async (url, options) => {
      bodies.push(JSON.parse(options.body));
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            access_token: 'fresh-access-token',
            refresh_token: 'fresh-refresh-token',
            expire_in: 14400,
          });
        },
      };
    },
  });
}

for (const role of ['VIDEO', 'ONLINE']) {
  test(`${role} refreshes with user_id, not shop_id`, async () => {
    const bodies = [];
    const manager = managerCapturing(role, bodies);
    const token = await manager.getAccessToken({ appRole: role, shopId: 1520943469 });
    assert.strictEqual(token, 'fresh-access-token');
    assert.strictEqual(bodies.length, 1);
    const body = bodies[0];
    assert.strictEqual(body.user_id, 1520943469, 'the token belongs to the person');
    assert.ok(!('shop_id' in body), 'and the shop id must not be sent with it');
    assert.strictEqual(body.refresh_token, 'the-refresh-token');
  });
}

test('a shop application still refreshes with shop_id', async () => {
  const bodies = [];
  const manager = managerCapturing('ERP', bodies);
  await manager.getAccessToken({ appRole: 'ERP', shopId: 1520133690 });
  assert.strictEqual(bodies[0].shop_id, 1520133690);
  assert.ok(!('user_id' in bodies[0]));
});

test('the brand portal refreshes with principal_id', async () => {
  const bodies = [];
  const manager = managerCapturing('BRAND_PORTAL', bodies);
  await manager.getAccessToken({ appRole: 'BRAND_PORTAL', shopId: 9912345 });
  assert.strictEqual(bodies[0].principal_id, 9912345);
  assert.ok(!('shop_id' in bodies[0]) && !('user_id' in bodies[0]));
});
