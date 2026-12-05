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

// ---- 商品广告：接口可用 ----
const productCard = AD_CHANNELS.find(row => row.key === 'product-card');
assert.equal(productCard.availability, 'available', '商品广告是有接口的');
assert.equal(productCard.owner, 'ADS', '商品广告的数据在 ADS 应用里');
assert.match(productCard.source, /get_product_level_campaign_id_list/, '商品广告要写明用哪个端点');

// ---- 店铺级广告：平台根本没有这个端点 ----
const shopPlus = AD_CHANNELS.find(row => row.key === 'shop-plus');
assert.equal(shopPlus.availability, 'no_endpoint', '店铺级广告在平台上没有端点');
assert.equal(shopPlus.owner, null, '它不属于任何一个应用 —— 没有端点就没有持有者');
assert.match(shopPlus.detail, /error_not_found/, '要写明平台是怎么答的');
assert.match(shopPlus.detail, /导出/, '要告诉读者下一步怎么办');

// ---- 品牌与直播：广告数据没有端点，表现数据在另一个应用里 ----
for (const key of ['brand', 'live']) {
  const row = AD_CHANNELS.find(item => item.key === key);
  assert.equal(row.availability, 'needs_authorization', `${key} 的状态应是「需要另一个应用」`);
  assert.ok(row.owner, `${key} 必须写明数据在哪个应用里`);
  assert.match(row.detail, /没有端点/, `${key} 要说清广告数据本身是没有端点的`);
}

// ---- 徽章按「那个应用授权了没有」说话 ----
const brand = AD_CHANNELS.find(row => row.key === 'brand');
assert.equal(describeAdChannel(brand, new Set()).badge, '需先授权 Shopee Brand Portal');
assert.equal(describeAdChannel(brand, new Set(['BRAND_PORTAL'])).badge, '已授权 · 可接入');
assert.equal(describeAdChannel(shopPlus, new Set()).badge, '平台无此接口');
assert.equal(describeAdChannel(productCard, new Set(['ADS'])).badge, '接口可用');
assert.equal(describeAdChannel(productCard, new Set()).tone, 'good', '商品广告一直可用');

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
assert.match(describeAdChannel(brand, new Set()).nextStep, /Brand Portal/, '没授权时要说清授权哪一个');
assert.match(
  describeAdChannel(brand, new Set(['BRAND_PORTAL'])).nextStep,
  /已经授权/,
  '授权了以后那一句要跟着变',
);
assert.match(describeAdChannel(shopPlus, new Set()).nextStep, /导出/, '平台没有端点时说清下一步');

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
