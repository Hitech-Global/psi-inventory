'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const webDir = path.join(__dirname, '..', 'web');
const html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
const server = fs.readFileSync(path.join(__dirname, '..', 'src', 'standalone-server.js'), 'utf8');

const htmlIdList = Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1]);
const htmlIds = new Set(htmlIdList);
const duplicateIds = htmlIdList.filter((id, index) => htmlIdList.indexOf(id) !== index);
assert.deepStrictEqual(
  Array.from(new Set(duplicateIds)).sort(),
  [],
  `index.html contains duplicate DOM ids: ${Array.from(new Set(duplicateIds)).sort().join(', ')}`,
);
assert.strictEqual(htmlIdList.filter(id => id === 'view-ads').length, 1, 'Ads view must have exactly one #view-ads container');

const staticIdSelectors = new Set(
  Array.from(app.matchAll(/\$\('#([A-Za-z0-9_-]+)'\)/g), match => match[1]),
);

const missing = Array.from(staticIdSelectors).filter(id => !htmlIds.has(id)).sort();
assert.deepStrictEqual(
  missing,
  [],
  `app.js references DOM ids missing from index.html: ${missing.join(', ')}`,
);

const views = Array.from(html.matchAll(/data-view="([^"]+)"/g), match => match[1]);
for (const view of views) {
  assert(htmlIds.has(`view-${view}`), `missing view container #view-${view}`);
}

for (const required of [
  'countryFilter',
  'brandFilter',
  'shopSelect',
  'portfolioDiagnosisRows',
  'storeSummary',
  'storeBiStatus',
  'funnelHead',
  'funnelBody',
  'storeTrendRows',
  'storeSkuRows',
  'campaignRows',
  'adsGmsPanel',
  'adsManualPanel',
  'manualAdRows',
  'adsAutoPanel',
  'autoAdRows',
  'autoAdItems',
  'manualAdDetail',
  'autoAdDetail',
  'adsGroupImportPanel',
  'adGroupFile',
  'adGroupPreviewBtn',
  'adGroupImportBtn',
  'maturityBox',
  'actionGateList',
  'systemStatus',
  'historyCoverageGrid',
  'historyCoverageRange',
]) {
  assert(htmlIds.has(required), `missing required frontend id ${required}`);
}

const appLines = app.split('\n').map(line => line.trimStart());

assert(
  appLines.some(line => line.startsWith("$$('[data-business-country]').forEach")),
  'business group row binding is missing',
);

const singleSelectorForEach = appLines.filter(line =>
  /(?<!\$)\$\([^)]*\)\.forEach/.test(line)
);
assert.deepStrictEqual(
  singleSelectorForEach,
  [],
  `querySelector result cannot use forEach: ${singleSelectorForEach.join(' | ')}`,
);

assert(html.includes('Signal×Confidence'), 'diagnosis stepbar must expose Signal × Confidence');
assert(!html.includes('data-ads-type="gms"'), 'Product Card overview must not be a child tab');
assert(!html.includes('data-ads-type="gmvmax"'), 'GMV Max is an algorithm, not a Product Card child tab');
assert(html.includes('data-ads-type="manual"'), 'Ads view must expose manual Product Ads tab');
assert(html.includes('data-ads-type="auto"'), 'Ads view must expose auto Product Ads tab');
assert(html.includes('data-ads-type="groups"'), 'Ads view must expose native Ad Group import tab');
assert(html.includes('>广告组<'), 'Ads navigation must name the business object, not only its import action');
assert(html.includes('multiple'), 'Ad Group upload must accept multiple files');
assert(html.includes('批量导入'), 'Ad Group page must expose batch import entry');
assert(app.includes('/api/shopee-analytics/ad-groups/import?'), 'frontend must use the preview-first native Ad Group import API');
assert(app.includes('OVERLAPPING_DAY_RANGE'), 'batch workflow must block overlapping DAY and RANGE reports');
assert(app.includes('confirmAdGroupBatch'), 'batch workflow must retain serial confirm semantics');
assert(app.includes('target_shop_id'), 'frontend must send an explicit target shop on confirmed import');
assert(app.includes('sourceShopId'), 'frontend must show the parsed source shop identity');
assert(app.includes('/shop-scopes/import-only'), 'frontend must require explicit import-only shop registration');
assert(app.includes('/api/shopee-analytics/product-ads?'), 'frontend must query Product Ads read API');
assert(app.includes('/detail?'), 'frontend must expose Product Ads campaign detail diagnostics');
assert(app.includes('周等效订单'), 'Product Ads detail must follow order-volume-first diagnosis');
assert(html.includes('<th>Confidence</th>'), 'SKU race must expose confidence');
assert(html.includes('<th>内部A/B/C</th>'), 'SKU race must expose internal ABC stage');
assert(html.includes('<th>放大资格</th>'), 'SKU race must expose scale eligibility');
assert(app.includes('可受控验证'), 'SKU race must render controlled-scale eligibility');
assert(app.includes('STRUCTURAL ACTION GATES'), 'campaign analysis must render structural action gates');
assert(app.includes('当前阻断'), 'structural action gate must explain blocked actions');
assert(app.includes("$('#maturityBox').innerHTML"), 'campaign analysis must render maturity evidence');
assert(server.includes('const assetVersion = computeAssetVersion(webDir);'), 'frontend assets must receive a content-hash cache-busting version');
assert(server.includes("maxAge: 0"), 'static web assets must not retain a blind max-age cache');
assert(server.includes("res.set('Cache-Control', 'no-cache')"), 'static web assets must revalidate with ETag after deploy');
assert(server.includes('?v=${assetVersion}'), 'runtime HTML must reference versioned frontend assets');
assert(app.includes('当前卡点'), 'maturity UI must explain blockers');
assert(app.includes('主力连续率'), 'maturity UI must expose leader continuity');
assert(app.includes('扩量 ROAS 保持'), 'maturity UI must expose scale resilience');
assert(app.includes("maturityEvidence['") === false, 'maturity evidence should use explicit helper keys, not dynamic unsafe selector logic');

// ── 店铺下拉的文案 ────────────────────────────────────────────
//
// ★ 平台标记要在 —— 两个平台的店铺 ID 体系不同，
//   不标出来，读者看到「Shop 1200242732」分不清它是哪个平台的店。
assert(app.includes('[Shopee] '), 'shop dropdown must tag the platform of each shop');
// ★ 但**不能**显示内部字段来源标注（「(operator label)」）——
//   operator_label 是「运营方自己给店起的名字」这个实现细节，
//   读者要的是店名和 Shop ID，不是这个名是从哪个字段来的。
assert(!app.includes('(operator label)'), 'shop dropdown must not expose internal field-source notes');


// ── 数据健康页的令牌卡片 ─────────────────────────────────────
//
// ★ 卡片只列**后台真实存在的应用**。
//   以前列着 STORE_OPS —— 而 Shopee 后台里没有这个应用：
//   没有 partner、没有令牌、不在 ROLE_TO_BACKEND 里。
//   于是页面上永远挂着一张「STORE_OPS Token 未配置」，
//   读者以为要去配置点什么，其实那个角色压根不存在。
const { ROLE_TO_BACKEND } = require('../src/backend-applications');
const roleListMatch = app.match(/const requiredRoles = \[([^\]]+)\];/);
assert(roleListMatch, 'the data-health page must list the roles it shows token cards for');
const shownRoles = roleListMatch[1].split(',').map(part => part.trim().replace(/^['"]|['"]$/g, ''));
for (const role of shownRoles) {
  assert.ok(ROLE_TO_BACKEND[role],
    `the token card list must not show ${role}: it is not an application on the platform`);
}
assert(!shownRoles.includes('STORE_OPS'),
  'STORE_OPS is not an application on the platform; a card for it can only mislead');


// ── 促销的「最新数据」不能是未来日期 ──────────────────────────
//
// ★ 券是一段活动区间（start_time ~ end_time）。
//   拿 end_time 会显示「最远的一张券到什么时候结束」——
//   实测有券的活动到 2027-02，于是「最新数据」写着 2027-02-28，
//   看着像数据是 2027 年的，其实只是某张券还没到期。
//   改成活动**开始**日就落在合理区间里，也不会误导。
const queryRepository = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'query-repository.js'), 'utf8');
assert(!/MAX\(voucher_end\)/.test(queryRepository),
  "the promotion card must not report the latest voucher END date — it can be a future date");
assert(queryRepository.includes('MAX(voucher_start)'),
  'the promotion card must report the latest voucher START date');

console.log(
  `shopee web contract tests: ok (${htmlIds.size} ids, ${staticIdSelectors.size} static selectors)`,
);
