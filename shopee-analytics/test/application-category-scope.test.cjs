'use strict';

/**
 * 官方 App Category 能力边界不许抄漏。
 *
 * ★ 这条规则是被一次抄漏逼出来的 ——
 *   2026-12-06 拿到官方对照表（12 个类别），
 *   跟系统里那张手抄的限制表逐条核对，发现三处不对：
 *
 *   1) ORDER_ANALYSIS 的限制是**空数组** ——
 *      官方明写「❌ 不能获取：商品批量刊登、流量、广告、联盟数据」，
 *      而系统一个字都没写 → 读者以为它什么都能拿。
 *   2) 联盟类（系统里的 MARKETING，后台那个 Affiliate 类）
 *      漏了「普通订单大盘」。
 *   3) 官方的 12 个类别里，有 4 个
 *      （Product Management、Accounting And Finance、
 *        Consignment Service System、Seller Logistics）
 *      系统压根没登记 ——
 *      读者在后台看得见它们，页面上却查不到。
 *
 * ★ 病根是「官方边界」被抄成了**两处**：
 *   一处是 backend-applications.js 里那段长注释（散文），
 *   一处是 APPLICATION_LIMITS 那几个短句（数据）——
 *   两处各写各的，改一处就有一处对不上。
 *
 * ★ 所以现在：官方边界只有**一处** ——
 *   src/application-category-scope.js，
 *   APPLICATION_LIMITS 由它派生，不再手抄。
 *   这条测试守的就是这个「只有一处」。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const scope = require('../src/application-category-scope');
const backend = require('../src/backend-applications');

// ── 官方对照表要是齐全的 ────────────────────────────────────
//
// ★ 12 个类别，一个都不能少 ——
//   少一个，读者在后台看到它，页面上就查不到。
const OFFICIAL_CATEGORIES = [
  'ERP System',
  'Product Management',
  'Order Management',
  'Accounting And Finance',
  'Marketing',
  'Ads Service',
  'Consignment Service System',
  'Seller Logistics',
  'Livestream Management',
  'Affiliate Marketing Solution Management',
  'Shopee Video Management',
  'Brand Portal Service',
];

assert.deepStrictEqual(
  scope.APPLICATION_CATEGORY_ORDER.slice(),
  OFFICIAL_CATEGORIES,
  'the official category list must match the official comparison table exactly — ' +
  'a missing one means a reader cannot look up a category they can see in the console',
);

// ── 每个类别都要写清「能拿什么」与「不能拿什么」 ──────────────
for (const category of OFFICIAL_CATEGORIES) {
  const entry = scope.categoryScope(category);
  assert.ok(entry, `${category} must have an entry in the official scope table`);
  assert.ok(entry.officialDescription && entry.officialDescription.length > 10,
    `${category} must keep the official description — it is the console's own wording`);
  assert.ok(entry.purpose && entry.purpose.length > 2,
    `${category} must say what it is for`);
  assert.ok(Array.isArray(entry.canGet) && entry.canGet.length > 0,
    `${category} must say what it can get — otherwise the reader only knows the boundary, not the benefit`);
  assert.ok(Array.isArray(entry.cannotGet),
    `${category} must have a cannot-get list (it may be empty, but it must exist)`);
}

// ── 限制表必须由官方表派生，不是手抄 ──────────────────────────
//
// ★ 这是这次改动的核心 ——
//   以前 APPLICATION_LIMITS 是手抄的，抄漏了三处。
//   现在它由官方表算出来，所以「抄漏」这件事不再可能发生。
for (const role of Object.keys(backend.ROLE_TO_BACKEND)) {
  const backendKey = backend.ROLE_TO_BACKEND[role];
  const category = backend.BACKEND_APPLICATIONS[backendKey].appCategory;
  const official = scope.categoryScope(category);
  assert.ok(official,
    `the ${role} role maps to the ${category} category, which must be in the official scope table`);
  assert.deepStrictEqual(
    backend.APPLICATION_LIMITS[role],
    official.cannotGet,
    `the cannot-get list of ${role} must be exactly the official one for ${category} — ` +
    'if they differ, the limits were copied by hand instead of derived',
  );
}

// ── 那三处抄漏，要是被谁改回去，这里拦住 ──────────────────────
//
// ★ 具体到条目 —— 泛泛地说「不许手抄」拦不住人，
//   得把当初漏掉的那几条写死。
assert.ok(
  backend.APPLICATION_LIMITS.ORDER_ANALYSIS.includes('商品批量刊登'),
  'the order management application cannot do bulk listing — that was written down as an empty list',
);
assert.ok(
  backend.APPLICATION_LIMITS.ORDER_ANALYSIS.includes('联盟数据'),
  'nor can it get the affiliate figures',
);
assert.ok(
  backend.APPLICATION_LIMITS.MARKETING.includes('普通订单大盘'),
  'the affiliate application cannot get the ordinary order figures — that was missed entirely',
);
assert.ok(
  backend.APPLICATION_LIMITS.MARKETING.includes('店铺 BI 自然流量'),
  'nor the shop’s own natural traffic',
);

// ── 官方表里那两个容易写反的方向 ────────────────────────────
//
// ★ Business Insights 流量归 Marketing（营销类），
//   AMS 联盟归 Affiliate（联盟类）——
//   这两件事不能放在同一个应用里。
//
// ★ ERP（ERP System 类）**确实**拿不到 AMS 联盟 ——
//   官方对照表明写着，而这不是写反：
//   写反过的是**联盟类**自己 ——
//   它一度被写成「拿不到 AMS 联盟佣金达人数据」，
//   而 AMS 恰恰是它独有的能力。
assert.ok(
  !backend.APPLICATION_LIMITS.MARKETING.includes('AMS 联盟'),
  'the affiliate application must not be listed as lacking the affiliate figures — ' +
  'that direction was once written exactly backwards',
);
assert.ok(
  backend.APPLICATION_LIMITS.ERP.includes('AMS 联盟'),
  'the ERP application genuinely cannot get the affiliate figures — the official table says so',
);
assert.ok(
  backend.APPLICATION_LIMITS.STORE_OPS_BRAIN.includes('AMS 联盟佣金达人数据'),
  'the marketing application genuinely cannot get the affiliate figures',
);

// ── 未接入的类别也要能被认出来 ──────────────────────────────
//
// ★ 3 个类别我们后台没有对应应用 ——
//   读者在后台看得见它们，页面上也必须列出来，
//   并标明「本系统未接入」，而不是让读者以为系统漏了同步。
// ★ Product Management 不在其中了 ——
//   2026-12-16 起系统接入了后台那个 Product Management（Live 2058445），
//   商品列表、刊登状态、类目与 SKU 价格库存走它。
const NOT_INTEGRATED = [
  'Accounting And Finance',
  'Consignment Service System',
  'Seller Logistics',
];
for (const category of NOT_INTEGRATED) {
  assert.strictEqual(backend.applicationForCategory(category), null,
    `${category} has no application in our console — it must not be matched to one`);
}
for (const category of ['ERP System', 'Marketing', 'Ads Service', 'Brand Portal Service', 'Product Management']) {
  assert.ok(backend.applicationForCategory(category),
    `${category} does have an application in our console — it must be matched`);
}

// ── 页面要把这 12 个类别都发下去 ────────────────────────────
const router = read('src/http-router.js');
assert.ok(router.includes('applicationCategoryScopes'),
  'the official category scopes must reach the page');
assert.ok(router.includes('allCategoryScopes()'),
  'and all of them — not only the ones we have applications for');
assert.ok(router.includes('integrated: Boolean(application)'),
  'and the page must be told which ones we have not integrated');

const ui = read('web/app.js');
assert.ok(ui.includes('data.applicationCategoryScopes'),
  'the page must read the official category scopes');
assert.ok(ui.includes('这个类别能拿到'),
  'and must show what a category can get — not only what it cannot');
assert.ok(ui.includes('本系统未接入这个类别'),
  'the categories we have not integrated must say so plainly');

console.log('The official App Category boundaries are complete and derived, not copied: ok');
