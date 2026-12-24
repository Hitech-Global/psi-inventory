'use strict';

/**
 * 平台接入链接契约测试。
 * ============================================================================================
 * 背景：授权回调跳回前端时会带上查询参数。此前存在两个真实缺陷：
 *
 *   1. TikTok 回调跳到首页 `/?tiktok=connected`，但**只有接入页读这个参数**，
 *      首页从不读取 → 连接成功的提示被直接丢弃，用户看不到任何反馈；
 *   2. ERP / Brand Portal 的回调同样跳首页，而首页也从不读取
 *      → 三个平台的回调结果全部静默丢失。
 *
 * 本测试锁定：
 *   - 每个平台的回调都跳到**会读它那个参数**的页面；
 *   - 每个页面都真的读取了对应参数；
 *   - 参数消费后从地址栏移除，避免刷新时重复提示。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const webDir = path.join(ROOT, 'web');
const router = fs.readFileSync(path.join(ROOT, 'src', 'http-router.js'), 'utf8');
const indexJs = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
const stylesCss = fs.readFileSync(path.join(webDir, 'styles.css'), 'utf8');
const connectionsHtml = fs.readFileSync(path.join(webDir, 'connections.html'), 'utf8');
const connectionsUi = fs.readFileSync(path.join(webDir, 'platform-connections-ui-v1.js'), 'utf8');
// ★ 认证中间件在后端 ——
//   前端那个 auth-ui-v1.js 是登录页的界面，不是关卡。
const feishuAuth = fs.readFileSync(path.join(ROOT, 'src', 'feishu-auth.js'), 'utf8');

/**
 * 取某个路由的完整实现块。
 */
function routeBlock(route) {
  const index = router.indexOf(`router.get('${route}'`);
  assert.ok(index > 0, `缺少路由 ${route}`);
  const start = router.lastIndexOf('router.get(', index);
  // 到下一个路由为止：路由块的长度会随代码变化，固定长度会把后面才写的
  // 断言漏在片段之外。
  const next = router.indexOf('router.get(', index + 1);
  return router.slice(start, next > index ? next : index + 900);
}

// ---- 每个回调都跳到会读它那个参数的页面 ----

// TikTok → 接入页（接入页读 tiktok 参数）
const tiktokCallback = routeBlock('/tiktok/oauth/callback');
assert.match(
  tiktokCallback,
  /res\.redirect\(302, '\/connections\?tiktok=connected/,
  'TikTok 回调必须跳到接入页 —— 首页不读 tiktok 参数',
);
assert.match(
  connectionsHtml,
  /params\.get\('tiktok'\) === 'connected'/,
  '接入页必须读取 tiktok 参数',
);

// ERP / Brand Portal → 首页（首页读 erp / brand_portal 参数）
const erpCallback = routeBlock('/erp/oauth/callback');
assert.match(
  erpCallback,
  /erp: 'connected'/,
  'ERP 回调必须跳到首页',
);
assert.match(
  erpCallback,
  /res\.redirect\(302, '\/\?' \+ params\.toString\(\)\)/,
  'ERP 回调必须跳到首页',
);
// 授权的店铺里没有读者要的那一家时，必须说出来，否则读者会以为那家也连上了
assert.match(
  erpCallback,
  /expectedShopConnected === false/,
  'ERP 回调必须说明期望店铺是否连上',
);
assert.match(
  erpCallback,
  /需要用能访问该店铺的账号重新授权/,
  'ERP 回调必须给出补救办法',
);
const brandPortalCallback = routeBlock('/brand-portal/oauth/callback');
assert.match(
  brandPortalCallback,
  /res\.redirect\(302, '\/\?brand_portal=connected/,
  'Brand Portal 回调必须跳到首页',
);

// ---- 首页必须读三个平台的参数 ----

for (const [param, label] of [
  ['erp', 'ERP'],
  ['brand_portal', 'Brand Portal'],
  ['tiktok', 'TikTok Shop'],
]) {
  assert.match(
    indexJs,
    new RegExp(`params\\.get\\('${param}'\\)`),
    `首页必须读取 ${param} 参数，否则 ${label} 的回调结果会被丢弃`,
  );
}

// ---- 那张诊断表：次要列收起来，但没丢 ----
// ★ 八列在常见宽度下放不下，
//   得横着拖才看得全 ——
//   而拖表格是最容易让人放弃看数据的动作。
// ★ 所以次要的三列收起来，
//   而且要记住用户的选择 ——
//   看过一遍全的，下回就还是全的。

assert.match(
  indexHtml,
  /class="metric-secondary">商品点击变化</,
  'the extra columns must be marked',
);
assert.match(
  indexHtml,
  /class="metric-secondary">客单价变化</,
  'the extra columns must be marked',
);
assert.match(
  indexHtml,
  /class="metric-secondary">估算非广告归因销售变化</,
  'the extra columns must be marked',
);
assert.match(
  indexHtml,
  /id="portfolioMetricsToggle"/,
  'there must be a way to bring them back',
);
// ★ 开关的标题行 ——
//   表格会横着滚，
//   放在表头里的话按钮会滚出视野，
//   放在面板标题上才一直看得见。
assert.match(
  indexHtml,
  /portfolio-head-tools[\s\S]{0,400}portfolioMetricsToggle/,
  'the toggle must sit in the heading, not in the scrolling header',
);
assert.match(
  indexJs,
  /function applySecondaryMetrics\(show\)/,
  'there must be a way to apply it',
);
assert.match(
  indexJs,
  /localStorage\.setItem\(SECONDARY_METRICS_KEY/,
  'the choice must be remembered',
);
assert.match(
  indexJs,
  /show-secondary/,
  'and the table must be told',
);
// ★ 空状态那行的 colspan 得跟着变 ——
//   不然收起的时候它横跨八列，宽度对不上。
assert.match(
  indexJs,
  /colspan="\$\{secondaryMetricsVisible\(\) \? 8 : 5\}"/,
  'the empty row must span the right number of columns',
);
// ★ 隐藏次要列用的是**列位置**，不是 class ——
//   表头和数据行必须成对地一起隐藏。
// ★ 两边各写一遍 class，就总有一个人会忘；
//   忘的那一次，数字会落到别的标题底下，
//   读起来像是算错了 —— 那比列多还糟。
assert.match(
  stylesCss,
  /#portfolioDiagnosisTable:not\(\.show-secondary\) th:nth-child\(3\)/,
  'the header of the first extra column must be hidden',
);
assert.match(
  stylesCss,
  /#portfolioDiagnosisTable:not\(\.show-secondary\) td:nth-child\(3\)/,
  'and so must its cell — the two must never be able to drift apart',
);
assert.match(
  stylesCss,
  /#portfolioDiagnosisTable:not\(\.show-secondary\) th:nth-child\(5\)[\s\S]*?td:nth-child\(5\)/,
  'the second extra column must be hidden in both rows',
);
assert.match(
  stylesCss,
  /#portfolioDiagnosisTable:not\(\.show-secondary\) th:nth-child\(6\)[\s\S]*?td:nth-child\(6\)/,
  'and the third',
);
// ★ 表头与数据行的列必须**对位** ——
//   一样的列数不等于一样的位置。
// ★ 收起来的那三列，
//   在表头里是第 3、5、6 个，
//   在数据行里也必须是第 3、5、6 个，
//   否则数字会落到别的标题底下。
const diagHeadStart = indexHtml.indexOf('<table id="portfolioDiagnosisTable"');
assert.ok(diagHeadStart > 0, 'the diagnosis table must exist');
const diagHead = indexHtml.slice(diagHeadStart, indexHtml.indexOf('</thead>', diagHeadStart));
const headAttrs = [...diagHead.matchAll(/<th(\s[^>]*)?>/g)].map(m => m[1] || '');
assert.strictEqual(headAttrs.length, 8, 'the header must keep its eight columns');
for (const pos of [2, 4, 5]) {
  assert.match(headAttrs[pos], /metric-secondary/, `header column ${pos + 1} must be marked as extra`);
}

const rowStart = indexJs.indexOf('<td><div class="shop-cell"');
assert.ok(rowStart > 0, 'the diagnosis row must be rendered');
const rowBlock = indexJs.slice(rowStart, indexJs.indexOf('</tr>', rowStart));
const cellAttrs = [...rowBlock.matchAll(/<td(\s[^>]*)?>/g)].map(m => m[1] || '');
assert.strictEqual(cellAttrs.length, 8, 'the row must have a cell for every column');
for (const pos of [2, 4, 5]) {
  assert.match(cellAttrs[pos], /metric-secondary/, `cell column ${pos + 1} must be marked as extra too`);
}

// ---- 授权没走完：读者得知道，而不是只看见「未授权」 ----
// ★ 有些授权发起了，浏览器却没回到我们的回调地址 ——
//   平台把它停在了它自己的页面上，
//   而我们这边只看到「没有令牌」。
// ★ 读者于是以为自己没点到，或者以为自己弄错了，
//   于是再点一次，再停在同一个地方。
// ★ 所以要把「发起了、没回来」这件事说出来，
//   并且把他该去后台填的那一串地址一起给出去。

assert.match(
  router,
  /async function unreturnedAuthorizations\(pool\)/,
  'there must be a way to tell that an authorization never came back',
);
assert.match(
  router,
  /FROM shopee_oauth_states[\s\S]{0,200}consumed_at IS NULL AND expires_at < now\(\)/,
  'an unconsumed, expired state means the browser never came back',
);
assert.match(
  router,
  /authorizationUnreturned:\s*unreturned\.get\(`\$\{shop\.shopId\}:VIDEO`\)/,
  'the video connection must carry that answer',
);
assert.match(
  router,
  /authorizationUnreturned:\s*unreturned\.get\(`\$\{shop\.shopId\}:ONLINE`\)/,
  'and so must the livestream connection',
);
assert.match(
  router,
  /authorizationUnreturned:\s*unreturned\.get\(`\$\{shopId\}:\$\{role\}`\)/,
  'and so must every application role',
);

// ★ 那块提示必须带着「该登记什么地址」——
//   光说「没回来」，读者还是不知道要改哪一条。
assert.match(
  connectionsUi,
  /apps-unreturned-url/,
  'the notice must show the address to register',
);
assert.match(
  connectionsUi,
  /unreturned\.redirectUri|status\.redirectUrl/,
  'and it must come from the configuration, not be written out by hand',
);

// ---- 出错的时候别答一坨 JSON ----
// ★ 读者是从系统里点「连接」过来的，
//   出错之后最该看见的是自己回到了哪里、出了什么事。
assert.match(
  router,
  /function redirectOAuthFailure\(res/,
  'there must be a way to send the reader back to the system',
);
assert.match(
  router,
  /redirectOAuthFailure\(res, \{ app: req\.query\.app, error: \{ code: 'SUPER_ADMIN_REQUIRED' \} \}\)/,
  'a signed-out reader must be sent back, not answered with JSON',
);
// ★ 视频与直播的回调以前是回 JSON 的 ——
//   而另外三个回调都是回一个能读的页面。
assert.match(
  router,
  /router\.get\('\/shop\/oauth\/callback'[\s\S]{0,3000}respondWithOAuthOutcome\(res, error, '视频与直播'\)/,
  'the video and livestream callback must answer with the readable page',
);

// ---- 回调不能拿会话当门槛 ----
// ★ 这三条路径都在 PUBLIC_API_PATHS 里 ——
//   卖家被平台送回来的时候人在 Shopee 的页面上，不在我们这里，
//   中间件对它们不解析会话，req.auth 永远是空的。
// ★ 所以回调里再要求「超级管理员」，
//   等于每一次回调都被自己挡回去：
//   授权在平台上走完了，令牌没落地，
//   页面上只剩一句「授权没有走完」，读者再点一次还是被挡。
// ★ 认人的东西是 state：随机、一次性、十分钟过期。
for (const [route, label] of [
  ['/shop/oauth/callback', 'video and livestream'],
  ['/erp/oauth/callback', 'ERP'],
  ['/brand-portal/oauth/callback', 'brand portal'],
]) {
  const block = routeBlock(route);
  assert.ok(
    !/SUPER_ADMIN_REQUIRED/.test(block),
    `the ${label} callback must not demand a signed-in session — it can never have one`,
  );
  assert.match(
    block,
    /logOAuthCallback\(/,
    `the ${label} callback must leave a line behind — otherwise nobody can tell what happened`,
  );
}
assert.match(
  router,
  /function logOAuthCallback\(kind/,
  'there must be a way to write that line down',
);
// ★ 回调也要能拿回 state ——
//   跨站跳转时 cookie 未必还在，
//   而新版链接把 state 放在地址里一起带回来。
assert.match(
  routeBlock('/shop/oauth/callback'),
  /req\.query\.state/,
  'the video callback must be able to read the state from the address',
);
// ★ 败在哪一步要记下来 ——
//   「没走完」有两种，读者要分开看。
assert.match(
  fs.readFileSync(path.join(ROOT, 'src', 'oauth-state-repository.js'), 'utf8'),
  /async markFailed\(\{ stateHash, code \}\)/,
  'the state must remember how the authorization failed',
);
assert.match(
  fs.readFileSync(path.join(ROOT, 'schema.sql'), 'utf8'),
  /ADD COLUMN IF NOT EXISTS failure_code TEXT/,
  'and there must be a column to keep it in',
);

// ---- 平台回授权码时叫的名字有两个 ----
// ★ 老的流程回 code，开放平台后来那套回 auth_code ——
//   只认一个的话，收到另一个名字的那一半请求会被当成「平台没给码」。
assert.match(
  router,
  /function authorizationCodeFrom\(req\)/,
  'there must be a way to read the authorization code',
);
assert.match(
  router,
  /for \(const name of \['code', 'auth_code'\]\)/,
  'and it must accept both names',
);

// ---- 没登录的时候，读者看到的是登录页，不是 JSON ----
// ★ 授权的起点是**浏览器的一次导航** ——
//   页面上就是一个普通链接。
// ★ 而登录过期的时候，读者会看到一屏代码，
//   而他刚才点的明明是「连接」。
assert.match(
  feishuAuth,
  /const OAUTH_START_PATHS = new Set\(\[[\s\S]{0,400}'\/app\/oauth\/start'/,
  'the authorization entry points must be listed',
);
assert.match(
  feishuAuth,
  /'\/shop\/oauth\/start'/,
  'and so must the video and livestream one',
);
assert.match(
  feishuAuth,
  /'\/erp\/oauth\/start'/,
  'and the erp one',
);
assert.match(
  feishuAuth,
  /OAUTH_START_PATHS\.has\(req\.path\) && wantsHtml\(req\)/,
  'and only those may answer a redirect instead of JSON',
);
assert.match(
  feishuAuth,
  /res\.redirect\(302, `\/login\?return=/,
  'the reader must be sent to the sign-in page',
);
// ★ 回调**不在**这一份里 ——
//   回调是平台送回来的，那时读者手上可能没有会话。
assert.match(
  feishuAuth,
  /const PUBLIC_API_PATHS = new Set\(\[[\s\S]{0,600}'\/shop\/oauth\/callback'/,
  'the callback must stay public',
);
assert.doesNotMatch(
  feishuAuth,
  /const OAUTH_START_PATHS = new Set\(\[[\s\S]{0,600}'\/shop\/oauth\/callback'/,
  'the callback must not be in the start list',
);

// ---- 视频与直播的授权链接要用新版 ----
// ★ 老的 /api/v2/shop/auth_partner 会把我们传的 redirect **丢掉** ——
//   它把读者停在平台自己的一个中间回调上，
//   那边只答一行 JSON（error_expire），
//   而授权链接一次也回不到我们这边。
// ★ 新版的固定地址直接收 redirect_uri，
//   授权完就跳我们给的那个地址，带 code 和 shop_id / main_account_id。
// 官方公告：open.shopee.com/announcements/902
const shopOAuthSrc = fs.readFileSync(path.join(ROOT, 'src', 'shop-oauth-service.js'), 'utf8');
assert.match(
  shopOAuthSrc,
  /buildOpenPlatformAuthorizationUrl\(\{/,
  'there must be a way to build the new authorization link',
);
assert.match(
  shopOAuthSrc,
  /buildOpenPlatformAuthorizationUrl\(\{[\s\S]{0,300}state,/,
  'and the state must travel with it',
);
assert.match(
  shopOAuthSrc,
  /buildOpenPlatformAuthorizationUrl\(\{[\s\S]{0,300}authType: spec\.authType \|\| 'seller'/,
  'and the role of who is being authorized',
);
// ★ 只有视频与直播换 ——
//   别的应用走老链接是通的（它们授权成功过），
//   把能通的路换掉是拿已经好的东西冒险。
assert.doesNotMatch(
  shopOAuthSrc,
  /buildAuthorizationUrl\(/,
  'the video and livestream link must not be the old one',
);

// ★ 新版链接本身：地址与参数
const authClientSrc = fs.readFileSync(path.join(ROOT, 'src', 'auth-client.js'), 'utf8');
assert.match(
  authClientSrc,
  /buildOpenPlatformAuthorizationUrl\(\{/,
  'the link builder must exist',
);
assert.match(
  authClientSrc,
  /https:\/\/open\.shopee\.com/,
  'the fixed address is open.shopee.com',
);
assert.match(
  authClientSrc,
  /response_type: 'code'/,
  'the response type is code',
);
assert.match(
  authClientSrc,
  /redirect_uri: String\(redirectUri\)/,
  'and the callback address travels with it',
);
assert.match(
  authClientSrc,
  /auth_type: String\(authType \|\| 'seller'\)/,
  'and who is being authorized',
);
// ★ 新版**不签名** —— 它是一条链接，不是一次 API 调用。
assert.doesNotMatch(
  authClientSrc,
  /buildOpenPlatformAuthorizationUrl[\s\S]{0,900}signPublicRequest\(/,
  'the new link must not be signed',
);

// ---- state 也要能从回调参数里取 ----
// ★ 平台会把它原样带回来，
//   而跨站跳转时 cookie 未必还在。
assert.match(
  router,
  /parseShopCookie\(req\.headers\.cookie, SHOP_OAUTH_COOKIE\)[\s\S]{0,120}req\.query\.state/,
  'the state must also be readable from the callback',
);

// ---- 域名预检得问对链接 ----
// ★ 它问的两条，各管一件事：
//   ① 真正发出去的那条 —— 问「能不能走通」
//   ② 新版那条 —— 问「域名对不对」
// ★ 问错了等于没问：
//   老的那条把地址丢掉、转到平台自己的回调上去，
//   所以域名对不上时它不会报错 ——
//   预检永远答「一致」，人被放过去撞墙。
const appOAuthSrc = fs.readFileSync(path.join(ROOT, 'src', 'app-oauth-service.js'), 'utf8');
assert.match(
  appOAuthSrc,
  /const sentUrl = authClient\.buildAuthorizationUrl\(\{ redirectUri \}\)/,
  'the check must ask about the link that is actually sent',
);
assert.match(
  appOAuthSrc,
  /const probeUrl = authClient\.buildOpenPlatformAuthorizationUrl\(\{/,
  'and also the newer one, which does answer a wrong domain',
);
assert.match(
  appOAuthSrc,
  /const ok = sent\.ok && probe\.ok/,
  'both must pass',
);
assert.match(
  appOAuthSrc,
  /platformSaid: probe\.platformSaid \|\| sent\.platformSaid \|\| null/,
  "and the platform's own words must come back",
);

// ---- 令牌刷新失败不等于授权失效 ----
// ★ 4 小时 access_token 到期是正常轮换；网络超时、限流、5xx 也只应重试。
//   只有平台明确拒绝令牌时才显示「授权已失效」并提供重新授权入口。
assert.match(
  connectionsUi,
  /const refreshBroken = Boolean\(status\.tokenRefreshError\)/,
  'the page must notice a token the platform no longer honours',
);
assert.match(
  connectionsUi,
  /reauthRequired\) state = stateBadge\(t\('authorizationExpired'\), 'error'\)/,
  'only an explicitly rejected authorization must be marked as lapsed',
);
assert.match(
  connectionsUi,
  /const pending = configured && \(!authorized \|\| reauthRequired\)/,
  'temporary refresh failures must not ask the reader to authorize again',
);
// ★ 2026-12-07：3PF 场景下「重新授权」要先确认再跳转
//   （同一卖家账号下勾漏一家，那家就仍然是未授权），
//   所以它从三元表达式变成了一个带 data-reconnect-* 的按钮。
//   文字仍然要分清楚是「重新授权」还是「连接」。
assert.match(
  connectionsUi,
  /isReconnect[\s\S]{0,400}t\('reconnect'\)/,
  'and the button must say what it will do',
);
assert.match(
  connectionsUi,
  /<a class="apps-connect" href="\$\{esc\(connectUrl\(connection, shop\.shopId\)\)\}">\$\{esc\(t\('connect'\)\)\}<\/a>/,
  'and a shop that is simply not authorized yet still gets a plain connect link',
);

// ---- 报错的话要说清楚是哪一种 ----
assert.match(
  indexJs,
  /refresh token or shop_id is wrong\|invalid access_\?token|token expired/,
  'a dead token must be told apart from a missing permission',
);
assert.match(
  indexJs,
  /需要重新授权一次/,
  'and the reader must be told to authorize again',
);
assert.match(
  indexJs,
  /没有该接口的权限，需要去开放平台/,
  'while a missing permission must point at the console',
);

// ---- 读数据之前，先把这个店所有应用的令牌换一遍 ----
// ★ 在开放平台给一个应用重新授权，
//   同一个店其它应用的旧 refresh_token 会一起作废。
// ★ 所以读者刚授权完、点一次「读取数据」时，
//   所有应用都应该换成新的 ——
//   而不是每授权一个就作废上一个。
const syncRouterSrc = fs.readFileSync(path.join(ROOT, 'src', 'manual-data-sync-router.js'), 'utf8');
const syncOrdersSrc = fs.readFileSync(path.join(ROOT, 'src', 'sync-orders.js'), 'utf8');
const ordersUi = fs.readFileSync(path.join(webDir, 'shop-orders-ui-v1.js'), 'utf8');
assert.match(
  syncRouterSrc,
  /const refreshEveryToken = async \(runtime, shopId\)/,
  'there must be a way to refresh every token of a shop',
);
assert.match(
  syncRouterSrc,
  /await refreshEveryToken\(runtime, shopId\);/,
  'and it must happen before the data is read',
);
assert.match(
  syncRouterSrc,
  /for \(const role of roles\) \{[\s\S]{0,200}tokenManager\.refresh\(\{ appRole: role, shopId \}\)/,
  'every application must be refreshed',
);
// ★ 刷不动的不能挡住读数据 ——
//   令牌上记着错误，页面上会说话。
assert.match(
  syncRouterSrc,
  /catch \(error\) \{\s*\/\/ 刷不动不是这里要处理的事/,
  'a token that will not refresh must not stop the read',
);

// ---- 订单页 ----
// ★ 页面上的数字分三类，不能混：
//   订单数（平台一直给）、金额（平台只在被要求时才给）、
//   取消掉的（不算营业额）。
// ★ 而「有金额的订单」和「订单总数」是两个数 ——
//   不然读者看到「金额 0」会以为没有订单。

assert.match(
  indexHtml,
  /data-view="orders"/,
  'the sidebar must have the orders',
);
assert.match(
  indexHtml,
  /id="view-orders"/,
  'and a view to hold it',
);
assert.match(
  indexJs,
  /async function loadOrders\(\)/,
  'there must be something that reads it',
);
assert.match(
  indexJs,
  /\/orders\/summary\?/,
  'and it must ask for the summary',
);
assert.match(
  indexJs,
  /'overview', 'store', 'ads', 'funnel', 'orders'/,
  'and the view must be one the page remembers',
);
// ★ 金额必须按币种分开 ——
//   几家店的货币不同，加起来那个数什么都不是。
assert.match(
  router,
  /byCurrency: \[\.\.\.byCurrency\.values\(\)\]/,
  'the amounts must be kept apart per currency',
);
// ★ 状态表和按天表也一样 ——
//   它们原来各自有一个「金额」列，
//   而那个列是把不同货币的数加在一起的。
//   一家店的 IDR 加上另一家店的 MYR，
//   得到的那个数什么都不是。
assert.match(
  router,
  /const statusKey = `\$\{statusCode\}\|\$\{row\.currency\}`/,
  'a status row must be a status and a currency',
);
assert.match(
  router,
  /const dayKey = `\$\{row\.event_date\}\|\$\{row\.currency\}`/,
  'and so must a day',
);
assert.match(
  ordersUi,
  /<td>\$\{esc\(row\.currency \|\| ''\)\}<\/td>/,
  'and the page must show which currency each row is in',
);
assert.match(
  router,
  /ordersWithoutAmount: orders - withAmount/,
  'and the reader must be told how many orders had no amount',
);
// ★ 营业额只算真的收到了钱的那些 ——
//   页面上写着「取消掉的订单不算营业额」，
//   代码就必须真的不算，
//   不然那一行字就是在骗读者。
const revenueSet = router.match(/const REVENUE_ORDER_STATUSES = new Set\(\[([\s\S]*?)\]\);/);
assert.ok(revenueSet, 'the router must know which statuses count as revenue');
assert.ok(
  revenueSet[1].includes("'COMPLETED'") && revenueSet[1].includes("'SHIPPED'"),
  'a paid order counts as revenue',
);
assert.ok(
  !revenueSet[1].includes('CANCELLED')
    && !revenueSet[1].includes('UNPAID')
    && !revenueSet[1].includes('TO_RETURN'),
  'but a cancelled, unpaid or returning order does not',
);
assert.match(
  router,
  /if \(isBaseRevenue\) \{\s*currency\.amount \+= baseAmount;/,
  'the turnover per currency must leave the cancelled ones out',
);
assert.match(
  router,
  /if \(isBaseRevenue\) \{\s*day\.paidOrders \+= baseCount;\s*day\.gmv \+= baseAmount;/,
  'and so must the amount of every single day',
);
assert.match(
  router,
  /if \(isBaseCancelled\) cancelled \+= baseCount;/,
  'while the cancelled ones must still be counted as cancelled',
);
assert.match(
  indexHtml,
  /取消掉的、还没付的、要退的都不算营业额/,
  'and the page must say so',
);
// ★ 订单明细里的店铺要显示名字，不是编号 ——
//   postgres 把 bigint 当字符串送回来，
//   而名字那张表是按数字建的，
//   不转一下就查不到，
//   页面上那一列就是一串数字。
assert.match(
  router,
  /shopName: names\.get\(Number\(row\.shop_id\)\) \|\| row\.shop_id/,
  'an order row must carry the name of its shop',
);
// ★ 抓取时要**明说**要哪些字段 ——
//   不说，平台只给二十个基础字段，金额和商品都不在里面。
assert.match(
  syncOrdersSrc,
  /response_optional_fields: 'total_amount,item_list'/,
  'the order detail call must ask for the amount and the goods',
);
assert.match(
  syncOrdersSrc,
  /total_amount \?\? row\.escrow_amount/,
  'and the amount must be read from the field the platform documents',
);
assert.match(
  syncOrdersSrc,
  /Array\.isArray\(row\.item_list\)/,
  'and the goods likewise',
);

// ---- 回调提示函数存在且被调用 ----

assert.match(indexJs, /function showOauthCallbackNotice\(\)/, '首页缺少回调提示函数');
assert.match(
  indexJs,
  /async function init\(\)\s*\{[\s\S]{0,200}showOauthCallbackNotice\(\)/,
  'init 必须调用回调提示函数',
);

// ---- 参数消费后从地址栏移除 ----

assert.match(
  indexJs,
  /history\.replaceState/,
  '首页消费参数后必须清理地址栏，避免刷新时重复提示',
);
assert.match(
  connectionsHtml,
  /history\.replaceState/,
  '接入页消费参数后必须清理地址栏',
);

// ---- 首页入口指向设置页里的平台接入页签 ----

// 平台接入入口搬到了设置页里：侧边栏一个「设置」入口，页内用页签切换。
const authUi = fs.readFileSync(path.join(webDir, 'auth-ui-v1.js'), 'utf8');
assert.match(indexHtml, /data-settings-tab="platform"/, '设置页必须有平台接入页签');
// 入口是一扇窗，不是一次离开：看一眼哪个平台接上了，不该为此离开这个系统。
assert.doesNotMatch(indexHtml, /href="\/connections"/, '侧边栏的入口不应把读者带离这个系统');
// 入口要留在设置页里，侧边栏只留一个「设置」入口，不能散落到别处
const sideNav = indexHtml.slice(indexHtml.indexOf('<nav class="side-nav"'), indexHtml.indexOf('</nav>'));
assert.match(sideNav, /data-view="settings"/, '设置入口必须在侧边栏内');
assert.doesNotMatch(indexHtml.slice(0, indexHtml.indexOf('<aside')), /href="\/connections"/, '侧边栏之外不应再有接入页链接');

// ---- 视频与直播的令牌记在「人」身上，状态要按人去找 ----
// ★ 授权成功后，令牌是按店主本人的编号存的，
//   而店本身有另一个编号。
// ★ 按店号去问「授权了没有」，
//   答案永远是「没有」——
//   读者于是刚授权完就被告知「还是需要重新授权」。
const shopOauthSrc = fs.readFileSync(path.join(ROOT, 'src', 'shop-oauth-service.js'), 'utf8');
const appOauthSrc = fs.readFileSync(path.join(ROOT, 'src', 'app-oauth-service.js'), 'utf8');
assert.match(
  shopOauthSrc,
  /LEFT JOIN shopee_app_tokens t ON t\.app_role=\$2 AND t\.shop_id=p\.\$\{spec\.userColumn\}/,
  'the video and livestream status must look for the token of the person behind the shop',
);
assert.match(
  appOauthSrc,
  /JOIN shopee_shop_profiles p ON p\.\$\{personColumn\}=t\.shop_id/,
  'and so must the application status',
);
// ★ 平台在不同版本里用过不同的名字 ——
//   认全了，别因为名字对不上而把一次成功的授权当成没有。
assert.match(
  shopOauthSrc,
  /'shop_id_list', 'authorized_shop_ids', 'authorized_shops'/,
  'the authorized shops must be read under every name the platform uses',
);
assert.match(
  shopOauthSrc,
  /'user_id_list', 'authorized_user_ids'/,
  'and so must the authorized people',
);

console.log('Shopee analytics platform connection links contract: ok');

