'use strict';

/**
 * The videos of a shop.
 *
 * These belong to the person behind the shop rather than to the shop
 * itself, so they are asked for in that person's name.
 */

const assert = require('assert');
const {
  toRate,
  pick,
  rowDate,
  toIsoTimestamp,
  pickFields,
  normalizeOverview,
  normalizeVideoItem,
  OVERVIEW_FIELDS,
} = require('../src/sync-video');

const test = () => {
  // ── 一天的整体表现 ────────────────────────────────────────────
  // ★ 平台现在的答法是**汇总对象**，不是列表 ——
  //   2026-12-05 真令牌实测（生产印尼店，period_type=Day）：
  const overview = normalizeOverview({
    response: {
      key_metric: {
        placed_sales: 4560000,
        placed_orders: 19,
        placed_item_sold: 31,
        confirmed_sales: 811391,
        confirmed_orders: 3,
        confirmed_item_sold: 3,
        atc: 88,
        effective_views: 2800,
      },
      engagement: {
        total_views: 3400,
        total_likes: 130,
        total_comments: 17,
        total_shares: 21,
        video_new_followers: 45,
      },
      conversion: {
        placed_buyers: 22,
        confirmed_buyers: 3,
        placed_co_rate: 0.0331,
        ctr: 0.01,
        total_atc: 88,
      },
      fetched_date_range: '2026-10-05',
    },
  }, '2026-10-06');

  assert.strictEqual(overview.rows.length, 1);
  const day = overview.rows[0];
  // 平台自己说了这段是哪一天 —— 用它的，不是我们请求的那一天。
  assert.strictEqual(day.eventDate, '2026-10-05');
  assert.strictEqual(day.detail.views, 3400);
  assert.strictEqual(day.detail.effectiveViews, 2800);
  assert.strictEqual(day.detail.likes, 130);
  assert.strictEqual(day.detail.shares, 21);
  assert.strictEqual(day.detail.comments, 17);
  assert.strictEqual(day.detail.newFollowers, 45);
  assert.strictEqual(day.detail.buyers, 22);
  assert.strictEqual(day.detail.addToCart, 88);
  assert.strictEqual(day.detail.orders, 19);
  assert.strictEqual(day.detail.unitsSold, 31);
  assert.strictEqual(day.detail.sales, 4560000);
  // 平台没报的就是没有 —— 不能是 0。
  assert.strictEqual(day.detail.viewers, null);
  assert.strictEqual(day.detail.watchDurationSeconds, null);

  // ── 另一个平台的叫法 ──────────────────────────────────────────
  const other = normalizeOverview({
    response: {
      list: [
        { stat_date: '2026-10-06', total_views: 800, total_viewers: 200, total_atc: 30, total_orders: 5 },
      ],
    },
  }, '2026-10-07');
  assert.strictEqual(other.rows[0].eventDate, '2026-10-06');
  assert.strictEqual(other.rows[0].detail.views, 800);
  assert.strictEqual(other.rows[0].detail.viewers, 200);
  assert.strictEqual(other.rows[0].detail.addToCart, 30);
  assert.strictEqual(other.rows[0].detail.orders, 5);

  // ── 缺失就是缺失，不是零 ──────────────────────────────────────
  const sparse = normalizeOverview({
    response: { overview: [{ date: '2026-10-07', views: 5 }] },
  }, '2026-10-07');
  // 列表的答法也留着 —— 平台的形状变过。
  assert.strictEqual(sparse.rows[0].detail.orders, null, '没报的字段应该是缺失，不是 0');
  assert.strictEqual(sparse.rows[0].detail.sales, null);

  // ── 每个视频一条 ──────────────────────────────────────────────
  // ★ 平台给的视频编号是**字符串**（post_id）——
  //   2026-12-05 真令牌实测：post_id="dcLWUUBoCgBtwadaAAAAAA=="
  const items = normalizeVideoItem({
    response: {
      list: [
        {
          post_id: 'dcLWUUBoCgBtwadaAAAAAA==',
          video_upload_id: 'id-11110124-6vii6-mw5jv9lf5dseff',
          fetched_date_range: '2026-10-05',
          caption: '产品开箱',
          status: 300,
          post_time: 1790000000,
          views: 1200,
          likes: 40,
          shares: 3,
          comments: 2,
          avg_views_duration: 6031,
          placed_orders: 6,
          confirmed_orders: 3,
          placed_sales: 1500000,
          confirmed_sales: 811391,
          placed_item_sold: 6,
        },
        { fetched_date_range: '2026-10-05', views: 10 },
      ],
    },
  }, '2026-10-05');

  assert.strictEqual(items.items.length, 1, '没有编号的行不算数');
  assert.strictEqual(items.items[0].videoId, 'dcLWUUBoCgBtwadaAAAAAA==');
  assert.strictEqual(items.items[0].title, '产品开箱');
  assert.strictEqual(items.items[0].status, '300');
  assert.strictEqual(items.items[0].publishedAt, '2026-09-21T14:13:20.000Z');
  assert.strictEqual(items.items[0].detail.views, 1200);
  assert.strictEqual(items.items[0].detail.likes, 40);
  assert.strictEqual(items.items[0].detail.shares, 3);
  assert.strictEqual(items.items[0].detail.comments, 2);
  // ★ 平均观看时长平台给的是毫秒（6031）—— 这一列存的是秒，所以是 6.031。
  assert.strictEqual(items.items[0].detail.watchDurationSeconds, 6.031);
  assert.strictEqual(items.items[0].detail.orders, 6);
  assert.strictEqual(items.items[0].detail.sales, 1500000);
  // ★ 销量、确认口径也要取出来（以前 unitsSold 没映射，视频永远没有销量）。
  assert.strictEqual(items.items[0].detail.unitsSold, 6);
  assert.strictEqual(items.items[0].detail.confirmedOrders, 3);
  assert.strictEqual(items.items[0].detail.confirmedSales, 811391);

  // ── 时间戳：平台给的是毫秒 ────────────────────────────────────
  //   2026-12-05 实测 post_time=1793958916884（13 位 = 毫秒），
  //   直接塞进 TIMESTAMPTZ 会答「date/time field value out of range」。
  assert.strictEqual(toIsoTimestamp('1793958916884'), '2026-11-06T09:55:16.884Z');
  assert.strictEqual(toIsoTimestamp('1793958916'), '2026-11-06T09:55:16.000Z', '10 位是秒，不能当毫秒除');
  assert.strictEqual(toIsoTimestamp(null), null);
  assert.strictEqual(toIsoTimestamp(''), null);
  assert.strictEqual(toIsoTimestamp('2026-11-05T07:41:56Z'), '2026-11-05T07:41:56.000Z');

  // ── 边角 ──────────────────────────────────────────────────────
  assert.strictEqual(rowDate({}, '2026-10-09'), '2026-10-09');
  assert.strictEqual(rowDate({ date: '2026-10-09T00:00:00' }, 'x'), '2026-10-09');
  assert.strictEqual(pick({ a: 1 }, ['b', 'a']), 1);
  assert.strictEqual(pick({ a: '' }, ['a']), null, '空值不算有值');
  assert.strictEqual(toRate(2.21), 0.0221);
  assert.ok(Object.keys(OVERVIEW_FIELDS).includes('addToCart'));

  console.log('Video sync tests: ok');
};

test();
