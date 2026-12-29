'use strict';

/**
 * The status table actually renders.
 *
 * A test that only looks for names in the source missed the bug where
 * the page called countryLabel bare while the label lived under
 * window.CountryNames: the name was there five times over, and the
 * table still rendered nothing.
 *
 * So this one runs the rendering code — the real function, lifted out of
 * app.js — against the shape the API actually returns, and looks at
 * what comes out.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
const namesSource = fs.readFileSync(path.join(root, 'web/country-names-v1.js'), 'utf8');

const test = () => {
  // ── 把两个函数抠出来，在同一个沙箱里跑 ────────────────────────
  const namesSandbox = { window: {} };
  namesSandbox.window.window = namesSandbox.window;
  vm.createContext(namesSandbox);
  vm.runInContext(namesSource, namesSandbox);

  // renderStatusPortfolio 的函数体：从 function 起到下一个顶层 function
  const start = appSource.indexOf('function renderStatusPortfolio(data) {');
  assert(start > 0, 'the rendering function is gone');
  let depth = 0;
  let end = start;
  for (let i = appSource.indexOf('{', start); i < appSource.length; i += 1) {
    if (appSource[i] === '{') depth += 1;
    else if (appSource[i] === '}') {
      depth -= 1;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  const fnSource = appSource.slice(start, end);
  // 新鲜度并入主表后的辅助函数紧邻 renderStatusPortfolio 之前，一并载入沙箱
  const helperStart = appSource.indexOf('const STATUS_DOMAIN_STATE = Object.freeze(');
  const helpers = helperStart > 0 && helperStart < start
    ? appSource.slice(helperStart, start) : '';

  // 最小 DOM：它要往几个 id 里写东西
  const written = {};
  const sandbox = {
    window: namesSandbox.window,
    console,
    num: v => String(v ?? 0),
    formatDateTime: v => String(v ?? ''),
    portfolioKpi: (label, value) => `<div>${label}${value}</div>`,
    escapeHtml: v => String(v ?? '').replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]
    )),
    countryLabel: namesSandbox.window.countryLabel,
    $: sel => ({
      set innerHTML(v) { written[sel] = v; },
      get innerHTML() { return written[sel]; },
      classList: { add() {}, remove() {}, toggle() {} },
    }),
    // 表格渲染完会回头给行绑事件 —— 这里没有真的行，给个空的即可。
    $$: () => [],
  };
  sandbox.window.document = { querySelectorAll: () => [] };
  vm.createContext(sandbox);
  vm.runInContext(helpers + fnSource, sandbox);

  // ── 喂一份真实形状的数据 ──────────────────────────────────────
  const payload = {
    shopCount: 2,
    okShopCount: 1,
    errorShopCount: 1,
    backup: { ok: false },
    domainFreshness: {
      domains: [{ key: 'orders', label: '订单', short: '订' }],
      byShop: {
        1326456001: [
          { key: 'orders', label: '订单', short: '订', state: 'fresh', hoursAgo: 2, lastDate: '2026-12-29', reason: '', needs: null, action: null },
          { key: 'shopBi', label: '店铺 BI/访客', short: 'BI', state: 'old', hoursAgo: 142, lastDate: '2026-12-23', reason: 'Brand Portal 授权域', needs: 'brand_portal', action: 'import_traffic' },
        ],
      },
      summary: {
        grade: 'A', shopsTotal: 10, attentionCount: 1, staleCount: 1, neverCount: 0,
        items: [
          { label: '订单', state: 'fresh', hoursAgo: 1, shopsCovered: 10 },
          { label: '店铺 BI/访客', state: 'old', hoursAgo: 142, shopsCovered: 1 },
        ],
      },
    },
    statuses: [
      {
        shop: {
          shopId: 1326456001,
          displayName: 'Shop 1326456001',
          operatorLabel: 'Netac Indonesia Official',
          countryCode: 'ID',
          countryName: '印度尼西亚',
          brandCode: 'NETAC',
          brandName: 'Netac',
          currency: 'IDR',
          timezone: 'Asia/Jakarta',
          active: true,
          dataSourceCapability: 'API_AND_MANUAL',
          oauthAuthorized: true,
        },
        ok: true,
        errorCount: 0,
        warningCount: 4,
        lastAnySyncAt: '2026-12-02T04:00:00Z',
        sources: [],
        tokens: [],
        warnings: [],
      },
      {
        shop: {
          shopId: 1101364305,
          displayName: 'Redragon Indonesia Official',
          operatorLabel: 'Redragon Indonesia Official',
          countryCode: 'ID',
          countryName: '印度尼西亚',
          brandCode: 'REDRAGON',
          brandName: null,
          currency: null,
          timezone: null,
          active: true,
          dataSourceCapability: 'MANUAL_IMPORT',
          oauthAuthorized: false,
        },
        ok: false,
        errorCount: 1,
        warningCount: 7,
        lastAnySyncAt: null,
        sources: [],
        tokens: [],
        warnings: [],
      },
    ],
  };

  // ★ 不许抛错 ★
  sandbox.renderStatusPortfolio(payload);

  const rows = written['#statusPortfolioRows'];
  assert(typeof rows === 'string' && rows.length, 'nothing was written to the table');
  assert(rows.includes('Netac Indonesia Official'), 'the operator label is missing');
  assert(!rows.includes('Shop 1326456001<'), 'the placeholder name won over the operator label');
  assert(rows.includes('印度尼西亚'), 'the country is missing');
  assert(rows.includes('API + 手工导入'), 'the type is missing');
  assert(rows.includes('只能手工导入'), 'the manual type is missing');
  assert(rows.includes('已授权'), 'the authorization is missing');
  assert(rows.includes('未授权'), 'the missing authorization is missing');
  assert(rows.includes('data-import-shop="1326456001"'), 'the import button is missing');
  assert(rows.includes('data-authorize-shop="1101364305"'), 'the authorize button is missing');
  // 未授权的那家不该有「去授权」以外的错乱：授权的那家不该出现「去授权」
  const authorizedRow = rows.split('</tr>').find(r => r.includes('1326456001'));
  assert(!authorizedRow.includes('data-authorize-shop'), 'an authorized shop is offered authorization');
  // 数据新鲜度已并入主表：顶部域摘要 + 行内 8 域圆点 + 可展开逐域明细
  assert(written['#statusDomainSummary'].includes('来源等级'), 'domain summary is missing');
  assert(written['#statusDomainSummary'].includes('1/10'), 'domain coverage is missing');
  assert(rows.includes('data-domain-toggle="1326456001"'), 'per-shop domain dots toggle is missing');
  assert(rows.includes('data-domain-detail="1326456001"'), 'per-shop domain detail row is missing');
  assert(rows.includes('Brand Portal 授权域'), 'domain reason is missing in the detail row');
  assert(rows.includes('data-import-btn="openShopTrafficImportBtn"'), 'domain action button is missing');

  console.log('Status render runtime tests: ok');
};

test();
