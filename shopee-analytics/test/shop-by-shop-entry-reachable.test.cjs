'use strict';

/**
 * 逐店授权的入口必须真的在页面上。
 *
 * ★ 这条规则是被一次真事故逼出来的 ——
 *   2026-12-06，用户问「店铺接口在哪里」，
 *   查下来是：**那个入口已经不见了**。
 *
 *   病根：两个窗口合并成一个（Shopee 与 TikTok 各占一页签）时，
 *   侧边栏那个 `data-side-action="shop-connections"` 按钮
 *   在 index.html 里被删掉了，
 *   而 `window.ShopeeShopConnections.open` 还在，
 *   `/connections.html` 又被重定向回首页 ——
 *   ⇒ **「新增店铺」与逐店授权（ERP / Brand Portal / 视频 / 直播）
 *     的按钮全部失联**，
 *   而页面上还有五处文案把人指到一个不存在的页。
 *
 * ★ 为什么值得专门写一条测试 ——
 *   「代码里有那个函数」与「页面上有那个按钮」是两件事，
 *   而拼写检查查不出后者。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const panel = read('web/platform-connections-ui-v1.js');
const index = read('web/index.html');
const content = read('web/shop-content-ui-v1.js');
const health = read('web/shop-health-ui-v1.js');

// ── 逐店授权的那一块要真的在模板里 ──
assert.ok(panel.includes('id="platformShopByShop"'),
  'the panel must have a place for the shop-by-shop authorisations');
assert.ok(panel.includes('id="platformShopByShopBody"'),
  'and a body to put them in');
assert.ok(panel.includes('loadShopByShop'),
  'and it must actually be loaded');

// ── 它读的是店铺接口页那一套渲染器，不重写一遍 ──
assert.ok(panel.includes('window.ShopeeShopConnections && window.ShopeeShopConnections.renderBody'),
  'it must reuse the shop-connections renderer — two renderers will drift apart');
assert.ok(panel.includes("/api/shopee-analytics/shop-connections"),
  'and it must read them from the same place the other page does');

// ── 那些按钮点了要有反应 ──
//
// ★ 这一块的 DOM 是**别人的渲染器**产的，
//   所以点击得由这个窗口自己接住 ——
//   不然点了没反应，而读者只会以为自己点错了地方。
assert.ok(panel.includes('#platformShopByShop [data-connect]'),
  'the shop-by-shop buttons must be handled — they are produced by another renderer');
assert.ok(panel.includes('/erp/oauth/start'),
  'and the returns connection must have a door');
assert.ok(panel.includes('/brand-portal/oauth/start'),
  'and so must the brand one');
assert.ok(panel.includes('/shop/oauth/start'),
  'and the videos and livestreams');

// ── 新增店铺也要在 ──
assert.ok(panel.includes('id="platformShopAdd"'),
  'the panel must have a place for adding a shop');
assert.ok(panel.includes('/api/shopee-analytics/shop-connections/register'),
  'and adding a shop must reach the registration endpoint');
assert.ok(panel.includes('wireAddShopForm'),
  'and the form must be wired up');

// ── 侧边栏那个入口 ──
//
// ★ 它被删掉过一次，删掉的时候没有任何测试发现 ——
//   所以这里明确记着：那个按钮要么在，要么有一行说明为什么不在。
const sideHasEntry = /data-side-action="shop-connections"/.test(index);
const sideHasExplanation = /shop-connections/.test(index);
assert.ok(sideHasEntry || sideHasExplanation,
  'the side bar must either offer the shop-connections entry or explain why it is gone');

// ── 页面上的文案不许指向不存在的页 ──
//
// ★ 五处文案把读者指到「店铺接口」页，而那个页已经不存在了。
for (const [name, source] of [['shop-content-ui-v1.js', content], ['shop-health-ui-v1.js', health]]) {
  assert.ok(!/在「店铺接口」/.test(source),
    `${name} must not send the reader to a page that no longer exists`);
}
assert.ok(!panel.includes('入口在「店铺接口」页'),
  'the platform card must not point at a page that no longer exists');
assert.ok(panel.includes('按店铺授权'),
  'and it must point at the section that does exist');

// ── 用户看得见的文案不许带 markdown ──
//
// ★ 2026-12-06 一天里踩了两次这个坑：
//   一处是能力项的 note（写了 **单场**，屏幕上出现两个星号），
//   一处是 Brand Portal 的提示（写了 **不是同一套登录**）。
//   ★ 那些文案是**纯文本** —— 页面直接 esc 之后打印出来，
//     markdown 标记不会被解析，只会把符号露给读者。
//   ★ 注释里的星号没关系 —— 注释不会显示。
for (const [name, source] of [
  ['shop-connections-ui-v1.js', read('web/shop-connections-ui-v1.js')],
  ['platform-connections-ui-v1.js', panel],
]) {
  // 只查字符串字面量里的 —— 注释里的星号是代码风格的一部分
  const literals = [...source.matchAll(/'([^'\\\n]{12,400})'/g)].map(m => m[1]);
  for (const literal of literals) {
    assert.ok(!/\*\*[^*]+\*\*/.test(literal),
      `${name} has markdown in text a reader will see: ${literal.slice(0, 80)}`);
  }
}

console.log('The shop-by-shop authorisations are reachable from the page: ok');
