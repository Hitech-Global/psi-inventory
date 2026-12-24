'use strict';

/**
 * The window renders words, not code.
 *
 * A phrase that carries a number — "7 connections" — is held in the
 * table as a function, not as text. Taking the value out gave the
 * function itself, and the table showed it:
 *
 *     ({ count }) => `${count} 种连接`
 *
 * No test that looked for names in the source would have found that.
 * Only rendering does.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const test = () => {
  const source = read('web/platform-connections-ui-v1.js');

  // ── 把渲染函数抠出来，配一个小浏览器 ──────────────────────────
  const start = source.indexOf('function renderShopeeApps(');
  assert(start > 0, 'the rendering function is gone');
  let depth = 0;
  let end = start;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  const fnSource = source.slice(start, end);

  // ★ 常量也要一起进来 —— 渲染函数认它们。
  const connStart = source.indexOf('  const SHOPEE_CONNECTIONS = [');
  const connEnd = source.indexOf('];', connStart) + 3;
  const connConst = source.slice(connStart, connEnd);
  // ★ 应用的名字只有一处 —— 后端带的。
  //   页面上那份是兜底，接口回来就换掉它。
  // ★ 那份没被用过的清单（SHOPEE_APPS）已经删了 ——
  //   它里面 ORDER_ANALYSIS 还写着「订单分析」，那是旧称。
  // ★ 应用名与 partner id —— 按后台的应用作键。
  //   ★ 名字现在从接口来（applicationNamesByBackend），
  //   这一份是接口还没回来时的兜底。
  const catalogueStart = source.indexOf('let applicationNamesByBackend = {};');
  // ★ 只取那三行声明 ——
  //   再往下就是 SHOPEE_CONNECTIONS，那一段另有加载。
  // ★ 变量有好几个 ——
  //   要取到**最后**一个声明的结尾，
  //   不然会漏掉后面声明的那个。
  const catalogueEnd = source.indexOf('\n', source.lastIndexOf('let callbackDomains'));
  assert(catalogueStart > 0 && catalogueEnd > catalogueStart, 'the catalogue the names come from is gone');
  const catalogueConst = source.slice(catalogueStart, catalogueEnd + 1);
  const namesStart = source.indexOf('let APPLICATION_DISPLAY_NAMES = {');
  const namesEnd = source.indexOf('const TEXT = {', namesStart);
  assert(namesStart > 0 && namesEnd > namesStart, 'the application names are gone');
  const namesConst = source.slice(namesStart, namesEnd);
  // 文案表也是 —— t() 从里面取句子。
  const textStart = source.indexOf('const TEXT = {');
  const textEnd = source.indexOf('\n  };', textStart) + 4;
  const textConst = source.slice(textStart, textEnd);

  const written = {};
  const sandbox = {
    console,
    locale: () => 'zh',
    esc: v => String(v ?? '').replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    )),
    stateBadge: (label, kind) => `<span class="badge ${kind}">${label}</span>`,
    formatDay: value => String(value || '').slice(0, 10),
    connectUrl: (connection, shopId) => `/start?app=${connection.role}&shop_id=${shopId}`,
    shopeeConnections: [],
    window: { CountryNames: { countryLabel: (code, fallback) => fallback || code } },
    document: {
      querySelector: sel => ({
        set innerHTML(v) { written[sel] = v; },
        get innerHTML() { return written[sel]; },
        querySelectorAll: () => [],
        classList: { add() {}, remove() {}, toggle() {} },
        dataset: {},
      }),
      querySelectorAll: () => [],
      getElementById: () => null,
    },
  };
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(catalogueConst, sandbox);
  vm.runInContext(textConst, sandbox);
  vm.runInContext(connConst, sandbox);
  vm.runInContext(namesConst, sandbox);
  // ★ 回调地址的映射跟应用的名字在同���段里（97 行往后）——
  //   namesConst 已经把它带进来了，不要再加载一遍。
  vm.runInContext(fnSource, sandbox);
  // 名字从哪来 —— 渲染要用它。
  const nameFnStart = source.indexOf('  function applicationName(connection) {');
  const nameFnEnd = source.indexOf('  function formatDay(value) {', nameFnStart);
  assert(nameFnStart > 0 && nameFnEnd > nameFnStart, 'the name lookup is gone');
  vm.runInContext(source.slice(nameFnStart, nameFnEnd), sandbox);

  // ★ t() 也要真的能用（它在别的文件里，这里照搬那一份行为）
  vm.runInContext(`
    function t(key, vars) {
      const pack = TEXT[locale()];
      const value = pack[key] !== undefined ? pack[key] : TEXT.zh[key];
      if (value === undefined) return key;
      return typeof value === 'function' ? value(vars || {}) : value;
    }
  `, sandbox);

  // ── 喂一份真实形状的数据 ──────────────────────────────────────
  const payload = {
    shopCount: 1,
    okShopCount: 1,
    errorShopCount: 0,
    backup: { ok: false },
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
      apiShopName: 'Netac Official Store',
      dataSourceCapability: 'API_AND_MANUAL',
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

  sandbox.renderShopeeApps(payload.statuses, payload.shops, payload.connections);

  const html = written['#platformAppsTable'];
  assert(typeof html === 'string' && html.length, 'nothing was written to the table');

  // ★ 函数源码不能漏到界面上 ★
  assert(!html.includes('=>'), 'the source of a function leaked into the table');
  assert(!html.includes('${count}'), 'the source of a phrase leaked into the table');
  assert(!html.includes('count }'), 'the source of a phrase leaked into the table');

  // ★ 要显示成一句话 ★
  assert(html.includes('9 种连接'), 'the phrase with the number is missing');

  // ★ 店铺的信息只出现一次（在分组标题上）★★
  assert(html.includes('Netac Indonesia Official'), 'the shop name is missing');
  assert(html.includes('Netac Official Store'), 'the API name is missing');
  assert(html.includes('印度尼西亚'), 'the country is missing');
  assert(html.includes('IDR'), 'the currency is missing');
  assert(html.includes('Asia/Jakarta'), 'the timezone is missing');

  // ★ 七种连接都在 ★
  for (const role of ['ERP', 'BRAND_PORTAL', 'MARKETING', 'VIDEO', 'ONLINE', 'STORE_OPS_BRAIN', 'ORDER_ANALYSIS', 'PRODUCT']) {
    assert(html.includes(role), `the ${role} connection is missing`);
  }

  // ★ 4 小时访问令牌到期不是授权失效，应说明会自动轮换。
  assert(html.includes('访问令牌每 4 小时自动轮换'), 'automatic access-token renewal is not explained');
  assert(!html.includes('授权已失效'), 'an expired access token is incorrectly shown as lapsed authorization');

  console.log('Platform connections render tests: ok');
};

test();
