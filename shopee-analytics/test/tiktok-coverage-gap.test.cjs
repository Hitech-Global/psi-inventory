'use strict';

/**
 * 覆盖度「存在缺口」误报与订单日汇总漏建 —— 回归测试。
 *
 * 现场：区间 2026-12-22 ~ 2026-12-28 显示「已覆盖 6 / 7 天 · 最新订单日 2026-12-28 · 存在缺口」。
 * 真因：12-28 的订单被窗口 12-25~12-27 拉到，order_date 落在窗口外，
 *       rebuildOrderDaily 只按请求窗口重建 → tiktok_shop_daily 没有 12-28 这行；
 *       而零订单日也不会有日汇总行，按「日汇总行数」算覆盖会把没单的日子误算缺口。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

const { orderDailyRebuildRange, orderUtcDate } = require('../src/tiktok-sync-runner');
const { TikTokQueryRepository } = require('../src/tiktok-query-repository');
const { normalizePromotionActivity } = require('../src/tiktok-openapi-details-service');

test('订单日汇总重建范围要覆盖窗口之外落库的订单日期', () => {
  const window = { startDate: '2026-12-25', endDate: '2026-12-27' };
  // 2026-12-28 02:47:13 UTC 的订单被窗口 12-25~12-27 拉到，order_date = 2026-12-28，超出窗口。
  const late = { create_time: 1798426033 };
  assert.equal(orderUtcDate(late.create_time), '2026-12-28');
  assert.deepEqual(orderDailyRebuildRange(window, [late]), {
    startDate: '2026-12-25',
    endDate: '2026-12-28',
  });
  // 早于窗口的订单同样要扩进来。
  const early = { create_time: Math.floor(Date.UTC(2026, 11, 24, 23, 0, 0) / 1000) };
  assert.deepEqual(orderDailyRebuildRange(window, [early]), {
    startDate: '2026-12-24',
    endDate: '2026-12-27',
  });
  // 没有订单时保持窗口不变；秒 / 毫秒时间戳口径都认。
  assert.deepEqual(orderDailyRebuildRange(window, []), window);
  assert.equal(orderUtcDate(1798426033 * 1000), '2026-12-28');
});

test('同步落单页时用扩展后的日期范围重建日汇总', () => {
  const src = read('src/tiktok-sync-runner.js');
  const startIdx = src.indexOf('async persistPage');
  const block = src.slice(startIdx, src.indexOf("if (name === 'products')", startIdx));
  assert.match(block, /orderDailyRebuildRange\(window, items\)/, '订单落库后必须按扩展范围重建日汇总');
  assert.match(block, /startDate: range\.startDate/);
  assert.match(block, /endDate: range\.endDate/);
});

test('getDataCoverage 口径：零订单日不算缺口，有单缺日汇总才算缺口', async () => {
  const queries = [];
  const repo = new TikTokQueryRepository({
    pool: {
      query: async (sql) => {
        queries.push(sql);
        return {
          rows: [{
            orderCount: 1, productCount: 0, coveredDayCount: 6, missingDayCount: 1,
            missingDates: ['2026-12-28'], syncedThrough: '2026-12-27',
            syncStateCount: 3, firstOrderDate: '2026-03-23', lastOrderDate: '2026-12-28',
          }],
        };
      },
    },
  });
  const coverage = await repo.getDataCoverage({
    regionGroup: 'ROW', shopId: '7494448003742794801', startDate: '2026-12-22', endDate: '2026-12-28',
  });
  const sql = queries[0];
  assert.match(sql, /generate_series\(\$3::date, \$4::date/, '必须按区间逐日展开，而不是只数日汇总行数');
  assert.match(sql, /completedThrough/, '零订单日要用订单同步水位 completedThrough 判定已同步');
  assert.match(sql, /missingDates/, '要返回缺口日期清单');
  assert.deepEqual(coverage.missingDates, ['2026-12-28']);
  assert.equal(coverage.syncedThrough, '2026-12-27');
  assert.equal(coverage.coveredDayCount, 6);
  assert.equal(coverage.missingDayCount, 1);
  assert.equal(coverage.lastOrderDate, '2026-12-28');
});

test('新鲜度栏按缺口日期提示，不再只给一个「存在缺口」', () => {
  const app = read('web/app.js');
  const block = app.slice(app.indexOf('function renderTikTokFreshness'), app.indexOf('async function refreshTikTokFreshness'));
  assert.match(block, /coverage\.missingDates/);
  assert.match(block, /coverage\.coveredDayCount/);
  assert.match(block, /coverage\.lastOrderDate/);
  assert.match(block, /订单同步至/);
  assert.match(block, /缺 /);
});

test('促销时间按商家后台时区（UTC+8）展示，不再比标题早 8 小时', () => {
  const act = normalizePromotionActivity({
    id: '7713051958370322182', title: '折扣 2026/11/28 11:2:0', status: 'ONGOING',
    activity_type: 'FIXED_PRICE', product_level: 'VARIATION',
    begin_time: 1795835280, end_time: 1801215720, create_time: 1795834950, update_time: 1795835014,
  });
  assert.equal(act.beginTime, '2026-11-28 11:08:00');
  assert.equal(act.createTime, '2026-11-28 11:02:30');
});

test('活动详情弹窗：折扣摘要随补全刷新、明细表禁用全局排序箭头（vm）', async () => {
  const vm = require('node:vm');
  const source = read('web/tiktok-promotions-ui-v1.js');
  const nodes = new Map();
  let fetchBtn = null;
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '', disabled: false, onclick: null, listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelector(sel) {
      if (sel === '[data-promo-fetch-detail]') {
        if (!fetchBtn) fetchBtn = { addEventListener: (t, fn) => { fetchBtn.click = fn; } };
        return fetchBtn;
      }
      return null;
    },
    querySelectorAll() { return []; }, setAttribute() {},
  });
  const document = {
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); },
    querySelectorAll() { return []; }, addEventListener() {},
  };
  const detailData = {
    id: '7713051958370322182', title: '折扣 2026/11/28 11:2:0', status: 'ONGOING',
    products: [{ id: '1738663591962969137', skus: [{ id: '1738664310195799313', activity_price: { amount: '77.99', currency: 'MYR' }, quantity_limit: -1, quantity_per_user: -1 }] }],
  };
  const fetch = async url => {
    const text = String(url);
    if (text.endsWith('/tiktok/shops')) {
      return { ok: true, json: async () => ({ shops: [{ shopId: 's1', displayName: 'Shop A', countryCode: 'MY' }] }) };
    }
    if (text.includes('/promotions/7713051958370322182/detail')) {
      return { ok: true, json: async () => ({ data: detailData }) };
    }
    if (text.endsWith('/tiktok/shops/s1/promotions')) {
      return { ok: true, json: async () => ({
        activities: [{
          id: '7713051958370322182', title: '折扣 2026/11/28 11:2:0', status: 'ONGOING',
          statusLabel: '进行中 · 剩约 149 天', activityTypeLabel: '固定价折扣', productLevelLabel: '规格级 (SKU)',
          discountSummary: '搜索接口未返回（点「补全详情」获取）',
          beginTime: '2026-11-28 11:08:00', endTime: '2027-05-27 14:02:00', durationText: '180.1 天',
          participationLimit: '-', activityCommands: '', createTime: '2026-11-28 11:02:30', updateTime: '2026-11-28 11:03:50',
          raw: { id: '7713051958370322182', title: '折扣 2026/11/28 11:2:0' },
        }],
        coupons: [], summary: { syncedAt: '2026-12-29T00:00:00Z' }, meta: [],
      }) };
    }
    return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
  };
  const window = {};
  const sandbox = { window, document, fetch, console, URLSearchParams, Event: class {}, Blob: class {}, URL: { createObjectURL: () => '', revokeObjectURL() {} } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'tiktok-promotions-ui-v1.js' });
  const api = window.TikTokPromotionsUI;
  await api.render({ shopId: 's1' });

  api.openDetail('activities', 's1:7713051958370322182');
  const body = () => nodes.get('tiktokPromotionDetailBody').innerHTML;
  const before = body();
  assert.ok(!before.includes('搜索接口未返回'), '弹窗不应再出现「搜索接口未返回（点「补全详情」获取）」');
  assert.match(before, /待向官方补全/, '未补全时折扣摘要应提示待补全');
  assert.match(before, /data-promo-fetch-detail="s1:7713051958370322182"[^>]*>向官方补全</);
  assert.ok(!before.includes('活动 ID</span>'), '活动 ID / 标题 / 状态已在标题栏，字段区不再重复');
  assert.ok(!before.includes('参与限制</span>'), '空字段不占格子');

  assert.equal(typeof fetchBtn.click, 'function', '补全按钮应绑定点击');
  fetchBtn.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  const after = body();
  assert.match(after, /活动价 77\.99 MYR/, '补全后折扣摘要应改用官方 SKU 活动价');
  assert.ok(!after.includes('搜索接口未返回') && !after.includes('待向官方补全'));
  assert.ok(after.includes('<th data-no-sort>商品 ID</th>'), '明细表头必须禁用全局排序箭头');
  assert.ok(!/<th(?! data-no-sort)>/.test(after), '弹窗明细表所有表头都要 data-no-sort');
  assert.match(after, /1 条/);
  assert.ok(after.includes('查看原始 JSON') && !after.includes('查看已落库原始字段'), '原始字段合并为一个折叠块');
  assert.ok(after.includes('重新拉取官方详情'));
  assert.ok(!after.includes('tiktokPromotionLiveDetail'), '不再使用追加式补全容器');
});
