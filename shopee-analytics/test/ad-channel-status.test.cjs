'use strict';

/**
 * 广告四种格式的接口状态。
 * ============================================================================================
 * 背景：那三个页签（Shop+ Ads / Brand Ads / Live Ads）当时只是页面结构，
 * 徽章上写着一句「接口状态待确认」。
 *
 * ★ 「待确认」是最没用的三个字 —— 读者不知道下一步该做什么。
 * ★ 而这件事在 2026-12-05 已经用真令牌逐个问过平台了：
 *   29 条候选路径，只有商品级那几个答成功，
 *   其余全是 error_not_found（路径不存在），
 *   不是 error_api_permission（端点存在但没勾权限）。
 *
 * 本测试锁定：
 *   - 四个页签各自的状态与徽章文案；
 *   - 状态来自后端，页面不再自己写一句「待确认」；
 *   - 「哪个应用已授权」是**当下**的事，每次现查，不写死在代码里。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const webDir = path.join(ROOT, 'web');
const router = fs.readFileSync(path.join(ROOT, 'src', 'http-router.js'), 'utf8');
const statusSrc = fs.readFileSync(path.join(ROOT, 'src', 'ad-channel-status.js'), 'utf8');
const channelUi = fs.readFileSync(path.join(webDir, 'ad-channel-ui-v3.js'), 'utf8');

const { AD_CHANNELS, describeAdChannel } = require(path.join(ROOT, 'src', 'ad-channel-status'));

// ---- 四个页签都要有确定状态 ----
const keys = AD_CHANNELS.map(row => row.key);
for (const key of ['product-card', 'shop-plus', 'brand', 'live']) {
  assert.ok(keys.includes(key), `缺少页签 ${key}`);
}
assert.equal(AD_CHANNELS.length, 4, '页签的个数不该是四个以外的数');
for (const token of ['ad-channel-tab-icon','ad-channel-tab-note',"setAttribute('role', 'tablist')",'aria-selected','ArrowLeft','ArrowRight']) {
  assert.ok(channelUi.includes(token), `广告一级页签缺少可访问性/层级契约 ${token}`);
}

// ---- 商品广告：接口可用 ----
const productCard = AD_CHANNELS.find(row => row.key === 'product-card');
assert.equal(productCard.availability, 'available', '商品广告是有接口的');
assert.equal(productCard.owner, 'ADS', '商品广告的数据在 ADS 应用里');
assert.match(productCard.source, /get_product_level_campaign_id_list/, '商品广告要写明用哪个端点');

// ---- 店铺级广告：接口是有的，而且已经在同步 ----
// ★ 这一条是核实的结果，也是纠正：
//   「店铺级 CPC 广告」这个端点给的���这家店的广告合计 ——
//   花费、曝光、点击、订单、GMV、ROAS 按天一行。
// ★ 缺的不是数据，是**按广告格式拆分**的那一维：
//   平台的 campaign_type 只有 PRODUCT_AD 与 GMS。
const shopPlus = AD_CHANNELS.find(row => row.key === 'shop-plus');
assert.equal(shopPlus.availability, 'available', '店铺级的广告合计是有的');
assert.equal(shopPlus.owner, 'ADS', '它就在 ADS 应用里');
assert.match(shopPlus.source, /get_all_cpc_ads_daily_performance/, '要写明用哪个端点');
assert.match(shopPlus.caveat, /不按广告格式拆分/, '口径必须写清楚 —— 平台不按格式拆');
assert.match(shopPlus.caveat, /PRODUCT_AD/, '要说清平台的类型只有哪两种');

// ---- 直播广告：投放数据没有端点，不能因为 ONLINE 已授权就说「可接入」 ----
const live = AD_CHANNELS.find(item => item.key === 'live');
assert.equal(live.availability, 'no_endpoint', '直播广告的投放数据是「平台无此接口」，不是「需先授权」');
assert.ok(live.owner, '直播广告必须写明数据在哪个应用里');
assert.match(live.detail, /没有端点/, '直播广告要说清投放数据本身是没有端点的');
assert.match(live.detail, /error_not_found/, '要写明路径不存在，不是权限没勾');
assert.match(live.detail, /session_id/, '要说明单场可查但需要先知道 session_id');
assert.ok(live.ownerNote, '要写清 Livestream 已授权也只能查单场');
assert.equal(describeAdChannel(live, new Set()).badge, '平台无此接口');
assert.equal(
  describeAdChannel(live, new Set(['ONLINE'])).badge,
  '投放数据无接口 · 单场表现可查',
  'Livestream 已授权也不能说成「已授权 · 可接入」',
);
assert.doesNotMatch(
  describeAdChannel(live, new Set(['ONLINE'])).nextStep,
  /这一类可以接入它的数据了/,
  '不能暗示授权之后直播广告的投放数据就能取到数',
);

// ---- ★ Brand Ads：不是「授权 Brand Portal 就能拿到」 ----
// 2026-12-07 实测纠正：ADS 真令牌穷举 21 条品牌广告候选路径，
// 全部 error_not_found（路径不存在，不是没勾权限）；
// 官方 Ads 类权限清单（2026-05-27）24 个端点也全是商品级与店铺级。
// 所以 Brand Ads 的**投放数据**平台没开放给任何应用 ——
// 授权 Brand Portal 只能拿到品牌主体的销售、访客、联盟、直播、视频表现，
// 拿不到花费、曝光与点击。
// ★ 之前写 needs_authorization 会让人以为授权后就能取到投放数据，那是假承诺。
const brand = AD_CHANNELS.find(row => row.key === 'brand');
assert.equal(brand.availability, 'no_endpoint', '品牌广告的投放数据是「平台无此接口」，不是「需先授权」');
assert.equal(brand.owner, 'BRAND_PORTAL', '但要写明品牌级表现落在哪个应用里');
assert.match(brand.detail, /21 条候选路径/, '要写明实测过多少条路径');
assert.match(brand.detail, /error_not_found/, '要写明平台怎么回的 —— 路径不存在，不是没权限');
assert.match(brand.caveat, /页签/, '要说清「后台页签」这件事');
assert.match(brand.caveat, /Mall/, '要说清 Search Brand Ads 只对白名单 Mall 卖家开放');
assert.ok(brand.ownerNote, '要写明授权 Brand Portal 后能得到什么、不能得到什么');
assert.match(brand.ownerNote, /拿不到/, 'ownerNote 必须说清投放数据仍然拿不到');

// ---- 徽章按「那个应用授权了没有」说话 ----
assert.equal(describeAdChannel(shopPlus, new Set(['ADS'])).badge, '接口可用');
assert.equal(describeAdChannel(productCard, new Set(['ADS'])).badge, '接口可用');
assert.equal(describeAdChannel(productCard, new Set()).tone, 'good', '商品广告一直可用');

// ★ Brand Ads 的徽章：不能出现「已授权 · 可接入」——
//   那样会让人以为授权之后投放数据也在里面。
assert.equal(describeAdChannel(brand, new Set()).badge, '平台无此接口');
assert.equal(
  describeAdChannel(brand, new Set(['BRAND_PORTAL'])).badge,
  '投放数据无接口 · 品牌表现可接入',
  '授权后也不能说成「已授权 · 可接入」',
);
assert.doesNotMatch(
  describeAdChannel(brand, new Set(['BRAND_PORTAL'])).nextStep,
  /这一类可以接入它的数据了/,
  '不能暗示授权后这一类（投放数据）就能取到数',
);

// ---- 「平台上压根没有这个端点」这种状态也要有说法 ----
const noEndpoint = {
  key: 'x', label: 'X', availability: 'no_endpoint', owner: null, source: null,
  confirmedAt: '2026-12-05', detail: '没有端点',
};
assert.equal(describeAdChannel(noEndpoint, new Set()).badge, '平台无此接口');
assert.match(describeAdChannel(noEndpoint, new Set()).nextStep, /导出/, '没有端点时说清下一步');

// ---- 「下一步」也跟着授权状态变 ----
// ★ 授权是**当下**的事（读者可能刚刚授权完），
//   所以说明里不能写死「尚未授权」——
//   那样授权完那一瞬间，页面就在说假话。
assert.doesNotMatch(
  statusSrc,
  /尚未授权/,
  'the authorization state is a fact of the moment — it must not be written into the description',
);
assert.doesNotMatch(
  channelUi,
  /尚未授权/,
  'and the page must not write it into its own copy either',
);
assert.match(describeAdChannel(brand, new Set()).nextStep, /导出/, '没有端点时说清下一步是导出');
assert.match(
  describeAdChannel(brand, new Set(['BRAND_PORTAL'])).nextStep,
  /拿不到/,
  '授权之后也要说清投放数据仍然拿不到',
);
assert.match(describeAdChannel(shopPlus, new Set()).nextStep, /同步/, '店铺级广告已在同步，下一步那句要说这个');

// ---- 页面上的 Shop+ Ads 必须是真数据，不是占位 ----
// ★ 店铺级广告合计早就在同步（415 天 × 3 店），
//   这一页没有理由再挂着「—」。
assert.match(
  channelUi,
  /async function loadShopPlus\(\)/,
  'the Shop+ Ads page must have a loader of its own',
);
assert.match(
  channelUi,
  /product-ads\/overview/,
  'and it must read the shop-level aggregate that is already synced',
);
assert.match(
  channelUi,
  /channel === 'shop-plus'\) \{\s*loadShopPlus\(\);/,
  'and switching to that channel must load it',
);

// ---- 店铺的广告总账要能拆开 ----
// ★ 店铺级那一行是这家店广告的**总账** ——
//   商品广告、GMV Max，还有店里其它格式的广告都在里面，
//   平台把它们算在一起，却不给格式维度。
// ★ 所以要把「归得了因的」与「归不了因的」分开摆出来，
//   读者才知道有多少是看得见总额、看不见明细的。
const adsRepoSrc = fs.readFileSync(path.join(ROOT, 'src', 'product-ads-shop-repository.js'), 'utf8');
const adsRouterSrc = fs.readFileSync(path.join(ROOT, 'src', 'product-ads-v2-router.js'), 'utf8');
assert.match(
  adsRepoSrc,
  /async attribution\(\{ shopId, shopIds, startDate, endDate, byShop = false \}\)/,
  'the shop-level ad spend must be splittable',
);
assert.match(
  adsRouterSrc,
  /attribution: \{ \.\.\.attributed, unattributed \}/,
  'and the endpoint must hand that split to the page',
);
assert.match(
  channelUi,
  /归不了因的店内广告/,
  'and the page must show it — the reader has to see how much is unattributable',
);

// ---- 接口 ----
assert.match(
  router,
  /router\.get\('\/ads\/channel-status'/,
  '必须有一个接口把状态给页面',
);
assert.match(
  router,
  /SELECT DISTINCT app_role FROM shopee_app_tokens/,
  '而且授权状态是现查的，不是写死的',
);

// ---- 页面不再自己写一句「待确认」 ----
assert.doesNotMatch(
  channelUi,
  /接口状态待确认/,
  '页面上的「待确认」必须去掉 —— 它已经被查过了',
);
assert.match(
  channelUi,
  /\/api\/shopee-analytics\/ads\/channel-status/,
  '页面要读后端给的状态',
);
assert.match(
  channelUi,
  /读取状态中/,
  '状态还没回来时要说实话，而不是假装有一个结论',
);

console.log('Ad channel interface status tests: ok');

// ---- ★ 后台页签 ≠ 平台接口（2026-12-07 用户提问触发的纠正）----
// 用户问：卖家中心 ADS 页面明明有 Product Ads / Shop Ads / Brand Ads / Live Ads，
// 为啥 Ads 应用拿不到 Brand Ads、必须要 Brand Portal？
// ★ 答案要落到代码里：
//   1) 后台页签是**卖家中心的投放界面分类**，不是开放平台的应用权限；
//   2) 而 Search Brand Ads 只对白名单 Mall 卖家开放 ——
//      普通卖家看得见页签，但不具备投放资格，指标恒为 0；
//   3) 所以 Brand Ads 的投放数据平台没有开放给任何应用。
assert.match(
  statusSrc,
  /投放界面|页签/,
  '状态模块必须交代「后台页签」与「平台接口」的区别',
);
assert.match(
  statusSrc,
  /白名单 Mall/,
  '必须写明 Search Brand Ads 只对白名单 Mall 卖家开放',
);
assert.match(
  channelUi,
  /投放界面/,
  '页面也要说清后台页签是投放界面 —— 用户问的就是这个',
);
assert.match(
  channelUi,
  /白名单 Mall/,
  '页面也要说清白名单限制',
);
// ★ 页面不能承诺「授权 Brand Portal 后可接品牌级表现」等于拿到投放数据。
assert.doesNotMatch(
  channelUi,
  /授权 Brand Portal 后可接品牌级表现/,
  '不能说成「授权后就能接」—— 那会被读成投放数据也在里面',
);
