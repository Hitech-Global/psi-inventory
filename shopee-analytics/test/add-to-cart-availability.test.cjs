'use strict';

/**
 * 「加入购物车」这个指标，平台到底给不给。
 *
 * ★ 2026-12-06 实测（生产印尼店，真令牌 + 真 shop_id + 真 campaign_id）：
 *
 *   **广告这一族，一个 atc 字段都没有** ——
 *     get_gms_campaign_performance          report: impression/clicks/ctr/
 *                                           expense/cpc/cpdc/cr/direct_ 与 broad_ 那一族
 *     get_gms_item_performance              同前
 *     get_product_campaign_daily_performance 同前
 *     get_product_campaign_hourly_performance 同前
 *     get_all_cpc_ads_daily_performance     同前
 *     get_product_level_campaign_setting_info 只有出价与预算
 *   ★ 而卖家中心那份广告报告里**有**这两列
 *     （2026-06 上线的「加购次数」「加购率」中间指标）——
 *     它们是平台自己算的，只在后台与导出文件里给。
 *
 *   **AMS 四个接口也没有** ——
 *     get_shop_performance / get_product_performance /
 *     get_content_performance / get_affiliate_performance
 *
 *   ★ **只有视频接口给** ——
 *     get_overview_performance → key_metric.atc 与 conversion.total_atc
 *     ★ 但那是**视频带来的**加购，不是店铺整体的。
 *
 * ★ 所以这句话必须留在代码里 ——
 *   否则读者看到漏斗里广告那几行没有加购，
 *   会以为是我们没同步，然后反复去授权、去回填。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const backend = require('../src/backend-applications');

// ── 广告能力项要说清加购拿不到 ──
const ads = backend.CAPABILITY_ENDPOINTS['ads-performance'];
assert.ok(ads, 'the ads capability must be defined');
assert.ok(ads.note.includes('加入购物车'),
  'the ads capability must say what happens to the add-to-cart figures');
assert.ok(ads.note.includes('导出'),
  'and it must say where they can be had instead');
assert.ok(ads.testedWith,
  'and it must say that this was measured, not assumed');

// ── 视频能力项要说明那是「视频带来的」加购 ──
//
// ★ 这一条最容易被人误读成「店铺加购有了」——
//   而它是视频渠道那一个口径。
const video = backend.CAPABILITY_ENDPOINTS['video-performance'];
assert.ok(video, 'the video capability must be defined');
assert.ok(video.note.includes('视频带来的'),
  'the video capability must say whose add-to-cart it is');
assert.ok(video.note.includes('不是店铺整体'),
  'and it must say that it is not the shop’s own figure');

// ── 每个能力项都要有定义 ──
//
// ★ ads-performance / video-performance / order-performance
//   以前只登记了名字，CAPABILITY_ENDPOINTS 里是空的 ——
//   而判定逻辑对 null 也判「可用」，**侥幸**判对了。
//   → 任何针对这三项的检查都失效了
//     （查不到路径、查不到权限包、查不到说明）。
for (const [role, caps] of Object.entries(backend.ROLE_CAPABILITIES)) {
  for (const key of caps) {
    assert.ok(backend.CAPABILITY_ENDPOINTS[key],
      `the ${role} role registers ${key} but that capability has no definition`);
  }
}

// ── 卖家中心那份导出确实认这两个表头 ──
//
// ★ 系统里已有那份映射（导入卖家中心导出的广告报表）——
//   「加入购物车」与「加入购物车频率」都在。
const importer = read('src/product-ad-seller-centre-import.js');
assert.ok(importer.includes("'加入购物车': 'Add To Cart'"),
  'the seller centre export must be able to carry the add-to-cart figures');
assert.ok(importer.includes("'加入购物车频率': 'Add To Cart Rate'"),
  'and the add-to-cart rate as well');

// ── 加购的导入入口必须真的在页面上 ──
//
// ★ 这一条是被今天两次同类事故逼出来的 ——
//   「店铺接口」那个入口消失过一次，
//   这三个卖家中心导入接口也是**后端全通、前端一个都没接**。
//   ★ 而它们是加购的**唯一**来源 ——
//     接口不给，页面又没有入口，那这两项就永远拿不到。
const index = read('web/index.html');
const ui = read('web/seller-centre-ad-import-ui.js');
const app = read('web/app.js');

assert.ok(index.includes('openSellerCentreAdImportBtn'),
  'the button that opens the seller centre ad import must be on the page');
assert.ok(index.includes('sellerCentreAdImportModal'),
  'and so must its dialog');
assert.ok(index.includes('seller-centre-ad-import-ui.js'),
  'and the script that drives it');

// ★ 三个后端接口，每一个都要有一条路 ——
//   商品广告报告 / 广告总览报告 / 全店推报告
for (const endpoint of [
  '/product-ads/seller-centre/import',
  '/product-ads/overview/seller-centre/import',
  '/gms/seller-centre/import',
]) {
  assert.ok(ui.includes(endpoint),
    `the import must reach ${endpoint} — it is the only way to get the add-to-cart figures`);
}

// ★ 按钮得真的连到那个窗口上
assert.ok(app.includes('openSellerCentreAdImportBtn'),
  'the page must wire the button up');
assert.ok(app.includes('ShopeeSellerCentreAdImport'),
  'and it must open the dialog');

// ★ 页面上的说明要说清「只有这份报告里有」——
//   否则读者以为那两项是同步没跑到，去反复授权。
assert.ok(index.includes('加入购物车'),
  'the dialog must say that this is where the add-to-cart figures come from');

console.log('The add-to-cart figures are accounted for: ok');
