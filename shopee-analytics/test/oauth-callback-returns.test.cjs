'use strict';

/**
 * 授权完要回到系统里，而不是停在Shopee 的一个 JSON 上。
 *
 * 四个回调里，ERP、品牌门户、视频直播都跳回页面并带上查询参数，
 * 只有一个返回 JSON —— 于是它成了唯一一个「授权完了，
 * 但读者不知道自己刚才连上了哪一个」的入口。
 *
 * 跳回去也不能只是回首页：授权是从「平台接入」面板发起的，
 * 面板开着的时候才看得见刚连上的那一个显示「已连接」。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const router = read('src/http-router.js');
const app = read('web/app.js');

// ── 回调要跳回，而不是返回 JSON ──
const appCallback = router.slice(
  router.indexOf("router.get('/app/oauth/callback'"),
  router.indexOf("router.get('/brand-portal/oauth/callback'"),
);
assert(
  appCallback.includes('res.redirect(302'),
  'the application callback must send the reader back into the system',
);
assert(
  !appCallback.includes('res.json('),
  'the application callback must not leave the reader on a JSON page',
);

// ── 跳回去要带上足够的信息 ──
assert(
  appCallback.includes('app_connected'),
  'the callback must say the application was connected',
);
assert(
  appCallback.includes('shop_id'),
  'the callback must say which shop was connected',
);
assert(
  appCallback.includes('shops'),
  'the callback must say how many shops were connected',
);
// ★ 回到「平台接入」面板，而不是首页 —— 那里才看得见连接状态。
assert(
  appCallback.includes("panel: 'connections'"),
  'the reader must come back to the panel the authorization started from',
);

// ── 前端要把它说出来 ──
assert(
  app.includes("params.get('app_connected')"),
  'the page must read the application authorization result',
);
assert(
  app.includes('APPLICATION_DISPLAY_NAMES'),
  'the page must name the application that was connected',
);
// 名字要与「平台接入」页上的一致。
// ★ 名字照后台 App List 写 ——
//   后台那个叫 Marketing 的应用（Live 2041936）在系统里叫 STORE_OPS_BRAIN；
//   系统里的 MARKETING 是后台的 Affiliate Marketing（Live 2045585）。
//   名字写错，读者在自己的后台里就找不到对应的那个应用。
assert(
  app.includes("STORE_OPS_BRAIN: 'Marketing'"),
  'the application that provides the shop traffic must be named the way the backend names it',
);
assert(
  app.includes("MARKETING: 'Affiliate Marketing'"),
  'the affiliate application must be named the way the backend names it',
);

// ── 清理参数时不能把面板参数一起清了 ──
// 它是面板在 URL 里开的凭据；去了它，读者就被送回首页，
// 刚授权完却看不见自己刚连上了哪一个。
const noticeBlock = app.slice(
  app.indexOf('function showOauthCallbackNotice()'),
  app.indexOf('function goToPlatformConnections()'),
);
assert(
  noticeBlock.includes("cleanUrl.searchParams.delete(key)"),
  'the consumed parameters must be taken off the address bar',
);
assert(
  !noticeBlock.includes("delete('panel')"),
  'the panel parameter must survive — the panel is opened from it',
);
assert(
  noticeBlock.includes('cleanUrl.search + cleanUrl.hash'),
  'the remaining parameters must be kept when the address bar is cleaned',
);

// ── 别的三个回调早就是跳回去的，别把它们改坏 ──
for (const [path_, label] of [
  ["router.get('/erp/oauth/callback'", 'the ERP callback'],
  ["router.get('/brand-portal/oauth/callback'", 'the brand portal callback'],
  ["router.get('/shop/oauth/callback'", 'the video and livestream callback'],
]) {
  const start = router.indexOf(path_);
  assert(start > 0, `${label} must exist`);
  const block = router.slice(start, start + 2200);
  assert(
    block.includes('res.redirect(302'),
    `${label} must send the reader back into the system`,
  );
}

console.log('OAuth callback returns into the system contract: ok');
