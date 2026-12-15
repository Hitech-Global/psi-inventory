'use strict';

/**
 * 流量漏斗页的「成交与费用 / 直播与视频 / breakdowns / 流量二级指标」。
 *
 * 第一批（件数、客单价、退款、直播 GMV、视频 GMV、达人/商家拆分）原本就在
 * 归一化结果里，第二批（运费、独立曝光、独立点击、会话率、breakdowns）是
 * 先扩后端归一化再加到页面上的。这里把两端串起来锁住：
 *   1. 归一化真的把平台字段映射出来，平台没给的保持 null（不能变成 0）；
 *   2. 汇总把这些可加总字段按天相加；
 *   3. 真实 renderFunnel 拿到这些字段后，表格里每一行都渲染出数值，
 *      没同步的日期仍然写「未同步」。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {
  normalizeShopPerformanceDay,
  TikTokPerformanceRepository,
} = require('../src/tiktok-performance-service');

const root = path.join(__dirname, '..');
const uiSource = fs.readFileSync(path.join(root, 'web/tiktok-ui-v1.js'), 'utf8');

function rawDay(overrides = {}) {
  return {
    latest_available_date: '2026-12-02',
    performance: {
      intervals: [
        {
          start_date: '2026-12-01',
          end_date: '2026-12-01',
          sales: {
            gmv: { amount: '1250000', currency: 'IDR' },
            orders_count: 20,
            items_sold: 31,
            customers_count: 18,
            avg_order_value: { amount: '62500', currency: 'IDR' },
            refunds: { amount: '50000', currency: 'IDR' },
            shipping_fees: { amount: '8000', currency: 'IDR' },
            live_gmv: { amount: '400000', currency: 'IDR' },
            creator_live_gmv: { amount: '150000', currency: 'IDR' },
            seller_live_gmv: { amount: '250000', currency: 'IDR' },
            video_gmv: { amount: '300000', currency: 'IDR' },
            creator_video_gmv: { amount: '180000', currency: 'IDR' },
            seller_video_gmv: { amount: '120000', currency: 'IDR' },
          },
          traffic: {
            product_impressions: 62200,
            unique_product_impressions: 41000,
            product_clicks: 3100,
            unique_clicks: 1900,
            avg_visitors: 1540,
            avg_page_views: 2800,
            avg_conversation_rate: 0.0056,
          },
          breakdowns: {
            shop_tab_and_search: {
              search_attributed: { amount: '220000', currency: 'IDR' },
              shop_tab_attributed: { amount: '180000', currency: 'IDR' },
              others: { amount: '100000', currency: 'IDR' },
            },
            seller_product_card_gmv: { amount: '90000', currency: 'IDR' },
            affiliate_product_card_attributed_gmv: { amount: '60000', currency: 'IDR' },
          },
          ...overrides,
        },
      ],
    },
  };
}

function makeNode() {
  const classes = new Set();
  return {
    innerHTML: '',
    textContent: '',
    classList: {
      add(value) { classes.add(value); },
      remove(value) { classes.delete(value); },
      contains(value) { return classes.has(value); },
    },
  };
}

function renderFunnel(payload) {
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
  vm.runInContext(uiSource, sandbox, { filename: 'tiktok-ui-v1.js' });
  const api = window.TikTokUI;
  assert.ok(api && typeof api.renderFunnel === 'function', 'TikTokUI.renderFunnel 没有暴露出来');
  api.renderFunnel(payload);
  return nodes;
}

function cellsFor(html, metricKey) {
  const row = html.match(
    new RegExp(`<tr[^>]*data-metric="${metricKey}"[^>]*>([\\s\\S]*?)</tr>`),
  );
  assert.ok(row, `漏斗表格里没有 ${metricKey} 这一行`);
  return [...row[1].matchAll(/<td[^>]*>[\s\S]*?<\/td>/g)].map(match => match[0]);
}

test('归一化把运费、独立曝光、独立点击、会话率与 breakdowns 映射出来', () => {
  const day = normalizeShopPerformanceDay(rawDay(), '2026-12-01');
  assert.ok(day);
  assert.equal(day.itemsSold, 31);
  assert.equal(day.avgOrderValue, 62500);
  assert.equal(day.refunds, 50000);
  assert.equal(day.shippingFees, 8000);
  assert.equal(day.liveGmv, 400000);
  assert.equal(day.creatorLiveGmv, 150000);
  assert.equal(day.sellerLiveGmv, 250000);
  assert.equal(day.videoGmv, 300000);
  assert.equal(day.creatorVideoGmv, 180000);
  assert.equal(day.sellerVideoGmv, 120000);
  assert.equal(day.uniqueProductImpressions, 41000);
  assert.equal(day.uniqueClicks, 1900);
  assert.equal(day.avgConversationRate, 0.0056);
  assert.equal(day.searchGmv, 220000);
  assert.equal(day.shopTabGmv, 180000);
  assert.equal(day.otherTrafficGmv, 100000);
  assert.equal(day.sellerProductCardGmv, 90000);
  assert.equal(day.affiliateProductCardGmv, 60000);
});

test('平台没给的字段保持 null，不补成 0', () => {
  const day = normalizeShopPerformanceDay(
    {
      performance: {
        intervals: [{
          start_date: '2026-12-01',
          end_date: '2026-12-01',
          sales: { gmv: { amount: '1000', currency: 'IDR' } },
          traffic: {},
          breakdowns: {},
        }],
      },
    },
    '2026-12-01',
  );
  assert.ok(day);
  for (const field of [
    'shippingFees', 'uniqueProductImpressions', 'uniqueClicks', 'avgConversationRate',
    'searchGmv', 'shopTabGmv', 'otherTrafficGmv', 'sellerProductCardGmv', 'affiliateProductCardGmv',
  ]) {
    assert.equal(day[field], null, `${field} 缺失时必须是 null`);
  }
});

test('区间汇总把运费/独立点击/breakdowns 按天相加', async () => {
  const day1 = rawDay();
  const day2Raw = rawDay();
  const day2Interval = day2Raw.performance.intervals[0];
  day2Interval.start_date = '2026-12-02';
  day2Interval.end_date = '2026-12-02';
  day2Interval.sales.shipping_fees = { amount: '2000', currency: 'IDR' };
  day2Interval.traffic.unique_product_impressions = 9000;
  day2Interval.traffic.unique_clicks = 100;
  day2Interval.breakdowns.shop_tab_and_search.search_attributed = { amount: '80000', currency: 'IDR' };

  const pool = {
    async query() {
      return {
        rows: [
          { eventDate: '2026-12-01', raw: day1 },
          { eventDate: '2026-12-02', raw: day2Raw },
        ],
      };
    },
  };
  const repo = new TikTokPerformanceRepository({ pool });
  const summary = await repo.summarize({
    regionGroup: 'ROW', shopId: '7496151954588993629', startDate: '2026-12-01', endDate: '2026-12-02',
  });
  assert.equal(summary.dayCount, 2);
  assert.equal(summary.shippingFees, 10000);
  assert.equal(summary.uniqueProductImpressions, 50000);
  assert.equal(summary.uniqueClicks, 2000);
  assert.equal(summary.searchGmv, 300000);
  assert.equal(summary.shopTabGmv, 360000);
  assert.equal(summary.otherTrafficGmv, 200000);
  assert.equal(summary.sellerProductCardGmv, 180000);
  assert.equal(summary.affiliateProductCardGmv, 120000);
});

test('漏斗页把新行都渲染成数值，缺口日期仍写「未同步」', () => {
  // /live 返回新到旧：12-02 在前、12-01 在后；12-03 没同步。
  const day1201 = normalizeShopPerformanceDay(rawDay(), '2026-12-01');
  const day1202Raw = rawDay();
  const day1202Interval = day1202Raw.performance.intervals[0];
  day1202Interval.start_date = '2026-12-02';
  day1202Interval.end_date = '2026-12-02';
  const day1202 = normalizeShopPerformanceDay(day1202Raw, '2026-12-02');

  const nodes = renderFunnel({
    startDate: '2026-12-01',
    endDate: '2026-12-03',
    rows: [day1202, day1201],
    summary: { currency: 'IDR' },
  });
  const html = nodes['#tiktokFunnelBody'].innerHTML;

  const expectRow = (key, expected) => {
    const cells = cellsFor(html, key);
    assert.equal(cells.length, 3, `${key} 应有 3 列（含缺口日期）`);
    assert.match(cells[0], expected, `${key} 第一列（12-01）应显示 ${expected}`);
    assert.match(cells[2], /未同步/, `${key} 缺口日期应写「未同步」`);
  };

  expectRow('itemsSold', /31/);
  expectRow('avgOrderValue', /62,500 IDR/);
  expectRow('refunds', /50,000 IDR/);
  expectRow('shippingFees', /8,000 IDR/);
  expectRow('liveGmv', /400,000 IDR/);
  expectRow('creatorLiveGmv', /150,000 IDR/);
  expectRow('sellerLiveGmv', /250,000 IDR/);
  expectRow('videoGmv', /300,000 IDR/);
  expectRow('creatorVideoGmv', /180,000 IDR/);
  expectRow('sellerVideoGmv', /120,000 IDR/);
  expectRow('uniqueProductImpressions', /41,000/);
  expectRow('uniqueClicks', /1,900/);
  expectRow('avgConversationRate', /0\.56%/);
  expectRow('searchGmv', /220,000 IDR/);
  expectRow('shopTabGmv', /180,000 IDR/);
  expectRow('otherTrafficGmv', /100,000 IDR/);
  expectRow('sellerProductCardGmv', /90,000 IDR/);
  expectRow('affiliateProductCardGmv', /60,000 IDR/);
});
