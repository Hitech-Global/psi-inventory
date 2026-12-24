'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const srcDir = path.join(__dirname, '..', 'src');
const webDir = path.join(__dirname, '..', 'web');

/**
 * Load the panel in a window of its own and hand back its shop renderer.
 *
 * The panel is written for the browser, so it is loaded the way the browser
 * loads it — as a function with a window to put itself on — rather than
 * being pulled apart and reassembled.
 */
function loadPanelRenderer() {
  const source = fs.readFileSync(path.join(webDir, 'shop-connections-ui-v1.js'), 'utf8');
  const fakeWindow = {};
  new Function('window', source)(fakeWindow);
  assert.ok(fakeWindow.ShopeeShopConnections, 'the panel must put itself on the window');
  return fakeWindow.ShopeeShopConnections.renderShop;
}

/**
 * The panel as a reader sees it: the applications said first, then the
 * shops under them.
 */
function loadPanelBody() {
  const source = fs.readFileSync(path.join(webDir, 'shop-connections-ui-v1.js'), 'utf8');
  const fakeWindow = {};
  new Function('window', source)(fakeWindow);
  return fakeWindow.ShopeeShopConnections.renderBody;
}

test('the connections state is served for every shop in one request', () => {
  const router = fs.readFileSync(path.join(srcDir, 'http-router.js'), 'utf8');
  assert.ok(router.includes("router.get('/shop-connections'"), 'the endpoint must exist');
  assert.ok(router.includes('getShopConnectionCoverage'), 'the coverage must be gathered in one pass');
  assert.ok(router.includes('authorizedShopIds') || router.includes('req.auth.shopIds'), 'the endpoint must respect shop access');
});

test('the settings menu carries both entries', () => {
  const auth = fs.readFileSync(path.join(webDir, 'auth-ui-v1.js'), 'utf8');
  const index = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  // ★ 一个入口就够了。
  //   以前有两个：「店铺接口」与「平台接入」—— 开的是同一个窗口，
  //   两个名字指同一件事，读者得猜哪个才是那个。
  //   现在平台接入内嵌在设置页的「平台接入」页签里。
  assert.ok(index.includes('data-settings-tab="platform"'), 'the platform connections entry must exist');
  assert.ok(!index.includes('data-side-action="shop-connections"'), 'the duplicate entry is still there');
  // 那个面板里 Shopee 与 TikTok Shop 各占一页签。
  const platform = fs.readFileSync(path.join(webDir, 'platform-connections-ui-v1.js'), 'utf8');
  assert.ok(platform.includes('data-platform-tab="shopee"'), 'the Shopee tab must exist');
  assert.ok(platform.includes('data-platform-tab="tiktok"'), 'the TikTok tab must exist');
  // 独立页面已经并进那个面板了 —— 那个地址把人送回首页并打开它。
  const server = fs.readFileSync(path.join(webDir, '..', 'src', 'standalone-server.js'), 'utf8');
  assert.ok(server.includes('/?panel=connections'), 'the old address does not open the panel');
  // 用户管理 / 角色管理内嵌在设置页的两个页签里，由 auth-ui 控制显隐。
  assert.ok(auth.includes('settings-tab'), 'the administrative tabs must be reachable');
  // The reader's own menu went to the top right, beside the language and
  // the state of the data sources.
  assert.ok(auth.includes("querySelector('#appTopTools')"), 'the reader menu must sit at the top right');
});

test('the toolbar link to the connections page is gone', () => {
  const index = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  const platformPage = fs.readFileSync(path.join(webDir, 'connections.html'), 'utf8');
  assert.ok(!index.includes('id="connectionsLink"'), 'the toolbar link must be removed');
  // The panel's script is loaded by both: the window over the
  // application reads the shop connections with it, so that the two
  // cannot drift apart.
  assert.ok(index.includes('shop-connections-ui-v1.js'), 'the application must load the panel script');
  assert.ok(platformPage.includes('shop-connections-ui-v1.js'), 'the platform page must load the panel script');
});

test('the shop page no longer carries its own authorization buttons', () => {
  const index = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
  assert.ok(!index.includes('storeErpAction'), 'the ERP button must be gone from the shop page');
  assert.ok(!index.includes('storeBrandPortalAction'), 'the Brand Portal button must be gone from the shop page');
  assert.ok(!app.includes('renderErpAction'), 'the dead renderer must be gone');
  assert.ok(!app.includes('renderBrandPortalAction'), 'the dead renderer must be gone');
});

test('the shop page still says when its figures are incomplete, and that label leads to the panel', () => {
  const index = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
  assert.ok(index.includes('id="storeBiStatus"'), 'the label must stay on the shop page');
  assert.ok(app.includes('goToPlatformConnections'), 'the label must lead to where the platforms are connected');
  assert.ok(app.includes('ShopeePlatformConnections'), 'that place must be the window over the application');
});

test('the panel escapes what it renders', () => {
  const panel = fs.readFileSync(path.join(webDir, 'shop-connections-ui-v1.js'), 'utf8');
  const match = panel.match(/function esc\(value\) \{[\s\S]*?\n  \}/);
  assert.ok(match, 'the panel must escape what it renders');
  const fn = new Function(`return (${match[0].replace('function esc', 'function')})`)();
  const escaped = fn('<script>"x" & \'y\'</script>');
  // The angle brackets, the ampersand and the quotes must all be entities.
  assert.ok(escaped.includes('&lt;script&gt;'), 'the angle brackets must be escaped');
  assert.ok(escaped.includes('&amp;'), 'the ampersand must be escaped');
  assert.ok(escaped.includes('&quot;x&quot;'), 'the double quotes must be escaped');
  assert.ok(escaped.includes('&#039;y&#039;'), 'the single quote must be escaped');
  assert.ok(!escaped.includes('<script>'), 'no raw tag may survive');
});

test('the panel says what is missing and what can be done about it', () => {
  const renderShop = loadPanelRenderer();

  const empty = renderShop({
    shopId: 1326456001,
    displayName: 'Shop A',
    countryName: 'Indonesia',
    brandName: 'Netac',
    shopBi: { days: 0, latestDate: null },
    livestream: { days: 0, latestDate: null },
    returns: { rows: 0, latestDate: null },
    erp: { credentialConfigured: true, tokenPresent: false, redirectUrl: 'https://x/cb' },
    brandPortal: { credentialConfigured: true, tokenPresent: false, redirectUrl: 'https://x/cb' },
  });
  assert.ok(empty.includes('待授权'), 'a shop with nothing connected must be waiting for one');
  assert.ok(empty.includes('data-connect="erp"'), 'the returns connection must be offered');
  assert.ok(empty.includes('data-connect="brand-portal"'), 'the shop report connection must be offered');
  assert.ok(empty.includes('Indonesia · Netac · Shop A'), 'the shop must be named');

  const connected = renderShop({
    shopId: 1,
    displayName: 'Shop B',
    shopBi: { days: 30, latestDate: '2026-11-01' },
    livestream: { days: 30, latestDate: '2026-11-01' },
    returns: { rows: 12, latestDate: '2026-11-01' },
    erp: { credentialConfigured: true, tokenPresent: true, tokenExpiresAt: '2026-12-01T00:00:00Z' },
    brandPortal: { credentialConfigured: true, tokenPresent: true },
  });
  assert.ok(connected.includes('已同步 30 天'), 'a connected shop must say so');
  assert.ok(!connected.includes('data-connect='), 'a connected shop must not be offered a connection');
});

test('a shop whose credential is missing is told that before being offered a button', () => {
  const renderShop = loadPanelRenderer();

  const rendered = renderShop({
    shopId: 1,
    displayName: 'Shop C',
    shopBi: { days: 0 },
    livestream: { days: 0 },
    returns: { rows: 0 },
    erp: { credentialConfigured: false, tokenPresent: false },
    brandPortal: { credentialConfigured: false, tokenPresent: false },
  });
  assert.ok(rendered.includes('未配置凭据'), 'the missing credential must be named');
  assert.ok(!rendered.includes('data-connect='), 'no button may be offered when it cannot work');
});

test('a connected shop is told it needs no attention, not when its token expires', () => {
  const renderShop = loadPanelRenderer();
  const rendered = renderShop({
    shopId: 1,
    displayName: 'Shop D',
    shopBi: { days: 30, latestDate: '2026-11-01' },
    livestream: { days: 30 },
    returns: { rows: 5 },
    erp: { credentialConfigured: true, tokenPresent: true, tokenExpiresAt: '2026-11-02T10:10:00Z' },
    brandPortal: { credentialConfigured: true, tokenPresent: true },
  });
  // The access token is replaced every few hours; showing its expiry would
  // read as a deadline the reader has to act on.
  assert.ok(!rendered.includes('令牌到期'), 'the access token expiry must not be shown');
  assert.ok(rendered.includes('自动续期'), 'the reader must be told nothing is needed');
});

test('a rejected authorization is marked as needing the authorization again', () => {
  const renderShop = loadPanelRenderer();
  const rendered = renderShop({
    shopId: 1,
    displayName: 'Shop E',
    shopBi: { days: 0 },
    livestream: { days: 0 },
    returns: { rows: 0 },
    erp: { credentialConfigured: true, tokenPresent: true, tokenRefreshError: 'invalid refresh token', tokenNeedsReauthorization: true },
    brandPortal: { credentialConfigured: true, tokenPresent: true, tokenRefreshError: 'invalid refresh token', tokenNeedsReauthorization: true },
  });
  assert.ok(rendered.includes('需重新授权'), 'the rejected authorization must be marked');
  assert.ok(rendered.includes('重新授权'), 'a way to fix it must be offered');
});

test('a temporary renewal failure only asks for a retry, not reauthorization', () => {
  const renderShop = loadPanelRenderer();
  const rendered = renderShop({
    shopId: 1,
    displayName: 'Shop F',
    shopBi: { days: 0 },
    livestream: { days: 0 },
    returns: { rows: 0 },
    erp: { credentialConfigured: true, tokenPresent: true, tokenRefreshError: 'upstream timeout', tokenNeedsReauthorization: false },
    brandPortal: { credentialConfigured: true, tokenPresent: true, tokenRefreshError: 'upstream timeout', tokenNeedsReauthorization: false },
  });
  assert.ok(rendered.includes('续期重试中'), 'a temporary failure must be marked for retry');
  assert.ok(!rendered.includes('需重新授权'), 'a temporary failure must not demand reauthorization');
});

test('the panel says why the Brand Portal connection may be refused', () => {
  // The note about the application is said once, above the shops: the
  // same paragraph under every shop is a paragraph nobody reads.
  const rendered = loadPanelBody()({
    shops: [{
      shopId: 1,
      displayName: 'Shop F',
      shopBi: { days: 0 },
      livestream: { days: 0 },
      returns: { rows: 0 },
      erp: { credentialConfigured: true, tokenPresent: false, redirectUrl: 'https://x/cb' },
      brandPortal: { credentialConfigured: true, tokenPresent: false, redirectUrl: 'https://x/cb' },
    }],
  });
  // Shopee only opens Brand Portal to official and mall sellers. Saying so
  // here saves the reader from meeting a page that says "all linked
  // principals are inactive" and wondering what they did wrong.
  assert.ok(rendered.includes('Brand Portal'), 'the hint must name the connection');
  assert.ok(rendered.includes('官方店'), 'the hint must name who can use it');
  // ★ 2026-12-05 官方公告（Brand Portal Service OpenAPI）写明
  //   Indonesia 在支持站点内，
  //   v2.principal.get_shop_sales_performance_detail 返回
  //   unique_visitors / product_views / product_clicks / 转化率 ——
  //   正是访客那一组。★ 所以提示**不能**再把人支去别处。
  assert.ok(rendered.includes('访客'), 'the hint must say that this connection gives the visitors');
  assert.ok(rendered.includes('get_shop_sales_performance_detail'),
    'and it must name the endpoint that gives them');
  // The sign-in page asks for credentials differently from every other
  // Shopee sign-in, so the hint has to say which ones.
  assert.ok(rendered.includes('重设密码'), 'the hint must say how to reset the password');
  assert.ok(rendered.includes('Key Account Manager'), 'the hint must say how to get access at all');
  // ★★★ 2026-12-06 实测推翻了一条旧结论 ——
  //   以前这里写「授权页要填卖家中心同一套账号密码（账号名:main）」，
  //   那是**错的**。
  //   跟完授权页的整条跳转链，看平台账号系统的 JS bundle：
  //     auth_type=seller    → login_types=[1,4,2]（邮箱·手机·用户名都行）
  //     auth_type=user      → login_types=[1]
  //     auth_type=principal → login_types=[6]
  //   而 bundle 里写得很直白：
  //     type:6 → value:"sla_account_type_brand_portal"
  //     isOnlySupportBrandPortal = isAccountTypeBrandPortal && 1 === loginTypesArr.length
  //   ⇒ 这一页是**专用的 Brand Portal 登录页**，
  //     卖家中心的邮箱登录在这里登不进去（不是密码错）。
  //   ★ 所以提示不能再说「卖家中心同一套账号」。
  assert.ok(rendered.includes('login_types=[6]'),
    'the hint must say that this page takes a different kind of account');
  assert.ok(rendered.includes('Brand Portal Account'),
    'and it must name the account type the page expects');
  assert.ok(!rendered.includes('卖家中心同一套账号'),
    'the old claim — that the seller centre credentials work here — is false and must go');
  assert.ok(!rendered.includes('账号名:main'),
    'and so is the claim that a main account is written that way');
  // ★ 登录后的几种提示含义不同，读者要能分辨 ——
  assert.ok(rendered.includes('All linked principals are inactive'),
    'the hint must name the error that means the brand side is not ready');
  assert.ok(rendered.includes('Internal user login is not supported'),
    'and the one that means the account is an internal one');
  // ★ 撇号在渲染时被转义成 &#039;（esc 把 ' 也转了）——
  //   所以这里查的是转义后的形式。
  assert.ok(rendered.includes('have permission to authorize this app'),
    'and the one that means the account has no authorising role');
  // ★ 平台要求先重设密码的情形，也要说 ——
  assert.ok(rendered.includes('我们已保护您的帐户'),
    'the hint must name the notice that asks for a password reset');
});

test('a shop that already has its report does not need the hint', () => {
  const renderShop = loadPanelRenderer();
  const rendered = renderShop({
    shopId: 1,
    displayName: 'Shop G',
    shopBi: { days: 30, latestDate: '2026-11-01' },
    livestream: { days: 30 },
    returns: { rows: 5 },
    erp: { credentialConfigured: true, tokenPresent: true },
    brandPortal: { credentialConfigured: true, tokenPresent: true },
  });
  assert.ok(!rendered.includes('connections-hint'), 'a connected shop needs no hint');
});

test('the panel says that a returns token belongs to one shop', () => {
  const rendered = loadPanelBody()({
    shops: [{
      shopId: 1101364305,
      displayName: 'Shop H',
      shopBi: { days: 0 },
      livestream: { days: 0 },
      returns: { rows: 0 },
      erp: { credentialConfigured: true, tokenPresent: false, redirectUrl: 'https://x/cb' },
      brandPortal: { credentialConfigured: true, tokenPresent: false, redirectUrl: 'https://x/cb' },
    }],
  });
  // The token covers only the shops ticked on Shopee's page, so a shop under
  // another account never connects however often the authorization is
  // repeated. Saying that saves the reader from trying again.
  assert.ok(rendered.includes('ERP'), 'the hint must name the connection');
  assert.ok(rendered.includes('令牌只覆盖'), 'the hint must say what the token covers');
});

test('two shops with similar names are told apart by what they carry', () => {
  const renderShop = loadPanelRenderer();
  const rendered = renderShop({
    shopId: 1101364305,
    displayName: 'Redragon Indonesia Official',
    countryName: 'Indonesia',
    brandName: 'Redragon',
    importSourceShopName: 'REDRAGON Indonesia Official Store',
    dataSourceCapability: 'MANUAL_IMPORT',
    shopBi: { days: 0 },
    livestream: { days: 0 },
    returns: { rows: 0 },
    erp: { credentialConfigured: true, tokenPresent: false, redirectUrl: 'https://x/cb' },
    brandPortal: { credentialConfigured: true, tokenPresent: false, redirectUrl: 'https://x/cb' },
  });
  // The number tells the two shops apart, and the name it was registered
  // under says why there are two of them at all.
  assert.ok(rendered.includes('1101364305'), 'the shop number must be shown');
  assert.ok(rendered.includes('REDRAGON Indonesia Official Store'), 'the name it was registered under must be shown');
  assert.ok(rendered.includes('仅手动导入'), 'how its data arrives must be shown');
});
