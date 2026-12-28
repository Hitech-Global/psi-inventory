'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { ShopeeClient, signShopRequest, signPrincipalRequest } = require('../src/shopee-client');

const sign = signShopRequest({
  partnerId: '123',
  partnerKey: 'secret',
  path: '/api/v2/product/get_item_list',
  timestamp: 100,
  accessToken: 'token',
  shopId: 456,
});
const expected = crypto.createHmac('sha256', 'secret')
  .update('123/api/v2/product/get_item_list100token456')
  .digest('hex');
assert.strictEqual(sign, expected);

const principalSign = signPrincipalRequest({
  partnerId: '123', partnerKey: 'secret', path: '/api/v2/principal/get_shop_sales_performance_detail',
  timestamp: 100, accessToken: 'token', principalId: 789,
});
const expectedPrincipal = crypto.createHmac('sha256', 'secret')
  .update('123/api/v2/principal/get_shop_sales_performance_detail100token789').digest('hex');
assert.strictEqual(principalSign, expectedPrincipal);

let capturedUrl = '';
const client = new ShopeeClient({
  partnerId: '123',
  partnerKey: 'secret',
  fetchImpl: async url => {
    capturedUrl = String(url);
    return { ok: true, status: 200, text: async () => '{"response":{"ok":true}}' };
  },
});

(async () => {
  await client.shopRequest({
    path: '/api/v2/product/get_item_list',
    shopId: 456,
    accessToken: 'token',
    query: { item_status: ['NORMAL', 'BANNED'], page_size: 100 },
  });
  const parsed = new URL(capturedUrl);
  assert.deepStrictEqual(parsed.searchParams.getAll('item_status'), ['NORMAL', 'BANNED']);
  assert.strictEqual(parsed.searchParams.get('page_size'), '100');
  await client.principalRequest({
    path: '/api/v2/principal/get_shop_sales_performance_detail', principalId: 789, accessToken: 'token', method: 'POST', body: { ok: true },
  });
  const principalUrl = new URL(capturedUrl);
  assert.strictEqual(principalUrl.searchParams.get('principal_id'), '789');
  assert.strictEqual(principalUrl.searchParams.get('shop_id'), null);

  // ★ 用户级请求（视频、直播）——
  //   这条路以前从来没被测过，
  //   而它自己把参数键名写错了（params 而不是 query），
  //   于是每次都在真正发出去之前就炸：
  //   "Cannot read properties of undefined (reading 'toString')"。
  //   ★ 令牌授权成功也没用 —— 请求从来没离开过这个进程。
  await client.userRequest({
    path: '/api/v2/video/get_video_list',
    userId: 789,
    accessToken: 'token',
    query: { list_type: 2, page_no: 1 },
  });
  const userUrl = new URL(capturedUrl);
  assert.strictEqual(userUrl.searchParams.get('user_id'), '789');
  assert.strictEqual(userUrl.searchParams.get('shop_id'), null);
  assert.strictEqual(userUrl.searchParams.get('list_type'), '2');
  assert.strictEqual(userUrl.searchParams.get('access_token'), 'token');

  const rateLimited = new ShopeeClient({
    partnerId: '123', partnerKey: 'secret',
    // 注入空等待：本用例只验证限流错误分类，真实退避耗时由 test/rate-limit-retry.test.cjs 覆盖。
    retryOptions: { sleep: async () => {} },
    fetchImpl: async () => ({
      ok: false, status: 429, text: async () => '{"error":"ads_rate_limit_shop_api"}',
      headers: { get: name => name === 'retry-after' ? '12' : null },
    }),
  });
  await assert.rejects(
    () => rateLimited.shopRequest({ path: '/api/v2/ads/get_gms_item_performance', shopId: 456, accessToken: 'token' }),
    error => error.kind === 'RATE_LIMIT' && error.code === 'ads_rate_limit_shop_api' && error.retryAfterSeconds === 12,
  );

  // ★ Shopee 广告总接口限流（线上 GMS_WINDOW 实际返回的错误码）：
  //   必须与店铺级限流一样归入 RATE_LIMIT，否则退避重试不会触发。
  const totalRateLimited = new ShopeeClient({
    partnerId: '123', partnerKey: 'secret',
    retryOptions: { sleep: async () => {} },
    fetchImpl: async () => ({
      ok: false, status: 429, text: async () => '{"error":"ads_rate_limit_total_api"}',
      headers: { get: () => null },
    }),
  });
  await assert.rejects(
    () => totalRateLimited.shopRequest({ path: '/api/v2/ads/get_gms_item_performance', shopId: 456, accessToken: 'token' }),
    error => error.kind === 'RATE_LIMIT' && error.code === 'ads_rate_limit_total_api',
  );
  console.log('shopee client tests: ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
