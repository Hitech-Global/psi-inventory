'use strict';

const { ENDPOINTS } = require('./catalog');

/**
 * The videos a shop published, and what came of them.
 *
 * These belong to the person behind the shop rather than to the shop
 * itself, so they are asked for in that person's name: the request is
 * signed with their number and carries it.
 *
 * The figures are the ones the seller centre shows — how many watched,
 * how many of them watched long enough to count, how many liked and
 * shared, and what came of it in carts and orders. A figure the platform
 * did not report is missing rather than zero: a zero would read as a day
 * with nobody watching, which is a different thing entirely.
 */

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * A rate as this system keeps it.
 *
 * The platform reports a rate as a percentage while this system's
 * percentages are fractions, and a figure above one is taken to be a
 * percentage and one below it a fraction.
 */
function toRate(value) {
  const number = numberOrNull(value);
  if (number === null) return null;
  const rate = number > 1 ? number / 100 : number;
  return Math.round(rate * 1e8) / 1e8;
}

function pick(row, names) {
  for (const name of names) {
    const value = row ? row[name] : undefined;
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

/**
 * The figures of a day's videos, and where each is kept.
 *
 * The names come as the platform gives them, and more than one name is
 * accepted for each figure — the platform has spelled them differently
 * in different places.
 */
// ★ 字段名照平台给的写（2026-12-05 真令牌实测）：
//   key_metric: placed_sales / placed_orders / placed_item_sold /
//                confirmed_sales / confirmed_orders / confirmed_item_sold /
//                atc / effective_views
//   engagement: total_views / total_likes / total_comments / total_shares /
//                video_new_followers
//   conversion: placed_buyers / confirmed_buyers / placed_co_rate / ctr /
//                total_atc
//   每条视频：views / likes / shares / comments / avg_views_duration /
//            placed_orders / confirmed_orders / placed_sales / confirmed_sales /
//            placed_item_sold / confirmed_item_sold
const OVERVIEW_FIELDS = Object.freeze({
  videos: ['videos', 'video_count', 'total_videos', 'total_video'],
  views: ['total_views', 'views', 'view_count'],
  effectiveViews: ['effective_views', 'effective_view', 'total_effective_views'],
  viewers: ['viewers', 'total_viewers', 'total_viewer', 'unique_viewers'],
  watchDurationSeconds: ['avg_view_duration', 'watch_duration', 'avg_watch_duration', 'average_watch_duration', 'total_watch_duration'],
  likes: ['total_likes', 'likes', 'like_count'],
  shares: ['total_shares', 'shares', 'share_count'],
  comments: ['total_comments', 'comments', 'comment_count'],
  newFollowers: ['video_new_followers', 'new_followers', 'total_new_followers', 'new_follower_count'],
  buyers: ['placed_buyers', 'confirmed_buyers', 'buyers', 'total_buyers', 'unique_buyers'],
  addToCart: ['atc', 'total_atc', 'add_to_cart', 'total_add_to_cart'],
  orders: ['placed_orders', 'orders', 'total_orders', 'total_order'],
  unitsSold: ['placed_item_sold', 'confirmed_item_sold', 'units_sold', 'total_units_sold'],
  sales: ['placed_sales', 'confirmed_sales', 'sales', 'total_sales', 'gmv', 'revenue'],
});

const ITEM_FIELDS = Object.freeze({
  views: ['views', 'total_views', 'view_count'],
  effectiveViews: ['effective_views', 'effective_view', 'total_effective_views'],
  viewers: ['viewers', 'total_viewer', 'unique_viewers'],
  watchDurationSeconds: ['avg_views_duration', 'avg_watch_duration', 'average_watch_duration'],
  likes: ['likes', 'total_likes', 'like_count'],
  shares: ['shares', 'total_shares', 'share_count'],
  comments: ['comments', 'total_comments', 'comment_count'],
  buyers: ['buyers', 'placed_buyers', 'confirmed_buyers', 'total_buyers', 'unique_buyers'],
  addToCart: ['add_to_cart', 'atc', 'total_atc', 'add_to_cart_count'],
  orders: ['placed_orders', 'orders', 'total_orders', 'total_order'],
  // ★ 以前这一项漏了 —— 视频列表接口给的是 placed_item_sold（销量），
  //   没取就永远空着。
  unitsSold: ['placed_item_sold', 'units_sold', 'item_sold'],
  sales: ['placed_sales', 'confirmed_sales', 'sales', 'total_sales', 'gmv', 'revenue'],
  confirmedOrders: ['confirmed_orders'],
  confirmedSales: ['confirmed_sales'],
  confirmedUnits: ['confirmed_item_sold'],
});

/**
 * 毫秒 → 秒。
 *
 * ★ 平台的时长类字段是**毫秒**（2026-12-05 实测：duration=16067、
 *   avg_views_duration=4525、avg_view_duration=6362），
 *   而这一列的名字说的是秒。以前直接把毫秒数存进秒的列，
 *   页面按秒一除，16 秒的视频显示成 4 小时 28 分。
 */
function millisToSeconds(value) {
  const number = numberOrNull(value);
  if (number === null || number < 0) return null;
  return Math.round((number / 1000) * 1000) / 1000;
}

function pickFields(row, spec) {
  const out = {};
  for (const [column, names] of Object.entries(spec)) out[column] = numberOrNull(pick(row, names));
  return out;
}

/**
 * The day a row belongs to.
 */
function rowDate(row, fallback) {
  const raw = row && (row.date || row.stat_date || row.event_date || row.day || row.fetched_date_range);
  if (!raw) return fallback;
  const text = String(raw).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : fallback;
}

/**
 * 平台给的时间戳，换成数据库认得的写法。
 *
 * ★ post_time 是**毫秒**（2026-12-05 实测：1793958916884）——
 *   直接塞进 TIMESTAMPTZ，数据库答
 *   「date/time field value out of range」。
 * ★ 有的地方给的是秒（10 位），有的给的是毫秒（13 位）——
 *   按位数分，别一律除以 1000 —— 秒会被除成 1970 年。
 */
function toIsoTimestamp(value) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) {
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const number = Number(text);
  const millis = number > 1e11 ? number : number * 1000;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * The series the endpoint answers with.
 *
 * The shape of the answer has changed over time — a list under one key,
 * then another — so the rows are looked for wherever they are.
 */
function extractRows(response, keys) {
  for (const key of keys) {
    const candidate = response ? response[key] : undefined;
    if (Array.isArray(candidate)) return candidate;
  }
  for (const value of Object.values(response || {})) {
    if (Array.isArray(value) && value.length && typeof value[0] === 'object') return value;
  }
  return [];
}

/**
 * A day of the shop's videos, in the shape the repository keeps.
 *
 * ★ 概览接口给的是**一个汇总对象**，不是列表 ——
 *   2026-12-05 用真令牌实测（生产印尼店，period_type=Day）：
 *   {
 *     key_metric: { placed_sales, placed_orders, confirmed_sales, confirmed_orders,
 *                   placed_item_sold, confirmed_item_sold, atc, effective_views },
 *     engagement: { total_views, total_likes, total_comments, total_shares,
 *                   video_new_followers },
 *     conversion: { placed_buyers, confirmed_buyers, placed_co_rate, ctr, ... },
 *     fetched_date_range: "2026-12-04"
 *   }
 *   ★ 所以要把三块**摊平**成一行，再取字段 ——
 *     以前去找列表，找不到，于是这一组永远是空的。
 */
function normalizeOverview(payload, fallbackDate) {
  const response = unwrap(payload);
  // 平台现在的答法是汇总对象 —— 按它摊平。
  const isAggregate = Boolean(response
    && (response.key_metric || response.engagement || response.conversion));
  if (isAggregate) {
    const merged = {
      ...(response.key_metric || {}),
      ...(response.engagement || {}),
      ...(response.conversion || {}),
    };
    // ★ 平台自己说了这段数据是哪一天 —— 用它，而不是我们请求的那一天。
    const fetched = response.fetched_date_range;
    const eventDate = typeof fetched === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fetched)
      ? fetched
      : fallbackDate;
    const detail = pickFields(merged, OVERVIEW_FIELDS);
    // ★ 概览里「平均观看时长」叫 avg_view_duration（毫秒）——
    //   这是 platform 的写法，和视频列表的 avg_views_duration 差一个 s。
    //   以前候选名里没有它，这一列（观看时长）就永远是空的。
    const avgViewMs = pick(merged, ['avg_view_duration', 'avg_views_duration']);
    if (avgViewMs !== null) detail.watchDurationSeconds = millisToSeconds(avgViewMs);
    return {
      rows: [{ eventDate, detail }],
      raw: response,
    };
  }
  // 列表的答法也留着 —— 平台的形状变过。
  const rows = extractRows(response, ['overview', 'overview_performance', 'metric_list', 'list', 'data']);
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const eventDate = rowDate(row, fallbackDate);
    out.push({ eventDate, detail: pickFields(row, OVERVIEW_FIELDS) });
  }
  return { rows: out, raw: response };
}

/**
 * One video, in the shape the repository keeps.
 *
 * ★ 视频的编号在平台那边是**字符串** ——
 *   post_id 是 "dcLWUUBoCgBtwadaAAAAAA==" 那样，
 *   video_upload_id 是 "id-11110124-..." 那样。
 *   平台从来没给过数字编号，所以以前用 numberOrNull 取它，
 *   取到的永远是 null —— 每一条视频都被丢掉了。
 */
function normalizeVideoItem(payload, fallbackDate) {
  const response = unwrap(payload);
  const rows = extractRows(response, ['video_list', 'item_list', 'videos', 'list', 'data']);
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const videoId = pick(row, ['post_id', 'video_upload_id', 'video_id', 'videoId']);
    if (!videoId) continue;
    const title = pick(row, ['caption', 'title', 'video_title', 'name']);
    const status = pick(row, ['status', 'video_status']);
    const publishedAt = pick(row, ['post_time', 'publish_time', 'published_at', 'create_time']);
    const detail = pickFields(row, ITEM_FIELDS);
    // ★ 平均观看时长：接口给的是 avg_views_duration，单位**毫秒**。
    const avgMs = pick(row, ['avg_views_duration']);
    if (avgMs !== null) detail.watchDurationSeconds = millisToSeconds(avgMs);
    // ★ 卡片信息：封面、视频原文件、时长（毫秒 → 秒）、完播率、类型。
    //   2026-12-05 真实返回的样子：
    //     cover_image_url  "https://down-tx-id.img.susercontent.com/id-..."
    //     video_url        "https://down-tx-id.vod.susercontent.com/.../xxx.mp4"
    //     duration         "16067"（毫秒）
    //     completion_rate  0.1564（完播率，小数）
    //     post_type        0
    const cover = pick(row, ['cover_image_url', 'cover_url', 'thumbnail_url', 'cover']);
    const videoUrl = pick(row, ['video_url', 'video_link', 'play_url']);
    const durationMs = pick(row, ['duration', 'video_duration', 'duration_ms']);
    out.push({
      videoId: String(videoId),
      eventDate: rowDate(row, fallbackDate),
      title: title === null ? null : String(title),
      status: status === null ? null : String(status),
      publishedAt: toIsoTimestamp(publishedAt),
      coverImageUrl: cover === null ? null : String(cover),
      videoUrl: videoUrl === null ? null : String(videoUrl),
      durationSeconds: millisToSeconds(durationMs),
      completionRate: toRate(pick(row, ['completion_rate', 'completionRate'])),
      postType: numberOrNull(pick(row, ['post_type', 'postType'])),
      detail,
    });
  }
  return { items: out, raw: response };
}

/**
 * The videos of a shop over a stretch of days.
 *
 * ★ 官方参数（2026-12-05 真令牌实测确认）：
 *   period_type 必填，取值 Day | Week | Month | Last7d | Last15d | Last30d；
 *   end_date 必填，"YYYY-MM-DD"，**必须早于当天**（平台数据至少晚一天）；
 *   Week 要求 end_date 是周日，Month 要求是月末。
 * ★ 之前这里只传 start_date / end_date，平台答「periodType is Illegal」。
 */
async function fetchVideoOverview({ client, userId, accessToken, startDate, endDate }) {
  const endpoint = ENDPOINTS.videoOverviewPerformance;
  const payload = await client.userRequest({
    path: endpoint.path,
    userId,
    accessToken,
    method: endpoint.method,
    query: { period_type: 'Day', end_date: endDate },
  });
  return { ...normalizeOverview(payload, endDate), payload };
}

/**
 * The videos themselves, and what each of them did.
 *
 * ★ 官方参数（2026-12-05 真令牌实测确认）：
 *   page_no / page_size（**上限 20**）/ period_type / end_date /
 *   order_by（Views | Likes | Comments | AvgViewsDuration）/
 *   sort（asc | desc）—— 后三个也是必填。
 * ★ 之前这里传的是 start_date / end_date / page_size=50，
 *   平台答「periodType is Illegal」，而且 50 也超过了上限 20。
 */
async function fetchVideoList({
  client, userId, accessToken, startDate, endDate, pageNo = 1, pageSize = 20, periodType = 'Last30d',
}) {
  const endpoint = ENDPOINTS.videoPerformanceList;
  const payload = await client.userRequest({
    path: endpoint.path,
    userId,
    accessToken,
    method: endpoint.method,
    query: {
      page_no: pageNo,
      // 平台的上限是 20 —— 给多了它不答错，只是给回 20 条。
      page_size: Math.min(Number(pageSize) || 20, 20),
      period_type: periodType,
      end_date: endDate,
      order_by: 'Views',
      sort: 'desc',
    },
  });
  return { ...normalizeVideoItem(payload, endDate), payload };
}

module.exports = {
  unwrap,
  numberOrNull,
  toRate,
  pick,
  rowDate,
  toIsoTimestamp,
  millisToSeconds,
  pickFields,
  normalizeOverview,
  normalizeVideoItem,
  fetchVideoOverview,
  fetchVideoList,
  OVERVIEW_FIELDS,
  ITEM_FIELDS,
};
