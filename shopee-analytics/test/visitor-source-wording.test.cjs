'use strict';

/**
 * 访客与销售额的来源，必须说实话。
 *
 * ★ 访客、点击、转化率**平台没有面向单店的接口** ——
 *   2026-12-05 用真令牌把 15 个候选路径都问过，
 *   全部 error_not_found（「没有这个接口」，不是「没权限」）。
 *
 * ★ 但它**不是只能手工导入** ——
 *   官方《Brand Portal Service OpenAPI Now Available》（2026-07-10）写明：
 *   支持站点里**有 Indonesia (ID)**，
 *   `v2.principal.get_shop_sales_performance_detail`
 *   「Get shop-level sales performance data for one or more shops」，
 *   返回字段里有 unique_visitors / product_views / product_clicks /
 *   item_conversion_rate / order_conversion_rate ——
 *   正是漏斗里那几行「等待导入」。
 *   ★ 所以访客这一组的正确来路是**品牌主体**那条路，
 *     在接上 Brand Portal 之前才退回卖家中心导出。
 *
 * ★ 页面**不能**说它们来自后台的 Marketing 应用 ——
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

// ── 访客要标成品牌主体那条路（未接品牌应用时才是导入）──
assert(
  code.includes('visitor:') && /店铺访客数据（品牌主体的销售表现明细接口/.test(code),
  'the visitors must be marked as coming from the brand portal sales performance endpoint',
);
// ★ 销售额来自订单接口 —— 漏斗里 gmv 拿不到品牌 sales 时会退回订单金额。
assert(
  /gmv: '销售额（订单接口/.test(code),
  'and so must the sales',
);

// ── 取数方式：访客默认 import（没接品牌应用时），销售额是 api ──
assert(/visitor: 'import'/.test(funnel), 'the visitors are imported until the brand app is connected');
assert(/gmv: 'api'/.test(funnel), 'and the sales are fetched from the orders');

// ── 行动说明不能让人去授权一个拿不到数的应用 ──
assert(
  !/授权后台那个叫 Marketing 的应用[^\n]*带出访客/.test(code),
  'it must not send the reader to authorise an application that cannot fetch it',
);
assert(
  /平台没有面向单店的访客接口/.test(code),
  'it must say plainly that the platform has no such endpoint',
);
// ★ 但也要说清楚**真正**能拿到它的是哪一类应用 ——
//   官方公告写明 Indonesia 在支持站点内，
//   所以品牌主体这一类应用是能拿到的。
assert(
  /Brand Portal/.test(code) && /get_shop_sales_performance_detail/.test(code),
  'it must name the application and the endpoint that can actually fetch them',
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
