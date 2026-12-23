'use strict';

/**
 * 短视频页在隧道抖动时「有时出现、有时丢失」的回归约束。
 *
 * 整包 /shop-content 约 10MB，隧道断连时响应被截断；旧前端把解析失败吞成 {}，
 * 于是页面渲染成 0 与空态，看起来像数据丢了。这里锁住三件事：
 *   1. 前端读到截断响应必须当成瞬时错误重试，不能静默变空；
 *   2. 内容接口支持按页签（section=video|live|affiliate）只取当前页签的数据；
 *   3. 页面先拉当前页签的小数据集并渲染，再补全量，全量失败不抹掉已显示内容。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const appSource = read('web/app.js');
const uiSource = read('web/shop-content-ui-v1.js');
const routerSource = read('src/http-router.js');

// 1) 响应正文按文本读并显式解析；截断抛 TRANSIENT_RESPONSE 而不是退化成 {}
assert(appSource.includes('response.text()'), 'json() must read the full response text before parsing');
assert(appSource.includes("error.code = 'TRANSIENT_RESPONSE'"), 'a truncated JSON body must raise TRANSIENT_RESPONSE');
assert(appSource.includes('if (error && error.code === \'TRANSIENT_RESPONSE\') return true;'), 'truncated responses must be treated as transient');
assert(!/const payload = await response\.json\(\)\.catch\(\(\) => \(\{\}\)\);/.test(appSource.split('async function postJson')[0]), 'json() must not swallow parse errors into an empty object');
assert(appSource.includes('options.attempts'), 'json() must support retry attempts');

// 2) 后端按 section 裁剪数据集
assert(routerSource.includes("req.query.section"), 'shop-content must read section');
assert(routerSource.includes("['video', 'live', 'affiliate'].includes(sectionRaw)"), 'only known sections are accepted');
assert(routerSource.includes('videoWanted ?'), 'video datasets must be skippable');
assert(routerSource.includes('liveWanted ?'), 'live datasets must be skippable');
assert(routerSource.includes('affiliateWanted ?'), 'affiliate datasets must be skippable');
assert(routerSource.includes(': Promise.resolve([])'), 'skipped datasets resolve to empty lists');

// 3) 前端先取当前页签，再补全量
assert(uiSource.includes('window.ShopeeShopContent.currentTab = () => activeTab'), 'the page must expose the active tab');
assert(appSource.includes("scoped.set('section', section)"), 'the loader must request the active tab scope');
assert(appSource.includes('const tab = window.ShopeeShopContent?.currentTab?.()'), 'the loader must read the active tab');
assert(/const scoped = await json\(urlFor\(tab\)/.test(appSource), 'the scoped request must run first');
assert(appSource.includes('保留当前页签数据'), 'full-payload failure must keep the rendered tab data');

console.log('Shop content resilience tests: ok');
