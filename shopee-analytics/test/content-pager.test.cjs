'use strict';

/**
 * 短视频两张表（视频表现 / 视频按天）的翻页与每页条数。
 *
 * 覆盖：
 *   1. 页面上两张表都有「每页条数 · 上一页 · 下一页」控件，条数选项走 PageSize（10/20/50）；
 *   2. 默认每页 20 条：45 条视频 → 3 页，首页/末页按钮禁用正确，切页只换表体不刷新整页；
 *   3. 切换每页条数会回到第 1 页；非法条数不生效；
 *   4. 数据刷新后条数变少时，页号夹回有效范围；
 *   5. 导出 CSV 仍是全量行，不是当前页。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'web/shop-content-ui-v1.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

function makeClassList() {
  const set = new Set();
  return {
    add(...names) { names.forEach(n => set.add(n)); },
    remove(...names) { names.forEach(n => set.delete(n)); },
    toggle(name, force) {
      if (force === undefined) { if (set.has(name)) { set.delete(name); return false; } set.add(name); return true; }
      if (force) { set.add(name); return true; }
      set.delete(name); return false;
    },
    contains(name) { return set.has(name); },
  };
}

function makeNode() {
  const handlers = {};
  return {
    innerHTML: '', textContent: '', value: '', href: '', download: '',
    disabled: false,
    classList: makeClassList(),
    handlers,
    addEventListener(type, fn) { (handlers[type] || (handlers[type] = [])).push(fn); },
    setAttribute() {},
    click() {},
  };
}

function vmSandbox() {
  const nodes = new Map();
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
    createElement() { return makeNode(); },
  };
  let captured = null;
  class FakeBlob { constructor(parts) { this.parts = parts; } }
  const mounts = [];
  const pageSizeStub = {
    OPTIONS: [10, 20, 50],
    isAllowed(value) { return [10, 20, 50].includes(Number(value)); },
    mount(selector, current, onChange) { mounts.push({ selector, current, onChange }); },
  };
  const window = {
    FxUi: undefined, PageSize: pageSizeStub,
    addEventListener() {}, dispatchEvent() {},
  };
  const sandbox = {
    window, document, console, Blob: FakeBlob,
    URL: { createObjectURL(blob) { captured = blob; return 'blob:x'; }, revokeObjectURL() {} },
    Event: class { constructor(type) { this.type = type; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  return { window, document, nodes, mounts, getCaptured: () => captured };
}

function makeVideos(count) {
  return Array.from({ length: count }, (_, index) => ({
    shopId: 1, videoId: `vid-${index + 1}`, title: `video-${index + 1}`, eventDate: '2026-12-14',
    views: 100 + index, durationSeconds: 16, completionRate: 0.15, watchDurationSeconds: 4.5,
    likes: 1, shares: 0, comments: 0, unitsSold: 1, orders: 1, sales: 1000, currency: 'MYR', salesCny: 1600,
  }));
}

function makeDaily(count) {
  return Array.from({ length: count }, (_, index) => ({
    shopId: 1, eventDate: `2026-12-${String((index % 14) + 1).padStart(2, '0')}`,
    views: 100 + index, effectiveViews: 80, viewers: 70, watchDurationSeconds: 300,
    likes: 1, shares: 0, comments: 0, newFollowers: 1, buyers: 1, addToCart: 1,
    orders: 1, unitsSold: 1, sales: 1000, currency: 'MYR', salesCny: 1600,
  }));
}

function fixture(videoCount, dailyCount) {
  return {
    shops: [{ shopId: 1, displayName: 'MY Store', countryCode: 'MY', currency: 'MYR', videoConnected: true }],
    fx: { missingCurrencies: [] },
    videos: makeVideos(videoCount),
    videoDaily: makeDaily(dailyCount),
    sessions: [], shopLivestreamDaily: [], affiliateDaily: [], affiliatePartners: [], affiliateContent: [],
  };
}

const rowCount = htmlText => (String(htmlText).match(/<tr>/g) || []).length;

test('页面与样式：两张短视频表都有每页条数选择与上一页/下一页', () => {
  for (const id of ['contentVideoPageSize', 'contentVideoPrev', 'contentVideoNext', 'contentDailyPageSize', 'contentDailyPrev', 'contentDailyNext']) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'index.html 不能有重复 id');
  assert.ok(html.includes('page-size-ui-v1.js'), '每页条数控件脚本要在页面上加载');
  assert.match(page, /api\.mount\('#contentVideoPageSize', pager\.videos\.size/);
  assert.match(page, /api\.mount\('#contentDailyPageSize', pager\.daily\.size/);
  assert.match(page, /setPageSize\('videos', size\)/);
  assert.match(page, /setPageSize\('daily', size\)/);
  assert.match(css, /#view-content \.content-pager\{/);
});

test('视频表现：默认 20 条/页，翻页、末页禁用，条数切换回到第 1 页', () => {
  const { window, document, nodes, mounts } = vmSandbox();
  // 脚本 defer 执行时就挂上了两个选择器
  const videoMount = mounts.find(m => m.selector === '#contentVideoPageSize');
  const dailyMount = mounts.find(m => m.selector === '#contentDailyPageSize');
  assert.ok(videoMount && dailyMount, '两张表的每页条数选择器都要挂上');
  assert.equal(videoMount.current, 20);
  assert.equal(dailyMount.current, 20);

  window.ShopeeShopContent.render(fixture(45, 25));
  const body = nodes.get('#contentVideoBody');
  const meta = nodes.get('#contentVideoMeta');
  assert.equal(rowCount(body.innerHTML), 20, '第 1 页 20 行');
  assert.equal(meta.textContent, '共 45 条 · 数据截至 2026-12-14 · 第 1 / 3 页');
  assert.equal(nodes.get('#contentVideoPrev').disabled, true);
  assert.equal(nodes.get('#contentVideoNext').disabled, false);

  nodes.get('#contentVideoNext').handlers.click[0]();
  assert.equal(rowCount(body.innerHTML), 20);
  assert.match(meta.textContent, /第 2 \/ 3 页/);
  assert.ok(body.innerHTML.includes('video-21') && !body.innerHTML.includes('video-1<'), '第 2 页从第 21 条开始');
  assert.equal(nodes.get('#contentVideoPrev').disabled, false);
  assert.equal(nodes.get('#contentVideoNext').disabled, false);

  nodes.get('#contentVideoNext').handlers.click[0]();
  assert.equal(rowCount(body.innerHTML), 5, '第 3 页只剩 5 行');
  assert.match(meta.textContent, /第 3 \/ 3 页/);
  assert.equal(nodes.get('#contentVideoNext').disabled, true);

  // 末页再点下一页：页号夹在末页，不会翻出空页
  nodes.get('#contentVideoNext').handlers.click[0]();
  assert.equal(rowCount(body.innerHTML), 5);
  assert.match(meta.textContent, /第 3 \/ 3 页/);

  // 上一页回到第 2 页
  nodes.get('#contentVideoPrev').handlers.click[0]();
  assert.match(meta.textContent, /第 2 \/ 3 页/);

  // 切换成 10 条/页：回到第 1 页，45 条 → 5 页
  videoMount.onChange(10);
  assert.equal(rowCount(body.innerHTML), 10);
  assert.equal(meta.textContent, '共 45 条 · 数据截至 2026-12-14 · 第 1 / 5 页');
  assert.equal(nodes.get('#contentVideoPrev').disabled, true);

  // 非法条数不生效
  videoMount.onChange(25);
  assert.equal(rowCount(body.innerHTML), 10);
});

test('视频按天：同样翻页与每页条数', () => {
  const { window, document, nodes, mounts } = vmSandbox();
  const dailyMount = mounts.find(m => m.selector === '#contentDailyPageSize');
  window.ShopeeShopContent.render(fixture(3, 25));
  const body = nodes.get('#contentDailyBody');
  const meta = nodes.get('#contentDailyMeta');
  assert.equal(rowCount(body.innerHTML), 20);
  assert.match(meta.textContent, /共 25 条 · 数据截至 2026-12-14 · 第 1 \/ 2 页/);
  assert.equal(nodes.get('#contentDailyPrev').disabled, true);
  assert.equal(nodes.get('#contentDailyNext').disabled, false);

  nodes.get('#contentDailyNext').handlers.click[0]();
  assert.equal(rowCount(body.innerHTML), 5);
  assert.match(meta.textContent, /第 2 \/ 2 页/);
  assert.equal(nodes.get('#contentDailyNext').disabled, true);

  // 改条数：回到第 1 页，25 条按 50 条/页 → 1 页 25 行
  dailyMount.onChange(50);
  assert.equal(rowCount(body.innerHTML), 25);
  assert.match(meta.textContent, /第 1 \/ 1 页/);
  assert.equal(nodes.get('#contentDailyNext').disabled, true);
});

test('数据刷新变少时页号夹回有效范围；空表回到第 1 页', () => {
  const { window, nodes } = vmSandbox();
  window.ShopeeShopContent.render(fixture(45, 25));
  // 翻到第 3 页
  nodes.get('#contentVideoNext').handlers.click[0]();
  nodes.get('#contentVideoNext').handlers.click[0]();
  assert.match(nodes.get('#contentVideoMeta').textContent, /第 3 \/ 3 页/);

  window.ShopeeShopContent.render(fixture(3, 25));
  assert.equal(rowCount(nodes.get('#contentVideoBody').innerHTML), 3);
  assert.match(nodes.get('#contentVideoMeta').textContent, /第 1 \/ 1 页/);
  assert.equal(nodes.get('#contentVideoNext').disabled, true);

  window.ShopeeShopContent.render(fixture(0, 0));
  assert.match(nodes.get('#contentVideoBody').innerHTML, /还没有视频读数/);
  assert.match(nodes.get('#contentDailyBody').innerHTML, /还没有视频按天汇总/);
  assert.equal(nodes.get('#contentVideoNext').disabled, true);
  assert.equal(nodes.get('#contentDailyNext').disabled, true);
});

test('导出 CSV 仍是全量（不受当前页影响）', () => {
  const { window, getCaptured } = vmSandbox();
  window.ShopeeShopContent.render(fixture(45, 25));
  window.ShopeeShopContent.exportCsv();
  const csv = getCaptured().parts.join('');
  assert.ok(csv.includes('"video-1"') && csv.includes('"video-45"'), '45 条视频全部导出');
  assert.ok(csv.includes('视频按天'));
  assert.ok(csv.includes('2026-12-14'), '按天行也在导出里');
});
