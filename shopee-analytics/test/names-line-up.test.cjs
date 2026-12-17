'use strict';

/**
 * 名字要对得上 —— 表名与路径。
 *
 * ★ 表名拼错一个前缀，运行时报的是
 *   「relation "shopee_livestream_daily" does not exist」——
 *   而那条同步路径**天天在跑**，
 *   所以它报了很久，只是没人看那些日志。
 *
 * ★ 回调路径差一个斜杠，后果更隐蔽 ——
 *   我们发给 Shopee 的 redirect_uri 是这个路径，
 *   后端注册的是另一个，
 *   卖家被送回来时是 404，
 *   授权断链，令牌拿不到。
 *   ★ 而且它**双重断链**：
 *     路径不对是一处，不在认证白名单里是另一处 ——
 *     两处都得对。
 *
 * ★ 这两件事都**不会**在开发机上露出来 ——
 *   要真的走那条路才会。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const schema = read('schema.sql');
const router = read('src/http-router.js');
const shopOauth = read('src/shop-oauth-service.js');
const feishuAuth = read('src/feishu-auth.js');
const ui = read('web/platform-connections-ui-v1.js');
const livestream = read('src/livestream-repository.js');
const shopLivestream = read('src/shop-livestream-repository.js');

// ── 表名 ──
const tables = new Set(
  [...schema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map(m => m[1]),
);
assert(tables.has('shopee_shop_livestream_daily'), 'the table is really called that');

// ★ 代码里 INSERT 的表都必须存在。
const insertedTables = [...router, livestream, shopLivestream]
  .flatMap(source => [...source.matchAll(/INSERT INTO (\w+)/g)].map(m => m[1]));
for (const table of insertedTables) {
  assert(tables.has(table), `${table} must exist in the schema`);
}
// ★ 特别地，直播那张不能少 shop_ 前缀。
assert(
  !/INSERT INTO shopee_livestream_daily/.test(livestream),
  'the livestream table has a shop_ prefix — that difference is the bug',
);

// ── 回调路径 ──
// ★ 后端注册的路径
const registered = router.match(/router\.get\('(\/shop\/oauth\/callback)'/);
assert(registered, 'the shop callback must be registered');
const callbackPath = registered[1];

// ★ 服务里发给平台的那个必须跟它一致
const sent = shopOauth.match(/SHOP_OAUTH_CALLBACK_PATH\s*=\s*'([^']+)'/);
assert(sent, 'the service must name the path it sends');
assert(
  sent[1].endsWith(callbackPath),
  `the service sends ${sent[1]} but the route is ${callbackPath} — the seller would get a 404`,
);

// ★ cookie 的 Path 也要覆盖那个路径 ——
//   state 装在 cookie 里，
//   回调时浏览器只把 Path 匹配上的 cookie 送回来，
//   路径写窄了，state 就读不到，授权断在最后一步。
const cookiePath = shopOauth.match(/Path=(\S+);/);
assert(cookiePath, 'the cookie must carry a path');
// ★ 两个都是绝对路径才能比 ——
//   路由上注册的是相对的（挂在 /api/shopee-analytics 下面），
//   cookie 上写的是绝对的。
const absoluteCallback = `/api/shopee-analytics${callbackPath}`;
assert(
  absoluteCallback.startsWith(cookiePath[1]),
  `the cookie path ${cookiePath[1]} must cover ${absoluteCallback}, or the state is lost`,
);

// ★ 前端显示的那个也要一致
const shown = ui.match(/SHOP_REDIRECT_PATH\s*=\s*'([^']+)'/);
assert(shown, 'the page must name the path too');
assert(
  shown[1].endsWith(callbackPath),
  'the page must show the path that is really registered',
);

// ★ 认证白名单要放它过去
const whitelist = feishuAuth.match(/PUBLIC_API_PATHS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
assert(whitelist, 'there must be a whitelist');
assert(
  whitelist[1].includes(callbackPath),
  `the callback must answer without a session — the seller is on Shopee's page, not ours`,
);

console.log('The names line up: the tables exist and the callbacks land: ok');
