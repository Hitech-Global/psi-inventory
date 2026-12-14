'use strict';

/**
 * TikTok 店铺表现（含直播与视频成交拆分）。
 * ============================================================================================
 * 数据来源：Shop Open API
 *   GET /analytics/202609/shop/performance?start_date_ge=YYYY-MM-DD&end_date_lt=YYYY-MM-DD
 *
 * ★ 为什么需要它
 * ---------------
 * 1) 直播：TikTok 侧没有「列出直播场次」的端点（只能按 session_id 查单场），
 *    但店铺表现接口能给出直播带来的成交：
 *      sales.live_gmv / live_attributed_gmv / live_indirect_gmv
 *      以及按「谁在播」的拆分：creator_live_gmv（达人直播）、seller_live_gmv（店铺自播）。
 * 2) 达人：达人联盟端点需要 `Read Seller Affiliate Collaboration` scope，
 *    没授权时拿不到逐个达人的表现；但同一份接口给出
 *       creator_live_gmv + creator_video_gmv（达人带来的直播/视频成交），
 *    是店铺层面的达人成交汇总。
 * 3) 店铺健康：SPS 端点只对 US 区域开放；经营表现是任何区域都有的替代视角（不冒充健康分）。
 *
 * ★ 粒度
 * ------
 * 平台不接受 `granularity` 参数（实测 28001022 granularity is not supported），
 * 一次请求只返回一个区间的汇总。所以这里按天循环请求：每天一次
 * （start_date_ge=当天, end_date_lt=次日），把每天的结果落成一行。
 * 回看 3 天只要 3 次请求，成本可以接受。
 *
 * ★ 只读约束：只调用查询类端点。
 */

const PERFORMANCE_PATH = '/analytics/202609/shop/performance';

/** 取一个数字，空值保持 null（0 是有值的 0，不能变成 null）。 */
function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** 平台金额形如 { amount, currency }。 */
function readMoney(source) {
  if (!source || typeof source !== 'object') return { amount: null, currency: null };
  return {
    amount: toNumber(source.amount),
    currency: source.currency ? String(source.currency) : null,
  };
}

/** 日期加减（YYYY-MM-DD，UTC）。 */
function shiftDate(date, days) {
  const base = new Date(`${date}T00:00:00Z`);
  return new Date(base.getTime() + days * 86400000).toISOString().slice(0, 10);
}

/** 列出区间内每一天（含首尾）。 */
function eachDay(startDate, endDate) {
  const days = [];
  if (!startDate || !endDate || startDate > endDate) return days;
  let cursor = startDate;
  for (let guard = 0; guard < 400 && cursor <= endDate; guard += 1) {
    days.push(cursor);
    cursor = shiftDate(cursor, 1);
  }
  return days;
}

/**
 * 把平台的店铺表现响应整理成一行日数据。
 *
 * @param {object} data 平台响应（含 performance.intervals[]）
 * @param {string} [expectedDate] 期望的日期（用来识别「平台返回的是别的区间」）
 * @returns {object|null}
 */
function normalizeShopPerformanceDay(data, expectedDate = null) {
  const intervals = (data && data.performance && data.performance.intervals) || [];
  if (!Array.isArray(intervals) || !intervals.length) return null;
  const interval = expectedDate
    ? (intervals.find(item => String(item.start_date || '').slice(0, 10) === expectedDate) || intervals[0])
    : intervals[0];
  if (!interval) return null;
  const startDate = interval.start_date ? String(interval.start_date).slice(0, 10) : null;
  if (expectedDate && startDate !== expectedDate) return null;

  const sales = interval.sales || {};
  const traffic = interval.traffic || {};
  const breakdowns = interval.breakdowns || {};
  const contentBreakdown = Array.isArray(breakdowns.content_breakdown) ? breakdowns.content_breakdown : [];
  const gmv = readMoney(sales.gmv);
  const currency = gmv.currency
    || readMoney(sales.live_gmv).currency
    || readMoney(sales.video_gmv).currency
    || 'UNKNOWN';

  return {
    eventDate: startDate,
    currency,
    gmv: gmv.amount,
    ordersCount: toNumber(sales.orders_count),
    itemsSold: toNumber(sales.items_sold),
    customersCount: toNumber(sales.customers_count),
    avgOrderValue: readMoney(sales.avg_order_value).amount,
    refunds: readMoney(sales.refunds).amount,
    liveGmv: readMoney(sales.live_gmv).amount,
    liveIndirectGmv: readMoney(sales.live_indirect_gmv).amount,
    liveAttributedGmv: readMoney(sales.live_attributed_gmv).amount,
    creatorLiveGmv: readMoney(sales.creator_live_gmv).amount,
    creatorLiveIndirectGmv: readMoney(sales.creator_live_indirect_gmv).amount,
    creatorLiveAttributedGmv: readMoney(sales.creator_live_attributed_gmv).amount,
    sellerLiveGmv: readMoney(sales.seller_live_gmv).amount,
    sellerLiveIndirectGmv: readMoney(sales.seller_live_indirect_gmv).amount,
    sellerLiveAttributedGmv: readMoney(sales.seller_live_attributed_gmv).amount,
    videoGmv: readMoney(sales.video_gmv).amount,
    videoIndirectGmv: readMoney(sales.video_indirect_gmv).amount,
    videoAttributedGmv: readMoney(sales.video_attributed_gmv).amount,
    creatorVideoGmv: readMoney(sales.creator_video_gmv).amount,
    creatorVideoIndirectGmv: readMoney(sales.creator_video_indirect_gmv).amount,
    creatorVideoAttributedGmv: readMoney(sales.creator_video_attributed_gmv).amount,
    sellerVideoGmv: readMoney(sales.seller_video_gmv).amount,
    sellerVideoAttributedGmv: readMoney(sales.seller_video_attributed_gmv).amount,
    productImpressions: toNumber(traffic.product_impressions),
    productClicks: toNumber(traffic.product_clicks),
    avgVisitors: toNumber(traffic.avg_visitors),
    avgPageViews: toNumber(traffic.avg_page_views),
    contentBreakdown,
    latestAvailableDate: data && data.latest_available_date ? String(data.latest_available_date).slice(0, 10) : null,
    raw: data || {},
  };
}

const NUMERIC_COLUMNS = [
  'gmv', 'orders_count', 'items_sold', 'customers_count', 'avg_order_value', 'refunds',
  'live_gmv', 'live_indirect_gmv', 'live_attributed_gmv',
  'creator_live_gmv', 'creator_live_indirect_gmv', 'creator_live_attributed_gmv',
  'seller_live_gmv', 'seller_live_indirect_gmv', 'seller_live_attributed_gmv',
  'video_gmv', 'video_indirect_gmv', 'video_attributed_gmv',
  'creator_video_gmv', 'creator_video_indirect_gmv', 'creator_video_attributed_gmv',
  'seller_video_gmv', 'seller_video_attributed_gmv',
  'product_impressions', 'product_clicks', 'avg_visitors', 'avg_page_views',
];

/**
 * 店铺表现日表的仓储。
 */
class TikTokPerformanceRepository {
  /**
   * @param {object} options
   * @param {object} options.pool
   */
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    this.pool = pool;
  }

  /**
   * 写入/覆盖每日表现。
   *
   * @param {object} options
   * @param {Array<object>} options.rows
   * @returns {Promise<number>}
   */
  async upsertDaily({ rows = [] }) {
    if (!rows.length) return 0;
    for (const row of rows) {
      if (!row.region_group) throw new Error('region_group is required');
      if (!row.shop_id) throw new Error('shop_id is required');
      if (!row.shop_cipher) throw new Error('shop_cipher is required');
      if (!row.event_date) throw new Error('event_date is required');
    }
    const columns = [
      'region_group', 'shop_id', 'shop_cipher', 'event_date', 'currency',
      ...NUMERIC_COLUMNS,
      'content_breakdown', 'raw_json',
    ];
    const placeholders = columns.map((_, index) => `$${index + 1}`);
    const updates = columns
      .filter(column => !['region_group', 'shop_id', 'event_date', 'currency'].includes(column))
      .map(column => `${column}=EXCLUDED.${column}`)
      .join(',\n          ');
    for (const row of rows) {
      const values = [
        row.region_group,
        String(row.shop_id),
        row.shop_cipher,
        row.event_date,
        row.currency || 'UNKNOWN',
        ...NUMERIC_COLUMNS.map(column => (row[column] === undefined ? null : row[column])),
        JSON.stringify(row.content_breakdown || []),
        JSON.stringify(row.raw_json || {}),
      ];
      await this.pool.query(
        `INSERT INTO tiktok_shop_performance_daily
         (${columns.join(', ')}, synced_at)
         VALUES (${placeholders.join(',')}, now())
         ON CONFLICT (region_group, shop_id, event_date, currency) DO UPDATE SET
          ${updates},
          synced_at=now()`,
        values,
      );
    }
    return rows.length;
  }

  /**
   * 读区间内每天的表现。
   *
   * @param {object} options
   * @returns {Promise<Array<object>>}
   */
  async listDaily({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    if (!shopId) throw new Error('shopId is required');
    const result = await this.pool.query(
      `SELECT event_date AS "eventDate",
              currency,
              gmv,
              orders_count AS "ordersCount",
              items_sold AS "itemsSold",
              customers_count AS "customersCount",
              avg_order_value AS "avgOrderValue",
              refunds,
              live_gmv AS "liveGmv",
              live_indirect_gmv AS "liveIndirectGmv",
              live_attributed_gmv AS "liveAttributedGmv",
              creator_live_gmv AS "creatorLiveGmv",
              creator_live_indirect_gmv AS "creatorLiveIndirectGmv",
              creator_live_attributed_gmv AS "creatorLiveAttributedGmv",
              seller_live_gmv AS "sellerLiveGmv",
              seller_live_indirect_gmv AS "sellerLiveIndirectGmv",
              seller_live_attributed_gmv AS "sellerLiveAttributedGmv",
              video_gmv AS "videoGmv",
              video_indirect_gmv AS "videoIndirectGmv",
              video_attributed_gmv AS "videoAttributedGmv",
              creator_video_gmv AS "creatorVideoGmv",
              creator_video_indirect_gmv AS "creatorVideoIndirectGmv",
              creator_video_attributed_gmv AS "creatorVideoAttributedGmv",
              seller_video_gmv AS "sellerVideoGmv",
              seller_video_attributed_gmv AS "sellerVideoAttributedGmv",
              product_impressions AS "productImpressions",
              product_clicks AS "productClicks",
              avg_visitors AS "avgVisitors",
              avg_page_views AS "avgPageViews",
              content_breakdown AS "contentBreakdown"
         FROM tiktok_shop_performance_daily
        WHERE region_group = $1
          AND shop_id = $2
          AND event_date BETWEEN $3 AND $4
        ORDER BY event_date DESC, currency ASC`,
      [regionGroup, String(shopId), startDate, endDate],
    );
    return result.rows;
  }

  /**
   * 区间汇总（用于 KPI 卡片）。
   *
   * ★ 达人成交 = creator_live_gmv + creator_video_gmv（店铺层面的达人归因成交），
   *   不是逐个达人相加 —— 逐个达人的数需要联盟授权，见 tiktok-creator-repository。
   *
   * @param {object} options
   * @returns {Promise<object>}
   */
  async summarize({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    if (!shopId) throw new Error('shopId is required');
    const sum = column => `SUM(${column})`;
    const result = await this.pool.query(
      `SELECT MAX(currency) AS currency,
              COUNT(*)::int AS "dayCount",
              MAX(event_date) AS "latestDate",
              ${sum('gmv')} AS gmv,
              ${sum('orders_count')} AS "ordersCount",
              ${sum('items_sold')} AS "itemsSold",
              ${sum('customers_count')} AS "customersCount",
              ${sum('refunds')} AS refunds,
              ${sum('live_gmv')} AS "liveGmv",
              ${sum('live_attributed_gmv')} AS "liveAttributedGmv",
              ${sum('creator_live_gmv')} AS "creatorLiveGmv",
              ${sum('creator_live_attributed_gmv')} AS "creatorLiveAttributedGmv",
              ${sum('seller_live_gmv')} AS "sellerLiveGmv",
              ${sum('seller_live_attributed_gmv')} AS "sellerLiveAttributedGmv",
              ${sum('video_gmv')} AS "videoGmv",
              ${sum('video_attributed_gmv')} AS "videoAttributedGmv",
              ${sum('creator_video_gmv')} AS "creatorVideoGmv",
              ${sum('creator_video_attributed_gmv')} AS "creatorVideoAttributedGmv",
              ${sum('seller_video_gmv')} AS "sellerVideoGmv",
              ${sum('product_impressions')} AS "productImpressions",
              ${sum('product_clicks')} AS "productClicks",
              ${sum('avg_visitors')} AS "avgVisitors"
         FROM tiktok_shop_performance_daily
        WHERE region_group = $1
          AND shop_id = $2
          AND event_date BETWEEN $3 AND $4`,
      [regionGroup, String(shopId), startDate, endDate],
    );
    const row = result.rows[0] || {};
    const num = value => (value === null || value === undefined ? null : Number(value));
    const creatorLive = num(row.creatorLiveGmv);
    const creatorVideo = num(row.creatorVideoGmv);
    const creatorAttributedLive = num(row.creatorLiveAttributedGmv);
    const creatorAttributedVideo = num(row.creatorVideoAttributedGmv);
    return {
      currency: row.currency || null,
      dayCount: row.dayCount || 0,
      latestDate: row.latestDate ? String(row.latestDate).slice(0, 10) : null,
      gmv: num(row.gmv),
      ordersCount: num(row.ordersCount),
      itemsSold: num(row.itemsSold),
      customersCount: num(row.customersCount),
      refunds: num(row.refunds),
      liveGmv: num(row.liveGmv),
      liveAttributedGmv: num(row.liveAttributedGmv),
      creatorLiveGmv: creatorLive,
      creatorLiveAttributedGmv: creatorAttributedLive,
      sellerLiveGmv: num(row.sellerLiveGmv),
      sellerLiveAttributedGmv: num(row.sellerLiveAttributedGmv),
      videoGmv: num(row.videoGmv),
      videoAttributedGmv: num(row.videoAttributedGmv),
      creatorVideoGmv: creatorVideo,
      creatorVideoAttributedGmv: creatorAttributedVideo,
      sellerVideoGmv: num(row.sellerVideoGmv),
      productImpressions: num(row.productImpressions),
      productClicks: num(row.productClicks),
      avgVisitors: num(row.avgVisitors),
      creatorGmv: creatorLive === null && creatorVideo === null ? null : (creatorLive || 0) + (creatorVideo || 0),
      creatorAttributedGmv: creatorAttributedLive === null && creatorAttributedVideo === null
        ? null
        : (creatorAttributedLive || 0) + (creatorAttributedVideo || 0),
    };
  }
}

/**
 * 店铺表现同步器：按天调用平台并落库。
 */
class TikTokPerformanceSyncRunner {
  /**
   * @param {object} options
   * @param {object} options.client
   * @param {object} options.tokenRepository
   * @param {object} options.performanceRepository
   * @param {string} [options.appKey]
   * @param {object} [options.env]
   * @param {Function} [options.now]
   */
  constructor({
    client,
    tokenRepository,
    performanceRepository,
    appKey = '',
    env = process.env,
    now = () => new Date(),
  }) {
    if (!client) throw new Error('client is required');
    if (!tokenRepository) throw new Error('tokenRepository is required');
    if (!performanceRepository) throw new Error('performanceRepository is required');
    this.client = client;
    this.tokenRepository = tokenRepository;
    this.performanceRepository = performanceRepository;
    this.appKey = String(appKey || env.TIKTOK_APP_KEY || '').trim();
    this.now = now;
  }

  /**
   * 同步一家店铺的店铺表现（逐日）。
   *
   * @param {object} options
   * @returns {Promise<object>}
   */
  async syncShop({ regionGroup = 'ROW', shopId, shopCipher, accessToken, startDate, endDate }) {
    if (!shopId) throw new Error('shopId is required');
    let token = accessToken || null;
    let cipher = shopCipher || null;
    if (!token || !cipher) {
      const credential = await this.tokenRepository.load({ appKey: this.appKey, regionGroup, shopId });
      if (!credential) {
        const error = new Error(`No TikTok Shop credential for shop ${shopId}`);
        error.code = 'TIKTOK_CREDENTIAL_MISSING';
        throw error;
      }
      token = token || credential.accessToken;
      cipher = cipher || credential.shopCipher;
    }
    if (!cipher) throw new Error('shopCipher is required: cipher and shop id are a pair');

    const today = this.now().toISOString().slice(0, 10);
    const days = eachDay(startDate, endDate);
    const summary = {
      shopId: String(shopId),
      startDate: startDate || null,
      endDate: endDate || null,
      requestedDays: days.length,
      written: 0,
      latestAvailableDate: null,
      skipped: [],
      errors: [],
    };
    const rows = [];

    for (const day of days) {
      if (day > today) {
        summary.skipped.push({ date: day, reason: 'FUTURE_DATE' });
        continue;
      }
      try {
        const data = await this.client.request({
          path: PERFORMANCE_PATH,
          accessToken: token,
          method: 'GET',
          requiresShopCipher: true,
          shopCipher: cipher,
          query: {
            start_date_ge: day,
            end_date_lt: shiftDate(day, 1),
            currency: 'LOCAL',
          },
        });
        const latest = data && data.latest_available_date ? String(data.latest_available_date).slice(0, 10) : null;
        if (latest && !summary.latestAvailableDate) summary.latestAvailableDate = latest;
        if (latest && day > latest) {
          summary.skipped.push({ date: day, reason: 'AFTER_LATEST_AVAILABLE_DATE' });
          continue;
        }
        const normalized = normalizeShopPerformanceDay(data, day);
        if (!normalized) {
          summary.skipped.push({ date: day, reason: 'NO_INTERVAL_FOR_DAY' });
          continue;
        }
        rows.push({
          region_group: regionGroup,
          shop_id: String(shopId),
          shop_cipher: cipher,
          event_date: normalized.eventDate,
          currency: normalized.currency,
          gmv: normalized.gmv,
          orders_count: normalized.ordersCount,
          items_sold: normalized.itemsSold,
          customers_count: normalized.customersCount,
          avg_order_value: normalized.avgOrderValue,
          refunds: normalized.refunds,
          live_gmv: normalized.liveGmv,
          live_indirect_gmv: normalized.liveIndirectGmv,
          live_attributed_gmv: normalized.liveAttributedGmv,
          creator_live_gmv: normalized.creatorLiveGmv,
          creator_live_indirect_gmv: normalized.creatorLiveIndirectGmv,
          creator_live_attributed_gmv: normalized.creatorLiveAttributedGmv,
          seller_live_gmv: normalized.sellerLiveGmv,
          seller_live_indirect_gmv: normalized.sellerLiveIndirectGmv,
          seller_live_attributed_gmv: normalized.sellerLiveAttributedGmv,
          video_gmv: normalized.videoGmv,
          video_indirect_gmv: normalized.videoIndirectGmv,
          video_attributed_gmv: normalized.videoAttributedGmv,
          creator_video_gmv: normalized.creatorVideoGmv,
          creator_video_indirect_gmv: normalized.creatorVideoIndirectGmv,
          creator_video_attributed_gmv: normalized.creatorVideoAttributedGmv,
          seller_video_gmv: normalized.sellerVideoGmv,
          seller_video_attributed_gmv: normalized.sellerVideoAttributedGmv,
          product_impressions: normalized.productImpressions,
          product_clicks: normalized.productClicks,
          avg_visitors: normalized.avgVisitors,
          avg_page_views: normalized.avgPageViews,
          content_breakdown: normalized.contentBreakdown,
          raw_json: normalized.raw,
        });
      } catch (error) {
        summary.errors.push({
          date: day,
          code: error && error.code !== undefined ? error.code : null,
          message: error && error.message ? error.message : String(error),
        });
      }
    }

    summary.written = await this.performanceRepository.upsertDaily({ rows });
    return summary;
  }
}

module.exports = {
  PERFORMANCE_PATH,
  TikTokPerformanceRepository,
  TikTokPerformanceSyncRunner,
  eachDay,
  normalizeShopPerformanceDay,
  readMoney,
  shiftDate,
  toNumber,
};
