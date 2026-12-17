'use strict';

/**
 * 健康页上摆着两种来源的数，要说清楚是哪两种。
 *
 * ★ 那八个度量是 ERP 接口同步来的，
 *   商品流量明细是卖家中心导出来的，
 *   而两者在漏斗页的同一个抽屉里并排出现 ——
 *   读者看到「转化率」会以为是实时的，
 *   而导出来的数只到导入那天为止。
 *
 * ★ 而商品流量明细那个接口上还留着一样东西：
 *   它查的是 MARKETING 角色的令牌，
 *   那是后台的 Affiliate 应用，拿不到店铺流量；
 *   能拿的是后台的 Marketing，系统里叫 STORE_OPS_BRAIN。
 *   ★ 它还引着一个已经删掉的名字 ——
 *   一引用就整个接口 500。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const router = read('src/http-router.js');
const healthUi = read('web/shop-health-ui-v1.js');
const funnelUi = read('web/funnel-ui-v1.js');
const styles = read('web/styles.css');

// ── 删掉的名字不能再被引用 ──
// 它一旦出现在运行路径上，那个接口就整个 500。
assert(
  !/APPLICATION_CATEGORIES/.test(router),
  'a name that was removed must not be referenced — it throws at runtime and the page goes blank',
);
assert(
  router.includes("appCategoryForRole('STORE_OPS_BRAIN')"),
  'the category shown must be the one of the application that can provide it',
);

// ── 查的是能取流量的那个应用的令牌 ──
assert(
  !/state\(\{ appRole: 'MARKETING', shopId: id \}\)/.test(router),
  'the affiliate application cannot provide the shop traffic — it must not be the one asked',
);
assert(
  router.includes("state({ appRole: 'STORE_OPS_BRAIN', shopId: id })"),
  'the application that can provide it must be the one asked',
);

// ── 两组数要分得开 ──
const repository = read('src/shop-health-repository.js');
assert(
  repository.includes('importFacts'),
  'the repository must be able to say when the rows were written',
);
assert(
  repository.includes('shopee_shop_health_daily') && repository.includes('shopee_product_traffic_daily'),
  'it must be able to answer for both tables',
);
// ★ 表名要拼进 SQL，所以只能认写好的那几张。
assert(
  repository.includes("allowed.has(table)"),
  'a table name from outside must not go into the statement',
);

assert(
  router.includes('measures: {') && router.includes('productTraffic: {'),
  'the endpoint must say what each group of figures came from',
);
assert(
  router.includes('const productImported = productFacts ? biIsImported(productFacts) : false;'),
  'the product figures must be judged on their own traces',
);

// ── 页面要说出来 ──
assert(
  healthUi.includes('function sourceTag'),
  'the health page must be able to say it',
);
assert(
  healthUi.includes('数从哪来'),
  'the health table must have a column for it',
);
assert(
  healthUi.includes('health-source-note'),
  'the health page must say which group came from where',
);
assert(
  funnelUi.includes('payload.source'),
  'the product detail must carry its source',
);
assert(
  funnelUi.includes('数据到'),
  'it must say how far the exported figures reach',
);

// ── 样式在，标签才看得见 ──
assert(styles.includes('.health-source-note'), 'the note must be styled');
assert(styles.includes('.health-source-cell'), 'the column must be styled');
assert(styles.includes('.funnel-source-inline'), 'the inline tag must be styled');

console.log('The health page says which figures are exported and which are not: ok');
