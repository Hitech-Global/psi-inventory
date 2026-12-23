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

/**
 * 平台效果数据的最新日期（get_performance_data_update_time）。
 *
 * ★ 这个接口只认 marker_type=AmsMarker；不传会答 "invalid marker type"。
 *   返回的 last_report_date 是 AMS 面板数据最新更新到哪一天 ——
 *   所有 AMS 绩效查询的 end_date 都不能晚于这一天。
 */
async function fetchAmsUpdateTime({ client, shopId, accessToken }) {
  const payload = await client.shopRequest({
    path: ENDPOINTS.amsPerformanceUpdateTime.path,
    shopId,
    accessToken,
    method: ENDPOINTS.amsPerformanceUpdateTime.method,
    query: { marker_type: 'AmsMarker' },
  });
  const response = unwrap(payload);
  return {
    lastReportDate: response.last_report_date ? String(response.last_report_date).slice(0, 10) : null,
    raw: payload,
  };
}

/**
 * 活动关键指标（get_campaign_key_metrics_performance）：
 * 开放推广与定向推广两组汇总，按天取。
 */
async function fetchAmsCampaignKeyMetrics({ client, shopId, accessToken, date }) {
  const query = performanceQuery({ periodType: 'Day', startDate: date, endDate: date });
  try {
    const payload = await client.shopRequest({
      path: ENDPOINTS.amsCampaignKeyMetrics.path,
      shopId,
      accessToken,
      method: ENDPOINTS.amsCampaignKeyMetrics.method,
      query,
    });
    return { notReadyYet: false, payload, value: normalizeCampaignKeyMetrics(payload, date) };
  } catch (error) {
    if (isDataNotReadyYet(error)) return { notReadyYet: true, payload: null, value: null };
    throw error;
  }
}

function normalizeCampaignKeyMetrics(payload, date) {
  const response = unwrap(payload);
  const pick = row => ({
    affiliates: numberOrNull(row && row.affiliates),
    itemsSold: numberOrNull(row && row.items_sold),
    sales: numberOrNull(row && row.sales),
    commission: numberOrNull(row && row.est_commission),
  });
  return {
    date,
    open: pick(response.open_campaign_key_metrics),
    targeted: pick(response.targeted_campaign_key_metrics),
    fetchedDateRange: response.fetched_date_range || null,
    raw: response,
  };
}

/** 开放推广（get_open_campaign_performance）：每个商品一行，按天翻完所有页。 */
async function fetchAmsOpenCampaignPerformance({ client, shopId, accessToken, date }) {
  const baseQuery = performanceQuery({ periodType: 'Day', startDate: date, endDate: date });
  try {
    const pages = await fetchAmsPages({
      client, shopId, accessToken,
      path: ENDPOINTS.amsOpenCampaignPerformance.path,
      method: ENDPOINTS.amsOpenCampaignPerformance.method,
      baseQuery,
    });
    return {
      notReadyYet: false,
      rows: pages.rows.map(row => ({
        itemId: numberOrNull(row.item_id),
        itemName: row.item_name == null ? null : String(row.item_name),
        affiliates: numberOrNull(row.affiliates),
        itemSold: numberOrNull(row.item_sold),
        sales: numberOrNull(row.sales),
        commission: numberOrNull(row.est_commission),
        raw: row,
      })),
      totalCount: pages.totalCount,
      truncated: pages.truncated,
    };
  } catch (error) {
    if (isDataNotReadyYet(error)) return { notReadyYet: true, rows: [], totalCount: null, truncated: false };
    throw error;
  }
}

/** 定向推广（get_targeted_campaign_performance）：每个活动一行，按天翻完所有页。 */
async function fetchAmsTargetedCampaignPerformance({ client, shopId, accessToken, date }) {
  const baseQuery = performanceQuery({ periodType: 'Day', startDate: date, endDate: date });
  try {
    const pages = await fetchAmsPages({
      client, shopId, accessToken,
      path: ENDPOINTS.amsTargetedCampaignPerformance.path,
      method: ENDPOINTS.amsTargetedCampaignPerformance.method,
      baseQuery,
    });
    return {
      notReadyYet: false,
      rows: pages.rows.map(row => ({
        campaignId: numberOrNull(row.campaign_id),
        campaignName: row.campaign_name == null ? null : String(row.campaign_name),
        affiliates: numberOrNull(row.affiliates),
        itemSold: numberOrNull(row.item_sold),
        sales: numberOrNull(row.sales),
        commission: numberOrNull(row.est_commission),
        raw: row,
      })),
      totalCount: pages.totalCount,
      truncated: pages.truncated,
    };
  } catch (error) {
    if (isDataNotReadyYet(error)) return { notReadyYet: true, rows: [], totalCount: null, truncated: false };
    throw error;
  }
}

/**
 * 已加入开放推广的商品（get_open_campaign_added_product）。
 *
 * ★ 分页用游标（cursor），不是 page_no：实测传 page_no=2 拿回的还是第一页；
 *   首次请求返回 cursor，后续请求带 cursor 翻下一页，直到 has_more=false。
 */
async function fetchAmsOpenCampaignAddedProducts({ client, shopId, accessToken, pageSize = 20, maxPages = 200 }) {
  const rows = [];
  let cursor = null;
  let totalCount = null;
  let hasMore = false;
  let pages = 0;
  for (; pages < maxPages; pages += 1) {
    const query = cursor
      ? { cursor, page_size: pageSize }
      : { page_no: 1, page_size: pageSize };
    const payload = await client.shopRequest({
      path: ENDPOINTS.amsOpenCampaignAddedProduct.path,
      shopId,
      accessToken,
      method: ENDPOINTS.amsOpenCampaignAddedProduct.method,
      query,
    });
    const response = unwrap(payload);
    const list = Array.isArray(response.item_list) ? response.item_list : [];
    rows.push(...list);
    if (response.total_count !== undefined && response.total_count !== null && Number.isFinite(Number(response.total_count))) {
      totalCount = Number(response.total_count);
    }
    hasMore = response.has_more === true && Boolean(response.cursor);
    cursor = response.cursor || null;
    if (!hasMore || !list.length || !cursor) break;
  }
  return {
    rows: rows.map(row => ({
      itemId: numberOrNull(row.item_id),
      itemName: row.item_name == null ? null : String(row.item_name),
      campaignId: numberOrNull(row.campaign_id),
      campaignStatus: row.campaign_status == null ? null : String(row.campaign_status),
      commissionRate: numberOrNull(row.commission_rate),
      maxCommissionRateCurrentDay: numberOrNull(row.max_commission_rate_current_day),
      periodStartTime: toUnixSeconds(row.period_start_time),
      periodEndTime: toUnixSeconds(row.period_end_time),
      pendingTerminatedTime: toUnixSeconds(row.pending_terminated_time),
      commissionProtectionList: Array.isArray(row.commission_protection_list) ? row.commission_protection_list : [],
      raw: row,
    })),
    totalCount: totalCount != null ? totalCount : rows.length,
    truncated: hasMore && pages >= maxPages,
  };
}

/** 月度结算账单列表（get_validation_list）：返回全部账单，没有分页。 */
async function fetchAmsValidationList({ client, shopId, accessToken }) {
  const payload = await client.shopRequest({
    path: ENDPOINTS.amsValidationList.path,
    shopId,
    accessToken,
    method: ENDPOINTS.amsValidationList.method,
    query: {},
  });
  const response = unwrap(payload);
  const list = Array.isArray(response.validation_list) ? response.validation_list : [];
  return {
    rows: list.map(bill => {
      const online = bill && typeof bill.online_bill === 'object' && bill.online_bill ? bill.online_bill : {};
      return {
        validationId: String(bill.validation_id),
        validationMonth: Number(bill.validation_month) || null,
        paymentMethod: numberOrNull(bill.payment_method),
        campaignSource: bill.campaign_source == null ? null : String(bill.campaign_source),
        totalAmount: numberOrNull(online.total_amount),
        deductedAmount: numberOrNull(online.deducted_amount),
        pendingAmount: numberOrNull(online.pending_amount),
        billStatus: numberOrNull(online.bill_status),
        amsCreditDeductedAmount: numberOrNull(online.ams_credit_deducted_amount),
        offlineBills: Array.isArray(bill.offline_bills) ? bill.offline_bills : [],
        onlineBillRaw: online,
        raw: bill,
      };
    }),
    raw: payload,
  };
}

/**
 * 对账账单的可查询订单时间窗口。
 *
 * ★ 实测（2026-12）：validation_month=202611 的账单，订单时间
 *   2026-09-01 ~ 2026-10-31 可以通过；8 月答 too early、11 月答 too late。
 *   也就是账单月往前数两个自然月（M-2 月 1 日 ~ M-1 月最后一天）。
 */
function validationReportMonthWindow(validationMonth) {
  const month = Number(validationMonth);
  if (!Number.isInteger(month) || month < 197001) throw new Error('validationMonth is invalid');
  const year = Math.floor(month / 100);
  const mon = month % 100;
  if (mon < 1 || mon > 12) throw new Error('validationMonth is invalid');
  const startIdx = year * 12 + (mon - 1) - 2;
  const startYear = Math.floor(startIdx / 12);
  const startMon = (startIdx % 12) + 1;
  const startDate = `${startYear}-${String(startMon).padStart(2, '0')}-01`;
  // end = month-1 的最后一天 = month 的第 0 天。
  const endDateObj = new Date(Date.UTC(year, mon - 1, 0));
  const endDate = `${endDateObj.getUTCFullYear()}-${String(endDateObj.getUTCMonth() + 1).padStart(2, '0')}-${String(endDateObj.getUTCDate()).padStart(2, '0')}`;
  return { startDate, endDate };
}

/** 对账明细单页（get_validation_report）。 */
async function fetchAmsValidationReport({
  client, shopId, accessToken,
  validationId, validationMonth, campaignSource = 'Seller',
  startTime, endTime, pageNo = 1, pageSize = 100,
}) {
  const payload = await client.shopRequest({
    path: ENDPOINTS.amsValidationReport.path,
    shopId,
    accessToken,
    method: ENDPOINTS.amsValidationReport.method,
    query: {
      validation_id: validationId,
      validation_month: validationMonth,
      campaign_source: campaignSource,
      place_order_time_start: startTime,
      place_order_time_end: endTime,
      page_no: pageNo,
      page_size: pageSize,
    },
  });
  const response = unwrap(payload);
  return {
    rows: Array.isArray(response.list) ? response.list : [],
    totalCount: Number(response.total_count) || 0,
    hasMore: response.has_more === true,
    raw: payload,
  };
}

/** 对账明细翻完所有页（每页 100 条，上限防失控）。 */
async function fetchAmsValidationReportRange({
  client, shopId, accessToken,
  validationId, validationMonth, campaignSource = 'Seller',
  startTime, endTime, pageSize = 100, maxPages = 200,
}) {
  const orders = [];
  let totalCount = null;
  let pageNo = 1;
  let hasMore = false;
  for (; pageNo <= maxPages; pageNo += 1) {
    const page = await fetchAmsValidationReport({
      client, shopId, accessToken,
      validationId, validationMonth, campaignSource,
      startTime, endTime, pageNo, pageSize,
    });
    orders.push(...page.rows);
    if (page.totalCount) totalCount = page.totalCount;
    hasMore = page.hasMore;
    if (!hasMore || !page.rows.length) break;
  }
  return {
    orders,
    totalCount: totalCount != null ? totalCount : orders.length,
    truncated: hasMore && pageNo > maxPages,
  };
}

/**
 * 对账明细的订单 → 商品行摊平。
 * 一条明细行的主键是（订单号, 行号）；一笔订单里多个商品各占一行，行号按平台数组顺序从 1 开始。
 */
function flattenAmsValidationOrders(orders) {
  const lines = [];
  for (const order of orders || []) {
    const items = Array.isArray(order && order.items) ? order.items : [];
    const orderFields = {
      orderSn: order.order_sn == null ? null : String(order.order_sn),
      orderStatus: order.order_status == null ? null : String(order.order_status),
      verifiedStatus: order.verified_status == null ? null : String(order.verified_status),
      placeOrderTime: order.place_order_time == null ? null : String(order.place_order_time),
      orderCompletedTime: order.order_completed_time == null ? null : String(order.order_completed_time),
      conversionCompletedTime: order.conversion_completed_time == null ? null : String(order.conversion_completed_time),
      affiliateId: numberOrNull(order.affiliate_id),
      affiliateName: order.affiliate_name == null ? null : String(order.affiliate_name),
      affiliateUsername: order.affiliate_username == null ? null : String(order.affiliate_username),
      linkedMcn: order.linked_mcn == null ? null : String(order.linked_mcn),
      orderBrandCommission: numberOrNull(order.order_brand_commission),
      channel: order.channel == null ? null : String(order.channel),
      orderType: order.order_type == null ? null : String(order.order_type),
      buyerStatus: order.buyer_status == null ? null : String(order.buyer_status),
      campaignPartner: order.campaign_partner == null ? null : String(order.campaign_partner),
    };
    if (!items.length) {
      lines.push({ ...orderFields, lineNo: 1, item: null, raw: order });
      continue;
    }
    items.forEach((item, index) => {
      lines.push({
        ...orderFields,
        lineNo: index + 1,
        item: {
          itemId: numberOrNull(item && item.item_id),
          itemName: item && item.item_name != null ? String(item.item_name) : null,
          modelId: numberOrNull(item && item.model_id),
          l1CategoryId: numberOrNull(item && item.l1_category_id),
          l2CategoryId: numberOrNull(item && item.l2_category_id),
          l3CategoryId: numberOrNull(item && item.l3_category_id),
          promotionId: item && item.promotion_id != null ? String(item.promotion_id) : null,
          price: numberOrNull(item && item.price),
          qty: numberOrNull(item && item.qty),
          sellerCampaignType: item && item.seller_campaign_type != null ? String(item.seller_campaign_type) : null,
          attrCampaignId: numberOrNull(item && item.attr_campaign_id),
          purchaseValue: numberOrNull(item && item.purchase_value),
          refundAmount: numberOrNull(item && item.refund_amount),
          itemBrandCommission: numberOrNull(item && item.item_brand_commission),
          commissionRateToAffiliate: item && item.item_brand_commission_rate_to_affiliate != null ? String(item.item_brand_commission_rate_to_affiliate) : null,
          commissionToAffiliate: numberOrNull(item && item.item_brand_commission_to_affiliate),
          commissionRateToMcn: item && item.item_brand_commission_rate_to_mcn != null ? String(item.item_brand_commission_rate_to_mcn) : null,
          commissionToMcn: numberOrNull(item && item.item_brand_commission_to_mcn),
          sellerServiceFeeRate: item && item.seller_service_fee_rate != null ? String(item.seller_service_fee_rate) : null,
          sellerServiceFee: numberOrNull(item && item.seller_service_fee),
          raw: item || {},
        },
      });
    });
  }
  return lines;
}

/**
 * 商品经营指标（get_product_performance）：一天的全部商品。
 * ★ 字段与 scripts/sync-product-performance.cjs 相同，供日常同步复用。
 */
async function fetchAmsProductPerformanceDay({ client, shopId, accessToken, date }) {
  const base = performanceQuery({ periodType: 'Day', startDate: date, endDate: date });
  const rows = [];
  let pageNo = 1;
  let hasMore = false;
  for (; pageNo <= 50; pageNo += 1) {
    let payload;
    try {
      payload = await client.shopRequest({
        path: ENDPOINTS.amsProductPerformance.path,
        shopId,
        accessToken,
        method: ENDPOINTS.amsProductPerformance.method,
        query: { ...base, page_no: pageNo, page_size: 20 },
      });
    } catch (error) {
      if (isDataNotReadyYet(error)) return { notReadyYet: true, rows: [] };
      throw error;
    }
    const response = unwrap(payload);
    const list = Array.isArray(response.list) ? response.list : [];
    for (const row of list) {
      rows.push({
        itemId: numberOrNull(row.item_id),
        itemName: row.item_name == null ? null : String(row.item_name),
        sales: numberOrNull(row.sales),
        itemsSold: numberOrNull(row.items_sold),
        orders: numberOrNull(row.orders),
        clicks: numberOrNull(row.clicks),
        commission: numberOrNull(row.est_commission),
        roi: numberOrNull(row.roi),
        totalBuyers: numberOrNull(row.total_buyers),
        newBuyers: numberOrNull(row.new_buyers),
        raw: row,
      });
    }
    hasMore = response.has_more === true;
    if (!hasMore || !list.length) break;
  }
  return { notReadyYet: false, rows, truncated: hasMore && pageNo > 50 };
}

/**
 * 商品经营指标的滚动窗口 / 分渠道快照（get_product_performance）。
 *
 * ★ 实测 2026-12-23：Last7d / Last30d、ConfirmedOrder / PlacedOrder、
 *   AllChannel / SocialMedia / ShopeeVideo / LiveStreaming 均可用，
 *   返回字段与 Day 一致，并附带 fetched_date_range（平台实际统计区间）。
 *   PlacedOrder 与 ConfirmedOrder 确有差异（下单口径高于确认口径）。
 * ★ 翻完所有页（page_size=20 是平台上限），受 client 自带限流退避保护。
 */
async function fetchAmsProductPerformancePeriod({
  client, shopId, accessToken,
  periodType = 'Last7d',
  orderType = 'ConfirmedOrder',
  channel = 'AllChannel',
  startDate, endDate,
}) {
  const base = performanceQuery({ periodType, startDate, endDate, orderType, channel });
  const rows = [];
  let fetchedDateRange = null;
  let hasMore = false;
  let pageNo = 1;
  for (; pageNo <= 50; pageNo += 1) {
    let payload;
    try {
      payload = await client.shopRequest({
        path: ENDPOINTS.amsProductPerformance.path,
        shopId,
        accessToken,
        method: ENDPOINTS.amsProductPerformance.method,
        query: { ...base, page_no: pageNo, page_size: 20 },
      });
    } catch (error) {
      if (isDataNotReadyYet(error)) return { notReadyYet: true, rows: [], fetchedDateRange: null };
      throw error;
    }
    const response = unwrap(payload);
    if (pageNo === 1 && response.fetched_date_range) {
      fetchedDateRange = String(response.fetched_date_range);
    }
    const list = Array.isArray(response.list) ? response.list : [];
    for (const row of list) {
      rows.push({
        itemId: numberOrNull(row.item_id),
        itemName: row.item_name == null ? null : String(row.item_name),
        sales: numberOrNull(row.sales),
        itemsSold: numberOrNull(row.items_sold),
        orders: numberOrNull(row.orders),
        clicks: numberOrNull(row.clicks),
        commission: numberOrNull(row.est_commission),
        roi: numberOrNull(row.roi),
        totalBuyers: numberOrNull(row.total_buyers),
        newBuyers: numberOrNull(row.new_buyers),
        raw: row,
      });
    }
    hasMore = response.has_more === true;
    if (!hasMore || !list.length) break;
  }
  return { notReadyYet: false, rows, fetchedDateRange, truncated: hasMore && pageNo > 50 };
}

// ── 剩余只读接口：定向活动配置 / 店铺设置 / 商品池 / 达人 / 优化建议 ──

function boolOrNull(value) {
  if (value === true || value === false) return value;
  if (value === 'true' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 0 || value === '0') return false;
  return null;
}

function normalizeAffiliateProfile(row) {
  const orderRange = Array.isArray(row.order_range) ? row.order_range : [];
  const gmvRange = Array.isArray(row.gmv_range) ? row.gmv_range : [];
  return {
    affiliateId: numberOrNull(row.affiliate_id),
    affiliateName: row.affiliate_name == null ? null : String(row.affiliate_name),
    userName: row.user_name == null ? null : String(row.user_name),
    portraitUrl: row.portrait_url == null ? null : String(row.portrait_url),
    popularSocialMedia: row.popular_social_media && typeof row.popular_social_media === 'object' && !Array.isArray(row.popular_social_media)
      ? row.popular_social_media : {},
    socialMedias: Array.isArray(row.social_medias) ? row.social_medias : [],
    totalClick: numberOrNull(row.total_click),
    orderRangeMin: numberOrNull(orderRange[0]),
    orderRangeMax: numberOrNull(orderRange[1]),
    gmvRangeMin: numberOrNull(gmvRange[0]),
    gmvRangeMax: numberOrNull(gmvRange[1]),
    isOrangeTickKol: boolOrNull(row.is_orange_tick_kol),
    isGoodFulfillment: boolOrNull(row.is_good_fulfillment),
    promoteCategoryIds: Array.isArray(row.promote_category_ids) ? row.promote_category_ids : [],
    topPopularContents: Array.isArray(row.top_popular_contents) ? row.top_popular_contents : [],
    topSellingProducts: Array.isArray(row.top_selling_products) ? row.top_selling_products : [],
    raw: row,
  };
}

/** 定向推广活动列表（get_targeted_campaign_list）：按店铺全量分页。 */
async function fetchAmsTargetedCampaignList({ client, shopId, accessToken, pageSize = 20, maxPages = 100 }) {
  const rows = [];
  let totalCount = null;
  let pageNo = 1;
  let hasMore = false;
  for (; pageNo <= maxPages; pageNo += 1) {
    const payload = await client.shopRequest({
      path: ENDPOINTS.amsTargetedCampaignList.path,
      shopId,
      accessToken,
      method: ENDPOINTS.amsTargetedCampaignList.method,
      query: { page_no: pageNo, page_size: pageSize },
    });
    const response = unwrap(payload);
    const list = Array.isArray(response.campaign_list) ? response.campaign_list : [];
    totalCount = response.total_count === undefined || response.total_count === null
      ? totalCount : Number(response.total_count);
    for (const row of list) {
      rows.push({
        campaignId: numberOrNull(row.campaign_id),
        campaignName: row.campaign_name == null ? null : String(row.campaign_name),
        campaignStatus: row.campaign_status == null ? null : String(row.campaign_status),
        campaignSource: row.campaign_source == null ? null : String(row.campaign_source),
        periodStartTime: toUnixSeconds(row.period_start_time),
        periodEndTime: toUnixSeconds(row.period_end_time),
        lastEditor: row.last_editor == null ? null : String(row.last_editor),
        lastEditTime: toUnixSeconds(row.last_edit_time),
        affiliateCount: numberOrNull(row.affiliate_count),
        itemCount: numberOrNull(row.item_count),
        minRate: numberOrNull(row.min_rate),
        maxRate: numberOrNull(row.max_rate),
        raw: row,
      });
    }
    hasMore = list.length >= pageSize && (totalCount == null || rows.length < totalCount);
    if (!hasMore || !list.length) break;
  }
  return {
    rows,
    totalCount: totalCount != null ? totalCount : rows.length,
    truncated: hasMore && pageNo > maxPages,
  };
}

/** 单个定向推广活动的设置（get_targeted_campaign_settings）：预算、留言、商品费率与达人。 */
async function fetchAmsTargetedCampaignSettings({ client, shopId, accessToken, campaignId }) {
  const payload = await client.shopRequest({
    path: ENDPOINTS.amsTargetedCampaignSettings.path,
    shopId,
    accessToken,
    method: ENDPOINTS.amsTargetedCampaignSettings.method,
    query: { campaign_id: campaignId },
  });
  const response = unwrap(payload);
  const items = (Array.isArray(response.item_list) ? response.item_list : []).map(item => ({
    itemId: numberOrNull(item.item_id),
    itemName: item.item_name == null ? null : String(item.item_name),
    rate: numberOrNull(item.rate),
    maxCommissionRateCurrentDay: numberOrNull(item.max_commission_rate_current_day),
    commissionProtectionList: Array.isArray(item.commission_protection_list) ? item.commission_protection_list : [],
    raw: item,
  }));
  const affiliates = (Array.isArray(response.affiliate_list) ? response.affiliate_list : []).map(affiliate => ({
    affiliateId: numberOrNull(affiliate.affiliate_id),
    raw: affiliate,
  }));
  return {
    campaignId: numberOrNull(campaignId),
    campaignName: response.campaign_name == null ? null : String(response.campaign_name),
    campaignStatus: response.commission_status == null && response.campaign_status == null
      ? null : String(response.commission_status || response.campaign_status),
    periodStartTime: toUnixSeconds(response.period_start_time),
    periodEndTime: toUnixSeconds(response.period_end_time),
    isSetBudget: boolOrNull(response.is_set_budget),
    budget: numberOrNull(response.budget),
    budgetCost: numberOrNull(response.budget_cost),
    sellerMessage: response.seller_message == null ? null : String(response.seller_message),
    pendingTerminatedTime: toUnixSeconds(response.pending_terminated_time),
    items,
    affiliates,
    raw: payload,
  };
}

/** 未加入开放推广的商品（get_open_campaign_not_added_product）：游标分页。 */
async function fetchAmsOpenCampaignNotAddedProducts({ client, shopId, accessToken, pageSize = 100, maxPages = 200 }) {
  const rows = [];
  const seenCursors = new Set();
  let cursor = null;
  let totalCount = null;
  let hasMore = false;
  let pages = 0;
  for (; pages < maxPages; pages += 1) {
    const query = { page_size: pageSize, sort_by: '-sales' };
    if (cursor) query.cursor = cursor;
    const payload = await client.shopRequest({
      path: ENDPOINTS.amsOpenCampaignNotAddedProduct.path,
      shopId,
      accessToken,
      method: ENDPOINTS.amsOpenCampaignNotAddedProduct.method,
      query,
    });
    const response = unwrap(payload);
    const list = Array.isArray(response.item_list) ? response.item_list : [];
    for (const row of list) {
      rows.push({
        itemId: numberOrNull(row.item_id),
        itemName: row.item_name == null ? null : String(row.item_name),
        sales: numberOrNull(row.sales),
        displayPrice: row.display_price == null ? null : String(row.display_price),
        displayPriceNum: numberOrNull(row.display_price),
        stock: numberOrNull(row.stock),
        isInBlacklist: boolOrNull(row.is_in_blacklist),
        withOpenCampaign: boolOrNull(row.with_open_campaign),
        raw: row,
      });
    }
    if (response.total_count !== undefined && response.total_count !== null && Number.isFinite(Number(response.total_count))) {
      totalCount = Number(response.total_count);
    }
    const nextCursor = response.cursor ? String(response.cursor) : '';
    hasMore = response.has_more === true && Boolean(nextCursor) && !seenCursors.has(nextCursor);
    if (nextCursor) seenCursors.add(nextCursor);
    cursor = nextCursor || null;
    if (!hasMore || !list.length || !cursor) break;
  }
  return {
    rows,
    totalCount: totalCount != null ? totalCount : rows.length,
    truncated: hasMore && pages >= maxPages,
  };
}

/** 可加入定向活动的商品（get_targeted_campaign_addable_product_list）：游标分页。 */
async function fetchAmsTargetedCampaignAddableProducts({ client, shopId, accessToken, pageSize = 100, maxPages = 200 }) {
  const rows = [];
  const seenCursors = new Set();
  let cursor = null;
  let totalCount = null;
  let hasMore = false;
  let pages = 0;
  for (; pages < maxPages; pages += 1) {
    const query = { page_size: pageSize, sort_by: '-sales' };
    if (cursor) query.cursor = cursor;
    const payload = await client.shopRequest({
      path: ENDPOINTS.amsTargetedCampaignAddableProduct.path,
      shopId,
      accessToken,
      method: ENDPOINTS.amsTargetedCampaignAddableProduct.method,
      query,
    });
    const response = unwrap(payload);
    const list = Array.isArray(response.item_list) ? response.item_list : [];
    for (const row of list) {
      rows.push({
        itemId: numberOrNull(row.item_id),
        itemName: row.item_name == null ? null : String(row.item_name),
        sales: numberOrNull(row.sales),
        displayPrice: row.display_price == null ? null : String(row.display_price),
        displayPriceNum: numberOrNull(row.display_price),
        stock: numberOrNull(row.stock),
        isInBlacklist: boolOrNull(row.is_in_blacklist),
        raw: row,
      });
    }
    if (response.total_count !== undefined && response.total_count !== null && Number.isFinite(Number(response.total_count))) {
      totalCount = Number(response.total_count);
    }
    const nextCursor = response.cursor ? String(response.cursor) : '';
    const more = response.has_more === true || (response.has_more === undefined && Boolean(nextCursor));
    hasMore = more && Boolean(nextCursor) && !seenCursors.has(nextCursor);
    if (nextCursor) seenCursors.add(nextCursor);
    cursor = nextCursor || null;
    if (!hasMore || !list.length || !cursor) break;
  }
  return {
    rows,
    totalCount: totalCount != null ? totalCount : rows.length,
    truncated: hasMore && pages >= maxPages,
  };
}

/** 店铺自动新增商品开关与默认佣金率（get_auto_add_new_product_toggle_status）。 */
async function fetchAmsAutoAddNewProductToggleStatus({ client, shopId, accessToken }) {
  const payload = await client.shopRequest({
    path: ENDPOINTS.amsAutoAddNewProductToggleStatus.path,
    shopId,
    accessToken,
    method: ENDPOINTS.amsAutoAddNewProductToggleStatus.method,
    query: {},
  });
  const response = unwrap(payload);
  return {
    isOpen: boolOrNull(response.is_open),
    commissionRate: numberOrNull(response.commission_rate),
    raw: payload,
  };
}

/** 店铺统一建议佣金率（get_shop_suggested_rate）。 */
async function fetchAmsShopSuggestedRate({ client, shopId, accessToken }) {
  const payload = await client.shopRequest({
    path: ENDPOINTS.amsShopSuggestedRate.path,
    shopId,
    accessToken,
    method: ENDPOINTS.amsShopSuggestedRate.method,
    query: {},
  });
  const response = unwrap(payload);
  return {
    minRate: numberOrNull(response.min_rate),
    maxRate: numberOrNull(response.max_rate),
    raw: payload,
  };
}

/** 平台推荐达人（get_recommended_affiliate_list）。 */
async function fetchAmsRecommendedAffiliates({ client, shopId, accessToken, pageSize = 100 }) {
  const payload = await client.shopRequest({
    path: ENDPOINTS.amsRecommendedAffiliateList.path,
    shopId,
    accessToken,
    method: ENDPOINTS.amsRecommendedAffiliateList.method,
    query: { page_no: 1, page_size: pageSize },
  });
  const response = unwrap(payload);
  const list = Array.isArray(response.affiliate_list) ? response.affiliate_list : [];
  return {
    rows: list.map(normalizeAffiliateProfile),
    totalCount: response.total_count === undefined || response.total_count === null
      ? list.length : Number(response.total_count),
    raw: payload,
  };
}

/** 已管理达人（get_managed_affiliate_list）：平台当前仅稳定返回 total_count，若带列表则一并保存。 */
async function fetchAmsManagedAffiliateList({ client, shopId, accessToken, pageSize = 100 }) {
  const payload = await client.shopRequest({
    path: ENDPOINTS.amsManagedAffiliateList.path,
    shopId,
    accessToken,
    method: ENDPOINTS.amsManagedAffiliateList.method,
    query: { page_no: 1, page_size: pageSize },
  });
  const response = unwrap(payload);
  const list = Array.isArray(response.affiliate_list) ? response.affiliate_list : [];
  return {
    rows: list.map(normalizeAffiliateProfile),
    totalCount: response.total_count === undefined || response.total_count === null
      ? list.length : Number(response.total_count),
    raw: payload,
  };
}

/** 按达人 ID 批量查询档案（query_affiliate_list，query_type=1，每批最多 200 个）。 */
async function fetchAmsQueryAffiliates({ client, shopId, accessToken, affiliateIds = [] }) {
  const ids = [...new Set((affiliateIds || []).map(Number).filter(value => Number.isSafeInteger(value) && value > 0))];
  const rows = [];
  for (let index = 0; index < ids.length; index += 200) {
    const chunk = ids.slice(index, index + 200);
    const payload = await client.shopRequest({
      path: ENDPOINTS.amsQueryAffiliateList.path,
      shopId,
      accessToken,
      method: ENDPOINTS.amsQueryAffiliateList.method,
      query: { query_type: 1, affiliate_id_list: chunk.join(',') },
    });
    const response = unwrap(payload);
    const list = Array.isArray(response.affiliate_list) ? response.affiliate_list : [];
    rows.push(...list.map(normalizeAffiliateProfile));
  }
  return { rows };
}

const AMS_OPTIMIZATION_FILTERS = [
  'product_opportunities',
  'optimize_increase_commission_rate',
  'optimize_extend_promotion_period',
];

/** 商品优化建议（get_optimization_suggestion_product，rcmd_reason_filter 为三种建议类型）。 */
async function fetchAmsOptimizationSuggestions({
  client, shopId, accessToken, filterKey,
  pageSize = 20, maxPages = 100,
}) {
  const rows = [];
  let totalCount = null;
  let pageNo = 1;
  let hasMore = false;
  for (; pageNo <= maxPages; pageNo += 1) {
    const payload = await client.shopRequest({
      path: ENDPOINTS.amsOptimizationSuggestionProduct.path,
      shopId,
      accessToken,
      method: ENDPOINTS.amsOptimizationSuggestionProduct.method,
      query: { rcmd_reason_filter: filterKey, page_no: pageNo, page_size: pageSize },
    });
    const response = unwrap(payload);
    const list = Array.isArray(response.item_list) ? response.item_list : [];
    for (const row of list) {
      rows.push({
        filterKey,
        itemId: numberOrNull(row.item_id),
        itemName: row.item_name == null ? null : String(row.item_name),
        rcmdReason: Array.isArray(row.rcmd_reason) ? row.rcmd_reason : [],
        campaignId: numberOrNull(row.campaign_id),
        commissionRate: numberOrNull(row.commission_rate),
        periodStartTime: toUnixSeconds(row.period_start_time),
        periodEndTime: toUnixSeconds(row.period_end_time),
        affiliateCount: numberOrNull(row.affiliate_count),
        itemSold: numberOrNull(row.item_sold),
        campaignStatus: row.campaign_status == null ? null : String(row.campaign_status),
        l2CategoryOrderCount: numberOrNull(row.l2_category_order_count),
        suggestMinRate: numberOrNull(row.suggest_min_rate),
        suggestMaxRate: numberOrNull(row.suggest_max_rate),
        prefillRate: numberOrNull(row.prefill_rate),
        prefillSubsidyRate: numberOrNull(row.prefill_subsidy_rate),
        displayPrice: row.display_price == null ? null : String(row.display_price),
        displayPriceNum: numberOrNull(row.display_price),
        hasSubsidyData: boolOrNull(row.has_subsidy_data),
        raw: row,
      });
    }
    if (response.total !== undefined && response.total !== null && Number.isFinite(Number(response.total))) {
      totalCount = Number(response.total);
    } else if (response.total_count !== undefined && response.total_count !== null && Number.isFinite(Number(response.total_count))) {
      totalCount = Number(response.total_count);
    }
    hasMore = response.has_more === true && list.length > 0;
    if (!hasMore || !list.length) break;
  }
  return {
    rows,
    totalCount: totalCount != null ? totalCount : rows.length,
    truncated: hasMore && pageNo > maxPages,
  };
}

/** 商品级建议佣金率（batch_get_products_suggested_rate，item_id_list 逗号分隔，平台上限 20 个/次）。 */
async function fetchAmsProductsSuggestedRate({ client, shopId, accessToken, itemIds = [], chunkSize = 20 }) {
  const ids = [...new Set((itemIds || []).map(Number).filter(value => Number.isSafeInteger(value) && value > 0))];
  const rows = [];
  for (let index = 0; index < ids.length; index += chunkSize) {
    const chunk = ids.slice(index, index + chunkSize);
    const payload = await client.shopRequest({
      path: ENDPOINTS.amsBatchProductsSuggestedRate.path,
      shopId,
      accessToken,
      method: ENDPOINTS.amsBatchProductsSuggestedRate.method,
      query: { item_id_list: chunk.join(',') },
    });
    const response = unwrap(payload);
    const list = Array.isArray(response.rates) ? response.rates : [];
    for (const row of list) {
      rows.push({
        itemId: numberOrNull(row.item_id),
        minRate: numberOrNull(row.min_rate),
        maxRate: numberOrNull(row.max_rate),
        raw: row,
      });
    }
  }
  return { rows };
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
  fetchAmsUpdateTime,
  fetchAmsCampaignKeyMetrics,
  normalizeCampaignKeyMetrics,
  fetchAmsOpenCampaignPerformance,
  fetchAmsTargetedCampaignPerformance,
  fetchAmsOpenCampaignAddedProducts,
  fetchAmsValidationList,
  validationReportMonthWindow,
  fetchAmsValidationReport,
  fetchAmsValidationReportRange,
  flattenAmsValidationOrders,
  fetchAmsProductPerformanceDay,
  fetchAmsProductPerformancePeriod,
  normalizeAffiliateProfile,
  fetchAmsTargetedCampaignList,
  fetchAmsTargetedCampaignSettings,
  fetchAmsOpenCampaignNotAddedProducts,
  fetchAmsTargetedCampaignAddableProducts,
  fetchAmsAutoAddNewProductToggleStatus,
  fetchAmsShopSuggestedRate,
  fetchAmsRecommendedAffiliates,
  fetchAmsManagedAffiliateList,
  fetchAmsQueryAffiliates,
  AMS_OPTIMIZATION_FILTERS,
  fetchAmsOptimizationSuggestions,
  fetchAmsProductsSuggestedRate,
};
