'use strict';

/**
 * 短视频 / 联盟营销页在隧道抖动时「经常显示不出来」的回归约束。
 *
 * 整包 /shop-content 近 10MB，隧道断连时响应被截断；旧前端把解析失败吞成 {}，
 * 于是页面渲染成 0 与空态，看起来像数据丢了。这里锁住四件事：
 *   1. 前端读到截断响应必须当成瞬时错误重试，不能静默变空；
 *   2. 内容接口支持按页签与联盟子页签（section=video|live|affiliate:<subtab>）精确取数；
 *   3. 前端按片增量合并渲染，失败不清空已显示内容，并给出明确错误提示与重试入口；
 *   4. 切联盟子页签时按需补拉该子页签，且不重复请求已加载的分片。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const appSource = read('web/app.js');
const uiSource = read('web/shop-content-ui-v1.js');
const routerSource = read('src/http-router.js');
const stylesSource = read('web/styles.css');

// 1) 响应正文按文本读并显式解析；截断抛 TRANSIENT_RESPONSE 而不是退化成 {}
assert(appSource.includes('response.text()'), 'json() must read the full response text before parsing');
assert(appSource.includes("error.code = 'TRANSIENT_RESPONSE'"), 'a truncated JSON body must raise TRANSIENT_RESPONSE');
assert(appSource.includes("if (error && error.code === 'TRANSIENT_RESPONSE') return true;"), 'truncated responses must be treated as transient');
assert(!/const payload = await response\.json\(\)\.catch\(\(\) => \(\{\}\)\);/.test(appSource.split('async function postJson')[0]), 'json() must not swallow parse errors into an empty object');
assert(appSource.includes('options.attempts'), 'json() must support retry attempts');

// 2) 后端按页签与联盟子页签裁剪数据集
assert(routerSource.includes('AFFILIATE_SUBTAB_FIELDS'), 'shop-content must define affiliate subtab scopes');
for (const subtab of ['overview', 'partners', 'contents', 'conversions', 'open', 'targeted', 'optimization', 'bills']) {
  assert(routerSource.includes(`        ${subtab}: [`), `missing affiliate subtab scope: ${subtab}`);
}
assert(routerSource.includes("['video', 'live', 'affiliate'].includes(sectionParts[0])"), 'only known top-level sections are accepted');
assert(routerSource.includes('videoWanted ?'), 'video datasets must be skippable');
assert(routerSource.includes('liveWanted ?'), 'live datasets must be skippable');
assert(routerSource.includes('wants('), 'affiliate datasets must be requested only when needed');
const optionalCalls = [...routerSource.matchAll(/optionalList\('([^']+)', '([^']+)', \{/g)];
assert.equal(optionalCalls.length, 14, 'every optionalList call must pass its response field name');
assert(!/optionalList\('listAffiliate\w+', \{/.test(routerSource), 'optionalList must never omit the field name');
assert(routerSource.includes('includedFields'), 'the response must declare which fields were loaded');
assert(routerSource.includes('payload.totals = Object.fromEntries'), 'totals must be scoped to loaded fields');

// 3) 前端按片增量合并渲染，失败提示与重试
assert(uiSource.includes('window.ShopeeShopContent.currentTab = () => activeTab'), 'the page must expose the active tab');
assert(uiSource.includes('window.ShopeeShopContent.currentAffiliateSubtab = () => activeAffiliateSubtab'), 'the page must expose the active affiliate subtab');
assert(appSource.includes('const SHOP_CONTENT_SECTIONS'), 'the loader must list section scopes');
assert(appSource.includes('scoped.set(\'section\', section)'), 'the loader must pass section to the API');
assert(appSource.includes('function mergeShopContent('), 'the loader must merge section payloads');
assert(appSource.includes('patch.includedFields'), 'merging must follow includedFields');
assert(appSource.includes('function updateShopContentErrorBanner('), 'failed sections must show an explicit banner');
assert(appSource.includes('shopContentErrors'), 'failed sections must be tracked');
assert(appSource.includes('重试读取'), 'the banner must offer a retry');
assert(stylesSource.includes('.shop-content-error-banner'), 'the error banner must be styled');

// 4) 切换联盟子页签按需补拉，跳过已加载分片
assert(uiSource.includes("new CustomEvent('shopcontent:subtabchange'"), 'subtab switching must emit a load request');
assert(appSource.includes("window.addEventListener('shopcontent:subtabchange'"), 'the loader must listen for subtab changes');
assert(appSource.includes('shopContentLoadedSections.has(section)'), 'already loaded sections must not be fetched again');

// 5) 健康徽章与首屏分片瞬时失败必须能自愈，不能一次失败永久标红 / 留空
const healthCheck = appSource.slice(appSource.indexOf('async function checkHealth('), appSource.indexOf('function currentFilters('));
assert(healthCheck.includes("json('/api/shopee-analytics/health', {"), 'health check must use retry options');
assert(healthCheck.includes('attempts: 4'), 'health check must retry transient gateway errors');
assert(healthCheck.includes('setInterval(() => { checkHealth(); }, 8000)'), 'failed health badge must self-heal via polling');
assert(healthCheck.includes('clearInterval(healthRetryTimer)'), 'recovered health check must stop polling');
assert(appSource.includes('targets.push(first)'), 'failed primary section must be re-queued for background retry');

console.log('Shop content resilience tests: ok');
