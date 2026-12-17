'use strict';

/**
 * TikTok 配置就绪判定的纯函数测试。
 *
 * ★ 锁住的回归
 *   2026-12-10 之前，/tiktok/config 与 /tiktok/oauth/start 各自判断
 *   TIKTOK_REDIRECT_URL 变量在不在；而真正发起授权的
 *   resolveTikTokRedirectUrl() 在变量为空时会用 FEISHU_EXTERNAL_BASE_URL
 *   自动拼出回调地址。于是「配置页说没配齐、点授权却其实能成功」。
 *
 *   这两个地方现在共用本模块。测试重点是：
 *     1. 显式回调地址 / 推导回调地址 / 完全没有 / 配错格式，四种情况；
 *     2. config 的 ready 与 start 的 missing 永远一致；
 *     3. Shop 与 Marketing 两套凭据互不串用；
 *     4. 返回对象里绝不出现密钥的值。
 */

const assert = require('assert');
const {
  describeTikTokConfig,
  marketingRedirectStatus,
  shopConfigMissing,
  shopRedirectStatus,
} = require('../src/tiktok-config-readiness');

const BASE = 'https://analytics.hitechanalysis.top';
const SHOP_CALLBACK = '/api/shopee-analytics/tiktok/oauth/callback';
const MARKETING_CALLBACK = '/api/shopee-analytics/tiktok/marketing/oauth/callback';

const shopCredentials = {
  TIKTOK_APP_KEY: 'app-key-value',
  TIKTOK_APP_SECRET: 'app-secret-value',
  TIKTOK_SERVICE_ID: 'service-id-value',
};
const marketingCredentials = {
  TIKTOK_MARKETING_APP_ID: 'marketing-app-id',
  TIKTOK_MARKETING_APP_SECRET: 'marketing-app-secret',
};

// ---- Shop 回调地址的四种情况 -------------------------------------------------

// 1. 显式配了合法回调地址 → configured，标记为非推导。
const explicit = shopRedirectStatus({ ...shopCredentials, TIKTOK_REDIRECT_URL: `${BASE}${SHOP_CALLBACK}` });
assert.strictEqual(explicit.configured, true);
assert.strictEqual(explicit.derived, false);

// 2. 只有 FEISHU_EXTERNAL_BASE_URL → 仍能推导出回调地址，configured。
//    这是修掉的门槛不一致：以前这两处会误报「缺 TIKTOK_REDIRECT_URL」。
const derived = shopRedirectStatus({ ...shopCredentials, FEISHU_EXTERNAL_BASE_URL: `${BASE}/` });
assert.strictEqual(derived.configured, true);
assert.strictEqual(derived.derived, true);
assert.strictEqual(derived.source, 'FEISHU_EXTERNAL_BASE_URL');

// 3. 两者都没有 → 确实缺。
const absent = shopRedirectStatus({ ...shopCredentials });
assert.strictEqual(absent.configured, false);
assert.ok(absent.reason, '缺失时应给原因');

// 4. 显式配了但路径不对 → 解析失败，不能假装配好了。
const wrongPath = shopRedirectStatus({ ...shopCredentials, TIKTOK_REDIRECT_URL: `${BASE}/wrong/callback` });
assert.strictEqual(wrongPath.configured, false);

// ---- config 的 ready 与 start 的 missing 必须一致 --------------------------

for (const [name, env] of [
  ['显式回调', { ...shopCredentials, TIKTOK_REDIRECT_URL: `${BASE}${SHOP_CALLBACK}` }],
  ['推导回调', { ...shopCredentials, FEISHU_EXTERNAL_BASE_URL: BASE }],
  ['无回调', { ...shopCredentials }],
  ['少 app_secret', { TIKTOK_APP_KEY: 'k', TIKTOK_SERVICE_ID: 'svc', FEISHU_EXTERNAL_BASE_URL: BASE }],
  ['全空', {}],
]) {
  const described = describeTikTokConfig(env);
  const missing = shopConfigMissing(env);
  assert.deepStrictEqual(
    described.shop.missing,
    missing,
    `${name}: /config 的 missing 与 /oauth/start 的 missing 必须一致`,
  );
  assert.strictEqual(
    described.shop.ready,
    missing.length === 0,
    `${name}: ready 必须与 missing 为空等价`,
  );
}

// 关键点：只配 FEISHU_EXTERNAL_BASE_URL 时不再误报缺回调。
const derivedEnv = { ...shopCredentials, FEISHU_EXTERNAL_BASE_URL: BASE };
assert.strictEqual(describeTikTokConfig(derivedEnv).shop.ready, true);
assert.ok(!shopConfigMissing(derivedEnv).includes('TIKTOK_REDIRECT_URL'));

// 完全没配回调时，两者都报缺 TIKTOK_REDIRECT_URL。
const absentEnv = { ...shopCredentials };
assert.strictEqual(describeTikTokConfig(absentEnv).shop.ready, false);
assert.ok(shopConfigMissing(absentEnv).includes('TIKTOK_REDIRECT_URL'));

// ---- Marketing 回调地址 ----------------------------------------------------

const mExplicit = marketingRedirectStatus({
  ...marketingCredentials,
  TIKTOK_MARKETING_REDIRECT_URL: `${BASE}${MARKETING_CALLBACK}`,
});
assert.strictEqual(mExplicit.configured, true);
assert.strictEqual(mExplicit.derived, false);

const mDerived = marketingRedirectStatus({
  ...marketingCredentials,
  PUBLIC_BASE_URL: BASE,
});
assert.strictEqual(mDerived.configured, true);
assert.strictEqual(mDerived.derived, true);

const mDerivedBase = marketingRedirectStatus({
  ...marketingCredentials,
  TIKTOK_MARKETING_REDIRECT_BASE: BASE,
});
assert.strictEqual(mDerivedBase.configured, true);

const mAbsent = marketingRedirectStatus({ ...marketingCredentials });
assert.strictEqual(mAbsent.configured, false);

// ---- 两套凭据互不串用 -------------------------------------------------------

const onlyShop = describeTikTokConfig({ ...shopCredentials, TIKTOK_REDIRECT_URL: `${BASE}${SHOP_CALLBACK}` });
assert.strictEqual(onlyShop.shop.ready, true, '店铺凭据齐了 shop 应 ready');
assert.strictEqual(onlyShop.marketing.ready, false, '店铺凭据不能让 marketing 变 ready');

const onlyMarketing = describeTikTokConfig({
  ...marketingCredentials,
  TIKTOK_MARKETING_REDIRECT_URL: `${BASE}${MARKETING_CALLBACK}`,
});
assert.strictEqual(onlyMarketing.marketing.ready, true, '广告凭据齐了 marketing 应 ready');
assert.strictEqual(onlyMarketing.shop.ready, false, '广告凭据不能让 shop 变 ready');

// ---- 绝不回传密钥的值 -------------------------------------------------------

const full = describeTikTokConfig({
  ...shopCredentials,
  ...marketingCredentials,
  TIKTOK_REDIRECT_URL: `${BASE}${SHOP_CALLBACK}`,
  TIKTOK_MARKETING_REDIRECT_URL: `${BASE}${MARKETING_CALLBACK}`,
});
const serialized = JSON.stringify(full);
for (const secretValue of [
  shopCredentials.TIKTOK_APP_KEY,
  shopCredentials.TIKTOK_APP_SECRET,
  shopCredentials.TIKTOK_SERVICE_ID,
  marketingCredentials.TIKTOK_MARKETING_APP_ID,
  marketingCredentials.TIKTOK_MARKETING_APP_SECRET,
]) {
  assert.ok(
    !serialized.includes(secretValue),
    `响应里出现了凭据值 ${secretValue} —— 密钥不能进响应`,
  );
}
// items 里只有布尔型的 configured。
for (const group of [full.shop, full.marketing]) {
  for (const item of group.items) {
    assert.strictEqual(typeof item.configured, 'boolean', `${item.key} 的 configured 必须是布尔`);
  }
  assert.strictEqual(typeof group.ready, 'boolean');
  assert.ok(Array.isArray(group.missing));
}

console.log('tiktok config readiness tests: ok');
