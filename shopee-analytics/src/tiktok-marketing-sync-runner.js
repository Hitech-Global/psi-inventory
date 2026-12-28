'use strict';

/**
 * TikTok 广告数据同步。
 * ============================================================================================
 * 拉两张报表，分别落成两种口径：
 *
 *   GMV Max 报表 → platform_attributed（平台归因）
 *     cost 与 gross_revenue 出自同一张报表，两者相除就是平台面板上的 ROI。
 *     ★ 但 gross_revenue **含自然流量** —— 所以它不能当纯付费分母用。
 *
 *   整合报表 → paid_only（纯付费）
 *     spend / impressions / clicks 是真正的付费侧数据，
 *     可以与 Shopee 的付费侧指标横向比较。
 *
 * ★ 两张报表落到 tiktok_shop_daily 的不同行
 *   同一张表，主键含 attribution_basis 与 source ——
 *   所以同一天的"平台归因"与"纯付费"天然是两行，不会互相覆盖，
 *   也不会被误当成同一个数相加。
 *
 * ★ 分窗拉取
 *   两张报表的跨度上限都是 30 天。要更长的区间就得按窗口分段，
 *   每段各自翻页 —— 这是 API 的硬限制，不是我们的选择。
 *
 * ★ 单个广告主失败不中断整批
 *   一个广告主撤了授权、或者它的店铺没投过广告，都不该让其他广告主的数据也拉不到。
 */

const { resolveMarketingEndpoint } = require('./tiktok-catalog');
const { mapGmvMaxRow, mapIntegratedRow, pickNumber } = require('./platforms/tiktok-adapter');
const { TikTokMarketingClient } = require('./tiktok-marketing-client');
const { isExpired } = require('./tiktok-marketing-token-repository');

/** 报表跨度上限：30 天。API 的硬限制。 */
const MAX_WINDOW_DAYS = 30;

/** 一次拉一页的条数上限。 */
const PAGE_SIZE = 1000;

/**
 * GMV Max 报表要的指标。
 *
 * ★ 官方对 GMV Max 报表只接受 cost / gross_revenue / orders 这组基础指标；
 *   请求 product_impressions / product_clicks 会被拒：
 *   `40002 Invalid metric(s): '[product_impressions product_clicks]'`。
 *   所以这里不再请求它们，展示字段留 null —— 不编造。
 */
const GMV_MAX_METRICS = Object.freeze([
  'cost',
  'gross_revenue',
  'orders',
]);

/**
 * GMV Max 报表的主维度。
 *
 * ★ 官方要求除 stat_time_day 外必须带 1-3 个主维度：
 *   只传 stat_time_day 会报 `40002 GMV Max Report must have 1-3 main dimensions`。
 *   这里取 campaign_id（最细粒度），落库前按天汇总（mergeFactRows），
 *   否则同一天多个计划的数会在同一个主键上互相覆盖。
 */
const GMV_MAX_DIMENSIONS = Object.freeze(['stat_time_day', 'campaign_id']);

/**
 * 整合报表要的指标（纯付费口径的全部可用字段）。
 *
 * ★ 21 个指标都经真实 token 实测可同时请求（AUCTION_ADVERTISER 与
 *   AUCTION_CAMPAIGN 两个层级都支持）：
 *   12 个效果指标 + 9 个互动指标。
 *   写进 tiktok_shop_daily 的仍只有 spend/impressions/clicks/conversion 这几列，
 *   其余指标落到 tiktok_ads_daily / tiktok_ads_campaign_daily 供诊断页全量展示。
 */
const INTEGRATED_METRICS = Object.freeze([
  'spend',
  'impressions',
  'clicks',
  'ctr',
  'cpc',
  'cpm',
  'reach',
  'frequency',
  'conversion',
  'cost_per_conversion',
  'conversion_rate',
  'total_purchase_value',
  'video_play_actions',
  'video_watched_2s',
  'video_watched_6s',
  'likes',
  'comments',
  'shares',
  'follows',
  'profile_visits',
  'live_views',
]);

/**
 * 整合报表的计划级维度（AUCTION_CAMPAIGN）。
 * 真实 token 实测：data_level=AUCTION_CAMPAIGN + stat_time_day + campaign_id
 * 能返回计划 × 日 的 21 个指标。
 */
const INTEGRATED_CAMPAIGN_DIMENSIONS = Object.freeze(['stat_time_day', 'campaign_id']);

/**
 * 算出一个日期区间需要分成几个窗口。
 *
 * @param {object} options
 * @returns {Array<{startDate: string, endDate: string}>}
 */
function splitIntoWindows({ startDate, endDate, maxDays = MAX_WINDOW_DAYS }) {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('invalid date range');
  }
  if (start > end) throw new Error('startDate must be <= endDate');

  const windows = [];
  let cursor = new Date(start);
  while (cursor <= end) {
    const windowEnd = new Date(cursor);
    windowEnd.setUTCDate(windowEnd.getUTCDate() + maxDays - 1);
    const bounded = windowEnd > end ? new Date(end) : windowEnd;
    windows.push({
      startDate: cursor.toISOString().slice(0, 10),
      endDate: bounded.toISOString().slice(0, 10),
    });
    cursor = new Date(bounded);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return windows;
}

/**
 * 从报表响应里取出数据行。
 *
 * TikTok 的报表响应形状不完全一致：list / rows / data.list 都可能。
 * 这里把几种都认一遍 —— 认错了会静默地拉不到数据。
 *
 * @param {object} data 响应的 data 字段
 * @returns {Array<object>}
 */
function extractRows(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.list)) return data.list;
  if (Array.isArray(data.rows)) return data.rows;
  if (data.data && Array.isArray(data.data.list)) return data.data.list;
  if (data.data && Array.isArray(data.data.rows)) return data.data.rows;
  return [];
}

/**
 * 一行报表里的 metrics 与 dimensions。
 *
 * 报表响应里，每一行是 { dimensions: {...}, metrics: {...} } 的形状，
 * 但也有把两者平铺在一起的变体。
 *
 * @param {object} row
 * @returns {{metrics: object, dimensions: object}}
 */
function splitRow(row = {}) {
  if (row && typeof row === 'object' && (row.metrics || row.dimensions)) {
    return {
      metrics: row.metrics && typeof row.metrics === 'object' ? row.metrics : {},
      dimensions: row.dimensions && typeof row.dimensions === 'object' ? row.dimensions : {},
    };
  }
  // 平铺的情况：按前缀猜 —— stat_time_day 是日期，currency 是币种，其余算指标。
  const metrics = {};
  const dimensions = {};
  for (const [key, value] of Object.entries(row || {})) {
    if (key === 'stat_time_day' || key === 'date' || key === 'currency' || key === 'store_id') {
      dimensions[key] = value;
    } else {
      metrics[key] = value;
    }
  }
  return { metrics, dimensions };
}

/**
 * 取一行里的日期。
 *
 * @param {object} dimensions
 * @returns {string|null}
 */
function readDate(dimensions = {}) {
  const raw = dimensions.stat_time_day || dimensions.date || dimensions.stat_time;
  if (!raw) return null;
  // 报表的日期是 'YYYY-MM-DD' 或 'YYYY-MM-DD 00:00:00'：直接取日期部分。
  // ★ 不能交给 new Date() 再 toISOString —— 在 UTC+ 时区会把 00:00:00 读到前一天。
  const text = String(raw);
  const datePrefix = text.match(/^(\d{4}-\d{2}-\d{2})(?:$|[ T])/);
  if (datePrefix) return datePrefix[1];
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * 落库时需要在同一主键内相加的数值列。
 * 主键是 (region_group, shop_id, event_date, attribution_basis, source, currency)，
 * 同一天的多条事实（多计划、多广告账户）只能汇总成一行，不能后写覆盖前写。
 */
const FACT_SUM_FIELDS = Object.freeze([
  'orders', 'units', 'spend', 'impressions', 'clicks',
  'gmv_order_total', 'gmv_subtotal', 'gmv_settled',
  'refunds', 'commission', 'shipping', 'cancellations',
  'baseline_natural_gmv', 'incremental_gmv',
]);

/** 事实行的落库主键。 */
function factRowKey(row) {
  return [
    row.region_group, row.shop_id, row.event_date,
    row.attribution_basis, row.source, row.currency,
  ].join('|');
}

/**
 * 合并同一主键的事实行。
 *
 * - 数值列逐项求和（null + null 仍为 null，不把「没有值」变成 0）；
 * - raw_json 保留每条原始行，便于追溯是怎么汇总出来的。
 *
 * @param {Array<object>} rows
 * @returns {Array<object>}
 */
function mergeFactRows(rows = []) {
  const merged = new Map();
  for (const row of rows) {
    const key = factRowKey(row);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...row, _rawRows: [row.raw_json] });
      continue;
    }
    for (const field of FACT_SUM_FIELDS) {
      const a = existing[field];
      const b = row[field];
      if (a == null && b == null) continue;
      existing[field] = Number(a || 0) + Number(b || 0);
    }
    existing._rawRows.push(row.raw_json);
  }
  const out = [];
  for (const row of merged.values()) {
    const { _rawRows, ...rest } = row;
    rest.raw_json = _rawRows.length > 1
      ? JSON.stringify({
        aggregated_rows: _rawRows.map((raw) => {
          try { return JSON.parse(raw); } catch { return raw; }
        }),
      })
      : _rawRows[0];
    out.push(rest);
  }
  return out;
}

/**
 * 从整合报表的一行 metrics 里读出 21 个指标（落库列名）。
 *
 * 缺哪个字段就留 null，不用 0 顶替 —— 「没有」和「是零」必须分得开。
 *
 * @param {object} metrics
 * @returns {object}
 */
function readIntegratedMetricColumns(metrics = {}) {
  return {
    spend: pickNumber(metrics, ['spend']),
    impressions: pickNumber(metrics, ['impressions']),
    clicks: pickNumber(metrics, ['clicks']),
    reach: pickNumber(metrics, ['reach']),
    frequency: pickNumber(metrics, ['frequency']),
    ctr: pickNumber(metrics, ['ctr']),
    cpc: pickNumber(metrics, ['cpc']),
    cpm: pickNumber(metrics, ['cpm']),
    conversion: pickNumber(metrics, ['conversion', 'conversions']),
    cost_per_conversion: pickNumber(metrics, ['cost_per_conversion']),
    conversion_rate: pickNumber(metrics, ['conversion_rate']),
    total_purchase_value: pickNumber(metrics, ['total_purchase_value']),
    video_play_actions: pickNumber(metrics, ['video_play_actions']),
    video_watched_2s: pickNumber(metrics, ['video_watched_2s']),
    video_watched_6s: pickNumber(metrics, ['video_watched_6s']),
    likes: pickNumber(metrics, ['likes']),
    comments: pickNumber(metrics, ['comments']),
    shares: pickNumber(metrics, ['shares']),
    follows: pickNumber(metrics, ['follows']),
    profile_visits: pickNumber(metrics, ['profile_visits']),
    live_views: pickNumber(metrics, ['live_views']),
  };
}

/** 整合报表的指标列全为 null 的模板（GMV Max 行用）。 */
function emptyIntegratedMetricColumns() {
  const out = {};
  for (const key of Object.keys(readIntegratedMetricColumns({}))) out[key] = null;
  return out;
}

/** 取行里的 campaign_id；没有就 null（账户级行 / 计划级缺维度）。 */
function readCampaignId(dimensions = {}) {
  const value = dimensions.campaign_id || dimensions.campaignId;
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

/**
 * 明细表（tiktok_ads_daily / tiktok_ads_campaign_daily）里可以相加的指标列。
 * 比率列不在其中：合并后要置空，由聚合层用「汇总后的分子 ÷ 分母」重算。
 */
const DETAIL_ADDITIVE_COLUMNS = Object.freeze([
  'spend', 'impressions', 'clicks', 'reach', 'conversion', 'total_purchase_value',
  'video_play_actions', 'video_watched_2s', 'video_watched_6s',
  'likes', 'comments', 'shares', 'follows', 'profile_visits', 'live_views',
  'gross_revenue', 'orders',
]);

/** 明细表里的比率列：只对单行有意义，多行合并后置空。 */
const DETAIL_RATIO_COLUMNS = Object.freeze([
  'frequency', 'ctr', 'cpc', 'cpm', 'cost_per_conversion', 'conversion_rate',
]);

/** null 安全的相加：两边都没有值仍为 null，不把「没有」变成 0。 */
function addNullable(a, b) {
  if (a === null || a === undefined) {
    if (b === null || b === undefined) return null;
    return Number(b);
  }
  if (b === null || b === undefined) return Number(a);
  return Number(a) + Number(b);
}

/**
 * 把一行明细指标按主键合并进 map。
 * 同一主键出现多行（同日多行）时相加可加列、置空比率列、原始行保留在 raw_json。
 */
function mergeDetailMetrics(map, key, baseFields, metricColumns, raw) {
  const existing = map.get(key);
  if (!existing) {
    map.set(key, {
      row: { ...baseFields, ...metricColumns },
      rawRows: [raw],
    });
    return;
  }
  for (const column of DETAIL_ADDITIVE_COLUMNS) {
    if (!(column in metricColumns) && !(column in existing.row)) continue;
    existing.row[column] = addNullable(existing.row[column], metricColumns[column]);
  }
  for (const column of DETAIL_RATIO_COLUMNS) {
    if (column in existing.row) existing.row[column] = null;
  }
  existing.rawRows.push(raw);
}

/** 把合并后的 map 收成可落库的行，raw_json 记录全部原始行。 */
function collectMergedRows(map) {
  const out = [];
  for (const { row, rawRows } of map.values()) {
    const rawJson = rawRows.length > 1
      ? JSON.stringify({ aggregated_rows: rawRows })
      : JSON.stringify(rawRows[0] || {});
    out.push({ ...row, raw_json: rawJson });
  }
  return out;
}

/** 按主键去重（同一批 upsert 里同一主键出现两次会让 PostgreSQL 报错）。 */
function dedupeRows(rows = [], keyFn) {
  const map = new Map();
  for (const row of rows) {
    if (!row) continue;
    map.set(keyFn(row), row);
  }
  return [...map.values()];
}

/**
 * TikTok 广告同步。
 */
class TikTokMarketingSyncRunner {
  /**
   * @param {object} options
   * @param {object} options.pool
   * @param {object} options.tokenRepository
   * @param {object} [options.dataRepository] 落库用；不给就用 tiktok-data-repository 的实现
   * @param {object} [options.client]
   * @param {object} [options.env]
   * @param {Function} [options.now]
   */
  constructor({
    pool,
    tokenRepository,
    dataRepository = null,
    adsRepository = null,
    client = null,
    extrasService = null,
    env = process.env,
    fetchImpl = global.fetch,
    now = () => new Date(),
  }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    if (!tokenRepository) throw new Error('tokenRepository is required');
    this.pool = pool;
    this.tokenRepository = tokenRepository;
    this.env = env;
    this.fetch = fetchImpl;
    this.now = now;
    this.client = client || new TikTokMarketingClient({ fetchImpl });
    if (!dataRepository) {
      const { TikTokDataRepository } = require('./tiktok-data-repository');
      this.dataRepository = new TikTokDataRepository({ pool });
    } else {
      this.dataRepository = dataRepository;
    }
    if (!adsRepository) {
      const { TikTokAdsRepository } = require('./tiktok-ads-repository');
      this.adsRepository = new TikTokAdsRepository({ pool });
    } else {
      this.adsRepository = adsRepository;
    }
    // Marketing API 扩展数据集（店铺/商品/广告组/广告/身份/素材/细粒度报表），
    // 可选注入 —— 未注入时原有同步行为完全不变。
    this.extrasService = extrasService;
  }

  /**
   * 同步一个广告主的广告数据。
   *
   * @param {object} options
   * @param {string} options.advertiserId
   * @param {Array<string>} options.storeIds 关联的店铺 ID（TikTok 的 shop_id）
   * @param {string} options.shopCipher     店铺 cipher（与 shop_id 成对）
   * @param {string} options.regionGroup
   * @param {string} options.startDate
   * @param {string} options.endDate
   * @returns {Promise<object>} 同步摘要
   */
  async syncAdvertiser({
    advertiserId,
    storeIds = [],
    shopCipher,
    regionGroup = 'ROW',
    startDate,
    endDate,
  }) {
    const collected = await this._collectAdvertiserFacts({
      advertiserId, storeIds, shopCipher, regionGroup, startDate, endDate,
    });
    const { summary, facts } = collected;
    const merged = mergeFactRows(facts);
    if (merged.length) await this.dataRepository.upsertShopDaily({ rows: merged });
    summary.written = merged.length;
    await this._persistAdsDetails(collected);
    return summary;
  }

  /**
   * 同步所有已授权的广告主。
   *
   * ★ 单个广告主失败不中断整批 —— 一个撤了授权不该让其他广告主也拉不到。
   *
   * @param {object} options
   * @returns {Promise<object>}
   */
  async syncAll({ storeIdsByAdvertiser = {}, startDate, endDate, regionGroup = 'ROW' }) {
    const appId = this.appId();
    const advertisers = await this.tokenRepository.listAdvertisers({ appId });
    const entries = advertisers.map((entry) => {
      const mapping = storeIdsByAdvertiser[entry.advertiserId] || {};
      return {
        advertiserId: entry.advertiserId,
        storeIds: mapping.storeIds || [],
        shopCipher: mapping.shopCipher,
        regionGroup: mapping.regionGroup || regionGroup,
      };
    });
    const result = await this.syncAdvertisers({ entries, startDate, endDate });
    // 扩展数据集与主报表独立：单项受限（例如某账户无 Spark Ads 权限）只记原因，
    // 不影响经营口径与主报表的同步结果。
    let extras = null;
    if (this.extrasService) {
      try {
        extras = await this.extrasService.syncAll({
          advertiserIds: advertisers.map(item => item.advertiserId),
          startDate,
          endDate,
        });
      } catch (error) {
        extras = {
          advertiserCount: advertisers.length,
          written: 0,
          failedCount: 1,
          error: error && error.message ? error.message : String(error),
        };
      }
    }
    return {
      advertiserCount: advertisers.length,
      okCount: result.summaries.filter(item => !item.error).length,
      failedCount: result.summaries.filter(item => item.error).length + (extras ? Number(extras.failedCount || 0) : 0),
      written: result.written + (extras ? Number(extras.written || 0) : 0),
      summaries: result.summaries,
      ...(extras ? { extras } : {}),
    };
  }

  /**
   * 批量同步多个「广告主 → 店铺」映射，落库前按主键跨广告主汇总。
   *
   * ★ 同一个店铺可能绑了多个广告账户（例如 GMV Max 户 + 手动广告户）。
   *   两户的整合报表都是同一家店的付费花费，必须在写库前相加；
   *   如果各自 upsert，后写的那户会把先写的同一天同币种的行覆盖掉。
   *
   * @param {object} options
   * @param {Array<{advertiserId:string,storeIds:Array<string>,shopCipher:string,regionGroup?:string}>} options.entries
   * @returns {Promise<{summaries: Array<object>, written: number}>}
   */
  async syncAdvertisers({ entries = [], startDate, endDate }) {
    const summaries = [];
    const allFacts = [];
    const allAdsDaily = [];
    const allCampaignDaily = [];
    const allCampaigns = [];
    const allAdvertisers = [];
    for (const entry of entries) {
      try {
        const collected = await this._collectAdvertiserFacts({
          advertiserId: entry.advertiserId,
          storeIds: entry.storeIds || [],
          shopCipher: entry.shopCipher,
          regionGroup: entry.regionGroup || 'ROW',
          startDate,
          endDate,
        });
        const { summary, facts } = collected;
        allFacts.push(...facts);
        allAdsDaily.push(...(collected.adsDaily || []));
        allCampaignDaily.push(...(collected.campaignDaily || []));
        allCampaigns.push(...(collected.campaigns || []));
        if (collected.advertiser) allAdvertisers.push(collected.advertiser);
        summaries.push({ ...summary, written: mergeFactRows(facts).length });
      } catch (error) {
        summaries.push({
          advertiserId: entry.advertiserId,
          ok: false,
          error: error && error.message ? error.message : String(error),
          written: 0,
        });
      }
    }
    const merged = mergeFactRows(allFacts);
    if (merged.length) await this.dataRepository.upsertShopDaily({ rows: merged });
    await this._persistAdsDetails({
      summary: { errors: [] },
      adsDaily: allAdsDaily,
      campaignDaily: allCampaignDaily,
      campaigns: allCampaigns,
      advertisers: allAdvertisers,
    });
    return { summaries, written: merged.length };
  }

  /**
   * 拉取一个广告主在区间内的全部数据（尚未落库）。
   *
   * @param {object} options
   * @returns {Promise<{
   *   summary: object,
   *   facts: Array<object>,
   *   adsDaily: Array<object>,
   *   campaignDaily: Array<object>,
   *   campaigns: Array<object>,
   *   advertiser: object|null,
   * }>}
   */
  async _collectAdvertiserFacts({
    advertiserId,
    storeIds = [],
    shopCipher,
    regionGroup = 'ROW',
    startDate,
    endDate,
  }) {
    if (!advertiserId) throw new Error('advertiserId is required');
    const mappedStoreIds = Array.isArray(storeIds)
      ? storeIds.map(id => String(id == null ? '' : id).trim()).filter(Boolean) : [];
    if (!mappedStoreIds.length) {
      const error = new Error('storeIds[0] is required: refusing to use advertiserId as shopId');
      error.code = 'TIKTOK_MARKETING_STORE_MAPPING_MISSING';
      throw error;
    }
    if (!shopCipher) throw new Error('shopCipher is required: cipher and shop id are a pair');
    if (!startDate || !endDate) throw new Error('startDate and endDate are required');
    const shopId = mappedStoreIds[0];

    const appId = this.appId();
    const credential = await this.tokenRepository.load({ appId, advertiserId });
    if (!credential) {
      const error = new Error(`No marketing credential for advertiser ${advertiserId}`);
      error.code = 'TIKTOK_MARKETING_CREDENTIAL_MISSING';
      throw error;
    }
    // 过期就刷新一次 —— 24 小时的 token 很容易在同步时刚好过期。
    let accessToken = credential.accessToken;
    if (credential.refreshable && isExpired(credential.expiresAt, this.now().getTime())) {
      accessToken = await this._refreshAccessToken({ appId, advertiserId, credential });
    }

    // 广告账户信息：币种兜底 + 诊断页展示（名称/公司/国家/时区/状态/余额）。
    // ★ 失败不影响拉数 —— 账户信息只是补充展示。
    let accountCurrency = null;
    let advertiserRow = null;
    try {
      if (typeof this.client.advertiserInfo === 'function') {
        const info = await this.client.advertiserInfo({ accessToken, advertiserId });
        const list = info && (info.list || info.advertisers);
        const items = Array.isArray(list) ? list : (info && (info.advertiser_id || info.advertiserId) ? [info] : []);
        const first = items.find((item) => String((item && (item.advertiser_id || item.advertiserId)) || '') === String(advertiserId))
          || items[0] || {};
        if (first.currency) accountCurrency = String(first.currency);
        if (Object.keys(first).length) {
          advertiserRow = {
            advertiser_id: String(advertiserId),
            name: first.name || first.advertiser_name || null,
            company: first.company || null,
            country: first.country || null,
            currency: first.currency ? String(first.currency) : null,
            timezone: first.timezone || null,
            status: first.status || null,
            account_type: first.advertiser_account_type || first.account_type || null,
            balance: pickNumber(first, ['balance']),
            raw_json: JSON.stringify(first),
          };
        }
      }
    } catch { /* 币种兜底/账户信息失败不影响拉数 */ }

    const windows = splitIntoWindows({ startDate, endDate });
    const summary = {
      advertiserId,
      windows: windows.length,
      gmvMaxRows: 0,
      integratedRows: 0,
      integratedCampaignRows: 0,
      campaignCount: 0,
      written: 0,
      errors: [],
    };
    const facts = [];
    const adsDaily = [];
    const campaignDaily = [];
    const campaigns = [];

    for (const window of windows) {
      // ★ 两张报表分别拉、分别记口径。它们的口径不同，绝不能混成一批。
      // ★ 账户级整合报表 → tiktok_shop_daily（经营口径事实）+ tiktok_ads_daily（全量指标）
      try {
        const gmvMax = await this._fetchAll({
          fetchOne: (page) => this.client.gmvMaxReport({
            accessToken,
            advertiserId,
            storeIds: mappedStoreIds,
            metrics: GMV_MAX_METRICS,
            dimensions: GMV_MAX_DIMENSIONS,
            startDate: window.startDate,
            endDate: window.endDate,
            page,
            pageSize: PAGE_SIZE,
          }),
        });
        summary.gmvMaxRows += gmvMax.length;
        facts.push(...this._buildGmvMaxFacts({
          rows: gmvMax, regionGroup, shopId, shopCipher, accountCurrency,
        }));
        const gmvDetails = this._buildGmvMaxDetailRows({
          rows: gmvMax, regionGroup, shopId, advertiserId, accountCurrency,
        });
        adsDaily.push(...gmvDetails.accountRows);
        campaignDaily.push(...gmvDetails.campaignRows);
      } catch (error) {
        summary.errors.push({ report: 'gmv_max', window, message: error.message });
      }

      try {
        const integrated = await this._fetchAll({
          fetchOne: (page) => this.client.integratedReport({
            accessToken,
            advertiserId,
            dataLevel: 'AUCTION_ADVERTISER',
            metrics: INTEGRATED_METRICS,
            dimensions: ['stat_time_day'],
            startDate: window.startDate,
            endDate: window.endDate,
            page,
            pageSize: PAGE_SIZE,
          }),
        });
        summary.integratedRows += integrated.length;
        facts.push(...this._buildIntegratedFacts({
          rows: integrated, regionGroup, shopId, shopCipher, accountCurrency,
        }));
        adsDaily.push(...this._buildIntegratedDetailRows({
          rows: integrated, regionGroup, shopId, advertiserId, accountCurrency, withCampaign: false,
        }));
      } catch (error) {
        summary.errors.push({ report: 'integrated', window, message: error.message });
      }

      // 计划级整合报表（AUCTION_CAMPAIGN）：只进明细表，不碰经营口径事实，
      // 否则同一笔花费会在 tiktok_shop_daily 里被账户级 + 计划级重复计入。
      try {
        const integratedCampaign = await this._fetchAll({
          fetchOne: (page) => this.client.integratedReport({
            accessToken,
            advertiserId,
            dataLevel: 'AUCTION_CAMPAIGN',
            metrics: INTEGRATED_METRICS,
            dimensions: INTEGRATED_CAMPAIGN_DIMENSIONS,
            startDate: window.startDate,
            endDate: window.endDate,
            page,
            pageSize: PAGE_SIZE,
          }),
        });
        summary.integratedCampaignRows += integratedCampaign.length;
        campaignDaily.push(...this._buildIntegratedDetailRows({
          rows: integratedCampaign, regionGroup, shopId, advertiserId, accountCurrency, withCampaign: true,
        }));
      } catch (error) {
        summary.errors.push({ report: 'integrated_campaign', window, message: error.message });
      }
    }

    // 计划元数据（名称/目标/状态/预算）：一个广告账户拉一次，失败不影响报表落库。
    try {
      if (typeof this.client.campaigns === 'function') {
        const meta = await this._fetchAll({
          fetchOne: (page) => this.client.campaigns({
            accessToken, advertiserId, page, pageSize: PAGE_SIZE,
          }),
        });
        campaigns.push(...this._buildCampaignMetaRows({ rows: meta, advertiserId }));
        summary.campaignCount = campaigns.length;
      }
    } catch (error) {
      summary.errors.push({ report: 'campaigns', message: error.message });
    }

    return {
      summary,
      facts,
      adsDaily,
      campaignDaily,
      campaigns,
      advertiser: advertiserRow,
    };
  }

  /**
   * 翻页拉完一个窗口。
   *
   * @param {object} options
   * @returns {Promise<Array<object>>}
   */
  async _fetchAll({ fetchOne }) {
    const rows = [];
    let page = 1;
    // 上限是防御性的：分页出问题时不能无限拉下去。
    for (let guard = 0; guard < 100; guard += 1) {
      const data = await fetchOne(page);
      const pageRows = extractRows(data);
      rows.push(...pageRows);
      const total = Number(data && (data.page_info?.total_page || data.total_page || data.page_count) || 0);
      if (!pageRows.length) break;
      if (total && page >= total) break;
      if (pageRows.length < PAGE_SIZE) break;
      page += 1;
    }
    return rows;
  }

  /**
   * 把 GMV Max 报表行转成平台归因口径的事实行。
   *
   * ★ 报表按 campaign_id 拉，同一天可能有多行；这里不落库，
   *   统一交给 mergeFactRows 按 (店/日/口径/币种) 汇总后一次写入。
   *
   * @param {object} options
   * @returns {Array<object>}
   */
  _buildGmvMaxFacts({ rows, regionGroup, shopId, shopCipher, accountCurrency = null }) {
    const factRows = [];
    for (const row of rows) {
      const { metrics, dimensions } = splitRow(row);
      const eventDate = readDate(dimensions);
      if (!eventDate) continue;
      const fact = mapGmvMaxRow({ metrics, dimensions });
      factRows.push({
        region_group: regionGroup,
        shop_id: String(shopId),
        shop_cipher: shopCipher,
        event_date: eventDate,
        attribution_basis: fact.attributionBasis,
        source: fact.source,
        channel: fact.channel,
        currency: fact.currency || accountCurrency || 'UNKNOWN',
        orders: fact.orders,
        units: fact.units,
        spend: fact.spend,
        impressions: fact.impressions,
        clicks: fact.clicks,
        // ★ 平台归因口径的 GMV 落在 gmv_order_total，货款小计与结算收入都是 null ——
        //   平台归因的 GMV 不是货款小计，也不是结算收入。
        gmv_order_total: fact.gmvOrderTotal,
        gmv_subtotal: fact.gmvSubtotal,
        gmv_settled: fact.gmvSettled,
        refunds: fact.refunds,
        commission: fact.commission,
        shipping: fact.shipping,
        cancellations: fact.cancellations,
        baseline_natural_gmv: fact.baselineNaturalGmv,
        incremental_gmv: fact.incrementalGmv,
        raw_json: JSON.stringify(row),
      });
    }
    return factRows;
  }

  /**
   * 把整合报表行转成纯付费口径的事实行。
   *
   * @param {object} options
   * @returns {Array<object>}
   */
  _buildIntegratedFacts({ rows, regionGroup, shopId, shopCipher, accountCurrency = null }) {
    const factRows = [];
    for (const row of rows) {
      const { metrics, dimensions } = splitRow(row);
      const eventDate = readDate(dimensions);
      if (!eventDate) continue;
      const fact = mapIntegratedRow({ metrics, dimensions });
      factRows.push({
        region_group: regionGroup,
        shop_id: String(shopId),
        shop_cipher: shopCipher,
        event_date: eventDate,
        attribution_basis: fact.attributionBasis,
        source: fact.source,
        channel: fact.channel,
        currency: fact.currency || accountCurrency || 'UNKNOWN',
        orders: fact.orders,
        units: fact.units,
        spend: fact.spend,
        impressions: fact.impressions,
        clicks: fact.clicks,
        // ★ 纯付费口径没有 GMV —— 整合报表给的是花费与漏斗，
        //   它的 GMV 在另一个口径的行里。这里必须留 null，不能拿花费反推。
        gmv_order_total: fact.gmvOrderTotal,
        gmv_subtotal: fact.gmvSubtotal,
        gmv_settled: fact.gmvSettled,
        refunds: fact.refunds,
        commission: fact.commission,
        shipping: fact.shipping,
        cancellations: fact.cancellations,
        baseline_natural_gmv: fact.baselineNaturalGmv,
        incremental_gmv: fact.incrementalGmv,
        raw_json: JSON.stringify(row),
      });
    }
    return factRows;
  }

  /**
   * 把 GMV Max 报表行拆成两张明细表要写的行（账户级 + 计划级）。
   *
   * ★ 账户级表没有 campaign_id 主键，同一天多计划必须按 (日, 币种) 合并；
   *   计划级按 (日, campaign_id, 币种) 各占一行。
   * ★ 只有 cost / gross_revenue / orders 三个指标；整合报表的 21 列一律 null。
   *
   * @param {object} options
   * @returns {{accountRows: Array<object>, campaignRows: Array<object>}}
   */
  _buildGmvMaxDetailRows({ rows = [], regionGroup, shopId, advertiserId, accountCurrency = null }) {
    const accountMap = new Map();
    const campaignMap = new Map();
    for (const raw of rows) {
      const { metrics, dimensions } = splitRow(raw);
      const eventDate = readDate(dimensions);
      if (!eventDate) continue;
      const currency = (dimensions && dimensions.currency ? String(dimensions.currency) : null)
        || accountCurrency || 'UNKNOWN';
      const metricColumns = {
        ...emptyIntegratedMetricColumns(),
        spend: pickNumber(metrics, ['cost', 'spend']),
        gross_revenue: pickNumber(metrics, ['gross_revenue', 'grossRevenue']),
        orders: pickNumber(metrics, ['orders']),
      };
      const base = {
        region_group: regionGroup,
        shop_id: String(shopId),
        advertiser_id: String(advertiserId),
        event_date: eventDate,
        attribution_basis: 'platform_attributed',
        source: 'gmv_max_report',
        currency,
      };
      mergeDetailMetrics(accountMap, `${eventDate}|${currency}`, base, metricColumns, raw);
      const campaignId = readCampaignId(dimensions);
      if (campaignId) {
        mergeDetailMetrics(
          campaignMap,
          `${eventDate}|${campaignId}|${currency}`,
          { ...base, campaign_id: campaignId },
          metricColumns,
          raw,
        );
      }
    }
    return {
      accountRows: collectMergedRows(accountMap),
      campaignRows: collectMergedRows(campaignMap),
    };
  }

  /**
   * 把整合报表行转成 tiktok_ads_daily / tiktok_ads_campaign_daily 行。
   *
   * @param {object} options
   * @param {boolean} options.withCampaign true 时只保留带 campaign_id 的行（计划级报表）；
   *   false 时写账户级表（经营口径账户级报表）。
   * @returns {Array<object>}
   */
  _buildIntegratedDetailRows({ rows = [], regionGroup, shopId, advertiserId, accountCurrency = null, withCampaign = false }) {
    const map = new Map();
    for (const raw of rows) {
      const { metrics, dimensions } = splitRow(raw);
      const eventDate = readDate(dimensions);
      if (!eventDate) continue;
      const campaignId = readCampaignId(dimensions);
      if (withCampaign && !campaignId) continue;
      const currency = (dimensions && dimensions.currency ? String(dimensions.currency) : null)
        || accountCurrency || 'UNKNOWN';
      const metricColumns = {
        ...readIntegratedMetricColumns(metrics),
        gross_revenue: null,
        orders: null,
      };
      const base = {
        region_group: regionGroup,
        shop_id: String(shopId),
        advertiser_id: String(advertiserId),
        event_date: eventDate,
        attribution_basis: 'paid_only',
        source: 'integrated_report',
        currency,
      };
      if (withCampaign) {
        mergeDetailMetrics(
          map,
          `${eventDate}|${campaignId}|${currency}`,
          { ...base, campaign_id: campaignId },
          metricColumns,
          raw,
        );
      } else {
        mergeDetailMetrics(map, `${eventDate}|${currency}`, base, metricColumns, raw);
      }
    }
    return collectMergedRows(map);
  }

  /**
   * 把 /campaign/get/ 的返回整理成 tiktok_ads_campaigns 行。
   *
   * @param {object} options
   * @returns {Array<object>}
   */
  _buildCampaignMetaRows({ rows = [], advertiserId }) {
    const map = new Map();
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const campaignId = row.campaign_id || row.campaignId;
      if (campaignId === null || campaignId === undefined || campaignId === '') continue;
      const id = String(campaignId);
      map.set(id, {
        advertiser_id: String(advertiserId),
        campaign_id: id,
        campaign_name: row.campaign_name || row.campaignName || null,
        objective_type: row.objective_type || row.objectiveType || null,
        operation_status: row.operation_status || row.operationStatus || null,
        secondary_status: row.secondary_status || row.secondaryStatus || null,
        campaign_type: row.campaign_type || row.campaignType || null,
        budget: pickNumber(row, ['budget']),
        budget_mode: row.budget_mode || row.budgetMode || null,
        create_time: row.create_time ? String(row.create_time) : null,
        modify_time: row.modify_time ? String(row.modify_time) : null,
        raw_json: JSON.stringify(row),
      });
    }
    return [...map.values()];
  }

  /**
   * 把全量广告明细落库（四张表各自独立，单表失败不影响其他表与经营口径）。
   *
   * @param {object} options
   * @param {object} [options.summary] 同步摘要，失败会追加到 summary.errors
   * @param {Array<object>} [options.adsDaily]
   * @param {Array<object>} [options.campaignDaily]
   * @param {Array<object>} [options.campaigns]
   * @param {Array<object>} [options.advertisers]
   * @param {object} [options.advertiser] 单个广告账户行
   * @returns {Promise<object>}
   */
  async _persistAdsDetails({
    summary = null,
    adsDaily = [],
    campaignDaily = [],
    campaigns = [],
    advertisers = [],
    advertiser = null,
  } = {}) {
    const repo = this.adsRepository;
    if (!repo) return {};
    const advertiserRows = Array.isArray(advertisers) && advertisers.length
      ? advertisers
      : (advertiser ? [advertiser] : []);
    const normalized = {
      adsDaily: dedupeRows(adsDaily, row => [
        row.region_group, row.shop_id, row.advertiser_id, row.event_date,
        row.attribution_basis, row.source, row.currency,
      ].join('|')),
      campaignDaily: dedupeRows(campaignDaily, row => [
        row.region_group, row.shop_id, row.advertiser_id, row.event_date, row.campaign_id,
        row.attribution_basis, row.source, row.currency,
      ].join('|')),
      campaigns: dedupeRows(campaigns, row => `${row.advertiser_id}|${row.campaign_id}`),
      advertisers: dedupeRows(advertiserRows, row => String(row.advertiser_id)),
    };
    const tasks = [
      ['ads_daily', () => repo.upsertAdvertiserDaily({ rows: normalized.adsDaily }), normalized.adsDaily.length],
      ['ads_campaign_daily', () => repo.upsertCampaignDaily({ rows: normalized.campaignDaily }), normalized.campaignDaily.length],
      ['ads_campaigns', () => repo.upsertCampaigns({ rows: normalized.campaigns }), normalized.campaigns.length],
      ['ads_advertisers', () => repo.upsertAdvertisers({ rows: normalized.advertisers }), normalized.advertisers.length],
    ];
    const persisted = {};
    for (const [key, run, count] of tasks) {
      if (!count) {
        persisted[key] = 0;
        continue;
      }
      try {
        await run();
        persisted[key] = count;
      } catch (error) {
        persisted[key] = 0;
        if (summary && Array.isArray(summary.errors)) {
          summary.errors.push({
            report: key,
            message: error && error.message ? error.message : String(error),
          });
        }
      }
    }
    if (summary && typeof summary === 'object') summary.detailsWritten = persisted;
    return persisted;
  }

  /**
   * 刷新一次凭据并返回新的 access token。
   *
   * @param {object} options
   * @returns {Promise<string>}
   */
  async _refreshAccessToken({ appId, advertiserId, credential }) {
    const { TikTokMarketingOAuthService } = require('./tiktok-marketing-oauth-service');
    const service = new TikTokMarketingOAuthService({
      tokenRepository: this.tokenRepository,
      env: this.env,
      fetchImpl: this.fetch,
      now: this.now,
    });
    await service.refresh({ appId, advertiserId });
    const refreshed = await this.tokenRepository.load({ appId, advertiserId });
    if (!refreshed || !refreshed.accessToken) {
      throw new Error(`Marketing token refresh produced no credential for advertiser ${advertiserId}`);
    }
    return refreshed.accessToken;
  }

  /** 应用 ID。 */
  appId() {
    const value = String(this.env.TIKTOK_MARKETING_APP_ID || '').trim();
    if (!value) throw new Error('TIKTOK_MARKETING_APP_ID is required');
    return value;
  }
}

module.exports = {
  GMV_MAX_DIMENSIONS,
  GMV_MAX_METRICS,
  INTEGRATED_CAMPAIGN_DIMENSIONS,
  INTEGRATED_METRICS,
  MAX_WINDOW_DAYS,
  PAGE_SIZE,
  TikTokMarketingSyncRunner,
  extractRows,
  mergeFactRows,
  readCampaignId,
  readDate,
  readIntegratedMetricColumns,
  splitIntoWindows,
  splitRow,
};
