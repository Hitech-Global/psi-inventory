'use strict';

/**
 * 「缺了数」的时候，读者要能找到路。
 *
 * ★ 授权分两层 ——
 *   应用类别决定这个应用能碰哪一类数据；
 *   接口权限决定具体能调哪几个端点。
 *   类别对了而接口没勾，平台答 error_api_permission，
 *   意思是「端点在，你这个应用没勾它」——
 *   这跟「这个类别压根拿不到」是两回事，要做的事也不同。
 *
 * ★ 所以页面上要说得出：
 *   缺的是接口权限 → 去后台勾哪一个
 *   平台上没这个端点 → 勾了也没有，只能导出导入
 *
 * ★ 而「怎么去后台勾」这件事要写出来 ——
 *   不然读者知道该勾，却不知道在哪勾。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const backend = require('../src/backend-applications');
const router = read('src/http-router.js');
const app = read('web/app.js');
const index = read('web/index.html');
const shopeeGuide = read('web/platform-connections-ui-v1.js');
const capabilityAuth = read('web/capability-auth-ui-v1.js');
const styles = read('web/styles.css');

// ── 每个能力项都要说得出它要哪个端点 ──
const { CAPABILITY_ENDPOINTS } = backend;
assert(CAPABILITY_ENDPOINTS, 'the endpoints must be on file');
assert(
  Object.keys(CAPABILITY_ENDPOINTS).length > 0,
  'there must be endpoints to look up',
);

// ── 平台上的两难要分清楚 ──
// 「平台上没有这个端点」与「要勾接口权限」是两件事。
const shopTraffic = CAPABILITY_ENDPOINTS['shop-traffic'];
assert(shopTraffic, 'the shop traffic must be on file');
assert(shopTraffic.unavailable === true,
  'the shop traffic must say the platform has no endpoint for it — that is a fact we checked');

// ★ 这一项后来用真令牌试过了（2026-12-03）——
//   它给的是 Buybox 商品数据，不是访客；
//   而两个应用类别都取不到（适用范围是 BR，我们的店在 ID 与 MY）。
//   所以它跟访客那一项一样：没有能取它的接口。
const productTraffic = CAPABILITY_ENDPOINTS['product-traffic'];
assert(productTraffic, 'the product traffic must be on file');
assert(productTraffic.unavailable,
  'the product traffic gives Buybox figures, not visitors, and it is not reachable either');
assert(productTraffic.permissionPool,
  'the permission pool is still on file — it names what the endpoint is called');

// ── 接口与后端返回的清单要对得上 ──
// 清单上写的接口路径与这里记的必须是同一个，
// 不然读者照着勾完了，程序调的却是另一个。
const { ENDPOINTS } = require('../src/catalog');
// 能力项的名字与接口在目录里的名字不是一回事，
// 这里把两边接上 —— 接错了，读者勾的权限就白勾。
const ENDPOINT_KEYS = {
  'shop-traffic': 'marketingOverview',
  'product-traffic': 'marketingHotListing',
  'account-health': 'accountHealth',
  returns: 'returns',
  // ★ 优惠券 / 折扣活动（ERP 类）—— 清单上早已登记，这里漏了映射，
  //   于是一直报「vouchers must be connected to the endpoint」。
  vouchers: 'vouchers',
  discounts: 'discounts',
  penalty: 'penaltyPointHistory',
  punishment: 'punishmentHistory',
  'listings-with-issues': 'listingsWithIssues',
  'late-orders': 'lateOrders',
  'metric-source': 'metricSourceDetail',
  // ★ 直播：平台上没有「列出直播会话」的端点 ——
  //   2026-12-05 用真令牌把 5 个候选路径都问过，全是 error_not_found。
  //   这一项被标成「平台上没有这个端点」，而它指向的正是那个不存在的路径。
  'livestream-performance': 'liveSessionList',
  // ★ 联盟营销（AMS）——
  //   2026-12-03 接通的那一组，真令牌验过五个端点都返回真实数据。
  'affiliate-performance': 'amsShopPerformance',
  // ★ 广告、视频、订单分析 ——
  //   这三项以前**只在角色清单里登记了名字**，
  //   CAPABILITY_ENDPOINTS 里没有定义 ——
  //   而判定逻辑 `!(CAPABILITY_ENDPOINTS[key] || {}).unavailable`
  //   对 null 也判「可用」，
  //   **侥幸**判对了，而任何针对这三项的检查都失效。
  'ads-performance': 'adsGmsCampaignPerformance',
  'video-performance': 'videoOverviewPerformance',
  'order-performance': 'orderAnalysis',
  // ★ 品牌主体：访客、浏览、点击、转化率与直播总览都来自它 ——
  //   官方公告写明 Indonesia 在支持站点内。
  'brand-performance': 'shopSalesPerformance',
  // ★ 商品管理（2026-12-16 接入）——
  //   商品列表、刊登状态、类目、SKU 价格与库存。
  'product-management': 'productListing',
};
for (const [key, info] of Object.entries(CAPABILITY_ENDPOINTS)) {
  const endpointKey = ENDPOINT_KEYS[key];
  assert(endpointKey, `${key} must be connected to the endpoint it uses`);
  const endpoint = ENDPOINTS[endpointKey];
  assert(endpoint, `${key} must point at an endpoint we know (${endpointKey})`);
  assert.equal(endpoint.path, info.path, `${key} must point at the same path`);
}

// ── 后端要把这些带给前端 ──
assert(
  router.includes('endpointForCapability(capability.key)'),
  'the endpoint must say what each capability needs',
);
assert(
  router.includes('capability.endpointInfo = endpointForCapability(capability.key)'),
  'each capability must carry that information to the page',
);

// ── 页面要把两种情况分开说 ──
assert(
  app.includes('平台上没有这个端点'),
  'the page must say when the platform has no endpoint at all',
);
assert(
  app.includes('要勾接口权限'),
  'the page must say when a permission has to be ticked',
);
assert(
  app.includes('info.permissionPool.toLowerCase()'),
  'the page must name the permission to look for',
);

// ── 操作步骤要写出来 ──
// 知道该勾却不知道在哪勾，等于没说。
assert(
  (index + shopeeGuide + capabilityAuth).includes('API Permissions'),
  'the page must name the place to tick the permissions',
);
assert(
  (index + shopeeGuide + capabilityAuth).includes('App Management'),
  'the page must say where the application list is',
);
assert(
  (index + shopeeGuide + capabilityAuth).includes('2041936'),
  'the page must give the partner id — the names in the console and here do not match',
);
assert(
  (index + shopeeGuide + capabilityAuth).includes('https://open.shopee.com/app-management'),
  'the page must link to the console',
);
assert(
  (index + shopeeGuide + capabilityAuth).includes('how-to-list'),
  'the steps must be there to be styled and read',
);
assert(
  styles.includes('.how-to-list'),
  'the steps must be styled to be read',
);

// ── 表头要跟着列走 ──
assert(
  capabilityAuth.includes('<th scope="col">缺了怎么办</th>'),
  'the heading must name the new column',
);

console.log('Missing figures — where to go and what to tick: ok');
