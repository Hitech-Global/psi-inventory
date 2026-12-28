'use strict';

/**
 * 视频与直播 · 联盟营销三张表（日报 / 达人明细 / 内容明细）在「店铺」前加一列「国家」。
 * 国家取店铺的 countryCode，经 CountryNames 翻成中文名；导出 CSV 同步带这一列。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const page = fs.readFileSync(path.join(__dirname, '..', 'web/shop-content-ui-v1.js'), 'utf8');

function makeNode() {
  const listeners = {};
  return {
    innerHTML: '', textContent: '', value: '', href: '', download: '',
    attrs: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    handlers: listeners,
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    click() {},
  };
}

function renderFixture(payload) {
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
  class FakeBlob { constructor(parts, options) { this.parts = parts; this.options = options; } }
  const names = { ID: '印度尼西亚', MY: '马来西亚', TH: '泰国' };
  const window = {
    CountryNames: { countryLabel(code) { return names[String(code || '').toUpperCase()] || code; } },
    addEventListener() {}, dispatchEvent() {},
  };
  const sandbox = {
    window, document, console,
    Blob: FakeBlob,
    URL: { createObjectURL(blob) { captured = blob; return 'blob:x'; }, revokeObjectURL() {} },
    Event: class { constructor(type) { this.type = type; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  window.ShopeeShopContent.render(payload);
  window.ShopeeShopContent.switchTab('affiliate');
  return { window, document, csv: () => captured.parts.join('') };
}

const FIXTURE = {
  shops: [
    { shopId: 1, displayName: 'ID Store', countryCode: 'ID', currency: 'IDR' },
    { shopId: 2, displayName: 'MY Store', countryCode: 'MY', currency: 'MYR' },
  ],
  fx: { missingCurrencies: [] },
  videos: [
    { shopId: 1, eventDate: '2026-12-14', videoId: 'v1', title: 'Product video', views: 10, currency: 'IDR' },
  ],
  videoDaily: [
    { shopId: 2, eventDate: '2026-12-14', views: 20, currency: 'MYR' },
  ],
  sessions: [
    { shopId: 2, eventDate: '2026-12-14', sessionId: 's1', title: 'Live session', views: 5, currency: 'MYR' },
  ],
  shopLivestreamDaily: [
    { shopId: 1, eventDate: '2026-12-14', dataSource: 'PLATFORM_API', liveSessions: 1, currency: 'IDR' },
  ],
  affiliateDaily: [
    { shopId: 1, eventDate: '2026-12-14', gmv: 1000, orders: 1, units: 1, dataSource: 'PLATFORM_API', currency: 'IDR' },
    { shopId: 2, eventDate: '2026-12-14', gmv: 200, orders: 1, units: 1, dataSource: 'PLATFORM_API', currency: 'MYR' },
  ],
  affiliatePartners: [
    { shopId: 2, eventDate: '2026-12-14', affiliateName: 'Dynavo', affiliateUsername: 'muhdadibzawawi', sales: 200, orders: 1, currency: 'MYR' },
  ],
  affiliateContent: [
    { shopId: 2, eventDate: '2026-12-14', contentId: '2678424211653891', channel: 'ShopeeVideo', title: 'Speaker', views: 10, currency: 'MYR' },
  ],
};

test('联盟三张表：国家列在店铺列之前，显示中文国家名', () => {
  const { document } = renderFixture(FIXTURE);
  for (const id of [
    '#contentVideoHead', '#contentDailyHead', '#contentSessionHead', '#contentLiveHead',
    '#contentAffiliateHead', '#contentAffiliatePartnerHead', '#contentAffiliateContentHead',
  ]) {
    const head = document.querySelector(id).innerHTML;
    const countryAt = head.indexOf('国家');
    const shopAt = head.indexOf('店铺');
    assert.ok(countryAt >= 0, `${id} 要有国家列`);
    assert.ok(shopAt > countryAt, `${id} 国家列要排在店铺列前面`);
    assert.match(head, /^<tr><th scope="col">(<button[^>]*>)?国家/, `${id} 国家列必须是首列`);
  }
  const video = document.querySelector('#contentVideoBody').innerHTML;
  assert.match(video, /^<tr><td>印度尼西亚<\/td>/, '视频表现首列是国家');
  assert.match(video, /<td>(?:<span title="[^"]*">)?ID Store(?:<\/span>)?<\/td>/, '视频表现仍带店铺列（超长店名带 title 悬停提示）');
  const videoDailyBody = document.querySelector('#contentDailyBody').innerHTML;
  assert.match(videoDailyBody, /<td>马来西亚<\/td><td>MY Store<\/td>/);
  const sessionBody = document.querySelector('#contentSessionBody').innerHTML;
  assert.match(sessionBody, /<td>马来西亚<\/td><td>MY Store<\/td>/);
  const liveBody = document.querySelector('#contentLiveBody').innerHTML;
  assert.match(liveBody, /<td>印度尼西亚<\/td><td>ID Store<\/td>/);
  const daily = document.querySelector('#contentAffiliateBody').innerHTML;
  assert.match(daily, /<td>印度尼西亚<\/td><td>ID Store<\/td>/, '日报行按国家 + 店铺显示');
  assert.match(daily, /<td>马来西亚<\/td><td>MY Store<\/td>/);
  const partner = document.querySelector('#contentAffiliatePartnerBody').innerHTML;
  assert.match(partner, /<td>马来西亚<\/td><td>MY Store<\/td>/);
  const content = document.querySelector('#contentAffiliateContentBody').innerHTML;
  assert.match(content, /<td>马来西亚<\/td><td>MY Store<\/td>/);
});

test('导出 CSV：每张联盟表表头都以「国家,店铺」开头', () => {
  const { window, csv } = renderFixture(FIXTURE);
  window.ShopeeShopContent.exportCsv();
  const text = csv();
  for (const section of ['联盟营销日报', '联盟营销达人明细', '联盟营销内容明细']) {
    assert.ok(text.includes(section), `CSV 要含 ${section}`);
  }
  assert.match(text, /"国家","店铺","日期","来源"/);
  assert.match(text, /"国家","店铺","日期","达人"/);
  assert.match(text, /"国家","店铺","日期","渠道","标题"/);
  assert.ok(text.includes('"马来西亚","MY Store"'), 'CSV 行里带国家名');
});

test('没有国家代码的店铺显示破折号，不崩', () => {
  const { document } = renderFixture({
    ...FIXTURE,
    shops: [{ shopId: 1, displayName: 'Unknown', currency: 'IDR' }],
    affiliateDaily: [FIXTURE.affiliateDaily[0]],
    affiliatePartners: [], affiliateContent: [],
  });
  assert.match(document.querySelector('#contentAffiliateBody').innerHTML, /<td>—<\/td><td>Unknown<\/td>/);
});
