'use strict';

const assert = require('assert');
const {
  compactDate,
  toUnixSeconds,
  numberOrNull,
  numberOrZero,
  performanceQuery,
  normalizeShopPerformance,
  normalizeContentPerformance,
  normalizeAffiliatePerformance,
  isDataNotReadyYet,
  fetchAmsDay,
  fetchAmsConversion,
} = require('../src/sync-ams');

// ---- 日期格式：平台要 YYYYMMDD ----
assert.strictEqual(compactDate('2026-12-03'), '20261203');
assert.strictEqual(compactDate('2026-12-03T00:00:00Z'), '20261203');

// ---- 时间戳：转化报告要 unix 秒 ----
assert.strictEqual(toUnixSeconds('2026-12-03T00:00:00Z'), 1796256000);
assert.strictEqual(toUnixSeconds(null), null);

// ---- 「--」是「没有」，不是零 ----
// ★ 平台用 "--" 表示「这一档没有量」（比如 Live 渠道的 ROI）。
//   把它当成 0 的话，页面会显示「投产比 0」，
//   而真相是「这一档本来就没有」—— 两回事。
assert.strictEqual(numberOrNull('--'), null);
assert.strictEqual(numberOrNull(''), null);
assert.strictEqual(numberOrNull('25.3'), 25.3);
assert.strictEqual(numberOrZero('--'), 0);
assert.strictEqual(numberOrNull(null), null);

// ---- 请求参数：官方文档给的那一套 ----
const query = performanceQuery({ startDate: '2026-12-03', endDate: '2026-12-03' });
assert.strictEqual(query.period_type, 'Day');
assert.strictEqual(query.start_date, '20261203');
assert.strictEqual(query.end_date, '20261203');
assert.strictEqual(query.order_type, 'ConfirmedOrder');
assert.strictEqual(query.channel, 'AllChannel');

// ---- 店铺表现 ----
// ★ 这一行是 2026-12-05 生产环境实测拿到的真返回。
const shopRow = {
  sales: '11409135', gross_item_sold: 40, orders: 37, clicks: 718,
  est_commission: '451367.63', roi: '25.3', total_buyers: 36, new_buyers: 30,
  fetched_date_range: '20261203-20261203',
};
const shop = normalizeShopPerformance(shopRow, '2026-12-03');
assert.strictEqual(shop.gmv, 11409135);
assert.strictEqual(shop.orders, 37);
assert.strictEqual(shop.units, 40);
assert.strictEqual(shop.commission, 451367.63);
assert.strictEqual(shop.roi, 25.3);
assert.strictEqual(shop.productClicks, 718);
assert.strictEqual(shop.buyers, 36);
assert.strictEqual(shop.newBuyers, 30);

// ---- 内容表现：每条内容一行，要自己加总 ----
const content = normalizeContentPerformance([
  { views: 2695, likes: 0, comments: 0, orders: 1, items_sold: 1 },
  { views: 20132, likes: 9, comments: 0, orders: 2, items_sold: 2 },
]);
assert.strictEqual(content.contentViews, 22827);
assert.strictEqual(content.contentLikes, 9);
assert.strictEqual(content.contentOrders, 3);
assert.strictEqual(content.contentItemsSold, 3);
assert.strictEqual(content.contentCount, 2);
// ★ 平台没有「观看人数」这一项 ——
//   给的是播放量。拿播放量当人数是编数据。
assert.strictEqual(content.contentViewers, null);

// ---- 达人表现 ----
const affiliate = normalizeAffiliatePerformance([
  { sales: '1879686', items_sold: 6, orders: 4, clicks: 18, est_commission: '55558.18' },
  { sales: '1146600', items_sold: 1, orders: 1, clicks: 0, est_commission: '34398' },
]);
assert.strictEqual(affiliate.affiliateCount, 2);
assert.strictEqual(affiliate.affiliateSales, 3026286);
assert.strictEqual(affiliate.affiliateOrders, 5);
assert.strictEqual(affiliate.affiliateClicks, 18);
assert.strictEqual(affiliate.affiliateCommission, 89956.18);

// ---- 空列表不会炸 ----
assert.strictEqual(normalizeContentPerformance(null).contentViews, 0);
assert.strictEqual(normalizeAffiliatePerformance(undefined).affiliateCount, 0);

// ---- 一天的取数：三个来源合起来 ----
const calls = [];
const fakeClient = {
  shopRequest: async ({ path, query: q }) => {
    calls.push({ path, query: q });
    if (path.includes('get_shop_performance')) {
      return { response: shopRow };
    }
    if (path.includes('get_content_performance')) {
      return { response: { list: [{ views: 100, orders: 1, items_sold: 1 }] } };
    }
    return { response: { list: [{ sales: '5000', orders: 2, clicks: 3, est_commission: '100' }] } };
  },
};

// ---- 平台还没算到的那一天 ----
// ★ 2026-12-05 实测：当天问 12-04，平台答
//   "invalid time range, detail:start_date cannot be later than latest data date"。
// ★ 那是**还没到**，不是故障 —— 报成失败会让每天的同步都挂一次。
const notReadyError = new Error('ERR Error: invalid time range, detail:start_date cannot be later than latest data date');
assert.strictEqual(isDataNotReadyYet(notReadyError), true);
assert.strictEqual(isDataNotReadyYet(new Error('error_api_permission')), false);
assert.strictEqual(isDataNotReadyYet(new Error('Some other failure')), false);

(async () => {
  const result = await fetchAmsDay({
    client: fakeClient, shopId: 1520133690, accessToken: 'token', date: '2026-12-03',
  });
  assert.strictEqual(calls.length, 3);
  assert.strictEqual(result.shop.gmv, 11409135);
  assert.strictEqual(result.content.contentViews, 100);
  assert.strictEqual(result.affiliate.affiliateSales, 5000);
  assert.strictEqual(result.date, '2026-12-03');
  // ★ 三个请求都要带 period_type / order_type / channel，
  //   否则平台答「invalid period type」。
  for (const call of calls) {
    assert.strictEqual(call.query.period_type, 'Day');
    assert.strictEqual(call.query.order_type, 'ConfirmedOrder');
    assert.strictEqual(call.query.channel, 'AllChannel');
  }

  // ---- 平台还没算到的那一天：不炸，返回「还没到」 ----
  const notReadyClient = {
    shopRequest: async () => { throw notReadyError; },
  };
  const notReady = await fetchAmsDay({
    client: notReadyClient, shopId: 1520133690, accessToken: 'token', date: '2026-12-04',
  });
  assert.strictEqual(notReady.notReadyYet, true);
  assert.strictEqual(notReady.shop, null);

  // ---- 转化报告：时间范围用 unix 时间戳 ----
  const convCalls = [];
  const convClient = {
    shopRequest: async ({ path, query: q }) => {
      convCalls.push({ path, query: q });
      return { response: { list: [{ order_sn: '261204119A8UYR' }], total_count: 1, has_more: false } };
    },
  };
  const conv = await fetchAmsConversion({
    client: convClient, shopId: 1520133690, accessToken: 'token',
    startDate: '2026-12-03T00:00:00Z', endDate: '2026-12-04T00:00:00Z',
  });
  assert.strictEqual(conv.rows.length, 1);
  assert.strictEqual(conv.totalCount, 1);
  assert.strictEqual(convCalls[0].query.place_order_time_start, 1796256000);
  assert.ok(convCalls[0].query.place_order_time_end > convCalls[0].query.place_order_time_start);

  console.log('shopee ams sync tests: ok');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
