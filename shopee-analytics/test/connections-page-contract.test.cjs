'use strict';

/**
 * 平台接入页与 TikTok 路由契约测试。
 *
 * 覆盖：
 *   1. 前端页面存在且引用了双平台入口与正确的 API 路径；
 *   2. TikTok 路由已注册，且写操作要求超级管理员；
 *   3. 页面在服务端被正确托管（/connections 需要登录态）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const webDir = path.join(ROOT, 'web');

// ---- 页面存在且内容正确 ----

const connectionsPath = path.join(webDir, 'connections.html');
assert.ok(fs.existsSync(connectionsPath), '缺少 web/connections.html');
const html = fs.readFileSync(connectionsPath, 'utf8');

// 双平台都要有卡片
assert.match(html, /data-platform="shopee"/, '页面必须有 Shopee 平台卡片');
assert.match(html, /data-platform="tiktok"/, '页面必须有 TikTok 平台卡片');

// API 路径必须正确
assert.match(html, /\/api\/shopee-analytics\/tiktok\/status/, '页面必须调用 TikTok 状态端点');
assert.match(html, /\/api\/shopee-analytics\/tiktok\/oauth\/start/, '页面必须跳到 TikTok 授权入口');

// 必须有中英双语
assert.match(html, /zh:\s*\{/, '页面必须有中文文案');
assert.match(html, /en:\s*\{/, '页面必须有英文文案');

// 不回显 cipher 明文 —— 那是内部标识，前端只需知道是否已绑定
assert.ok(!/shopCipher|shop_cipher/.test(html), '页面不得回显 cipher 明文');
// 只用 cipherBound 这类布尔状态
assert.match(html, /cipherBound/, '页面应只展示 cipher 是否已绑定');

// ---- 主应用有入口 ----

// 平台接入入口搬到了设置页里：侧边栏一个「设置」入口，页内用页签切换。
const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
const authUi = fs.readFileSync(path.join(webDir, 'auth-ui-v1.js'), 'utf8');
assert.match(indexHtml, /data-settings-tab="platform"/, '设置页必须提供平台接入页签');
// 入口是一扇窗，不是一次离开：看一眼哪个平台接上了，不该为此离开这个系统。
assert.doesNotMatch(indexHtml, /href="\/connections"/, '侧边栏的入口不应把读者带离这个系统');
// 入口要留在设置页里，侧边栏只留一个「设置」入口，不能散落到别处
const sideNav = indexHtml.slice(indexHtml.indexOf('<nav class="side-nav"'), indexHtml.indexOf('</nav>'));
assert.match(sideNav, /data-view="settings"/, '设置入口必须在侧边栏内');
assert.doesNotMatch(indexHtml.slice(0, indexHtml.indexOf('<aside')), /href="\/connections"/, '侧边栏之外不应再有平台接入链接');

// ---- 服务端托管与路由 ----

const standalone = fs.readFileSync(path.join(ROOT, 'src', 'standalone-server.js'), 'utf8');
assert.match(
  standalone,
  /app\.get\('\/connections',\s*feishuAuth\.requireWebSession/,
  '平台接入页必须要求登录态',
);
assert.match(standalone, /new TikTokOAuthService\(\{ pool \}\)/, '必须实例化 TikTok 授权服务');
assert.match(
  standalone,
  /tiktokOAuthService,/,
  '必须把 TikTok 授权服务注入路由',
);

const router = fs.readFileSync(path.join(ROOT, 'src', 'http-router.js'), 'utf8');
assert.match(router, /router\.get\('\/tiktok\/status'/, '必须有 TikTok 状态端点');
assert.match(router, /router\.get\('\/tiktok\/oauth\/start'/, '必须有 TikTok 授权入口');
assert.match(router, /router\.get\('\/tiktok\/oauth\/callback'/, '必须有 TikTok 授权回调');

// ★ 发起授权必须限超级管理员；**回调**则不能。
//   起点是有人点「连接」的地方 —— 该拦的在这里拦。
//   回调是**平台跨站送回来的**：读者这时候在 TikTok 的页面上，
//   手上未必有我们的会话。拿会话当门槛，回调就永远走不通 ——
//   2026-12-14 印尼红龙授权就是这样：平台侧显示 Authorized，
//   我们这边一个台账都没建出来。
//   回调的安全靠 state（随机、一次性、带有效期），不靠会话。
for (const route of ['/tiktok/oauth/start', '/tiktok/marketing/oauth/start']) {
  const index = router.indexOf(`router.get('${route}'`);
  assert.ok(index > 0, `缺少路由 ${route}`);
  const block = router.slice(index, index + 900);
  assert.match(block, /ROLE_SUPER_ADMIN/, `${route} 必须限制为超级管理员`);
}

// 回调：不许拿会话当门槛，但必须靠 state 认人。
for (const route of ['/tiktok/oauth/callback', '/tiktok/marketing/oauth/callback']) {
  const index = router.indexOf(`router.get('${route}'`);
  assert.ok(index > 0, `缺少路由 ${route}`);
  const block = router.slice(index, index + 900);
  assert.doesNotMatch(
    block,
    /SUPER_ADMIN_REQUIRED/,
    `${route} 不能拿会话当门槛 —— 平台跨站送回来时读者手上没有会话`,
  );
  assert.match(
    block,
    /state/,
    `${route} 必须靠 state 认人（state 随机、一次性、带有效期）`,
  );
}

// ---- i18n 有对应条目 ----

const i18n = fs.readFileSync(path.join(webDir, 'i18n-v1.js'), 'utf8');
assert.match(i18n, /'平台接入',\s*'Platform Connections'/, 'i18n 缺少平台接入条目');

console.log('Shopee analytics platform connections contract: ok');
