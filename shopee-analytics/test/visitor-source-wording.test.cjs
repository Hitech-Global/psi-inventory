'use strict';

/**
 * 访客与销售额的来源，必须说实话。
 *
 * ★ 访客、点击、转化率与销售额**平台取不到** ——
 *   那个端点平台上压根不存在（答 error_not_found，
 *   「没有这个接口」，不是「没权限」）。
 *   它们只能从卖家中心导出的店铺数据报表里带进来。
 *
 * ★ 所以页面上**不能**说它们来自后台的 Marketing 应用 ——
 *   照着这句话去授权，授权了也拿不到数，
 *   而这正是「授权了还是调不通」那种坑的来源。
 *
 * ★ 而且判定来源**不能靠文案** ——
 *   以前那里是拿正则去匹配文案的（/Business Insights|营业额报表/），
 *   改一次文案，判定就失灵了，
 *   页面会把导入的数说成接口同步来的。
 *   ★ 那是把话说在哪当成了判断依据。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const funnel = read('src/shop-funnel.js');
const router = read('src/http-router.js');
const metrics = read('src/metric-sources.js');
const query = read('src/query-repository.js');
const importer = read('src/shop-traffic-import.js');
const bi = read('src/shop-bi-repository.js');
const schema = read('schema.sql');

// ── 标注里不许说来自 Marketing 应用 ──
// ★ 只查代码，注释里可以提它（说明为什么改）。
const code = funnel.split('\n').filter(line => !/^\s*(\/\/|\*)/.test(line)).join('\n');
assert(
  !code.includes('来自后台的 Marketing 应用'),
  'the wording must not say the figures come from the Marketing application',
);

// ── 访客与销售额要标成导入的 ──
assert(
  code.includes('visitor:') && /店铺访客数据（卖家中心的 Business Insights/.test(code),
  'the visitors must be marked as coming from the seller centre export',
);
assert(
  /gmv: '销售额（卖家中心的 Business Insights/.test(code),
  'and so must the sales',
);

// ── 取数方式就是 import ──
assert(/visitor: 'import'/.test(funnel), 'the visitors are imported, not fetched');
assert(/gmv: 'import'/.test(funnel), 'and so are the sales');

// ── 行动说明不能让人去授权一个拿不到数的应用 ──
assert(
  !/授权后台那个叫 Marketing 的应用[^\n]*带出访客/.test(code),
  'it must not send the reader to authorise an application that cannot fetch it',
);
assert(
  /平台没有取店铺访客的接口/.test(code),
  'it must say plainly that the platform has no such endpoint',
);

// ── 判定来源不能靠文案 ──
// ★ 注释里可以提那个正则（说明为什么删掉它），
//   代码里不行 ——
//   那才是会失灵的地方。
const routerCode = router.split('\n').filter(line => !/^\s*(\/\/|\*)/.test(line)).join('\n');
assert(
  !/Business Insights\|营业额报表/.test(routerCode),
  'the source must not be decided by matching the wording',
);
assert(
  router.includes('dataSource') && router.includes('SELLER_CENTRE_EXPORT'),
  'it must be decided by the source recorded with the figures',
);

// ── 表里得记着来源 ──
assert(
  schema.includes('data_source TEXT NOT NULL DEFAULT') && schema.includes('shopee_shop_bi_daily'),
  'the table must say where each row came from',
);
assert(
  schema.includes("SET data_source = 'SELLER_CENTRE_EXPORT'"),
  'and the rows that are already there must be marked',
);
assert(
  importer.includes("'SELLER_CENTRE_EXPORT'"),
  'an imported row says so',
);
assert(
  bi.includes("'PLATFORM_API'"),
  'and a row the platform fetched says so',
);

// ── 有来源就别再猜 ──
assert(
  metrics.includes('exportedRows') && metrics.includes('apiRows'),
  'the facts must carry the source, so it need not be guessed from the writing',
);

console.log('The wording tells the truth about where the figures come from: ok');
