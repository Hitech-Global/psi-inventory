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
 * （start_date_ge=当天, end_date_lt=次日），把每天的结果按天保存。
 * 回看 3 天只要 3 次请求，成本可以接受。
 *
 * ★ 存在哪儿（为什么不是新表）
 * ----------------------------
 * 存在已有的 `tiktok_raw_api_snapshots` 里（endpoint_key = 'shopPerformance'，
 * event_date_from = 当天，response_json = 平台的原始响应）。
 * 不新建表是因为生产自动部署对 schema 变更做了硬门禁：
 * schema 文件一变就必须走受控数据库迁移，自动部署会直接拒绝切换。
 * 快照表本来就按 (endpoint_key, shop_id, 日期) 存原始响应，读的时候按天取最新一条
 * 再归一化，既不动其他表的口径，也能保留平台原始数据供核对。
 *
 * ★ 只读约束：只调用查询类端点。
 */

const { fingerprintRequest } = require('./raw-snapshot');

const PERFORMANCE_PATH = '/analytics/202609/shop/performance';

/** 快照表里这类数据的 endpoint_key。 */
const SNAPSHOT_ENDPOINT_KEY = 'shopPerformance';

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
  const shopTabSearch = breakdowns.shop_tab_and_search && typeof breakdowns.shop_tab_and_search === 'object'
    ? breakdowns.shop_tab_and_search
    : {};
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
    shippingFees: readMoney(sales.shipping_fees).amount,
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
    uniqueProductImpressions: toNumber(traffic.unique_product_impressions),
    productClicks: toNumber(traffic.product_clicks),
    uniqueClicks: toNumber(traffic.unique_clicks),
    avgVisitors: toNumber(traffic.avg_visitors),
    avgPageViews: toNumber(traffic.avg_page_views),
    avgConversationRate: toNumber(traffic.avg_conversation_rate),
    // breakdowns：平台给的归因拆分。各字段口径不同，不能相加。
    searchGmv: readMoney(shopTabSearch.search_attributed).amount,
    shopTabGmv: readMoney(shopTabSearch.shop_tab_attributed).amount,
    otherTrafficGmv: readMoney(shopTabSearch.others).amount,
    sellerProductCardGmv: readMoney(breakdowns.seller_product_card_gmv).amount,
    affiliateProductCardGmv: readMoney(breakdowns.affiliate_product_card_attributed_gmv).amount,
    contentBreakdown,
    latestAvailableDate: data && data.latest_available_date ? String(data.latest_available_date).slice(0, 10) : null,
    raw: data || {},
  };
}

/** 可加总的字段。空值不参与相加；全为空时结果是 null 而不是 0。 */
const SUMMABLE_FIELDS = Object.freeze([
  'gmv', 'ordersCount', 'itemsSold', 'customersCount', 'refunds', 'shippingFees',
  'liveGmv', 'liveAttributedGmv',
  'creatorLiveGmv', 'creatorLiveAttributedGmv',
  'sellerLiveGmv', 'sellerLiveAttributedGmv',
  'videoGmv', 'videoAttributedGmv',
  'creatorVideoGmv', 'creatorVideoAttributedGmv',
  'sellerVideoGmv', 'productImpressions', 'uniqueProductImpressions', 'productClicks',
  'uniqueClicks', 'avgVisitors',
  'searchGmv', 'shopTabGmv', 'otherTrafficGmv', 'sellerProductCardGmv', 'affiliateProductCardGmv',
]);

/** 把可空数字相加：任一为 null 时返回另一个，全为 null 时返回 null。 */
function sumNullable(left, right) {
  const a = left === null || left === undefined ? null : Number(left);
  const b = right === null || right === undefined ? null : Number(right);
  if (a === null && b === null) return null;
  return (a || 0) + (b || 0);
}

/** 把 pg 的 date 返回（可能是 Date 或字符串）统一成 YYYY-MM-DD。 */
function toIsoDay(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/**
 * 店铺表现仓储：按天存进原始快照表，读时归一化。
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
   * 写入每天的店铺表现（存平台原始响应）。
   *
   * @param {object} options
   * @param {Array<object>} options.rows 每行至少有 region_group/shop_id/shop_cipher/event_date/raw_json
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
    for (const row of rows) {
      const request = { event_date: row.event_date, currency: 'LOCAL' };
      await this.pool.query(
        `INSERT INTO tiktok_raw_api_snapshots
         (region_group, endpoint_key, shop_id, shop_cipher, advertiser_id,
          event_date_from, event_date_to, request_fingerprint, request_json, response_json)
         VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9)`,
        [
          row.region_group,
          SNAPSHOT_ENDPOINT_KEY,
          String(row.shop_id),
          row.shop_cipher,
          null,
          row.event_date,
          fingerprintRequest(request),
          JSON.stringify(request),
          JSON.stringify(row.raw_json || {}),
        ],
      );
    }
    return rows.length;
  }

  /**
   * 读区间内每天的最新一条店铺表现（归一化后的字段）。
   *
   * @param {object} options
   * @returns {Promise<Array<object>>}
   */
  async listDaily({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    // ★ 「全部店铺」：shopId 为空时聚合该 regionGroup 下所有店铺；
    //   DISTINCT ON 需把 shop_id 一并纳入，否则多店同一天会被去重成一条。
    const result = await this.pool.query(
      `SELECT DISTINCT ON (event_date_from, shop_id)
              event_date_from AS "eventDate",
              shop_id AS "shopId",
              response_json AS "raw"
         FROM tiktok_raw_api_snapshots
        WHERE region_group = $1
          AND endpoint_key = $2
          AND ($3::text IS NULL OR shop_id = $3)
          AND event_date_from BETWEEN $4::date AND $5::date
        ORDER BY event_date_from DESC, shop_id ASC, synced_at DESC, id DESC`,
      [regionGroup, SNAPSHOT_ENDPOINT_KEY, shopId ? String(shopId) : null, startDate, endDate],
    );
    const days = [];
    for (const row of result.rows) {
      const day = toIsoDay(row.eventDate);
      const normalized = normalizeShopPerformanceDay(row.raw, day);
      if (normalized) days.push(normalized);
    }
    days.sort((a, b) => String(b.eventDate).localeCompare(String(a.eventDate)));
    return days;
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
    const rows = await this.listDaily({ regionGroup, shopId, startDate, endDate });
    const totals = {};
    for (const field of SUMMABLE_FIELDS) totals[field] = null;
    let currency = null;
    let latestDate = null;
    for (const row of rows) {
      for (const field of SUMMABLE_FIELDS) {
        totals[field] = sumNullable(totals[field], row[field]);
      }
      if (!currency && row.currency && row.currency !== 'UNKNOWN') currency = row.currency;
      if (!latestDate || row.eventDate > latestDate) latestDate = row.eventDate;
    }
    const creatorLive = totals.creatorLiveGmv;
    const creatorVideo = totals.creatorVideoGmv;
    const creatorAttributedLive = totals.creatorLiveAttributedGmv;
    const creatorAttributedVideo = totals.creatorVideoAttributedGmv;
    return {
      currency,
      dayCount: rows.length,
      latestDate,
      gmv: totals.gmv,
      ordersCount: totals.ordersCount,
      itemsSold: totals.itemsSold,
      customersCount: totals.customersCount,
      refunds: totals.refunds,
      shippingFees: totals.shippingFees,
      liveGmv: totals.liveGmv,
      liveAttributedGmv: totals.liveAttributedGmv,
      creatorLiveGmv: creatorLive,
      creatorLiveAttributedGmv: creatorAttributedLive,
      sellerLiveGmv: totals.sellerLiveGmv,
      sellerLiveAttributedGmv: totals.sellerLiveAttributedGmv,
      videoGmv: totals.videoGmv,
      videoAttributedGmv: totals.videoAttributedGmv,
      creatorVideoGmv: creatorVideo,
      creatorVideoAttributedGmv: creatorAttributedVideo,
      sellerVideoGmv: totals.sellerVideoGmv,
      productImpressions: totals.productImpressions,
      uniqueProductImpressions: totals.uniqueProductImpressions,
      productClicks: totals.productClicks,
      uniqueClicks: totals.uniqueClicks,
      avgVisitors: totals.avgVisitors,
      searchGmv: totals.searchGmv,
      shopTabGmv: totals.shopTabGmv,
      otherTrafficGmv: totals.otherTrafficGmv,
      sellerProductCardGmv: totals.sellerProductCardGmv,
      affiliateProductCardGmv: totals.affiliateProductCardGmv,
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
  SNAPSHOT_ENDPOINT_KEY,
  TikTokPerformanceRepository,
  TikTokPerformanceSyncRunner,
  eachDay,
  normalizeShopPerformanceDay,
  readMoney,
  shiftDate,
  toNumber,
};
