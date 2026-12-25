'use strict';

/**
 * 「点击平台接入没反应」的回归测试。
 *
 * ★ 2026-12-10 的真实故障
 *   index.html 里 app.js 的 defer 标签排在 platform-connections-ui-v1.js **之前**
 *   （defer 按文档顺序执行），所以 app.js 跑到
 *   `window.ShopeePlatformConnections?.open` 时那个全局**还不存在**。
 *
 *   app.js 里的 openConnectionsPanelFromUrl() 于是直接 return：
 *     - 从 /connections 跳过来的人（服务端 302 → /?panel=connections）
 *       看到的是「点了没反应」——地址变了，窗口没弹出来；
 *     - ?panel=connections 也没被清掉，刷新会一直重复。
 *
 *   同一个坑还有两个兄弟：
 *     - goToPlatformConnections() 在全局未就绪时回退到 /connections.html?legacy=1，
 *       而那个页面**只加载** shop-connections-ui-v1.js，平台接入的窗口根本不在里面；
 *     - 店铺连接弹窗底部的「前往平台接入 →」直接 href="/connections"，
 *       正好走进上面那条失败路径。
 *
 * 这个测试锁住三件事：
 *   1. app.js 的处理必须**等全局就绪**，不能只看一次；
 *   2. goToPlatformConnections() 在全局未就绪时**不得**立刻跳走；
 *   3. 「前往平台接入」链接必须直接开那个窗口，且保留 href 作为兜底。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const webDir = path.join(__dirname, '..', 'web');
const app = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
const shopConnections = fs.readFileSync(path.join(webDir, 'shop-connections-ui-v1.js'), 'utf8');

// ---- 1. 平台接入模块已改为按需加载：app.js 必须能懒加载它 ----
//     原本是 defer 顺序问题（app.js 排在 platform-connections-ui-v1.js 之前，
//     执行时全局还不存在）；现已改为按需加载，app.js 通过 lazyLoadScript 动态注入。

const appTag = indexHtml.indexOf('src="/app.js');
assert.ok(appTag > 0, 'index.html 应加载 app.js');
assert.ok(!indexHtml.includes('src="/platform-connections-ui-v1.js"'), '平台接入模块不应再静态加载');
assert.ok(app.includes('/platform-connections-ui-v1.js'), 'app.js 必须按需引用平台接入模块');
assert.ok(app.includes('function lazyLoadScript'), 'app.js 必须有懒加载器');
assert.match(app, /lazyLoadScript\('\/platform-connections-ui-v1\.js(?:\?[^']*)?'\)/, 'app.js 必须懒加载平台接入模块');

// ---- 2. 懒加载后仍要重试打开，而不是只看一次 ---------------------------

const panelBlock = app.slice(
  app.indexOf('(function openConnectionsPanelFromUrl()'),
  app.indexOf('// 「导入数据」在数据状态页里'),
);
assert.ok(panelBlock.length > 100, '找不到 openConnectionsPanelFromUrl');
assert.match(
  panelBlock,
  /const tryOpen = \(\) => \{/,
  '必须用一个可重试的 tryOpen，而不是只判断一次',
);
assert.match(
  panelBlock,
  /if \(!opener\) return false;/,
  '全局未就绪时必须返回 false 以便稍后重试',
);
// 懒加载完成后必须再试一次打开（用 lazyLoadScript().then(tryOpen)）。
assert.match(
  panelBlock,
  /lazyLoadScript\('\/platform-connections-ui-v1\.js(?:\?[^']*)?'\)\.then\(tryOpen\)/,
  '懒加载完成后必须重试打开',
);
// 打开成功后要把 panel 参数清掉，否则刷新会一直重复弹。
assert.match(panelBlock, /url\.searchParams\.delete\('panel'\)/, '成功后要清掉 panel 参数');

// 关键：不能再出现「看一眼就放弃」的裸 return。
assert.doesNotMatch(
  panelBlock,
  /if \(!opener\) return;/,
  '不能再在全局未就绪时直接 return —— 那正是「点了没反应」的成因',
);

// ---- 3. goToPlatformConnections 不得在全局未就绪时立刻跳走 -----------------

const goBlock = app.slice(
  app.indexOf('function goToPlatformConnections()'),
  app.indexOf('function reopenConnectionsAfterAuthorization()'),
);
assert.ok(goBlock.length > 100, '找不到 goToPlatformConnections');
assert.doesNotMatch(
  goBlock,
  /if \(!opener\)[\s\S]{0,80}location\.href = '\/connections\.html\?legacy=1';/,
  '全局未就绪时不能立刻跳去 /connections.html —— 那个页面没有平台接入窗口',
);
assert.match(
  goBlock,
  /lazyLoadScript\('\/platform-connections-ui-v1\.js(?:\?[^']*)?'\)\.then\(openAfterLoad\)/,
  'goToPlatformConnections 必须懒加载后就绪后打开',
);
// 真的没有全局时，仍要有兜底（不能变成完全没反应）。
assert.match(goBlock, /location\.href = '\/connections\.html\?legacy=1'/, '全局始终不在时仍要有个兜底跳转');

// ---- 4. 「前往平台接入」链接必须直接开窗口，且保留 href 兜底 --------------

const linkBlock = shopConnections.slice(
  shopConnections.indexOf('shopConnectionsToPlatform'),
  shopConnections.indexOf('wireAddShop(modal)'),
);
assert.ok(linkBlock.length > 100, '找不到「前往平台接入」链接的处理');
assert.match(linkBlock, /addEventListener\('click'/, '必须拦截点击');
assert.match(linkBlock, /preventDefault\(\)/, '拦截后要阻止默认跳转');
assert.match(linkBlock, /window\.ShopeePlatformConnections\?\.open/, '要直接调用平台接入窗口的 open');
assert.match(linkBlock, /close\(\)/, '打开新窗口前要先关掉当前这个');
// 全局不在时不能 preventDefault —— 要让 href 兜底。
assert.match(linkBlock, /if \(!opener\) return;/, '全局不在时应放行默认跳转');

// 链接本身必须保留 href —— 没有它，脚本没加载时就彻底没路了。
assert.match(
  shopConnections,
  /id="shopConnectionsToPlatform" href="\/connections"/,
  '链接要保留 href 作为无脚本时的兜底',
);

// ---- 5. 两个文件里的逻辑不能互相矛盾 -------------------------------------

// shop-connections-ui-v1.js 在 index.html 里也必须加载（它提供 window.ShopeeShopConnections）。
assert.ok(indexHtml.includes('src="/shop-connections-ui-v1.js"'), 'index.html 应加载 shop-connections-ui-v1.js');

console.log('platform connections entry tests: ok');
