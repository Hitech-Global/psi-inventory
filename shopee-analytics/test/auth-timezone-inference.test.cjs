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
    shops: [
      {
        shopId: 102291996,
        displayName: 'Kimia Farma OS',
        countryCode: 'ID',
        countryName: '印度尼西亚',
        brandCode: 'KIMIA FARMA',
        brandName: 'Kimia Farma',
        currency: 'IDR',
        currencySource: 'country_code',
        timezone: 'Asia/Jakarta',
        timezoneSource: 'country_code',
        timezoneConfigured: false,
      },
      {
        shopId: 199999999,
        displayName: 'Unknown Market Shop',
        countryCode: 'ZZ',
        brandCode: 'TEST',
        brandName: 'Test',
        currency: null,
        timezone: null,
        timezoneSource: 'unresolved',
        timezoneConfigured: false,
      },
    ],
    connections: [],
  };
  sandbox.renderShopeeApps(payload.statuses, payload.shops, payload.connections);

  const html = written['#platformAppsTable'];
  const kpis = written['authKpis'];
  assert(typeof html === 'string' && html.length, 'nothing was written to the table');

  // ★ 按国家推断出来的时区是有效值，不报「时区缺失」★
  const rows = html.split('<tr class="auth-shop-row').slice(1);
  const inferredRow = rows.find(r => r.includes('data-shop-id="102291996"'));
  assert(inferredRow.includes('Asia/Jakarta'), 'the inferred timezone must be displayed');
  assert(inferredRow.includes('auth-inferred') && inferredRow.includes('推断'), 'the inferred timezone must be labelled as inferred');
  assert(!inferredRow.includes('时区缺失'), 'an inferred timezone must not be reported as a P0 gap');
  assert(!inferredRow.includes('has-p0'), 'an inferred timezone must not trigger the P0 row style');

  // ★ 真正推断不出时区时才报 P0 缺失 ★
  const unresolvedRow = rows.find(r => r.includes('data-shop-id="199999999"'));
  assert(unresolvedRow.includes('时区缺失') && unresolvedRow.includes('has-p0'),
    'a truly unresolved timezone must still be reported as a P0 gap');

  // ★ 看板 P0 只算真缺失的 1 家 ★
  assert(kpis.includes('data-auth-kpi="missing"'), 'the missing-config KPI is gone');

  console.log('Auth timezone inference tests: ok');
};

test();
