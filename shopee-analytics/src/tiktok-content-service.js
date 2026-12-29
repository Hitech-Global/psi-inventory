'use strict';

/**
 * TikTok 内容营销数据服务（短视频 / 直播 / 联盟营销）。
 * ============================================================================================
 * 与 Shopee「内容营销」页对齐，但只取 TikTok 三个官方链路**真实能拿到**的数据：
 *
 *   1) TikTok Shop Open API
 *      - GET /analytics/202609/shop/performance → 直播 / 视频 / 达人归因成交按天拆分
 *        （落库在 tiktok_raw_api_snapshots，endpoint_key = shopPerformance）
 *      - GET /affiliate_seller/202608/marketplace_creators/* → 达人表现（tiktok_creator_daily）
 *      - POST /affiliate_seller/202410/orders/search → 达人订单（tiktok_openapi_details）
 *   2) TikTok Accounts API（实时）
 *      - GET /business/video/list/ → 自有账号视频明细（按授权 scope 裁剪字段）
 *   3) TikTok Marketing API
 *      - /tt_video/list/ 等视频表现（落库在 tiktok_marketing_extras）
 *
 * ★ 口径纪律（与 Shopee 内容营销页一致）：
 *   - 每行都带 source 字段标明来自哪条 API；不同来源的数**不混加、不伪造**。
 *   - 平台没报的数保持 null（页面显示「—」），0 才是有值的 0。
 *   - 金额保留原币 + currency，由 exchange-rate-service 折算 *Cny，没配汇率就是 null。
 *   - TikTok Shop Open API 没有「列出直播场次」端点，直播页如实标注按天拆分口径。
 *   - 只读：本服务不调用任何写端点、不修改数据库。
 */

const { convertToCny, fxMeta } = require('./exchange-rate-service');

const SOURCE_PERFORMANCE = 'TikTok Shop Open API · 店铺表现';
const SOURCE_CREATOR = 'TikTok Shop Open API · 达人表现';
const SOURCE_AFFILIATE_ORDERS = 'TikTok Shop Open API · 达人订单';
const SOURCE_MARKETING = 'TikTok Marketing API · 视频表现';
const SOURCE_ACCOUNTS = 'TikTok Accounts API · 账号视频（实时）';

const MONEY_FIELDS = Object.freeze([
  'videoGmv', 'videoAttributedGmv', 'videoIndirectGmv', 'creatorVideoGmv', 'sellerVideoGmv',
  'liveGmv', 'liveAttributedGmv', 'liveIndirectGmv', 'creatorLiveGmv', 'sellerLiveGmv',
  'creatorGmv', 'creatorAttributedGmv', 'affiliateProductCardGmv',
  'gmv', 'gpm', 'videoGpm', 'liveGpm',
  'commission', 'spend', 'purchaseValue',
]);

// 店铺表现可汇总字段（与 tiktok-performance-service 的 SUMMABLE_FIELDS 对齐），
// 分成「金额」和「计数」两类：金额必须先按币种分别折算再相加，计数可直接相加。
const SUMMARY_MONEY_FIELDS = Object.freeze([
  'gmv', 'refunds', 'shippingFees',
  'liveGmv', 'liveAttributedGmv', 'creatorLiveGmv', 'creatorLiveAttributedGmv',
  'sellerLiveGmv', 'sellerLiveAttributedGmv',
  'videoGmv', 'videoAttributedGmv', 'creatorVideoGmv', 'creatorVideoAttributedGmv',
  'sellerVideoGmv', 'searchGmv', 'shopTabGmv', 'otherTrafficGmv',
  'sellerProductCardGmv', 'affiliateProductCardGmv',
]);
const SUMMARY_COUNT_FIELDS = Object.freeze([
  'ordersCount', 'itemsSold', 'customersCount', 'productImpressions', 'uniqueProductImpressions',
  'productClicks', 'uniqueClicks', 'avgVisitors',
]);

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function text(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

function pick(source = {}, keys = []) {
  for (const key of keys) {
    if (source[key] !== null && source[key] !== undefined && source[key] !== '') return source[key];
  }
  return null;
}

function dateOf(value) {
  const raw = text(value);
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && asNumber > 1_000_000_000) {
    return new Date(asNumber * 1000).toISOString().slice(0, 10);
  }
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString().slice(0, 10);
}

function moneyObject(source) {
  if (!source || typeof source !== 'object') return { amount: null, currency: null };
  return { amount: toNumber(source.amount), currency: text(source.currency) };
}

/** 给每一行金额字段补 *Cny；不覆盖已有 *Cny 字段。 */
function attachRowCny(rows, rateMap, missing, fields = MONEY_FIELDS) {
  for (const row of rows || []) {
    const currency = row.currency || null;
    for (const field of fields) {
      const key = `${field}Cny`;
      if (row[key] === undefined) row[key] = convertToCny(row[field], currency, rateMap, missing);
    }
  }
  return rows;
}

function attachSummaryCny(summary, rateMap, missing) {
  if (!summary || typeof summary !== 'object') return summary;
  const currency = summary.currency || null;
  for (const field of ['gmv', 'videoGmv', 'videoAttributedGmv', 'creatorVideoGmv', 'sellerVideoGmv',
    'liveGmv', 'liveAttributedGmv', 'sellerLiveGmv', 'creatorLiveGmv', 'creatorGmv', 'creatorAttributedGmv',
    'affiliateProductCardGmv']) {
    summary[`${field}Cny`] = convertToCny(summary[field], currency, rateMap, missing);
  }
  return summary;
}

function sumNullable(left, right) {
  const a = left === null || left === undefined ? null : Number(left);
  const b = right === null || right === undefined ? null : Number(right);
  if (a === null && b === null) return null;
  return (a || 0) + (b || 0);
}

/**
 * 把一组同币种的店铺表现日行汇总成 summary 形状（与 tiktok-performance-service.summarize 对齐）。
 * 不做任何币种加法 —— 上层负责按币种分组。
 */
function summarizeRows(rows) {
  const totals = {};
  for (const field of [...SUMMARY_MONEY_FIELDS, ...SUMMARY_COUNT_FIELDS]) totals[field] = null;
  let currency = null;
  let latestDate = null;
  for (const row of rows || []) {
    for (const field of [...SUMMARY_MONEY_FIELDS, ...SUMMARY_COUNT_FIELDS]) {
      totals[field] = sumNullable(totals[field], row[field]);
    }
    if (!currency && row.currency && row.currency !== 'UNKNOWN') currency = row.currency;
    if (row.eventDate && (!latestDate || row.eventDate > latestDate)) latestDate = row.eventDate;
  }
  const creatorLive = totals.creatorLiveGmv;
  const creatorVideo = totals.creatorVideoGmv;
  const creatorAttributedLive = totals.creatorLiveAttributedGmv;
  const creatorAttributedVideo = totals.creatorVideoAttributedGmv;
  return {
    currency,
    dayCount: (rows || []).length,
    latestDate,
    ...totals,
    creatorGmv: creatorLive === null && creatorVideo === null ? null : (creatorLive || 0) + (creatorVideo || 0),
    creatorAttributedGmv: creatorAttributedLive === null && creatorAttributedVideo === null
      ? null
      : (creatorAttributedLive || 0) + (creatorAttributedVideo || 0),
  };
}

/**
 * 跨币种汇总：每个币种分别换成人民币后再相加（绝不用一个汇率去套所有币种）。
 * 只有一种币种时返回 null，由调用方沿用单币种汇总；跨币种时返回
 * 以 CNY 计价的 summary（mixedCurrency=true，并附 byCurrency 明细）。
 */
function summarizeByCurrency(rows, rateMap, missing) {
  const codes = new Set();
  for (const row of rows || []) {
    codes.add(row.currency && row.currency !== 'UNKNOWN' ? row.currency : 'UNKNOWN');
  }
  if (codes.size <= 1) return null;

  const groups = new Map();
  for (const row of rows || []) {
    const code = row.currency && row.currency !== 'UNKNOWN' ? row.currency : 'UNKNOWN';
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(row);
  }

  const cnyTotals = {};
  const countTotals = {};
  for (const field of SUMMARY_MONEY_FIELDS) cnyTotals[field] = null;
  for (const field of SUMMARY_COUNT_FIELDS) countTotals[field] = null;
  const byCurrency = [];
  let latestDate = null;
  let cnyComplete = true;

  for (const [code, list] of groups) {
    const part = summarizeRows(list);
    if (part.latestDate && (!latestDate || part.latestDate > latestDate)) latestDate = part.latestDate;
    for (const field of SUMMARY_COUNT_FIELDS) {
      countTotals[field] = sumNullable(countTotals[field], part[field]);
    }
    const converted = { currency: code, dayCount: part.dayCount };
    for (const field of SUMMARY_MONEY_FIELDS) {
      const cny = convertToCny(part[field], code, rateMap, missing);
      if (part[field] !== null && cny === null) cnyComplete = false;
      converted[field] = cny;
      cnyTotals[field] = sumNullable(cnyTotals[field], cny);
    }
    byCurrency.push(converted);
  }

  const summary = {
    currency: 'CNY',
    mixedCurrency: true,
    cnyComplete,
    currencies: [...groups.keys()],
    dayCount: (rows || []).length,
    latestDate,
    ...countTotals,
  };
  for (const field of SUMMARY_MONEY_FIELDS) {
    summary[field] = cnyTotals[field];
    summary[`${field}Cny`] = cnyTotals[field];
  }
  summary.creatorGmv = sumNullable(cnyTotals.creatorLiveGmv, cnyTotals.creatorVideoGmv);
  summary.creatorAttributedGmv = sumNullable(cnyTotals.creatorLiveAttributedGmv, cnyTotals.creatorVideoAttributedGmv);
  summary.creatorGmvCny = summary.creatorGmv;
  summary.creatorAttributedGmvCny = summary.creatorAttributedGmv;
  summary.byCurrency = byCurrency;
  return summary;
}

class TikTokContentService {
  constructor({
    pool = null,
    performanceRepository = null,
    creatorRepository = null,
    marketingExtrasService = null,
    accountOAuthService = null,
    tiktokQueryRepository = null,
  }) {
    // 没有数据库连接时仍可工作（只返回空行），不因注入缺失把整个路由建不起来。
    this.pool = pool && typeof pool.query === 'function' ? pool : null;
    this.performanceRepository = performanceRepository;
    this.creatorRepository = creatorRepository;
    this.marketingExtrasService = marketingExtrasService;
    this.accountOAuthService = accountOAuthService;
    this.tiktokQueryRepository = tiktokQueryRepository;
  }

  /** 读取店铺清单（含国家与区域组），按权限裁剪。 */
  async listVisibleShops({ shopId = null, canSeeShop = () => true } = {}) {
    let shops = [];
    if (this.tiktokQueryRepository && typeof this.tiktokQueryRepository.listShops === 'function') {
      shops = await this.tiktokQueryRepository.listShops();
    } else if (this.pool) {
      const result = await this.pool.query(
        `SELECT region_group AS "regionGroup", shop_id AS "shopId", MAX(region) AS region
           FROM tiktok_shop_tokens GROUP BY region_group, shop_id ORDER BY region_group, shop_id`,
      );
      shops = result.rows.map(row => ({
        regionGroup: row.regionGroup,
        shopId: String(row.shopId),
        region: row.region || null,
        countryCode: row.region || null,
        countryName: row.region || null,
      }));
    }
    return shops
      .map(shop => ({ ...shop, shopId: String(shop.shopId) }))
      .filter(shop => canSeeShop(shop.shopId))
      .filter(shop => !shopId || shop.shopId === String(shopId));
  }

  /** 从店铺表现按天行归一化出视频/直播/达人各口径行。 */
  dailyRowsFromPerformance(rows, shopsById) {
    const videoDaily = [];
    const liveDaily = [];
    const liveSessions = [];
    const affiliateDaily = [];
    for (const row of rows || []) {
      const shop = shopsById.get(String(row.shopId));
      const shopLabel = shop ? (shop.displayName || shop.countryName || shop.shopId) : row.shopId;
      const common = {
        shopId: String(row.shopId || ''),
        shopName: shopLabel,
        countryCode: shop ? (shop.countryCode || shop.region || null) : null,
        eventDate: row.eventDate || null,
        currency: row.currency || null,
        source: SOURCE_PERFORMANCE,
      };
      videoDaily.push({
        ...common,
        videoGmv: toNumber(row.videoGmv),
        videoAttributedGmv: toNumber(row.videoAttributedGmv),
        creatorVideoGmv: toNumber(row.creatorVideoGmv),
        sellerVideoGmv: toNumber(row.sellerVideoGmv),
        productImpressions: toNumber(row.productImpressions),
        productClicks: toNumber(row.productClicks),
        ordersCount: toNumber(row.ordersCount),
      });
      liveDaily.push({
        ...common,
        liveGmv: toNumber(row.liveGmv),
        liveAttributedGmv: toNumber(row.liveAttributedGmv),
        liveIndirectGmv: toNumber(row.liveIndirectGmv),
        creatorLiveGmv: toNumber(row.creatorLiveGmv),
        sellerLiveGmv: toNumber(row.sellerLiveGmv),
        productClicks: toNumber(row.productClicks),
        ordersCount: toNumber(row.ordersCount),
      });
      // ★ 平台不提供逐场次列表；把店铺自播 / 达人直播拆成两行，注明是「按天口径」。
      if (toNumber(row.sellerLiveGmv) !== null || toNumber(row.creatorLiveGmv) !== null) {
        liveSessions.push({
          ...common,
          sessionType: '店铺自播',
          liveGmv: toNumber(row.sellerLiveGmv),
          liveAttributedGmv: toNumber(row.sellerLiveAttributedGmv),
          liveIndirectGmv: toNumber(row.sellerLiveIndirectGmv),
          ordersCount: null,
        });
        liveSessions.push({
          ...common,
          sessionType: '达人直播',
          liveGmv: toNumber(row.creatorLiveGmv),
          liveAttributedGmv: toNumber(row.creatorLiveAttributedGmv),
          liveIndirectGmv: toNumber(row.creatorLiveIndirectGmv),
          ordersCount: null,
        });
      }
      affiliateDaily.push({
        ...common,
        creatorGmv: row.creatorGmv ?? (toNumber(row.creatorLiveGmv) === null && toNumber(row.creatorVideoGmv) === null
          ? null : (toNumber(row.creatorLiveGmv) || 0) + (toNumber(row.creatorVideoGmv) || 0)),
        creatorAttributedGmv: row.creatorAttributedGmv ?? (toNumber(row.creatorLiveAttributedGmv) === null
          && toNumber(row.creatorVideoAttributedGmv) === null
          ? null : (toNumber(row.creatorLiveAttributedGmv) || 0) + (toNumber(row.creatorVideoAttributedGmv) || 0)),
        creatorLiveGmv: toNumber(row.creatorLiveGmv),
        creatorVideoGmv: toNumber(row.creatorVideoGmv),
        affiliateProductCardGmv: toNumber(row.affiliateProductCardGmv),
        productClicks: toNumber(row.productClicks),
        ordersCount: toNumber(row.ordersCount),
      });
    }
    return { videoDaily, liveDaily, liveSessions, affiliateDaily };
  }

  /** Marketing API 视频表现（已落库的扩展数据集）。 */
  async listMarketingVideos({ startDate, endDate, limit = 500 } = {}) {
    if (!this.pool) return [];
    const result = await this.pool.query(
      `SELECT advertiser_id AS "advertiserId", item_id AS "itemId", payload, synced_at AS "syncedAt"
         FROM tiktok_marketing_extras
        WHERE dataset = 'video_performance'
        ORDER BY synced_at DESC, item_id
        LIMIT $1`,
      [Math.min(limit, 1000)],
    );
    const rows = [];
    const seen = new Set();
    for (const item of result.rows) {
      const payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
      const dims = payload.dimensions || {};
      const metrics = payload.metrics || {};
      const eventDate = dateOf(pick(dims, ['stat_time_day', 'event_date', 'day']));
      if (startDate && eventDate && eventDate < startDate) continue;
      if (endDate && eventDate && eventDate > endDate) continue;
      const key = `${item.advertiserId}|${eventDate || 'day'}|${item.itemId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        videoId: pick(dims, ['video_id']) || item.itemId,
        title: pick(dims, ['video_title', 'title', 'ad_name', 'video_description']),
        advertiserId: item.advertiserId,
        eventDate,
        views: toNumber(pick(metrics, ['video_play_actions', 'views'])),
        watched2s: toNumber(metrics.video_watched_2s),
        watched6s: toNumber(metrics.video_watched_6s),
        likes: toNumber(metrics.likes),
        comments: toNumber(metrics.comments),
        shares: toNumber(metrics.shares),
        source: SOURCE_MARKETING,
      });
    }
    return rows;
  }

  /** Accounts API 实时拉取自有账号视频（仅超管；失败写 notice，不中断页面）。 */
  async listAccountVideosLive({ startDate, endDate, notices = [] } = {}) {
    if (!this.accountOAuthService || typeof this.accountOAuthService.status !== 'function') return [];
    let status;
    try {
      status = await this.accountOAuthService.status();
    } catch (error) {
      notices.push(`TikTok Accounts API 账号状态读取失败：${error.message || String(error)}`);
      return [];
    }
    const accounts = Array.isArray(status && status.accounts) ? status.accounts : [];
    if (!accounts.length) {
      notices.push('尚未授权 TikTok Accounts API 自有账号；在「平台接入」页授权后可实时拉取账号视频明细。');
      return [];
    }
    const rows = [];
    for (const account of accounts) {
      const openId = account.openId || account.open_id;
      if (!openId) continue;
      try {
        const data = await this.accountOAuthService.listBusinessVideos({ openId, maxCount: 20 });
        const list = Array.isArray(data) ? data
          : (Array.isArray(data && data.videos) ? data.videos
            : (Array.isArray(data && data.list) ? data.list : []));
        if (data && data.error && data.error.code) {
          notices.push(`账号 ${account.displayName || openId} 的视频列表返回 ${data.error.code}：${data.error.message || '未授权相应 scope'}`);
          continue;
        }
        for (const item of list) {
          const createDate = dateOf(pick(item, ['create_time', 'createTime', 'create_date']));
          if (startDate && createDate && createDate < startDate) continue;
          if (endDate && createDate && createDate > endDate) continue;
          rows.push({
            videoId: pick(item, ['item_id', 'video_id', 'id']),
            title: pick(item, ['caption', 'title', 'description', 'video_description']),
            coverUrl: pick(item, ['thumbnail_url', 'cover_image_url', 'cover_url']),
            shareUrl: pick(item, ['share_url', 'embed_url']),
            accountName: account.displayName || null,
            openId: String(openId),
            eventDate: createDate,
            views: toNumber(pick(item, ['video_views', 'view_count', 'views', 'play_count'])),
            likes: toNumber(pick(item, ['likes', 'like_count'])),
            comments: toNumber(pick(item, ['comments', 'comment_count'])),
            shares: toNumber(pick(item, ['shares', 'share_count'])),
            source: SOURCE_ACCOUNTS,
          });
        }
      } catch (error) {
        notices.push(`账号 ${account.displayName || openId} 视频实时拉取失败：${error.message || String(error)}（可检查 VPN / scope）`);
      }
    }
    return rows;
  }

  /** 达人表现（Shop Open API 同步落库）；「全部店铺」时逐店读取后合并，避免缺 shopId 报错。 */
  async listAffiliatePartners({ regionGroup, shopId, shopIds = [], startDate, endDate, limit = 500 } = {}) {
    if (!this.creatorRepository || typeof this.creatorRepository.listCreators !== 'function') return [];
    const targets = shopId ? [String(shopId)] : (shopIds || []).map(String).filter(Boolean);
    if (!targets.length) return [];
    const cap = Math.min(limit, 1000);
    const collected = [];
    for (const target of targets) {
      const part = await this.creatorRepository.listCreators({
        regionGroup, shopId: target, startDate, endDate, limit: cap,
      });
      // 仓储的 listCreators 不返回 shop_id（按单店查的），这里补回所属店铺用于展示。
      collected.push(...(part || []).map(row => ({ ...row, shopId: row.shopId || target })));
    }
    collected.sort((a, b) => (Number(b.gmv) || 0) - (Number(a.gmv) || 0));
    const rows = collected.slice(0, cap);
    return (rows || []).map(row => ({
      shopId: String(row.shopId || ''),
      eventDate: row.eventDate || null,
      creatorUserId: row.creatorUserId || null,
      username: row.username || null,
      nickname: row.nickname || null,
      avatarUrl: row.avatarUrl || null,
      followerCount: toNumber(row.followerCount),
      unitsSold: toNumber(row.unitsSold),
      gmv: toNumber(row.gmv),
      videoGmv: toNumber(row.videoGmv),
      liveGmv: toNumber(row.liveGmv),
      gpm: toNumber(row.gpm),
      videoGpm: toNumber(row.videoGpm),
      liveGpm: toNumber(row.liveGpm),
      currency: row.currency || null,
      source: SOURCE_CREATOR,
    }));
  }

  /** 达人内容 GMV 分布（来自达人详情的 CONTENT_PERFORMANCE，按内容类型汇总）。 */
  async listAffiliateContentDistribution({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!this.pool) return [];
    const result = await this.pool.query(
      `SELECT shop_id AS "shopId", event_date AS "eventDate", raw_json AS "raw"
         FROM tiktok_creator_daily
        WHERE region_group = $1
          AND ($2::text IS NULL OR shop_id = $2)
          AND ($3::date IS NULL OR event_date >= $3::date)
          AND ($4::date IS NULL OR event_date <= $4::date)
        ORDER BY event_date DESC, synced_at DESC
        LIMIT 500`,
      [regionGroup, shopId ? String(shopId) : null, startDate || null, endDate || null],
    );
    const rows = [];
    const seen = new Set();
    for (const item of result.rows) {
      const raw = item.raw && typeof item.raw === 'object' ? item.raw : {};
      const distributions = Array.isArray(raw.content_gmv_distribution) ? raw.content_gmv_distribution : [];
      for (const entry of distributions) {
        if (!entry || typeof entry !== 'object') continue;
        const key = `${item.shopId}|${item.eventDate}|${entry.content_type || JSON.stringify(entry)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const money = moneyObject(entry.gmv || entry);
        rows.push({
          shopId: String(item.shopId),
          eventDate: dateOf(item.eventDate),
          contentType: text(entry.content_type || entry.type),
          contentTitle: text(entry.title || entry.content_title),
          contentId: text(entry.content_id || entry.item_id),
          gmv: money.amount,
          currency: money.currency || null,
          source: SOURCE_CREATOR,
        });
      }
    }
    return rows;
  }

  /** 达人订单转化（Shop Open API /affiliate_seller/202410/orders/search）。 */
  async listAffiliateConversions({ regionGroup, shopId, limit = 500 } = {}) {
    if (!this.pool) return [];
    const result = await this.pool.query(
      `SELECT shop_id AS "shopId", event_date AS "eventDate", raw_json AS "raw", synced_at AS "syncedAt"
         FROM tiktok_openapi_details
        WHERE region_group = $1 AND dataset = 'affiliateOrders'
          AND ($2::text IS NULL OR shop_id = $2)
        ORDER BY synced_at DESC, event_date DESC NULLS LAST, record_key DESC
        LIMIT $3`,
      [regionGroup, shopId ? String(shopId) : null, Math.min(limit, 1000)],
    );
    return result.rows.map(item => {
      const raw = item.raw && typeof item.raw === 'object' ? item.raw : {};
      const commission = moneyObject(raw.estimated_paid_commission || raw.estimated_commission_base);
      const gmv = moneyObject(raw.gmv || raw.product_price || raw.estimated_commission_base);
      return {
        shopId: String(item.shopId),
        eventDate: dateOf(item.eventDate || raw.create_time),
        orderId: text(pick(raw, ['order_id', 'id'])),
        productId: text(raw.product_id),
        contentId: text(raw.content_id),
        contentType: text(raw.content_type),
        creatorUserId: text(raw.creator_user_id),
        creatorUsername: text(pick(raw, ['creator_username', 'creator_user_name', 'creator_nickname'])),
        gmv: gmv.amount,
        commission: commission.amount,
        currency: commission.currency || gmv.currency || null,
        orderStatus: text(pick(raw, ['order_status', 'status'])),
        settlementStatus: text(raw.settlement_status),
        source: SOURCE_AFFILIATE_ORDERS,
      };
    });
  }

  /**
   * 按页签分片组装内容营销数据。
   *
   * @param {object} options
   * @param {string} [options.section] video | live | affiliate | affiliate:<subtab>
   */
  async build({
    shopId = null,
    regionGroup = 'ROW',
    startDate = null,
    endDate = null,
    section = '',
    liveApi = false,
    canSeeShop = () => true,
    isSuperAdmin = false,
    rateMap = {},
  } = {}) {
    const group = String(regionGroup || 'ROW').trim().toUpperCase();
    const parts = String(section || '').trim().toLowerCase().split(':');
    const tab = ['video', 'live', 'affiliate'].includes(parts[0]) ? parts[0] : '';
    const affiliateSubtab = tab === 'affiliate'
      ? ['overview', 'partners', 'contents', 'conversions'].includes(parts[1]) ? parts[1] : 'overview'
      : '';
    const wants = {
      video: !tab || tab === 'video',
      live: !tab || tab === 'live',
      affiliateOverview: !tab || (tab === 'affiliate' && (!affiliateSubtab || affiliateSubtab === 'overview')),
      affiliatePartners: !tab || (tab === 'affiliate' && affiliateSubtab === 'partners'),
      affiliateContents: !tab || (tab === 'affiliate' && affiliateSubtab === 'contents'),
      affiliateConversions: !tab || (tab === 'affiliate' && affiliateSubtab === 'conversions'),
    };
    const notices = [];
    const missing = new Set();
    const shops = await this.listVisibleShops({ shopId, canSeeShop });
    const shopsById = new Map(shops.map(shop => [String(shop.shopId), shop]));
    const allowedShopIds = shops.map(shop => String(shop.shopId));

    // 店铺表现是三个页签 KPI 的共同来源；只在允许访问的店铺有数据时返回。
    // ★ 先按可见店铺过滤，再算汇总 —— 既避免跨店泄露，也保证 KPI 与明细范围一致。
    let daily = [];
    let summary = null;
    if (this.performanceRepository) {
      daily = await this.performanceRepository.listDaily({
        regionGroup: group, shopId: shopId || null, startDate, endDate,
      });
      if (shopId || !isSuperAdmin) {
        daily = daily.filter(row => allowedShopIds.includes(String(row.shopId)));
      }
      // 多币种（如 MYR + IDR + SGD）不能直接相加：先按币种分别折人民币再合计。
      summary = summarizeByCurrency(daily, rateMap, missing) || summarizeRows(daily);
    }

    const derived = this.dailyRowsFromPerformance(daily, shopsById);
    const includedFields = ['shops', 'summary', 'fx', 'notices', 'startDate', 'endDate', 'coverage'];
    const data = {
      shops,
      summary: attachSummaryCny(summary, rateMap, missing),
      totalShops: shops.length,
      startDate: startDate || null,
      endDate: endDate || null,
      coverage: {
        performanceDays: daily.length,
        latestDate: daily.reduce((max, row) => (row.eventDate && (!max || row.eventDate > max) ? row.eventDate : max), ''),
      },
      notices,
    };

    if (wants.video) {
      const marketingVideos = await this.listMarketingVideos({ startDate, endDate }).catch(error => {
        notices.push(`TikTok Marketing 视频表现读取失败：${error.message || String(error)}`);
        return [];
      });
      const accountVideos = liveApi && isSuperAdmin
        ? await this.listAccountVideosLive({ startDate, endDate, notices })
        : [];
      data.videos = [...accountVideos, ...marketingVideos];
      data.videoDaily = derived.videoDaily;
      includedFields.push('videos', 'videoDaily');
    }
    if (wants.live) {
      data.sessions = derived.liveSessions;
      data.shopLivestreamDaily = derived.liveDaily;
      includedFields.push('sessions', 'shopLivestreamDaily');
      notices.push('TikTok Shop Open API 不提供逐场直播列表；「直播场次」按店铺表现接口的「店铺自播 / 达人直播」按天成交拆分展示。');
    }
    if (wants.affiliateOverview) {
      data.affiliateDaily = derived.affiliateDaily;
      includedFields.push('affiliateDaily');
    }
    if (wants.affiliatePartners) {
      let partnersError = null;
      data.affiliatePartners = await this.listAffiliatePartners({
        regionGroup: group, shopId, shopIds: allowedShopIds, startDate, endDate,
      }).catch(error => {
        partnersError = error;
        return [];
      });
      if (partnersError) {
        notices.push(`达人表现读取失败：${partnersError.message || String(partnersError)}（需 Read Seller Affiliate Collaboration scope）`);
      } else if (!data.affiliatePartners.length) {
        notices.push('暂无达人明细：达人搜索/表现端点需要 TikTok 应用具备 Read Seller Affiliate Collaboration 权限（缺权限时平台返回 105005）；补授权并完成达人同步后即可出数。');
      }
      includedFields.push('affiliatePartners');
    }
    if (wants.affiliateContents) {
      const [marketingVideos, contentDistribution] = await Promise.all([
        this.listMarketingVideos({ startDate, endDate }).catch(() => []),
        this.listAffiliateContentDistribution({ regionGroup: group, shopId, startDate, endDate }).catch(() => []),
      ]);
      const liveVideos = liveApi && isSuperAdmin
        ? await this.listAccountVideosLive({ startDate, endDate, notices })
        : [];
      data.affiliateContents = [...liveVideos, ...marketingVideos, ...contentDistribution];
      includedFields.push('affiliateContents');
    }
    if (wants.affiliateConversions) {
      let conversionsError = null;
      data.affiliateConversions = await this.listAffiliateConversions({ regionGroup: group, shopId })
        .catch(error => {
          conversionsError = error;
          return [];
        });
      if (conversionsError) {
        notices.push(`达人订单读取失败：${conversionsError.message || String(conversionsError)}（需 Read Seller Affiliate Collaboration scope）`);
      } else if (!data.affiliateConversions.length) {
        notices.push('暂无达人订单明细：达人订单端点需要 TikTok 应用具备 Read Seller Affiliate Collaboration 权限（缺权限时平台返回 105005）；补授权并同步后可查看逐笔转化订单。');
      }
      includedFields.push('affiliateConversions');
    }

    const cnyFields = ['videos', 'videoDaily', 'sessions', 'shopLivestreamDaily',
      'affiliateDaily', 'affiliatePartners', 'affiliateContents', 'affiliateConversions'];
    for (const field of cnyFields) {
      if (Array.isArray(data[field])) attachRowCny(data[field], rateMap, missing);
    }
    data.fx = fxMeta(rateMap, missing);
    data.includedFields = includedFields;
    data.section = tab ? (affiliateSubtab ? `${tab}:${affiliateSubtab}` : tab) : 'all';
    return data;
  }
}

module.exports = {
  TikTokContentService,
  SOURCE_PERFORMANCE,
  SOURCE_CREATOR,
  SOURCE_AFFILIATE_ORDERS,
  SOURCE_MARKETING,
  SOURCE_ACCOUNTS,
};
