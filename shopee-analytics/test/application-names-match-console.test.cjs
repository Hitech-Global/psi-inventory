'use strict';

/**
 * 应用的名字必须跟后台 App List 一致。
 *
 * ★ 读者要能在自己的后台里对上号 ——
 *   名字对不上，他就去错的应用里改了，
 *   改完发现还是不对，才回头来问。
 *
 * ★ 2026-12-03 后台把那个「运营大脑」改成了 Marketing。
 *   系统里的名字照后台写。
 *
 * ★ 名字以前在三个地方各写一遍 ——
 *   改一处就漏一处。
 *   现在只有一处：后端 src/backend-applications.js，
 *   接口把它带出来，页面用它。
 *   这张表就是那个「一处」——
 *   它跟后台 App List 的截图一一对应，
 *   后台改了名，改这里，页面跟着变。
 *
 * ★ 截图上九个应用（2026-12-03 八个，2026-12-16 加上 Product Management）：
 *   Shopee ERP            1244829 / 2045604  ERP System
 *   Shopee Brand Portal   1244922 / 2045597  Brand Portal Service
 *   Affiliate Marketing  1244910 / 2045585  Affiliate Marketing Solution Management
 *   Shopee Ads            1244903 / 2045578  Ads Service
 *   Video                 1241916 / 2042665  Shopee Video Management
 *   Livestream            1241853 / 2042602  Livestream Management
 *   Marketing              1241171 / 2041936  Marketing
 *   Order Analysis         1240406 / 2041187  Order Management
 *   Product Management     1258023 / 2058445  Product Management
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const backend = require('../src/backend-applications');
const router = read('src/http-router.js');
const app = read('web/app.js');
const connections = read('web/platform-connections-ui-v1.js');

// ★ 后台 App List 的原样 —— 照截图抄下来的。
const BACKEND_APP_LIST = [
  { backend: 'ERP', name: 'Shopee ERP', category: 'ERP System', live: '2045604', test: '1244929' },
  { backend: 'BRAND_PORTAL', name: 'Shopee Brand Portal', category: 'Brand Portal Service', live: '2045597', test: '1244922' },
  { backend: 'AFFILIATE', name: 'Affiliate Marketing', category: 'Affiliate Marketing Solution Management', live: '2045585', test: '1244910' },
  { backend: 'ADS', name: 'Shopee Ads', category: 'Ads Service', live: '2045578', test: '1244903' },
  { backend: 'VIDEO', name: 'Video', category: 'Shopee Video Management', live: '2042665', test: '1241916' },
  { backend: 'ONLINE', name: 'Livestream', category: 'Livestream Management', live: '2042602', test: '1241853' },
  { backend: 'MARKETING', name: 'Marketing', category: 'Marketing', live: '2041936', test: '1241171' },
  { backend: 'ORDER_ANALYSIS', name: 'Order Analysis', category: 'Order Management', live: '2041187', test: '1240406' },
  // ★ 2026-12-16：后台 App List 上多了 Product Management（商品管理）——
  //   它是「商品刊登」那一类，系统从这一天起接入它。
  { backend: 'PRODUCT', name: 'Product Management', category: 'Product Management', live: '2058445', test: '1258023' },
];

// ── 名字只有一处，而那一处跟后台一致 ──
for (const expected of BACKEND_APP_LIST) {
  const actual = backend.BACKEND_APPLICATIONS[expected.backend];
  assert(actual, `${expected.backend} must be on file`);
  assert.equal(actual.backendName, expected.name,
    `${expected.backend} is called "${expected.name}" in the console`);
  assert.equal(actual.appCategory, expected.category,
    `${expected.backend} is in the "${expected.category}" category`);
  assert.equal(actual.livePartnerId, expected.live,
    `${expected.backend} has live partner id ${expected.live}`);
  assert.equal(actual.testPartnerId, expected.test,
    `${expected.backend} has test partner id ${expected.test}`);
}

// ── 一个都不能少，也不能多 ──
assert.equal(
  Object.keys(backend.BACKEND_APPLICATIONS).length,
  BACKEND_APP_LIST.length,
  'the console has nine applications — there must be nine here',
);

// ── 系统角色到后台应用的对应没变 ──
// ★ 这两个最容易搞反：
//   系统的 MARKETING 用的是后台的 Affiliate Marketing（2045585，联盟类）；
//   STORE_OPS_BRAIN 用的才是后台的 Marketing（2041936，营销类）。
assert.equal(backend.ROLE_TO_BACKEND.MARKETING, 'AFFILIATE',
  'the system role MARKETING is the console Affiliate Marketing');
assert.equal(backend.ROLE_TO_BACKEND.STORE_OPS_BRAIN, 'MARKETING',
  'the system role STORE_OPS_BRAIN is the console Marketing');

// ── 接口把名字带出来 ──
assert(
  router.includes('applicationNames:') && router.includes('applicationCategories:'),
  'the endpoint must hand the names on',
);
assert(
  router.includes('application.backendName'),
  'and take them from the one place they are written',
);

// ── 页面用它，不再自己写一遍 ──
assert(
  app.includes('function applyApplicationNames('),
  'the page must take the names from the endpoint',
);
assert(
  connections.includes('function applicationName('),
  'the connections panel must take the names from the endpoint',
);
// ★ 那份没被用过的清单要删掉 ——
//   它里面的 ORDER_ANALYSIS 还写着「订单分析」，
//   那是后台改名前的旧称。
assert(
  !/const SHOPEE_APPS = \[/.test(connections),
  'the unused list must be gone — it carried an old name',
);
// ★ 注释里可以提它（说明为什么删），
//   代码里不行 ——
//   那才是会被显示出来的东西。
const codeWithoutComments = connections
  .split('\n')
  .filter(line => !line.trim().startsWith('//'))
  .join('\n');
assert(
  !codeWithoutComments.includes('订单分析'),
  'the old name must not be in the code — only in the note about removing it',
);

console.log('The application names are the ones the console shows: ok');
