/**
 * 用真实接口的数据跑一遍新的渲染逻辑。
 * 在生产机容器内跑 —— 那里才有真实数据与真实凭据。
 *
 * ★ 走的是**页面自己的那条路** ——
 *   喂给 fetch 真实接口的返回，然后调 open()，
 *   让页面照常渲染，最后读它写进 DOM 的东西。
 *   ★ 而不是把内部函数抠出来调 ——
 *     那些函数在 IIFE 里面，外部拿不到；
 *     而「页面自己能不能渲染出来」才是真正要验的事。
 */
const path = require('path');
const fs = require('fs');
const vm = require('vm');

const WEB = process.argv[2] || '/app/shopee-analytics/web';
const API = 'http://127.0.0.1:3090/api/shopee-analytics';

function makeElement() {
  return {
    innerHTML: '', textContent: '', value: '', dataset: {}, style: {},
    options: [],
    children: [], classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {}, appendChild() {},
    setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
    closest() { return null; }, focus() {},
  };
}

async function main() {
  // ★ 走**数据库**取真实数据，不走 HTTP ——
  //   容器内的请求没有登录态，/shops 会按权限过滤成 0 家。
  //   而这里要验的是「真实数据下渲染对不对」。
  const { Client } = require('pg');
  const db = new Client({
    host: process.env.SHOPEE_ANALYTICS_PGHOST,
    port: Number(process.env.SHOPEE_ANALYTICS_PGPORT || 5432),
    user: process.env.SHOPEE_ANALYTICS_PGUSER,
    database: process.env.SHOPEE_ANALYTICS_PGDATABASE,
    password: process.env.SHOPEE_ANALYTICS_PGPASSWORD,
  });
  await db.connect();
  const shopsRows = (await db.query(
    'select shop_id, display_name, operator_label, country_code, country_name, brand_code, brand_name, currency, timezone, active from shopee_shop_profiles order by sort_order, shop_id'
  )).rows;
  const shops = shopsRows.map(row => ({
    shopId: Number(row.shop_id), displayName: row.display_name, operatorLabel: row.operator_label,
    countryCode: row.country_code, countryName: row.country_name,
    brandCode: row.brand_code, brandName: row.brand_name,
    currency: row.currency, timezone: row.timezone, active: row.active,
  }));
  // ★ 令牌是**加密**存的（token_blob / token_iv / token_tag），
  //   表里没有明文的「有没有令牌」那一列 ——
  //   有没有，看 token_blob 在不在。
  // ★ 而角色那一列叫 app_role，不是 role。
  const tokenRows = (await db.query(
    "select shop_id, app_role, token_blob, expires_at, refresh_error from shopee_app_tokens"
  )).rows;
  const statuses = tokenRows.map(row => ({
    shopId: Number(row.shop_id), role: row.app_role,
    credentialConfigured: true,
    tokenPresent: Boolean(row.token_blob),
    tokenExpiresAt: row.expires_at,
    tokenRefreshError: row.refresh_error || null,
  }));
  // 目录：按后台 App List 的原样
  const backend = require('/app/shopee-analytics/src/backend-applications');
  // 目录（与 http-router.js 里构造的那几份一样）
  const appNames = Object.fromEntries(Object.entries(backend.BACKEND_APPLICATIONS)
    .map(([key, app]) => [key, app.backendName]));
  const appCategories = Object.fromEntries(Object.entries(backend.BACKEND_APPLICATIONS)
    .map(([key, app]) => [key, app.appCategory]));
  const appPartnerIds = Object.fromEntries(Object.entries(backend.BACKEND_APPLICATIONS)
    .map(([key, app]) => [key, { live: app.livePartnerId, test: app.testPartnerId }]));
  const appAvailability = Object.fromEntries(Object.keys(backend.BACKEND_APPLICATIONS)
    .map(key => [key, backend.applicationDataAvailability(key)]));
  const appUnavailable = {};
  for (const [key, role] of Object.entries(backend.BACKEND_TO_ROLE)) {
    const capabilities = backend.ROLE_CAPABILITIES[role] || [];
    const unusable = capabilities.filter(k => (backend.CAPABILITY_ENDPOINTS[k] || {}).unavailable);
    if (!unusable.length) continue;
    appUnavailable[key] = {
      count: unusable.length, total: capabilities.length,
      capabilities: unusable.map(k => {
        const endpoint = backend.CAPABILITY_ENDPOINTS[k] || {};
        return {
          key: k, reason: endpoint.unavailableReason || endpoint.unavailable || null,
          note: endpoint.note || null, alternative: endpoint.alternative || null,
          endpointPath: endpoint.path || null,
        };
      }),
    };
  }
  const callbackDomains = Object.fromEntries(Object.entries(backend.BACKEND_TO_ROLE)
    .map(([key]) => [key, 'analytics.hitechanalysis.top']));
  const conns = shops.map(shop => ({
    shopId: shop.shopId, displayName: shop.displayName,
    countryName: shop.countryName, brandName: shop.brandName,
    applicationNames: appNames,
    applicationCategories: appCategories,
    applicationPartnerIds: appPartnerIds,
    applicationUnavailable: appUnavailable,
    applicationAvailability: appAvailability,
    roleLabels: backend.ROLE_LABELS,
    callbackDomains,
    shopBi: { days: 0, latestDate: null },
    livestream: { days: 0, latestDate: null },
    erp: { credentialConfigured: true, tokenPresent: false, redirectUrl: null },
    brandPortal: { credentialConfigured: true, tokenPresent: false, redirectUrl: null },
    video: { credentialConfigured: true, tokenPresent: false, redirectUrl: null },
    online: { credentialConfigured: true, tokenPresent: false, redirectUrl: null },
  }));
  await db.end();
  const shopsPayload = { shops };
  const connPayload = { shops: conns };
  const statusPayload = { apps: statuses };
  console.log('真实数据：店铺', shops.length, '家 · 应用状态', statuses.length, '条 · 店铺连接', conns.length, '条');

  const source = fs.readFileSync(path.join(WEB, 'platform-connections-ui-v1.js'), 'utf8');

  // 一个够用的浏览器：元素按选择器存着，querySelector 能找到。
  const registry = new Map();
  const names = [
    'platformAppsTable', 'platformAppsSummary', 'platformAppsHead', 'platformAppsGroups',
    'platformAppsCallbackDomain', 'platformAppsNote', 'platformRedirectNote', 'platformAppsFilter',
    'platformAppsCatalogue', 'platformAppsCatalogueTable', 'platformAppsCatalogueCount',
    'platformShopeeApps', 'platformShopeeState', 'platformShopeeDetail', 'platformShopeeNote',
    'platformConnectionsTitle', 'platformConnectionsSub', 'platformConnectionsRefresh',
    'platformConnectionsNote', 'platformShopByShop', 'platformShopByShopBody', 'platformShopAdd',
    'shopAddCountry', 'shopAddBrand', 'shopAddName', 'shopAddSubmit', 'shopAddError',
  ];
  const elements = {};
  for (const name of names) {
    elements[name] = makeElement();
    registry.set('#' + name, elements[name]);
  }

  const document = {
    body: makeElement(),
    documentElement: makeElement(),
    createElement: () => makeElement(),
    getElementById: id => registry.get('#' + id) || null,
    querySelector: sel => registry.get(sel) || null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const sandbox = {
    console,
    window: {},
    document,
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { href: 'http://localhost/', search: '', pathname: '/', hash: '', origin: 'http://localhost' },
    navigator: { language: 'zh-CN' },
    fetch: async (url) => {
      const u = String(url || '');
      if (u.includes('/app/status-all')) return { ok: true, json: async () => statusPayload };
      if (u.includes('/shop-connections')) return { ok: true, json: async () => connPayload };
      if (u.includes('/shops')) return { ok: true, json: async () => shopsPayload };
      return { ok: true, json: async () => ({}) };
    },
    setTimeout: (fn) => { try { fn(); } catch (e) { console.error('timeout err', e); } return 0; },
    clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.document = document;
  sandbox.window.sessionStorage = sandbox.sessionStorage;
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.window.location = sandbox.location;
  sandbox.window.fetch = sandbox.fetch;

  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);

  const api = sandbox.window.ShopeePlatformConnections;
  if (!api) throw new Error('the window was not handed to the page');

  api.open();
  // open() 是异步的（它去取数据）；等它把表格写出来。
  for (let i = 0; i < 60 && !elements.platformAppsTable.innerHTML; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  await new Promise(resolve => setTimeout(resolve, 800));

  const table = elements.platformAppsTable.innerHTML || '';
  const summary = elements.platformAppsSummary.textContent || '';
  console.log('\n摘要：', summary);
  const rows = (table.match(/<tr /g) || []).length;
  const shopHeads = (table.match(/apps-shop-head-row/g) || []).length;
  const progress = (table.match(/apps-shop-progress/g) || []).length;
  console.log('表：', rows, '行 · 店铺标题行', shopHeads, '· 进度徽章', progress);
  // ★ 只数 tbody 里的行 ——
  //   `<thead>` 里也有一个 <tr>，算进去就多一行。
  const catalogueBody = (elements.platformAppsCatalogueTable.innerHTML.split('<tbody>')[1] || '').split('</tbody>')[0];
  console.log('应用目录行数（只算 tbody）：', (catalogueBody.match(/<tr>/g) || []).length);
  console.log('目录计数文字：', elements.platformAppsCatalogueCount.textContent);
  console.log('分组行：', (elements.platformAppsGroups.innerHTML.match(/apps-availability-row/g) || []).length);

  const problems = [];
  if (!table) problems.push('表格是空的');
  if (summary && !/个应用/.test(summary)) problems.push('摘要里没有应用数');
  if (summary && !/项连接/.test(summary)) problems.push('摘要里没有连接项数');
  if (shopHeads !== shops.length) problems.push(`店铺标题行 ${shopHeads} != 店铺数 ${shops.length}`);
  if (progress !== shops.length) problems.push(`进度徽章 ${progress} != 店铺数 ${shops.length}`);
  if (problems.length) {
    console.log('\n✗ 有问题：');
    for (const p of problems) console.log('  -', p);
    process.exit(1);
  }
  console.log('\n✓ 真实数据下渲染正常');
}

main().catch(e => { console.error('FAIL', e); process.exit(1); });
