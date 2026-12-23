'use strict';

/**
 * AMS 商品绩效多周期与分渠道（Last7d / Last30d × 四渠道 × 下单/确认口径）。
 * ★ 缺失一律 null / 「—」，不拿 0 冒充。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const { ProductManagementRepository } = require('../src/product-management-repository');
const { ShopeeProductRepository } = require('../src/product-repository');
const { fetchAmsProductPerformancePeriod } = require('../src/sync-ams');
const { ShopeeSyncService } = require('../src/sync-service');

const ui = read('web/product-management-ui-v1.js');
const runner = read('src/shop-sync-runner.js');

test('schema：多周期分渠道快照表按 (shop,item,period,order,channel) 去重，并已注册', () => {
  const schema = read('schema-product-performance-period.sql');
  assert.match(schema, /CREATE TABLE IF NOT EXISTS shopee_product_performance_period/);
  assert.match(schema, /PRIMARY KEY \(shop_id, item_id, period_type, order_type, channel\)/);
  assert.match(schema, /fetched_date_range\s+TEXT/);
  assert.match(schema, /est_commission\s+NUMERIC/);
  const apply = read('scripts/apply-schema.cjs');
  assert.ok(apply.includes('schema-product-performance-period.sql'), 'apply-schema 注册了新表');
});

test('AMS 采集：fetchAmsProductPerformancePeriod 带周期/口径/渠道并翻完所有页', async () => {
  const queries = [];
  const client = {
    async shopRequest({ query }) {
      queries.push(query);
      if (query.page_no === 1) {
        return { response: {
          has_more: true, fetched_date_range: '20261216-20261222',
          list: [{ item_id: 101, sales: '1000', items_sold: 2, orders: 1, clicks: 10,
            est_commission: '50', roi: '20.0', total_buyers: 1, new_buyers: 1 }],
        } };
      }
      return { response: {
        has_more: false, fetched_date_range: '20261216-20261222',
        list: [{ item_id: 102, sales: '--', items_sold: 0, orders: 0, clicks: 0,
          est_commission: '--', roi: '--' }],
      } };
    },
  };
  const result = await fetchAmsProductPerformancePeriod({
    client, shopId: 1, accessToken: 'tok',
    periodType: 'Last7d', orderType: 'ConfirmedOrder', channel: 'SocialMedia',
    startDate: '2026-11-23', endDate: '2026-12-22',
  });
  assert.equal(result.notReadyYet, false);
  assert.equal(result.fetchedDateRange, '20261216-20261222');
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].itemId, 101);
  assert.equal(result.rows[0].sales, 1000);
  assert.equal(result.rows[0].commission, 50);
  assert.equal(result.rows[1].sales, null, '"--" 视为无数据，不是 0');
  assert.equal(result.rows[1].roi, null);
  assert.deepEqual(queries[0], {
    period_type: 'Last7d', start_date: '20261123', end_date: '20261222',
    order_type: 'ConfirmedOrder', channel: 'SocialMedia', page_no: 1, page_size: 20,
  });
  assert.equal(queries[1].page_no, 2);
});

test('AMS 采集：平台未出数返回 notReadyYet，不写 0', async () => {
  const client = {
    async shopRequest() { throw new Error('end_date cannot be later than latest data date'); },
  };
  const result = await fetchAmsProductPerformancePeriod({
    client, shopId: 1, accessToken: 'tok', periodType: 'Last30d',
    startDate: '2026-11-23', endDate: '2026-12-22',
  });
  assert.equal(result.notReadyYet, true);
  assert.deepEqual(result.rows, []);
});

test('仓储写入：upsertPerformancePeriod 幂等 upsert，含周期与渠道维度', async () => {
  const calls = [];
  const pool = { async query(sql, params) { calls.push({ sql, params }); }, async connect() { throw new Error('unused'); } };
  const repo = new ShopeeProductRepository({ pool });
  const written = await repo.upsertPerformancePeriod({
    shopId: 1, periodType: 'Last7d', orderType: 'ConfirmedOrder', channel: 'ShopeeVideo',
    fetchedDateRange: '20261216-20261222',
    rows: [{ itemId: 101, sales: 500, itemsSold: 3, orders: 2, clicks: 40,
      commission: 25, roi: 20, totalBuyers: 2, newBuyers: 1, raw: { item_id: 101 } }],
  });
  assert.equal(written, 1);
  assert.match(calls[0].sql, /INSERT INTO shopee_product_performance_period/);
  assert.match(calls[0].sql, /ON CONFLICT \(shop_id, item_id, period_type, order_type, channel\) DO UPDATE/);
  assert.deepEqual(calls[0].params.slice(0, 6), [1, 101, 'Last7d', 'ConfirmedOrder', 'ShopeeVideo', '20261216-20261222']);
  assert.equal(calls[0].params[6], 500);
});

test('详情组装：itemAmsPeriod 计算确认率与其余渠道差额，缺数据保持 null', async () => {
  const rows = [
    { period_type: 'Last7d', order_type: 'ConfirmedOrder', channel: 'AllChannel', fetched_date_range: '20261216-20261222',
      sales: '1000', items_sold: '10', orders: '10', clicks: '100', est_commission: '50', roi: '20', total_buyers: '9', new_buyers: '4' },
    { period_type: 'Last7d', order_type: 'ConfirmedOrder', channel: 'SocialMedia', fetched_date_range: '20261216-20261222',
      sales: '600', items_sold: '6', orders: '6', clicks: '20', est_commission: '30', roi: '20', total_buyers: '5', new_buyers: '2' },
    { period_type: 'Last7d', order_type: 'ConfirmedOrder', channel: 'ShopeeVideo', fetched_date_range: '20261216-20261222',
      sales: '300', items_sold: '3', orders: '3', clicks: '70', est_commission: '15', roi: '20', total_buyers: '3', new_buyers: '1' },
    { period_type: 'Last7d', order_type: 'PlacedOrder', channel: 'AllChannel', fetched_date_range: '20261216-20261222',
      sales: '1200', items_sold: '12', orders: '12', clicks: '100', est_commission: '60', roi: '20', total_buyers: '11', new_buyers: '5' },
  ];
  const pool = { async query() { return { rows }; } };
  const repo = new ProductManagementRepository({ pool });
  const p = await repo.itemAmsPeriod(1, 101);
  assert.equal(p.hasData, true);
  const w = p.windows.Last7d;
  assert.equal(w.dateRange, '20261216-20261222');
  assert.equal(w.confirmed.AllChannel.sales, 1000);
  assert.equal(w.confirmed.AllChannel.roi, 20);
  assert.equal(w.confirmed.SocialMedia.sales, 600);
  assert.equal(w.confirmed.ShopeeVideo.clicks, 70);
  assert.equal(w.confirmed.LiveStreaming, undefined, '直播无行时不伪造 0');
  assert.equal(w.confirmRate, 10 / 12);
  assert.equal(w.otherSales, 100, 'AllChannel − 三分渠道销售额之和');
  assert.equal(w.placed.AllChannel.orders, 12);
});

test('详情组装：itemAmsPeriod 无数据时 hasData=false，窗口为空', async () => {
  const repo = new ProductManagementRepository({ pool: { async query() { return { rows: [] }; } } });
  const p = await repo.itemAmsPeriod(1, 2);
  assert.equal(p.hasData, false);
  assert.deepEqual(p.windows, {});
});

test('前端：经营表现展示 AMS 近7/30天汇总、下单→确认率与渠道拆分表', () => {
  assert.match(ui, /const amsPeriod = item\.amsPeriod && item\.amsPeriod\.hasData/, '仅在有数据时显示');
  assert.match(ui, /AMS 多周期与渠道/, '分组标题');
  assert.match(ui, /get_product_performance · 平台滚动窗口/);
  assert.match(ui, /下单→确认率/, '下单/确认口径对比');
  assert.match(ui, /\['Last7d', '近7天'\],[\s\S]*\['Last30d', '近30天'\]/, '两个滚动窗口');
  assert.match(ui, /\['AllChannel', '全渠道合计'\]/, '全渠道合计');
  assert.match(ui, /\['SocialMedia', '站外社媒'\]/, '站外社媒');
  assert.match(ui, /\['ShopeeVideo', 'Shopee 视频'\]/, 'Shopee 视频');
  assert.match(ui, /\['LiveStreaming', '直播'\]/, '直播');
  assert.match(ui, /其余渠道（差额）/, '渠道差额');
  assert.match(ui, /\|\| adsForPerf \|\| amsPeriod/, 'AMS 有数即显示补充口径小节');
});

test('日常同步：daily 模式注册 product-performance-period，失败不阻断主同步', () => {
  assert.match(runner, /run\('product-performance-period', \(\) => service\.syncProductPerformancePeriod\(/, 'daily 步骤');
  assert.match(runner, /\{ required: false \}/, '非必需步骤');
});

test('同步服务：syncProductPerformancePeriod 覆盖两个窗口、四渠道与下单口径', async () => {
  const written = [];
  const service = new ShopeeSyncService({
    shopId: 1,
    roleClients: {
      MARKETING: {
        async getAccessToken() { return 'tok'; },
        client: {
          async shopRequest({ query }) {
            return { response: {
              has_more: false, fetched_date_range: '20261216-20261222',
              list: query.channel === 'LiveStreaming' ? [] : [{ item_id: 101, sales: '100' }],
            } };
          },
        },
      },
    },
    productRepository: {
      async upsertPerformancePeriod(args) { written.push(args); return args.rows.length; },
    },
  });
  const result = await service.syncProductPerformancePeriod({ endDate: '2026-12-22' });
  assert.equal(result.errors.length, 0);
  assert.equal(result.finished.length, 10, '2 周期 × 4 确认渠道 + 2 周期 × 下单全渠道');
  assert.equal(result.rows, 8, 'LiveStreaming 无行，其余 8 组各 1 行');
  assert.ok(written.some(w => w.periodType === 'Last30d' && w.orderType === 'PlacedOrder' && w.channel === 'AllChannel'));
});

test('列表批量取 AMS 多周期：Last7d 优先、Last30d 兜底，缺表/失败返回空 Map', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [
        { shop_id: 1, item_id: 101, period_type: 'Last7d', fetched_date_range: '20261217-20261223',
          sales: '2479', items_sold: '11', orders: '9', clicks: '120', est_commission: '118.4', roi: '3.6',
          total_buyers: '8', new_buyers: '3', synced_at: new Date('2026-12-23T04:00:00Z') },
        { shop_id: 1, item_id: 102, period_type: 'Last30d', fetched_date_range: '20261124-20261223',
          sales: '1890', items_sold: '3', orders: '3', clicks: '56', est_commission: '--', roi: '2.1',
          total_buyers: '3', new_buyers: '2', synced_at: new Date('2026-12-23T04:00:00Z') },
      ] };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const map = await repo.latestAmsPeriods([1], [101, 102]);
  assert.match(calls[0].sql, /DISTINCT ON \(shop_id, item_id\)/, '每商品只取一条');
  assert.match(calls[0].sql, /CASE period_type WHEN 'Last7d' THEN 0 ELSE 1 END/, 'Last7d 优先');
  assert.match(calls[0].sql, /order_type = 'ConfirmedOrder'/, '确认订单口径');
  assert.match(calls[0].sql, /channel = 'AllChannel'/, '全渠道');
  const a = map.get('1:101');
  assert.equal(a.periodType, 'Last7d');
  assert.equal(a.windowDays, 7);
  assert.equal(a.rangeStart, '2026-12-17');
  assert.equal(a.rangeEnd, '2026-12-23');
  assert.equal(a.sales, 2479);
  assert.equal(a.commission, 118.4);
  const b = map.get('1:102');
  assert.equal(b.periodType, 'Last30d');
  assert.equal(b.windowDays, 30);
  assert.equal(b.commission, null, '"--" / 非数字保持 null 不补 0');

  const broken = new ProductManagementRepository({ pool: { async query() { throw new Error('relation does not exist'); } } });
  assert.equal((await broken.latestAmsPeriods([1])).size, 0, '表未建时静默返回空 Map');
});
