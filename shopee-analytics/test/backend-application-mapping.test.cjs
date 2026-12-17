'use strict';

/**
 * 后台的应用名与系统的角色名，必须对得上。
 *
 * ★ 这里记着一件错得很深的事 ——
 *   系统的角色是按「我们想用它做什么」起的名，
 *   后台的应用是按「Shopee 把它归在哪一类」起的名，
 *   两边对不上，于是一路错下去：
 *
 *     系统的 MARKETING       → 2045585 → 后台 Affiliate Marketing（联盟类）
 *     系统的 STORE_OPS_BRAIN → 2041936 → 后台 Marketing（营销类）
 *
 *   真正能拿店铺流量（Business Insights）的是 2041936，
 *   而它被叫做「运营大脑」；
 *   被叫做「营销与流量」的 2045585 是联盟应用，
 *   按官方能力表它**拿不到**店铺自然流量。
 *
 *   于是：授权做了、令牌在了、同步也在跑，
 *   而每一次调用都被平台答「找不到」——
 *   而报错只说找不到，看不出是选错了应用。
 *
 * ★ 这张表照 Shopee 后台 App List 抄，页面上显示的名字也照它写 ——
 *   读者要能在自己的后台里对上号。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const backend = require('../src/backend-applications');
const { ENDPOINTS } = require('../src/catalog');

const app = read('web/app.js');
const connections = read('web/platform-connections-ui-v1.js');
const router = read('src/http-router.js');

// ── 后台 App List 上的原样记录 ──
const EXPECTED_BACKEND = {
  ERP: ['Shopee ERP', 'ERP System', '2045604'],
  BRAND_PORTAL: ['Shopee Brand Portal', 'Brand Portal Service', '2045597'],
  AFFILIATE: ['Affiliate Marketing', 'Affiliate Marketing Solution Management', '2045585'],
  ADS: ['Shopee Ads', 'Ads Service', '2045578'],
  VIDEO: ['Video', 'Shopee Video Management', '2042665'],
  ONLINE: ['Livestream', 'Livestream Management', '2042602'],
  MARKETING: ['Marketing', 'Marketing', '2041936'],
  ORDER_ANALYSIS: ['Order Analysis', 'Order Management', '2041187'],
};

for (const [key, [name, category, partnerId]] of Object.entries(EXPECTED_BACKEND)) {
  const entry = backend.BACKEND_APPLICATIONS[key];
  assert(entry, `the backend application ${key} must be on file`);
  assert.equal(entry.backendName, name, `${key} must be named the way the backend names it`);
  assert.equal(entry.appCategory, category, `${key} must be in the category the backend says`);
  assert.equal(entry.livePartnerId, partnerId, `${key} must carry the backend's live partner id`);
}

// ── 系统角色 → 后台应用的对应 ──
assert.equal(
  backend.ROLE_TO_BACKEND.MARKETING, 'AFFILIATE',
  'the system role MARKETING uses 2045585, which is the backend Affiliate Marketing',
);
assert.equal(
  backend.ROLE_TO_BACKEND.STORE_OPS_BRAIN, 'MARKETING',
  'the system role STORE_OPS_BRAIN uses 2041936, which is the backend Marketing',
);

// ── 店铺流量归能拿它的那个应用 ──
assert.equal(
  ENDPOINTS.marketingOverview.app, 'STORE_OPS_BRAIN',
  'the shop traffic must be read with the backend Marketing application',
);
assert.equal(
  ENDPOINTS.marketingHotListing.app, 'STORE_OPS_BRAIN',
  'the product traffic must be read with the same application',
);
// ★ 而联盟应用（系统的 MARKETING）不得挂着流量那一项 ——
//   官方能力表：Affiliate 类拿不到店铺 BI 自然流量。
assert.equal(
  ENDPOINTS.amsShopPerformance.app, 'MARKETING',
  'the affiliate figures belong to the affiliate application',
);
assert(
  !(backend.ROLE_CAPABILITIES.MARKETING || []).includes('shop-traffic'),
  'the affiliate application must not claim the shop traffic',
);
assert(
  (backend.ROLE_CAPABILITIES.STORE_OPS_BRAIN || []).includes('shop-traffic'),
  'the marketing application must carry the shop traffic',
);

// ── 页面上显示的名字要照后台写 ──
assert(
  connections.includes("role: 'STORE_OPS_BRAIN', backend: 'MARKETING', name: 'Marketing'"),
  'the connections panel must call the marketing application what the backend calls it',
);
assert(
  connections.includes("role: 'MARKETING', backend: 'AFFILIATE', name: 'Affiliate Marketing'"),
  'the connections panel must call the affiliate application what the backend calls it',
);
// ★ 注释里可以提它（说明为什么改），
//   代码里不行 ——
//   那才是会被显示出来的东西。
const connectionsCode = connections
  .split('\n')
  .filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line))
  .join('\n');
assert(
  !connectionsCode.includes('运营大脑'),
  'the old name must go — there is no such application in the backend',
);
assert(
  app.includes("STORE_OPS_BRAIN: 'Marketing'"),
  'the page must use the backend name for that application',
);
assert(
  app.includes("MARKETING: 'Affiliate Marketing'"),
  'the page must use the backend name for the affiliate application',
);

// ── 授权状态也要按正确的角色查 ──
//   shop.marketingAuthorized 查的是 Affiliate 的令牌，
//   拿它当流量的令牌，「有授权」就是假的。
assert(
  app.includes('shop.storeOpsBrainAuthorized'),
  'the page must read the authorization of the application that provides the traffic',
);
const queryRepository = read('src/query-repository.js');
const profileRepository = read('src/shop-profile-repository.js');
for (const [name, source] of [['query repository', queryRepository], ['profile repository', profileRepository]]) {
  assert(
    source.includes('store_ops_brain_authorized'),
    `the ${name} must report the marketing application's authorization separately`,
  );
  assert(
    source.includes('storeOpsBrainAuthorized'),
    `the ${name} must expose it under a name of its own`,
  );
}

console.log('Backend application mapping contract: ok');
