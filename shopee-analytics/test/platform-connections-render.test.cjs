'use strict';

/**
 * 授权与店铺管理台渲染测试：把新架构的渲染函数抠出来，
 * 配一个最小 DOM 浏览器，喂真实形状的数据，验证：
 *   1) 一店一行 + 应用徽章矩阵，不再产生嵌套子行；
 *   2) 看板指标、告警分级、能力说明 tooltip 均由真实数据算出；
 *   3) 平台受限应用置灰禁用，不出现可点击授权入口；
 *   4) 函数源码 / 模板占位符不会漏到界面上。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const test = () => {
  const source = read('web/platform-connections-ui-v1.js');

  const connStart = source.indexOf('  const SHOPEE_CONNECTIONS = [');
  const connEnd = source.indexOf('];', connStart) + 3;
  const connConst = source.slice(connStart, connEnd);

  const catalogueStart = source.indexOf('let applicationNamesByBackend = {};');
  const catalogueEnd = source.indexOf('\n', source.lastIndexOf('let callbackDomains'));
  assert(catalogueStart > 0 && catalogueEnd > catalogueStart, 'the catalogue the names come from is gone');
  const catalogueConst = source.slice(catalogueStart, catalogueEnd + 1);

  const namesStart = source.indexOf('let APPLICATION_DISPLAY_NAMES = {');
  const namesEnd = source.indexOf('const TEXT = {', namesStart);
  assert(namesStart > 0 && namesEnd > namesStart, 'the application names are gone');
  const namesConst = source.slice(namesStart, namesEnd);

  const textStart = source.indexOf('const TEXT = {');
  const textEnd = source.indexOf('\n  };', textStart) + 4;
  const textConst = source.slice(textStart, textEnd);

  const authStart = source.indexOf('  const AUTH_CONSOLE_COLUMNS = [');
  const authEnd = source.indexOf('  /**\n   * 每个应用在后台登记的回调域名', authStart);
  assert(authStart > 0 && authEnd > authStart, 'the auth console block is gone');
  const authBlock = source.slice(authStart, authEnd);

  const nameFnStart = source.indexOf('  function applicationName(connection) {');
  const nameFnEnd = source.indexOf('  function formatDay(value) {', nameFnStart);
  assert(nameFnStart > 0 && nameFnEnd > nameFnStart, 'the name lookup is gone');

  const written = {};
  const stubNode = sel => ({
    set innerHTML(v) { written[sel] = v; },
    get innerHTML() { return written[sel]; },
    querySelectorAll: () => [],
    classList: { add() {}, remove() {}, toggle() {} },
    dataset: {},
  });
  const sandbox = {
    console,
    locale: () => 'zh',
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    )),
    stateBadge: (label, kind) => `<span class="badge ${kind}">${label}</span>`,
    formatDay: value => String(value || '').slice(0, 10),
    connectUrl: (connection, shopId) => `/start?app=${connection.role}&shop_id=${shopId}`,
    window: { CountryNames: { countryLabel: (code, fallback) => fallback || code } },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    document: {
      querySelector: stubNode,
      querySelectorAll: () => [],
      getElementById: id => stubNode(id),
    },
    ensureAppsShell() {},
    // 旧版参考区渲染函数在本测试里不需要产生 DOM
    renderFilterCounts() {},
    renderVerdictBar() {},
    renderAvailabilityGroups() {},
    renderCallbackDomain() {},
    checkRedirectDomains() {},
  };
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(catalogueConst, sandbox);
  vm.runInContext(textConst, sandbox);
  vm.runInContext(connConst, sandbox);
  vm.runInContext(namesConst, sandbox);
  vm.runInContext(source.slice(nameFnStart, nameFnEnd), sandbox);
  vm.runInContext(`
    function t(key, vars) {
      const pack = TEXT[locale()];
      const value = pack[key] !== undefined ? pack[key] : TEXT.zh[key];
      if (value === undefined) return key;
      return typeof value === 'function' ? value(vars || {}) : value;
    }
  `, sandbox);
  vm.runInContext(authBlock, sandbox);

  const payload = {
    statuses: [],
    shops: [{
      shopId: 1326456001,
      displayName: 'Shop 1326456001',
      operatorLabel: 'Netac Indonesia Official',
      countryCode: 'ID',
      countryName: '印度尼西亚',
      brandCode: 'NETAC',
      brandName: 'Netac',
      currency: 'IDR',
      timezone: 'Asia/Jakarta',
      timezoneConfigured: true,
      apiShopName: 'Netac Official Store',
      oauthAuthorized: true,
    }],
    connections: [{
      shopId: 1326456001,
      erp: { credentialConfigured: true, tokenPresent: true, tokenExpiresAt: '2026-12-02T00:00:00Z' },
      brandPortal: { credentialConfigured: true, tokenPresent: false },
      video: null,
      online: null,
    }],
  };
  // 标记平台受限应用，验证置灰不可点击
  vm.runInContext("applicationAvailability.MARKETING = 'platform_unavailable'; applicationAvailability.ONLINE = 'platform_unavailable';", sandbox);

  sandbox.renderShopeeApps(payload.statuses, payload.shops, payload.connections);

  const html = written['#platformAppsTable'];
  const kpis = written['authKpis'];
  assert(typeof html === 'string' && html.length, 'nothing was written to the table');
  assert(typeof kpis === 'string' && kpis.length, 'nothing was written to the KPI cards');

  // ★ 函数源码不能漏到界面上 ★
  assert(!html.includes('=>'), 'the source of a function leaked into the table');
  assert(!html.includes('${count}'), 'the source of a phrase leaked into the table');
  assert(!html.includes('count }'), 'the source of a phrase leaked into the table');

  // ★ 一店一行 + 九个应用徽章，无嵌套子行 ★
  assert((html.match(/class="auth-shop-row/g) || []).length === 1, 'there must be exactly one row per shop');
  assert(!html.includes('apps-conn-row'), 'the old nested application sub-rows must not come back');
  assert(!html.includes('apps-shop-head-row'), 'the old shop heading rows must not come back');
  assert(html.includes('auth-badge-row'), 'the application badge matrix is missing');
  assert((html.match(/class="auth-badge is-/g) || []).length === 9, 'all nine applications must have a badge');

  // ★ 店铺信息完整 ★
  assert(html.includes('Netac Indonesia Official'), 'the shop name is missing');
  assert(html.includes('Netac Official Store'), 'the API name is missing');
  assert(html.includes('1326456001'), 'the shop ID is missing');
  assert(html.includes('印度尼西亚'), 'the country is missing');
  assert(html.includes('IDR'), 'the currency is missing');
  assert(html.includes('Asia/Jakarta'), 'the timezone is missing');

  // ★ 四种徽章状态与平台受限禁用 ★
  assert(html.includes('auth-badge is-ready'), 'an authorized application must show green ready state');
  assert(html.includes('auth-badge is-pending'), 'a missing application must show red pending state');
  assert(html.includes('auth-badge is-disabled'), 'a platform-unavailable application must show grey disabled state');
  assert(html.includes('aria-disabled="true"'), 'the platform-unavailable badge must be non-clickable');
  assert(!html.includes('data-auth-badge="STORE_OPS_BRAIN"'), 'a disabled badge must not offer authorization');

  // ★ 看板与告警分级 ★
  assert(kpis.includes('总店铺数') && kpis.includes('已全部授权店铺'), 'core KPI cards are missing');
  assert(kpis.includes('P0 阻断') && kpis.includes('P1 待办') && kpis.includes('P2 异常'),
    'alert priorities are missing');
  assert(html.includes('访问令牌每 4 小时自动轮换'), 'automatic access-token renewal is not explained');
  assert(!html.includes('授权已失效'), 'an expired access token is incorrectly shown as lapsed authorization');

  console.log('Platform connections render tests: ok');
};

test();
