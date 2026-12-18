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
const { mapGmvMaxRow, mapIntegratedRow } = require('./platforms/tiktok-adapter');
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

/** 整合报表要的指标（纯付费漏斗）。 */
const INTEGRATED_METRICS = Object.freeze([
  'spend',
  'impressions',
  'clicks',
  'conversion',
  'total_purchase_value',
]);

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
  // 报表的日期是 'YYYY-MM-DD' 或时间戳，统一成日期。
  const text = String(raw);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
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
    client = null,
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
    const { summary, facts } = await this._collectAdvertiserFacts({
      advertiserId, storeIds, shopCipher, regionGroup, startDate, endDate,
    });
    const merged = mergeFactRows(facts);
    if (merged.length) await this.dataRepository.upsertShopDaily({ rows: merged });
    summary.written = merged.length;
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
    return {
      advertiserCount: advertisers.length,
      okCount: result.summaries.filter(item => !item.error).length,
      failedCount: result.summaries.filter(item => item.error).length,
      written: result.written,
      summaries: result.summaries,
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
    for (const entry of entries) {
      try {
        const { summary, facts } = await this._collectAdvertiserFacts({
          advertiserId: entry.advertiserId,
          storeIds: entry.storeIds || [],
          shopCipher: entry.shopCipher,
          regionGroup: entry.regionGroup || 'ROW',
          startDate,
          endDate,
        });
        allFacts.push(...facts);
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
    return { summaries, written: merged.length };
  }

  /**
   * 拉取一个广告主在区间内的两种口径事实（尚未落库）。
   *
   * @param {object} options
   * @returns {Promise<{summary: object, facts: Array<object>}>}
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

    // 报表行本身不带币种；用广告账户的结算币种兜底（取不到记 UNKNOWN，不猜）。
    let accountCurrency = null;
    try {
      if (typeof this.client.advertiserInfo === 'function') {
        const info = await this.client.advertiserInfo({ accessToken, advertiserId });
        const first = (info && (info.list || info.advertisers || []))[0] || {};
        if (first.currency) accountCurrency = String(first.currency);
      }
    } catch { /* 币种兜底失败不影响拉数 */ }

    const windows = splitIntoWindows({ startDate, endDate });
    const summary = {
      advertiserId,
      windows: windows.length,
      gmvMaxRows: 0,
      integratedRows: 0,
      written: 0,
      errors: [],
    };
    const facts = [];

    for (const window of windows) {
      // ★ 两张报表分别拉、分别记口径。它们的口径不同，绝不能混成一批。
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
      } catch (error) {
        summary.errors.push({ report: 'gmv_max', window, message: error.message });
      }

      try {
        const integrated = await this._fetchAll({
          fetchOne: (page) => this.client.integratedReport({
            accessToken,
            advertiserId,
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
      } catch (error) {
        summary.errors.push({ report: 'integrated', window, message: error.message });
      }
    }

    return { summary, facts };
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
  INTEGRATED_METRICS,
  MAX_WINDOW_DAYS,
  PAGE_SIZE,
  TikTokMarketingSyncRunner,
  extractRows,
  mergeFactRows,
  readDate,
  splitIntoWindows,
  splitRow,
};
