'use strict';

/**
 * 漏斗里的空格子要说出「为什么空」。
 *
 * 只查源码里有没有那句文案不够 —— 页面曾经把函数名当文本渲染出来过。
 * 这里把真实的 funnel-ui-v1.js 放进沙箱跑一遍 render()，
 * 看它对着 API 真实返回的 dayFlags / gapStatusText / healthGaps
 * 到底往格子里写了什么。
 *
 * 重点锁两件事：
 *   1. 11/29、12/01 这种不可回溯的空洞写「未同步 + 说明」，不是「—」；
 *   2. 老接口（没有 dayFlags）仍然老老实实写「—」，不能凭空造标签。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildDayStatus, STATUS_TEXT } = require('../src/data-gap-status');
const { buildFunnelRows, METRIC_FLAG_KEYS } = require('../src/shop-funnel');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'web/funnel-ui-v1.js'), 'utf8');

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

function renderFunnel(data) {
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
  vm.runInContext(source, sandbox, { filename: 'funnel-ui-v1.js' });
  const api = window.ShopeeFunnel;
  assert.ok(api && typeof api.render === 'function', 'ShopeeFunnel.render 没有暴露出来');
  api.render(data);
  return nodes;
}

function cellsFor(html, metricKey) {
  const row = html.match(
    new RegExp(`<tr[^>]*data-metric="${metricKey}"[^>]*>([\\s\\S]*?)</tr>`),
  );
  assert.ok(row, `表格里没有 ${metricKey} 这一行`);
  return [...row[1].matchAll(/<td[^>]*>[\s\S]*?<\/td>/g)].map(match => match[0]);
}

// 与生产上 Redragon Indonesia OS 的 11/29、12/01 空洞一致的场景。
const DATES = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-07'];
const days = [
  { eventDate: '2026-11-29', healthPresent: false, visitorPresent: false, livePresent: false },
  { eventDate: '2026-11-30', healthPresent: true, visitorPresent: false, livePresent: false },
  { eventDate: '2026-12-01', healthPresent: false, visitorPresent: false, livePresent: false },
  { eventDate: '2026-12-07', healthPresent: false, visitorPresent: false, livePresent: false },
];
const { byDate, healthGaps } = buildDayStatus({
  days, today: '2026-12-07', firstHealthDate: '2026-11-03',
});

const rows = [
  {
    key: 'shopRating', label: '店铺评分', group: 'shopHealth', groupLabel: '店铺健康',
    format: 'number', kind: 'metric', fetch: 'api', flagKey: 'shopHealth',
    values: [null, 4.9, null, null],
  },
  {
    key: 'uniqueVisitors', label: '访客数', group: 'visitor', groupLabel: '访客与转化',
    format: 'number', kind: 'metric', fetch: 'api', flagKey: 'visitor',
    values: [null, null, null, null],
  },
];

const baseData = {
  shop: { shopId: 1520133690, displayName: 'Redragon Indonesia OS', currency: 'IDR' },
  dates: DATES,
  rows,
  dayFlags: byDate,
  gapStatusText: STATUS_TEXT,
  healthGaps,
  missingSources: [],
  biImport: null,
  shops: [],
  startDate: '2026-11-29',
  endDate: '2026-12-07',
};

test('历史空洞写「未同步」并带无法回溯的说明，而不是一个「—」', () => {
  const nodes = renderFunnel(baseData);
  const cells = cellsFor(nodes['#funnelBody'].innerHTML, 'shopRating');
  assert.equal(cells.length, 4);

  for (const index of [0, 2]) {
    assert.match(cells[index], /funnel-gap-unrecoverable/, `第 ${index} 列应标为不可回溯`);
    assert.match(cells[index], /funnel-gap-label">未同步/);
    assert.match(cells[index], /title="[^"]*无法回溯/);
    assert.doesNotMatch(cells[index], /—/, '不能再留一个会被读成 0 的破折号');
  }

  // 11/30 有真实读数 -> 普通单元格，不套缺口样式
  assert.doesNotMatch(cells[1], /funnel-gap/);
  assert.doesNotMatch(cells[1], /—/);
  // 12/07 是今天 -> 「待同步」而不是「未同步」
  assert.match(cells[3], /funnel-gap-pending/);
  assert.match(cells[3], /待同步/);
  assert.doesNotMatch(cells[3], /未同步/);
});

test('访客/直播缺数写明「需授权 Brand Portal」，不留裸「—」', () => {
  const nodes = renderFunnel(baseData);
  const cells = cellsFor(nodes['#funnelBody'].innerHTML, 'uniqueVisitors');
  assert.equal(cells.length, 4);
  for (const cell of cells) {
    assert.match(cell, /funnel-gap-needs_brand_portal/);
    // ★ 标签要写**哪个应用** ——
    //   只写「需授权」会让人以为刚授权过的那个应用没生效。
    assert.match(cell, /需 Brand Portal/);
    assert.match(cell, /直播应用.*也不够/, '要说明「直播应用授权了也不够」');
    assert.match(cell, /title="[^"]*Brand Portal/);
    assert.doesNotMatch(cell, />—<\/td>/);
  }
});

test('没有 dayFlags 的老接口仍写「—」，不凭空造缺口标签', () => {
  const data = {
    ...baseData,
    dayFlags: undefined, gapStatusText: undefined, healthGaps: undefined,
  };
  const nodes = renderFunnel(data);
  const cells = cellsFor(nodes['#funnelBody'].innerHTML, 'shopRating');
  assert.match(cells[0], /class="funnel-empty">—<\/td>/);
  assert.doesNotMatch(cells[0], /funnel-gap/);
});

test('状态为 ok / not_expected 的空格子不加缺口标签', () => {
  const dayFlags = JSON.parse(JSON.stringify(byDate));
  dayFlags['2026-11-29'] = { shopHealth: 'ok', visitor: 'ok', livestream: 'ok' };
  dayFlags['2026-12-01'] = {
    shopHealth: 'not_expected', visitor: 'not_expected', livestream: 'not_expected',
  };
  const nodes = renderFunnel({ ...baseData, dayFlags });
  const cells = cellsFor(nodes['#funnelBody'].innerHTML, 'shopRating');
  assert.match(cells[0], /class="funnel-empty">—<\/td>/);
  assert.doesNotMatch(cells[0], /funnel-gap/);
  assert.match(cells[2], /class="funnel-empty">—<\/td>/);
  assert.doesNotMatch(cells[2], /funnel-gap/);
});

test('不可回溯的日期在表上方汇总，并明确「不是 0」', () => {
  const nodes = renderFunnel(baseData);
  const host = nodes['#funnelMissing'];
  assert.match(host.innerHTML, /funnel-gap-notice/);
  assert.match(host.innerHTML, /2026-11-29/);
  assert.match(host.innerHTML, /2026-12-01/);
  assert.match(host.innerHTML, /不是 0/);
  assert.match(host.innerHTML, /漏抓一天就永久丢一天/);
  assert.match(host.innerHTML, /次日告警/);
  assert.ok(!host.classList.contains('hidden'), '有缺口时提示框要展开');
});

test('原有「数据源尚未就绪」提示没被弄坏，且无缺口时不出现永久缺口说明', () => {
  const data = {
    ...baseData,
    healthGaps: { ...healthGaps, gapCount: 0, unrecoverableDates: [] },
    missingSources: [
      { source: 'Brand Portal', metrics: ['访客数'], action: '在平台接入完成授权' },
    ],
  };
  const html = renderFunnel(data)['#funnelMissing'].innerHTML;
  assert.match(html, /以下数据源尚未就绪/);
  assert.match(html, /Brand Portal/);
  assert.match(html, /在平台接入完成授权/);
  assert.doesNotMatch(html, /funnel-gap-notice/);
});

test('既无缺失也无缺口时，提示框保持隐藏且内容清空', () => {
  const data = {
    ...baseData,
    healthGaps: { ...healthGaps, gapCount: 0, unrecoverableDates: [] },
    missingSources: [],
  };
  const host = renderFunnel(data)['#funnelMissing'];
  assert.equal(host.innerHTML, '');
  assert.ok(host.classList.contains('hidden'));
});

test('后端真的把 flagKey 挂到每一行（映射表不是摆设）', () => {
  const { rows: built } = buildFunnelRows([{ eventDate: '2026-11-29' }], {});
  const byKey = new Map(built.map(row => [row.key, row]));
  for (const [key, flag] of Object.entries(METRIC_FLAG_KEYS)) {
    const row = byKey.get(key);
    assert.ok(row, `指标 ${key} 没有生成表格行`);
    assert.equal(row.flagKey, flag, `${key} 的缺口归因键不对`);
    assert.equal(row.kind, 'body', '缺口标记只挂在正文行，change 行不该有');
  }
  // 广告、订单、售后没有明确归因，保持普通的「—」
  // ★ 联盟营销（AMS）**现在有**归因了 ——
  //   平台还没结算到的那几天标「待结算」，而不是留一个会被读成 0 的「—」。
  for (const key of ['adsExpense', 'order', 'gmv', 'refundOrder']) {
    assert.equal(byKey.get(key).flagKey, null, `${key} 不该被误标成来源缺口`);
  }
  assert.equal(byKey.get('affiliateGmv').flagKey, 'affiliate',
    'AMS 那一组要挂上归因键，才能标出「平台还没结算」');
});

test('端到端：真实 rows + 真实 dayFlags 渲染出 11/29 的「未同步」', () => {
  // 这一条把三处改动串起来：buildFunnelRows(flagKey) ->
  // buildDayStatus(dayFlags) -> render(单元格文案)。少了任何一环都会露馅。
  const { dates: realDates, rows: realRows } = buildFunnelRows(
    DATES.map(eventDate => ({ eventDate })), {},
  );
  assert.deepEqual(realDates, DATES);
  const { byDate: realFlags, healthGaps: realGaps } = buildDayStatus({
    days, today: '2026-12-07', firstHealthDate: '2026-11-03',
  });
  const nodes = renderFunnel({
    ...baseData,
    dates: realDates,
    rows: realRows,
    dayFlags: realFlags,
    healthGaps: realGaps,
  });
  const html = nodes['#funnelBody'].innerHTML;

  const rating = cellsFor(html, 'shopRating');
  assert.match(rating[0], /funnel-gap-unrecoverable/);
  assert.match(rating[0], /未同步/);
  assert.doesNotMatch(rating[0], /—/);
  assert.match(rating[2], /funnel-gap-unrecoverable/);
  // 11/30 有健康读数但当天评分字段没填 -> status=ok，仍是普通「—」
  assert.match(rating[1], /class="funnel-empty">—<\/td>/);
  assert.match(rating[3], /funnel-gap-pending/);

  // 访客列走真实 key「visitor」，不是手造数据里的别名
  const visitor = cellsFor(html, 'visitor');
  assert.match(visitor[0], /funnel-gap-needs_brand_portal/);
  assert.match(visitor[0], /需 Brand Portal/);
  const live = cellsFor(html, 'liveViewers');
  assert.match(live[0], /funnel-gap-needs_brand_portal/);
  // 广告列没有 flagKey，保持普通「—」
  assert.match(cellsFor(html, 'adsExpense')[0], /class="funnel-empty">—<\/td>/);

  assert.match(nodes['#funnelMissing'].innerHTML, /2026-11-29/);
});
