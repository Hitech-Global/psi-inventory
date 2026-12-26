'use strict';

/**
 * 漏斗缺口要按「能不能补、为什么空」区分，不再把所有空格都说成「尚未就绪」。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildFunnelRows, missingSources } = require('../src/shop-funnel');

const root = path.join(__dirname, '..');
const funnelSource = fs.readFileSync(path.join(root, 'web/funnel-ui-v1.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const stylesCss = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

function emptyRows() {
  return buildFunnelRows(
    [{ eventDate: '2026-12-19' }],
    { shopReport: false, returns: false, shopHealth: true, affiliate: true, livestream: false, orderAmounts: true },
  ).rows;
}

function makeNode() {
  const classes = new Set();
  return {
    innerHTML: '', textContent: '', className: '', dataset: {}, style: {},
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value),
    },
    addEventListener() {}, appendChild() {}, remove() {}, click() {},
    closest() { return null; }, setAttribute() {}, removeAttribute() {},
  };
}

function renderMissing(missing) {
  const nodes = {};
  const document = {
    querySelector(selector) {
      if (!nodes[selector]) nodes[selector] = makeNode();
      return nodes[selector];
    },
    addEventListener() {},
    createElement() { return makeNode(); },
    body: makeNode(),
  };
  const window = {};
  window.window = window;
  const sandbox = { window, document, console };
  vm.createContext(sandbox);
  vm.runInContext(funnelSource, sandbox, { filename: 'funnel-ui-v1.js' });
  window.ShopeeFunnel.render({
    shop: { shopId: 1200242732, displayName: 'JOYPEER Indonesia OS', currency: 'IDR' },
    dates: ['2026-12-19'],
    rows: emptyRows(),
    byDate: {},
    gapStatusText: {},
    missingSources: missing,
    healthGaps: { gapCount: 0, unrecoverableDates: [] },
    biImport: null,
    shops: [],
    startDate: '2026-12-19',
    endDate: '2026-12-19',
  });
  return nodes['#funnelMissing'].innerHTML;
}

test('接口已接入但各指标为空时，按原因给出四类缺口', () => {
  const missing = missingSources(emptyRows(), { returnsBackfilled: true, shopHealth: true });
  const byKind = Object.fromEntries(missing.map(entry => [entry.kind, entry]));

  const authNeeded = missing.filter(entry => entry.kind === 'authorization_needed');
  assert.equal(authNeeded.length, 2, '访客与直播两组都应标为待授权');
  assert.ok(authNeeded.some(entry => entry.source.includes('访客')));
  assert.ok(authNeeded.some(entry => entry.source.includes('直播')));
  assert.match(authNeeded[0].action, /Brand Portal/);

  assert.equal(byKind.platform_unavailable?.source?.includes('联盟营销'), true);
  assert.match(byKind.platform_unavailable.action, /【平台不提供】/);
  assert.match(byKind.platform_unavailable.action, /不是同步没跑到/);

  assert.equal(byKind.shop_not_reported?.source?.includes('店铺健康'), true);
  assert.match(byKind.shop_not_reported.action, /【该店平台未返回】/);
  assert.match(byKind.shop_not_reported.action, /其他店铺同一接口有值/);
  assert.match(byKind.shop_not_reported.action, /卖家中心同样显示「-」，不是授权或同步问题/);
  assert.match(byKind.shop_not_reported.action, /历史无法回溯/);
  assert.match(byKind.shop_not_reported.action, /近 30 天聊天满意度评价/);
  assert.match(byKind.shop_not_reported.action, /分母为 0/);

  assert.equal(byKind.genuine_zero?.source?.includes('退货数据'), true);
  assert.match(byKind.genuine_zero.action, /【已同步 · 真实零退货】/);
  assert.match(byKind.genuine_zero.action, /返回 0 条退货记录/);
});

test('客服满意率以外的平台未返回指标不套用 CSAT 评价样本说明', () => {
  const rows = buildFunnelRows(
    [{ eventDate: '2026-12-19' }],
    { shopReport: true, returns: true, shopHealth: true, affiliate: true, livestream: true, orderAmounts: true },
  ).rows;
  const health = rows.filter(row => row.key === 'returnRefundRate' || row.key === 'cancellationRate');
  const [entry] = missingSources(health, { returnsBackfilled: true, shopHealth: true });
  assert.equal(entry.kind, 'shop_not_reported');
  assert.match(entry.action, /卖家中心同样显示「-」/);
  assert.ok(!entry.action.includes('近 30 天聊天满意度评价'));
});

test('退货未回填覆盖区间时仍按尚未就绪提示，不误报为零退货', () => {
  const missing = missingSources(emptyRows(), { returnsBackfilled: false, shopHealth: true });
  const returns = missing.find(entry => entry.source.includes('退货数据'));
  assert.equal(returns.kind, 'not_ready');
  assert.match(returns.action, /连接 ERP/);
  assert.ok(!returns.action.includes('真实零退货'));
});

test('页面渲染原因徽章并说明相关接口均已接入', () => {
  const missing = missingSources(emptyRows(), { returnsBackfilled: true, shopHealth: true });
  const html = renderMissing(missing);
  assert.match(html, /以下数据源尚未就绪/);
  assert.match(html, /相关接口均已接入，按原因区分/);
  assert.match(html, /funnel-source-kind kind-platform_unavailable/);
  assert.match(html, /funnel-source-kind kind-shop_not_reported/);
  assert.match(html, /funnel-source-kind kind-genuine_zero/);
  assert.match(html, /funnel-source-kind kind-authorization_needed/);
});

test('样式与资源缓存版本已更新', () => {
  assert.match(stylesCss, /\.funnel-source-kind\{/);
  assert.match(indexHtml, /\/funnel-ui-v1\.js\?v=[^"']+/);
  assert.match(indexHtml, /\/styles\.css\?v=[^"']+/);
});
