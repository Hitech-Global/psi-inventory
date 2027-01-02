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
 *   2) TikTok Accounts API
 *      - GET /business/video/list/ → 自有账号视频明细（按 token 已授权 scope 请求全部字段，
 *        分页拉取后归一化落库 tiktok_account_videos；页面直接读缓存，超管可点「实时拉取」刷新）
 *   3) TikTok Marketing API
 *      - 广告级整合报表 /report/integrated/get/（已落库 tiktok_marketing_report_rows，
 *        dataset=integrated_ad_daily）的 6 项视频指标 + 曝光/点击/花费等，按 ad_id 关联广告素材名
 *
 * ★ 口径纪律（与 Shopee 内容营销页一致）：
 *   - 每行都带 source 字段标明来自哪条 API；不同来源的数**不混加、不伪造**。
 *   - 平台没报的数保持 null（页面显示「—」），0 才是有值的 0。
 *   - 金额保留原币 + currency，由 exchange-rate-service 折算 *Cny，没配汇率就是 null。
 *   - TikTok Shop Open API 没有「列出直播场次」端点，直播页如实标注按天拆分口径。
 *   - 只读：本服务不调用任何写端点、不修改数据库。
 */

const { convertToCny, fxMeta } = require('./exchange-rate-service');
const { describeAccountScopes } = require('./tiktok-account-catalog');

const SOURCE_PERFORMANCE = 'TikTok Shop Open API · 店铺表现';
const SOURCE_CREATOR = 'TikTok Shop Open API · 达人表现';
const SOURCE_AFFILIATE_ORDERS = 'TikTok Shop Open API · 达人订单';
const SOURCE_MARKETING = 'TikTok Marketing API · 视频表现';
const SOURCE_ACCOUNTS = 'TikTok Accounts API · 账号视频';

const MONEY_FIELDS = Object.freeze([
  'videoGmv', 'videoAttributedGmv', 'videoIndirectGmv',
  'creatorVideoGmv', 'creatorVideoAttributedGmv', 'creatorVideoIndirectGmv',
  'sellerVideoGmv', 'sellerVideoAttributedGmv',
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
  'videoGmv', 'videoAttributedGmv', 'videoIndirectGmv',
  'creatorVideoGmv', 'creatorVideoAttributedGmv', 'creatorVideoIndirectGmv',
  'sellerVideoGmv', 'sellerVideoAttributedGmv',
  'searchGmv', 'shopTabGmv', 'otherTrafficGmv',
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

function boolOf(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value;
  const raw = String(value).trim().toLowerCase();
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return null;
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
  for (const field of ['gmv', 'videoGmv', 'videoAttributedGmv', 'videoIndirectGmv',
    'creatorVideoGmv', 'creatorVideoAttributedGmv', 'creatorVideoIndirectGmv',
    'sellerVideoGmv', 'sellerVideoAttributedGmv',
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
    videoCoverService = null,
  }) {
    // 没有数据库连接时仍可工作（只返回空行），不因注入缺失把整个路由建不起来。
    this.pool = pool && typeof pool.query === 'function' ? pool : null;
    this.performanceRepository = performanceRepository;
    this.creatorRepository = creatorRepository;
    this.marketingExtrasService = marketingExtrasService;
    this.accountOAuthService = accountOAuthService;
    this.tiktokQueryRepository = tiktokQueryRepository;
    this.videoCoverService = videoCoverService;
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
        videoIndirectGmv: toNumber(row.videoIndirectGmv),
        creatorVideoGmv: toNumber(row.creatorVideoGmv),
        creatorVideoAttributedGmv: toNumber(row.creatorVideoAttributedGmv),
        creatorVideoIndirectGmv: toNumber(row.creatorVideoIndirectGmv),
        sellerVideoGmv: toNumber(row.sellerVideoGmv),
        sellerVideoAttributedGmv: toNumber(row.sellerVideoAttributedGmv),
        productImpressions: toNumber(row.productImpressions),
        uniqueProductImpressions: toNumber(row.uniqueProductImpressions),
        productClicks: toNumber(row.productClicks),
        uniqueClicks: toNumber(row.uniqueClicks),
        avgVisitors: toNumber(row.avgVisitors),
        avgPageViews: toNumber(row.avgPageViews),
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

  /**
   * Marketing API 视频表现：来自广告级整合报表（integrated_ad_daily）里的 6 项视频指标 +
   * 曝光/点击/花费/关注等，按 ad_id 关联 ads 元数据取广告名与关联作品 id。
   * 只返回有视频播放/互动（2s/6s/点赞/评论/分享任一 > 0）的行，避免把整屏全 0 的日期灌进表。
   */
  async listMarketingVideos({ startDate, endDate, limit = 1500 } = {}) {
    if (!this.pool) return [];
    const result = await this.pool.query(
      `SELECT r.advertiser_id AS "advertiserId", r.event_date AS "eventDate",
              r.dimensions, r.metrics,
              COALESCE(a.payload, '{}'::jsonb) AS "adMeta",
              cur.currency AS "advertiserCurrency"
         FROM tiktok_marketing_report_rows r
         LEFT JOIN tiktok_marketing_extras a
                ON a.advertiser_id = r.advertiser_id AND a.dataset = 'ads'
               AND a.item_id = (r.dimensions ->> 'ad_id')
         LEFT JOIN tiktok_ads_advertisers cur
                ON cur.advertiser_id = r.advertiser_id
        WHERE r.dataset = 'integrated_ad_daily'
          AND r.dimensions ? 'ad_id'
        ORDER BY r.event_date DESC, r.advertiser_id, r.dimension_key
        LIMIT $1`,
      [Math.min(limit, 3000)],
    );
    const rows = [];
    const seen = new Set();
    for (const item of result.rows || []) {
      const dims = item.dimensions && typeof item.dimensions === 'object' ? item.dimensions : {};
      const metrics = item.metrics && typeof item.metrics === 'object' ? item.metrics : {};
      const eventDate = dateOf(item.eventDate) || dateOf(pick(dims, ['stat_time_day', 'event_date']));
      if (startDate && eventDate && eventDate < startDate) continue;
      if (endDate && eventDate && eventDate > endDate) continue;
      const adId = text(pick(dims, ['ad_id'])) || text(item.dimensionKey) || null;
      const meta = item.adMeta && typeof item.adMeta === 'object' ? item.adMeta : {};
      const key = `${item.advertiserId}|${eventDate || 'day'}|${adId || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const views = toNumber(pick(metrics, ['video_play_actions', 'views']));
      const watched2s = toNumber(pick(metrics, ['video_watched_2s']));
      const watched6s = toNumber(pick(metrics, ['video_watched_6s']));
      const likes = toNumber(pick(metrics, ['likes']));
      const comments = toNumber(pick(metrics, ['comments']));
      const shares = toNumber(pick(metrics, ['shares']));
      if (![views, watched2s, watched6s, likes, comments, shares].some(v => Number(v) > 0)) continue;

      const metaText = keys => text(pick(meta, keys)) || null;
      const adName = metaText(['ad_name']);
      const adTextValue = metaText(['ad_text']);
      rows.push({
        videoId: text(pick(meta, ['tiktok_item_id', 'video_id'])) || adId,
        adId,
        title: adName || adTextValue || (adId ? `广告 ${adId}` : null),
        advertiserId: item.advertiserId,
        currency: text(item.advertiserCurrency) || null,
        eventDate,
        views,
        watched2s,
        watched6s,
        likes,
        comments,
        shares,
        follows: toNumber(pick(metrics, ['follows'])),
        profileVisits: toNumber(pick(metrics, ['profile_visits', 'profileVisits'])),
        liveViews: toNumber(pick(metrics, ['live_views', 'liveViews'])),
        impressions: toNumber(pick(metrics, ['impressions'])),
        clicks: toNumber(pick(metrics, ['clicks'])),
        ctr: toNumber(pick(metrics, ['ctr'])),
        reach: toNumber(pick(metrics, ['reach'])),
        spend: toNumber(pick(metrics, ['spend'])),
        // ── 广告 / 作品元数据（来自 tiktok_marketing_extras.dataset='ads'）：报告「明细」弹窗逐项展示 ──
        adName,
        adText: adTextValue,
        itemId: metaText(['tiktok_item_id']),
        campaignId: metaText(['campaign_id']),
        campaignName: metaText(['campaign_name']),
        adgroupId: metaText(['adgroup_id']),
        adgroupName: metaText(['adgroup_name']),
        adStatus: metaText(['secondary_status', 'operation_status']),
        operationStatus: metaText(['operation_status']),
        adFormat: metaText(['ad_format', 'creative_type']),
        adCreateTime: metaText(['create_time']),
        landingPageUrl: metaText(['landing_page_url']),
        playableUrl: metaText(['playable_url']),
        // 部分广告元数据可能带封面字段（实测 /ad/get/ 多数视频广告不返回），有就先用。
        coverUrl: metaText(['video_cover_url', 'cover_url', 'poster_url', 'thumbnail_url']),
        source: SOURCE_MARKETING,
      });
    }
    return rows;
  }

  /** 归一化一条 Accounts API 作品记录（按已授权字段：基础 / 视频指标 / 深度洞察）。 */
  normalizeAccountVideo(item, { account = {}, openId = '' } = {}) {
    const createDate = dateOf(pick(item, ['create_time', 'createTime', 'create_date']));
    return {
      videoId: text(pick(item, ['item_id', 'video_id', 'id'])),
      title: text(pick(item, ['caption', 'title', 'description', 'video_description'])),
      coverUrl: text(pick(item, ['thumbnail_url', 'cover_image_url', 'cover_url'])),
      shareUrl: text(pick(item, ['share_url'])),
      embedUrl: text(pick(item, ['embed_url'])),
      durationSeconds: toNumber(pick(item, ['video_duration', 'duration'])),
      mediaType: text(pick(item, ['media_type'])),
      isAd: boolOf(pick(item, ['is_ad'])),
      isAiGenerated: boolOf(pick(item, ['is_ai_generated'])),
      accountName: account.displayName || null,
      openId: String(openId || ''),
      eventDate: createDate,
      views: toNumber(pick(item, ['video_views', 'view_count', 'views', 'play_count'])),
      likes: toNumber(pick(item, ['likes', 'like_count'])),
      comments: toNumber(pick(item, ['comments', 'comment_count'])),
      shares: toNumber(pick(item, ['shares', 'share_count'])),
      reach: toNumber(pick(item, ['reach'])),
      profileViews: toNumber(pick(item, ['profile_views', 'profileViews'])),
      totalTimeWatched: toNumber(pick(item, ['total_time_watched', 'totalTimeWatched'])),
      averageTimeWatched: toNumber(pick(item, ['average_time_watched', 'averageTimeWatched'])),
      fullWatchedRate: toNumber(pick(item, ['full_video_watched_rate', 'fullVideoWatchedRate'])),
      engagementLikes: toNumber(pick(item, ['engagement_likes', 'engagementLikes'])),
      favorites: toNumber(pick(item, ['favorites'])),
      newFollowers: toNumber(pick(item, ['new_followers', 'newFollowers'])),
      audienceCountries: pick(item, ['audience_countries']),
      audienceCities: pick(item, ['audience_cities']),
      impressionSources: pick(item, ['impression_sources']),
      source: SOURCE_ACCOUNTS,
      fetchedLive: true,
    };
  }

  /** Returns cached account videos persisted by previous live pulls. */
  async listAccountVideos({ startDate, endDate, limit = 500 } = {}) {
    if (!this.pool) return [];
    const result = await this.pool.query(
      `SELECT open_id AS "openId", item_id AS "itemId", payload, synced_at AS "syncedAt"
         FROM tiktok_account_videos
        ORDER BY synced_at DESC, item_id
        LIMIT $1`,
      [Math.min(limit, 1000)],
    );
    const rows = [];
    for (const item of result.rows || []) {
      const payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
      const eventDate = dateOf(payload.eventDate);
      if (startDate && eventDate && eventDate < startDate) continue;
      if (endDate && eventDate && eventDate > endDate) continue;
      const stored = {
        ...payload,
        videoId: text(payload.videoId) || text(item.itemId),
        openId: text(payload.openId) || text(item.openId),
        eventDate,
        source: SOURCE_ACCOUNTS,
        fetchedLive: false,
        syncedAt: item.syncedAt || null,
      };
      stored.source = SOURCE_ACCOUNTS;
      rows.push(stored);
    }
    return rows;
  }

  /** 幂等保存实时拉取到的账号作品（payload 为归一化行）。 */
  async persistAccountVideos(rows = []) {
    if (!this.pool || typeof this.pool.query !== 'function') return;
    for (const row of rows) {
      if (!row || !row.videoId || !row.openId) continue;
      await this.pool.query(
        `INSERT INTO tiktok_account_videos (open_id, item_id, payload, synced_at)
         VALUES ($1, $2, $3::jsonb, now())
         ON CONFLICT (open_id, item_id)
         DO UPDATE SET payload = EXCLUDED.payload, synced_at = now()`,
        [row.openId, row.videoId, JSON.stringify(row)],
      );
    }
  }

  /**
   * Accounts API 实时拉取自有账号作品（仅超管触发；失败写 notice，不中断页面）。
   * 按 token 已授权 scope 请求字段（video.list + video.insights），逐页拉取（最多 5 页 × 20 条），
   * 拉取成功后幂等写入 tiktok_account_videos 缓存。
   */
  async listAccountVideosLive({ startDate, endDate, notices = [], maxPages = 5 } = {}) {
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
    const synced = [];
    for (const account of accounts) {
      const openId = account.openId || account.open_id;
      if (!openId) continue;
      const desc = describeAccountScopes(account.scopes || []);
      const fields = Array.isArray(desc.grantedVideoFields) && desc.grantedVideoFields.length
        ? desc.grantedVideoFields
        : undefined;
      if (!desc.grantedScopes.includes('video.insights') && !notices.some(line => line.includes('video.insights'))) {
        notices.push('账号只授权了 video.list：触达、平均观看时长、完播率、收藏、主页访问等深度指标需补 video.insights scope 后才会显示（当前列显示「—」）。');
      }
      let activeFields = fields;
      let fieldFallbackTried = false;
      try {
        let cursor = undefined;
        let pages = 0;
        let totalForAccount = 0;
        while (pages < maxPages) {
          let data;
          try {
            data = await this.accountOAuthService.listBusinessVideos({
              openId, fields: activeFields, maxCount: 20, cursor,
            });
          } catch (error) {
            // 平台若拒绝某个扩展字段，回退到核心字段重试一次，避免整账号拉取失败。
            const message = String(error && error.message ? error.message : error);
            if (!fieldFallbackTried && Array.isArray(activeFields) && activeFields.length > 7
              && /field|param|invalid|unexpected|not support/i.test(message)) {
              fieldFallbackTried = true;
              activeFields = ['item_id', 'create_time', 'caption', 'thumbnail_url', 'share_url',
                'embed_url', 'video_duration', 'video_views', 'likes', 'comments', 'shares'];
              if (!notices.some(line => line.includes('回退核心字段'))) {
                notices.push(`账号 ${account.displayName || openId} 的部分扩展字段平台未接受（${message.slice(0, 120)}），已回退核心字段拉取。`);
              }
              continue;
            }
            throw error;
          }
          const list = Array.isArray(data) ? data
            : (Array.isArray(data && data.videos) ? data.videos
              : (Array.isArray(data && data.list) ? data.list : []));
          if (data && data.error && data.error.code) {
            notices.push(`账号 ${account.displayName || openId} 的视频列表返回 ${data.error.code}：${data.error.message || '未授权相应 scope'}`);
            break;
          }
          pages += 1;
          for (const item of list) {
            const row = this.normalizeAccountVideo(item, { account, openId });
            if (!row.videoId) continue;
            if (startDate && row.eventDate && row.eventDate < startDate) continue;
            if (endDate && row.eventDate && row.eventDate > endDate) continue;
            rows.push(row);
            synced.push(row);
            totalForAccount += 1;
          }
          const hasMore = data && (data.has_more === true || data.has_more === 'true' || data.has_more === 1);
          const nextCursor = data && (data.cursor !== undefined && data.cursor !== null ? data.cursor : null);
          if (!hasMore || !nextCursor || !list.length || String(nextCursor) === String(cursor)) break;
          cursor = nextCursor;
        }
        if (totalForAccount > 0) {
          try {
            await this.persistAccountVideos(synced.filter(row => String(row.openId) === String(openId)));
          } catch (error) {
            notices.push(`账号作品写入缓存失败：${error.message || String(error)}`);
          }
        }
      } catch (error) {
        notices.push(`账号 ${account.displayName || openId} 视频实时拉取失败：${error.message || String(error)}（可检查 VPN / scope）`);
      }
    }
    return rows;
  }

  /**
   * 给缺封面的视频行补封面（只读 tiktok_video_covers 缓存，不打外部网络）。
   * Marketing API 广告元数据不返回视频封面，封面要靠「刷新封面」解析后落缓存，或账号视频缓存回填。
   */
  async attachMissingCovers(videos, notices = []) {
    const rows = Array.isArray(videos) ? videos : [];
    const missingIds = [...new Set(rows
      .filter(row => row && !row.coverUrl && /^\d{8,24}$/.test(String(row.videoId || '')))
      .map(row => String(row.videoId)))];
    if (!missingIds.length) return;
    let covers = new Map();
    if (this.videoCoverService && typeof this.videoCoverService.getCached === 'function') {
      covers = await this.videoCoverService.getCached(missingIds).catch(() => new Map());
    } else if (this.pool) {
      try {
        const result = await this.pool.query(
          `SELECT item_id AS "itemId", cover_url AS "coverUrl"
             FROM tiktok_video_covers
            WHERE item_id = ANY($1::text[]) AND cover_url IS NOT NULL`,
          [missingIds],
        );
        covers = new Map((result.rows || []).map(row => [String(row.itemId), row.coverUrl]));
      } catch (error) { /* 表未建或查询失败：保持无封面 */ }
    }
    let stillMissing = 0;
    for (const row of rows) {
      if (!row || row.coverUrl) continue;
      const url = covers.get(String(row.videoId || ''));
      if (url) row.coverUrl = url;
      else if (/^\d{8,24}$/.test(String(row.videoId || ''))) stillMissing += 1;
    }
    if (stillMissing > 0) {
      notices.push(`有 ${stillMissing} 条视频暂无封面：TikTok Marketing API 广告元数据不返回封面图；服务器可连通 TikTok 时点短视频页「刷新封面」解析并缓存，或在「平台接入」点「实时拉取账号视频」用自有账号作品封面回填。`);
    }
  }

  /**
   * 解析指定作品 ID 的封面（短视频页「刷新封面」/ 自动补封面调用）。
   * 只解析当前还没有封面的 ID；服务器访问不了 TikTok 时如实返回失败原因。
   */
  async refreshVideoCovers(ids = [], { force = false } = {}) {
    const clean = [...new Set((Array.isArray(ids) ? ids : [])
      .map(item => String(item == null ? '' : item).trim())
      .filter(id => /^\d{8,24}$/.test(id)))].slice(0, 24);
    if (!clean.length) return { covers: {}, failed: {}, notice: '没有需要解析封面的视频 ID' };
    if (!this.videoCoverService || typeof this.videoCoverService.resolve !== 'function') {
      return { covers: {}, failed: {}, notice: '封面解析服务未启用（缺少 tiktok_video_covers 缓存或网络环境受限）' };
    }
    const result = await this.videoCoverService.resolve(clean, { force }).catch(error => ({
      covers: {}, errors: Object.fromEntries(clean.map(id => [id, error.message || String(error)])),
    }));
    const covers = result.covers || {};
    const failed = result.errors || {};
    const okCount = Object.keys(covers).length;
    const failedCount = Object.keys(failed).length;
    let notice = null;
    if (okCount) notice = `已解析 ${okCount} 条视频封面`;
    if (failedCount) {
      const first = String(Object.values(failed)[0] || '未知原因').slice(0, 80);
      notice = `${notice ? `${notice}；` : ''}${failedCount} 条封面解析失败：${first}（服务器当前访问不了 TikTok，需开 VPN 后重试）`;
    }
    return { covers, failed, notice };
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
   * 读取 Marketing 报表「每日自动同步」的新鲜度（只读，不写库、不伪造数据）。
   * 只依据真实落库时间与同步状态表；无法查询时如实返回 available:false。
   */
  async readSyncFreshness(now = new Date()) {
    const scheduleText = '每日 2 次自动同步（北京时间 10:30 / 18:30）';
    if (!this.pool) return null;
    try {
      const [rowsRes, statusRes] = await Promise.all([
        this.pool.query(`
          SELECT MAX(event_date)::text AS "latestDate",
                 to_char(MAX(synced_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "latestSyncedAt"
            FROM tiktok_marketing_report_rows
           WHERE dataset = 'integrated_ad_daily'`),
        this.pool.query(`
          SELECT advertiser_id AS "advertiserId", dataset, ok, row_count AS "rowCount",
                 code, left(message, 200) AS message,
                 to_char(synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "syncedAt"
            FROM tiktok_marketing_sync_status
           ORDER BY synced_at DESC LIMIT 24`),
      ]);
      const first = rowsRes.rows && rowsRes.rows[0] ? rowsRes.rows[0] : {};
      const latestSyncedAt = first.latestSyncedAt || null;
      const parsed = latestSyncedAt ? Date.parse(latestSyncedAt) : NaN;
      const staleHours = Number.isFinite(parsed)
        ? Math.round(Math.max(0, (now.getTime() - parsed) / 3_600_000) * 10) / 10
        : null;
      const lastErrors = (statusRes.rows || [])
        .filter(row => row.ok === false)
        .slice(0, 3)
        .map(row => ({
          advertiserId: row.advertiserId,
          dataset: row.dataset,
          code: row.code || null,
          message: row.message || null,
          syncedAt: row.syncedAt || null,
        }));
      return {
        available: true,
        latestDate: first.latestDate || null,
        latestSyncedAt,
        staleHours,
        stale: staleHours != null && staleHours > 24,
        lastErrors,
        scheduleText,
      };
    } catch (error) {
      return { available: false, error: error.message || String(error), scheduleText };
    }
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
    const includedFields = ['shops', 'summary', 'fx', 'notices', 'startDate', 'endDate', 'coverage', 'syncStatus'];
    const syncStatus = await this.readSyncFreshness();
    const data = {
      shops,
      summary: attachSummaryCny(summary, rateMap, missing),
      totalShops: shops.length,
      startDate: startDate || null,
      endDate: endDate || null,
      syncStatus,
      coverage: {
        performanceDays: daily.length,
        latestDate: daily.reduce((max, row) => (row.eventDate && (!max || row.eventDate > max) ? row.eventDate : max), ''),
      },
      notices,
    };

    if (wants.video) {
      if (syncStatus && syncStatus.stale) {
        const synced = syncStatus.latestSyncedAt
          ? syncStatus.latestSyncedAt.replace('T', ' ').replace('Z', '')
          : '未知时间';
        const reason = syncStatus.lastErrors.length
          ? `最近一次落库报错：${syncStatus.lastErrors[0].message || syncStatus.lastErrors[0].code || 'API 请求失败'}。`
          : '最近一次同步未写入新报表（常见原因：无法连接 business-api.tiktok.com / fetch failed）。';
        notices.push(`视频明细的 TikTok Marketing 报表最近一次落库为 ${synced} UTC（数据日期 ${syncStatus.latestDate || '无'}），已超过 24 小时未更新；${reason}系统 ${syncStatus.scheduleText}，请确认服务器能访问 TikTok Marketing API（必要时开启 VPN），随后点「获取数据」或等待下一轮自动同步。`);
      }
      const marketingVideos = await this.listMarketingVideos({ startDate, endDate }).catch(error => {
        notices.push(`TikTok Marketing 视频表现读取失败：${error.message || String(error)}`);
        return [];
      });
      let accountVideos = await this.listAccountVideos({ startDate, endDate }).catch(error => {
        notices.push(`TikTok Accounts 账号作品缓存读取失败：${error.message || String(error)}`);
        return [];
      });
      if (liveApi && isSuperAdmin) {
        const liveRows = await this.listAccountVideosLive({ startDate, endDate, notices });
        if (liveRows.length) {
          const liveDates = new Set(liveRows.map(row => `${row.openId}|${row.videoId}`));
          const untouched = accountVideos.filter(row => !liveDates.has(`${row.openId}|${row.videoId}`));
          accountVideos = [...liveRows, ...untouched];
        }
      }
      // 同一作品 ID 的账号视频缓存可给 Marketing 广告行补封面 / 原视频链接 / 时长（只补空值，不覆盖已有值）。
      const accountByVideoId = new Map();
      for (const row of accountVideos) {
        const id = text(row && row.videoId);
        if (id && !accountByVideoId.has(id)) accountByVideoId.set(id, row);
      }
      for (const row of marketingVideos) {
        const match = accountByVideoId.get(text(row && row.videoId));
        if (!match) continue;
        if (!row.coverUrl && match.coverUrl) row.coverUrl = match.coverUrl;
        if (!row.shareUrl && match.shareUrl) row.shareUrl = match.shareUrl;
        if (row.durationSeconds == null && match.durationSeconds != null) row.durationSeconds = match.durationSeconds;
      }
      data.videos = [...accountVideos, ...marketingVideos];
      await this.attachMissingCovers(data.videos, notices);
      data.videoDaily = derived.videoDaily;
      includedFields.push('videos', 'videoDaily');
      if (!marketingVideos.length) {
        notices.push('TikTok Marketing 视频表现暂无数据：广告级整合报表里当前日期区间没有视频播放/互动大于 0 的广告行（需账户有投放中的视频广告）。');
      }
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
