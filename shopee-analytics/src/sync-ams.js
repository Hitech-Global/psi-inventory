'use strict';

/**
 * The affiliate marketing of a shop: who promoted it, what that brought,
 * and what it cost.
 *
 * ★ 这些数以前只能从卖家中心导出后导入 ——
 *   页面上一行「联盟营销数据（卖家中心导出）」说的就是那件事。
 * ★ 2026-12-05 改了：后台的 Affiliate Marketing 应用（Live 2045585）
 *   授权之后，AMS 模块的端点**实测全部可用**：
 *     get_shop_performance          店铺整体（销售、订单、点击、佣金、ROI）
 *     get_affiliate_performance     每个达人
 *     get_content_performance       每条内容（视频与直播）
 *     get_campaign_key_metrics_performance  开放与定向推广
 *     get_conversion_report         订单级转化与佣金明细
 *   ★ 之前说「只能导出」是因为**没授权**，不是平台没有这个接口。
 *
 * ★ 参数是官方文档给的那一套（2026-12-05 按文档调通）：
 *     period_type  Day | Week | Month | Last7d | Last30d
 *     order_type   PlacedOrder | ConfirmedOrder
 *     channel      AllChannel | SocialMedia | ShopeeVideo | LiveStreaming
 *     日期         YYYYMMDD
 *   ★ 「Day」这一档要求 start_date 与 end_date **同一天**，
 *     所以按天取数时两者要写成同一个日子。
 *
 * ★ 平台给的是「估算佣金」（est_commission）与「ROI」，
 *   不是结算佣金 —— 对账单在 get_validation_list 里，是另一个口径。
 *   两个数不混：这里存平台给的估算值，对账另有其表。
 */

const { ENDPOINTS } = require('./catalog');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

/**
 * 一个数，平台没给就是没有，而不是零。
 *
 * ★ 平台用 "--" 表示「这一档没有」（比如 Live 渠道的 ROI）。
 *   把它当成 0 的话，页面会显示「投产比 0」，
 *   而真相是「这一档本来就没有量」—— 两回事。
 */
function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value === '--') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function numberOrZero(value) {
  return numberOrNull(value) ?? 0;
}

/**
 * 平台给的日期是 YYYYMMDD，而这一段系统里的日期是 YYYY-MM-DD。
 *
 * ★ 传进来的可能是「2026-12-03」，也可能是「2026-12-03T00:00:00Z」——
 *   后者不能只去掉横线（那样会变成 20261203T00:00:00Z），
 *   所以先取日期那一段。
 */
function compactDate(date) {
  const text = String(date || '');
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[1]}${match[2]}${match[3]}`;
  return text.replace(/-/g, '');
}

/**
 * 平台给的是 unix 时间戳（秒）。
 */
function toUnixSeconds(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value);
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  if (!Number.isFinite(time)) return null;
  return Math.floor(time / 1000);
}

/**
 * 每个请求都要带的三个参数。
 *
 * ★ channel 认三个值，AllChannel 是「全渠道合计」——
 *   而「全渠道」不等于「站内」：
 *   实测 2026-12-03，AllChannel 的销售是 1140 万，
 *   其中 SocialMedia（站外社媒）997 万、ShopeeVideo 143 万。
 *   ★ 所以合计数里混着站外的量 ——
 *     页面要说清楚，否则读者会以为是站内全部。
 */
function performanceQuery({ periodType = 'Day', startDate, endDate, orderType = 'ConfirmedOrder', channel = 'AllChannel' }) {
  return {
    period_type: periodType,
    start_date: compactDate(startDate),
    end_date: compactDate(endDate),
    order_type: orderType,
    channel,
  };
}

/**
 * 店铺整体的一天。
 *
 * The figures the shop's own affiliate programme brought that day.
 */
function normalizeShopPerformance(response, eventDate) {
  const row = response || {};
  return {
    eventDate,
    gmv: numberOrNull(row.sales),
    orders: numberOrZero(row.orders),
    units: numberOrZero(row.gross_item_sold),
    commission: numberOrNull(row.est_commission),
    // ★ ROI 不是比率而是「倍数」（平台给 25.3 就是 25.3 倍），
    //   页面显示时不当成百分比。
    roi: numberOrNull(row.roi),
    productClicks: numberOrZero(row.clicks),
    buyers: numberOrZero(row.total_buyers),
    newBuyers: numberOrZero(row.new_buyers),
    raw: row,
  };
}

/**
 * 内容（视频与直播）的一天的合计。
 *
 * ★ 内容表现是**每条内容一行**，要自己加起来 ——
 *   平台不给「这一天所有内容的合计」。
 * ★ 「AMS Content Viewers」（观看人数）平台这一档没有：
 *   内容表现给的是 views（播放量），不是人。
 *   所以 viewers 记为 null（不知道），而不是拿 views 顶替。
 */
function normalizeContentPerformance(list) {
  const rows = Array.isArray(list) ? list : [];
  let views = 0;
  let likes = 0;
  let comments = 0;
  let orders = 0;
  let itemsSold = 0;
  for (const row of rows) {
    views += numberOrZero(row.views);
    likes += numberOrZero(row.likes);
    comments += numberOrZero(row.comments);
    orders += numberOrZero(row.orders);
    itemsSold += numberOrZero(row.items_sold);
  }
  return {
    contentViews: views,
    contentLikes: likes,
    contentComments: comments,
    contentOrders: orders,
    contentItemsSold: itemsSold,
    contentCount: rows.length,
    // 平台没有「观看人数」这一项。
    contentViewers: null,
    raw: rows,
  };
}

/**
 * 达人（affiliate）的一天的合计。
 */
function normalizeAffiliatePerformance(list) {
  const rows = Array.isArray(list) ? list : [];
  let sales = 0;
  let orders = 0;
  let itemsSold = 0;
  let clicks = 0;
  let commission = 0;
  for (const row of rows) {
    sales += numberOrZero(row.sales);
    orders += numberOrZero(row.orders);
    itemsSold += numberOrZero(row.items_sold);
    clicks += numberOrZero(row.clicks);
    commission += numberOrZero(row.est_commission);
  }
  return {
    affiliateCount: rows.length,
    affiliateSales: sales,
    affiliateOrders: orders,
    affiliateItemsSold: itemsSold,
    affiliateClicks: clicks,
    affiliateCommission: commission,
    raw: rows,
  };
}

/**
 * 平台的数据比今天晚两天才落库。
 *
 * ★ 2026-12-05 实测：当天问 12-04，平台答
 *   "invalid time range, detail:start_date cannot be later than latest data date"，
 *   而 12-03 的数据已经能取到。
 * ★ 所以「这一天还没有数」是**正常状态**，不是故障 ——
 *   报成失败会让每天的同步都挂一次，而那只是平台还没算完。
 */
function isDataNotReadyYet(error) {
  const message = String((error && error.message) || '');
  return /cannot be later than latest data date|latest data date/i.test(message);
}

/**
 * 平台一页最多给 20 条 —— 实测 page_size=50 / 100 都答 invalid page_size。
 *
 * ★ 以前内容和达人都只抓第 1 页（20 条）就去加总 ——
 *   2026-12-16 实测某店 12-14 的达人有 30 个（total_count=30，has_more=true），
 *   只加前 20 个，达人销售额 / 佣金 / 达人数就少算了三分之一。
 *   所以这里按 has_more 一页页翻到底（给个上限防失控）。
 */
const AMS_PAGE_SIZE = 20;
const AMS_MAX_PAGES = 25;

async function fetchAmsPages({ client, shopId, accessToken, path, method = 'GET', baseQuery }) {
  const rows = [];
  let pageNo = 1;
  let hasMore = false;
  let totalCount = null;
  for (; pageNo <= AMS_MAX_PAGES; pageNo += 1) {
    const payload = await client.shopRequest({
      path, shopId, accessToken, method,
      query: { ...baseQuery, page_no: pageNo, page_size: AMS_PAGE_SIZE },
    });
    const response = unwrap(payload);
    const list = Array.isArray(response.list) ? response.list : [];
    rows.push(...list);
    hasMore = response.has_more === true;
    if (response.total_count !== undefined && response.total_count !== null && Number.isFinite(Number(response.total_count))) {
      totalCount = Number(response.total_count);
    }
    if (!hasMore || !list.length) break;
  }
  return { rows, totalCount, truncated: hasMore && pageNo > AMS_MAX_PAGES };
}

/**
 * 一天的联盟营销数据。
 *
 * 三个来源合起来：
 *   · 店铺整体     —— 销售、订单、点击、佣金、ROI
 *   · 内容         —— 播放、点赞、评论（逐条也留着）
 *   · 达人         —— 人数与各自的量（逐个也留着）
 *
 * ★ 「AMS Free Sample」（样品数）这一档平台**没有**给：
 *   转化报告里也没有样品这一项。
 *   所以记为 null —— 不是 0，是不知道。
 */
async function fetchAmsDay({ client, shopId, accessToken, date }) {
  const day = compactDate(date);
  const base = performanceQuery({ periodType: 'Day', startDate: date, endDate: date });

  let shopPayload;
  try {
    shopPayload = await client.shopRequest({
      path: ENDPOINTS.amsShopPerformance.path,
      shopId,
      accessToken,
      method: ENDPOINTS.amsShopPerformance.method,
      query: base,
    });
  } catch (error) {
    // ★ 平台还没算到这一天 —— 这不是错，是还没到。
    if (isDataNotReadyYet(error)) {
      return { date, notReadyYet: true, shop: null, content: null, affiliate: null, raw: null };
    }
    throw error;
  }
  const shopResponse = unwrap(shopPayload);

  const contentPages = await fetchAmsPages({
    client, shopId, accessToken,
    path: ENDPOINTS.amsContentPerformance.path,
    method: ENDPOINTS.amsContentPerformance.method,
    baseQuery: base,
  });
  const affiliatePages = await fetchAmsPages({
    client, shopId, accessToken,
    path: ENDPOINTS.amsAffiliatePerformance.path,
    method: ENDPOINTS.amsAffiliatePerformance.method,
    baseQuery: base,
  });

  return {
    date,
    shop: normalizeShopPerformance(shopResponse, date),
    content: {
      ...normalizeContentPerformance(contentPages.rows),
      totalCount: contentPages.totalCount,
      truncated: contentPages.truncated,
    },
    affiliate: {
      ...normalizeAffiliatePerformance(affiliatePages.rows),
      totalCount: affiliatePages.totalCount,
      truncated: affiliatePages.truncated,
    },
    // ★ 逐条明细：每条内容 / 每个达人各一行 —— 按天表里存的是加总，
    //   这两份存进各自的明细表。
    contentRows: contentPages.rows,
    affiliateRows: affiliatePages.rows,
    raw: {
      shop: shopPayload,
      content: contentPages.rows,
      affiliate: affiliatePages.rows,
    },
  };
}

/**
 * 订单级的转化与佣金。
 *
 * ★ 平台要求时间范围用 unix 时间戳，而且至少给一对
 *   （place_order_time_start / place_order_time_end）。
 *   ★ 这一层是**明细**，不是按天的合计 ——
 *   所以它不进按天的表，只在需要核账时单独取。
 */
async function fetchAmsConversion({ client, shopId, accessToken, startDate, endDate, pageNo = 1, pageSize = 100 }) {
  const query = {
    page_no: pageNo,
    page_size: pageSize,
    place_order_time_start: toUnixSeconds(startDate),
    place_order_time_end: toUnixSeconds(endDate),
  };
  const payload = await client.shopRequest({
    path: ENDPOINTS.amsConversionReport.path,
    shopId,
    accessToken,
    method: ENDPOINTS.amsConversionReport.method,
    query,
  });
  const response = unwrap(payload);
  return {
    rows: Array.isArray(response.list) ? response.list : [],
    totalCount: Number(response.total_count) || 0,
    hasMore: response.has_more === true,
    query,
    raw: payload,
  };
}

async function fetchAmsConversionRange({ client, shopId, accessToken, startDate, endDate, pageSize = 100, maxPages = 100 }) {
  const rows = [];
  let totalCount = null;
  let pageNo = 1;
  let hasMore = false;
  for (; pageNo <= maxPages; pageNo += 1) {
    const page = await fetchAmsConversion({ client, shopId, accessToken, startDate, endDate, pageNo, pageSize });
    rows.push(...page.rows);
    totalCount = page.totalCount || totalCount;
    hasMore = page.hasMore;
    if (!hasMore || !page.rows.length) break;
  }
  return { rows, totalCount, hasMore, truncated: hasMore && pageNo > maxPages };
}

module.exports = {
  unwrap,
  numberOrNull,
  numberOrZero,
  compactDate,
  toUnixSeconds,
  performanceQuery,
  normalizeShopPerformance,
  normalizeContentPerformance,
  normalizeAffiliatePerformance,
  isDataNotReadyYet,
  fetchAmsDay,
  fetchAmsConversion,
  fetchAmsConversionRange,
};
