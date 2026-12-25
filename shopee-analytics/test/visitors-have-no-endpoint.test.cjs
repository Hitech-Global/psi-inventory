'use strict';

/**
 * 访客数据取不到 —— 这件事已经用真令牌试过了，别再让人去勾权限。
 *
 * ★ 2026-12-03 实测（用 2041936 与 2045604 的真令牌）：
 *   Marketing 类（后台的 Marketing，2041936）：
 *     get_marketing_hot_listing → "This app type has no permission to this API."
 *     get_marketing_overview   → error_not_found（路径不存在）
 *   ERP System 类（2045604）：
 *     get_marketing_hot_listing → 404（适用范围是 BR，我们的店在 ID 与 MY）
 *     get_marketing_overview   → error_not_found
 *   ★ 官方公告写明 hot_listing 的适用范围是 BR（巴西）。
 *
 * ★ 所以访客数据**没有任何能取它的接口** ——
 *   哪个应用类别都不行，勾权限也没用。
 *   它只能从卖家中心导出后导入。
 *
 * ★ 而页面上原来写着「需要在后台给这个应用勾上 business_insights 接口权限」，
 *   那会让人去勾一个勾了也没用的权限。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const backend = require('../src/backend-applications');
const catalog = require('../src/catalog');
const index = read('web/index.html');
const shopeeGuide = read('web/platform-connections-ui-v1.js');
const capabilityAuth = read('web/capability-auth-ui-v1.js');
const packages = read('src/capability-packages.js');
const catalogSource = read('src/catalog.js');

// ── 访客那一项要说清楚：不是勾权限能解决的 ──
const shopTraffic = backend.CAPABILITY_ENDPOINTS['shop-traffic'];
assert(shopTraffic, 'the shop traffic must be on file');
assert(shopTraffic.unavailable === true,
  'the shop traffic has no endpoint — it must say so');
assert(
  /实测/.test(shopTraffic.testedWith || ''),
  'it must record that it was tried with real tokens, and when',
);
assert(
  /2041936/.test(shopTraffic.testedWith) && /2045604/.test(shopTraffic.testedWith),
  'both application categories must be on file — one of them is not enough',
);

// ── 商品流量那一项也一样 ──
const productTraffic = backend.CAPABILITY_ENDPOINTS['product-traffic'];
assert(productTraffic, 'the product traffic must be on file');
assert(
  productTraffic.unavailable === true,
  'it gives Buybox figures, not visitors — and it is not reachable either',
);
assert(
  /BR/.test(productTraffic.note || ''),
  'it must say where the endpoint applies — our shops are not there',
);

// ── 目录里也要记着 ──
assert(
  catalog.ENDPOINTS.marketingOverview.unavailable,
  'the overview endpoint does not exist',
);
assert(
  catalog.ENDPOINTS.marketingHotListing.unavailable,
  'the hot listing endpoint is not reachable for our shops either',
);
assert(
  /BR/.test(catalogSource) && /实测/.test(catalogSource),
  'the catalog must record what was tried',
);

// ── 页面上不能还叫人去勾权限 ──
assert(
  (index + shopeeGuide + capabilityAuth + packages).includes('访客数据目前没有任何能取它的接口'),
  'the page must say that no endpoint can give the visitors',
);
assert(
  (index + shopeeGuide + capabilityAuth + packages).includes('这不是勾权限能解决的'),
  'the page must say that ticking a permission will not do it',
);

console.log('The visitors cannot be fetched by any application — and it says so: ok');
