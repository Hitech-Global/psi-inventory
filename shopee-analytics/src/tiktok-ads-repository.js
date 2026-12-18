'use strict';

/**
 * TikTok 广告全量明细仓储。
 * ============================================================================================
 * 负责 tiktok_ads_daily / tiktok_ads_campaign_daily / tiktok_ads_campaigns /
 * tiktok_ads_advertisers 四张表的读写。
 *
 * ★ 为什么和 tiktok-data-repository 分开
 *   tiktok-data-repository 守的是「店铺经营口径」的铁律（GMV Max 归因 / 纯付费 / 结算
 *   互不推导）。这里存的是 Marketing API 的原始指标明细（广告账户级 + 计划级），
 *   不参与经营口径的推导，只是把接口能给的字段原样保存、按需汇总。
 *   分开两层，避免为了展示全部广告字段去改动已经锁住口径的代码。
 *
 * ★ 两套口径仍然不混算
 *   paid_only（整合报表）只填 12 效果 + 9 互动指标；
 *   platform_attributed（GMV Max）只填 spend(cost) / gross_revenue / orders。
 *   一行里不会同时出现两种口径的数。
 */

const { buildUpsert } = require('./tiktok-data-repository');

/** 指标列（两张明细表共用同一套列）。 */
const METRIC_COLUMNS = Object.freeze([
  'spend',
  'impressions',
  'clicks',
  'reach',
  'frequency',
  'ctr',
  'cpc',
  'cpm',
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
  'gross_revenue',
  'orders',
]);

/** 查询返回的驼峰别名。 */
const METRIC_SELECT_ALIASES = Object.freeze([
  'spend', 'impressions', 'clicks', 'reach', 'frequency', 'ctr', 'cpc', 'cpm',
  'conversion',
  'cost_per_conversion AS "costPerConversion"',
  'conversion_rate AS "conversionRate"',
  'total_purchase_value AS "totalPurchaseValue"',
  'video_play_actions AS "videoPlayActions"',
  'video_watched_2s AS "videoWatched2s"',
  'video_watched_6s AS "videoWatched6s"',
  'likes', 'comments', 'shares', 'follows',
  'profile_visits AS "profileVisits"',
  'live_views AS "liveViews"',
  'gross_revenue AS "grossRevenue"',
  'orders',
]);

/** 驼峰指标字段（与 METRIC_COLUMNS 一一对应）。 */
const METRIC_CAMEL_FIELDS = Object.freeze([
  'spend', 'impressions', 'clicks', 'reach', 'frequency', 'ctr', 'cpc', 'cpm',
  'conversion', 'costPerConversion', 'conversionRate', 'totalPurchaseValue',
  'videoPlayActions', 'videoWatched2s', 'videoWatched6s',
  'likes', 'comments', 'shares', 'follows', 'profileVisits', 'liveViews',
  'grossRevenue', 'orders',
]);

/** 数字或 null —— 缺失不写 0，保持「没有值」和「值是零」的区别。 */
function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * 单条 INSERT 的最大行数。
 * ★ PostgreSQL 单条语句最多 65535 个参数；计划级明细一行 35 列，
 *   30 天 × 几十个计划一次写会超限，必须分片。500 × 35 = 17500，留足余量。
 */
const MAX_ROWS_PER_STATEMENT = 500;

/** 分片执行 upsert；返回写入的总行数。 */
async function runChunked(pool, buildUpsertArgs, rows) {
  for (let offset = 0; offset < rows.length; offset += MAX_ROWS_PER_STATEMENT) {
    const chunk = rows.slice(offset, offset + MAX_ROWS_PER_STATEMENT);
    const upsert = buildUpsert({ ...buildUpsertArgs, rows: chunk });
    if (!upsert) continue;
    await pool.query(upsert.sql, upsert.params);
  }
  return rows.length;
}

function toDateString(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

const AD_DAILY_COLUMNS = Object.freeze([
  'region_group', 'shop_id', 'advertiser_id', 'event_date',
  'attribution_basis', 'source', 'currency',
  ...METRIC_COLUMNS, 'raw_json', 'synced_at',
]);

const AD_DAILY_UPDATE_COLUMNS = Object.freeze([
  'currency', ...METRIC_COLUMNS, 'raw_json', 'synced_at',
]);

const CAMPAIGN_DAILY_COLUMNS = Object.freeze([
  'region_group', 'shop_id', 'advertiser_id', 'event_date', 'campaign_id',
  'attribution_basis', 'source', 'currency',
  ...METRIC_COLUMNS, 'raw_json', 'synced_at',
]);

const CAMPAIGN_DAILY_UPDATE_COLUMNS = Object.freeze([
  'currency', ...METRIC_COLUMNS, 'raw_json', 'synced_at',
]);

class TikTokAdsRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') {
      throw new Error('pg pool/query adapter is required');
    }
    this.pool = pool;
  }

  /** 广告账户级每日全量指标（upsert）。 */
  async upsertAdvertiserDaily({ rows = [] }) {
    if (!rows.length) return 0;
    for (const row of rows) {
      if (!row.region_group || !row.shop_id || !row.advertiser_id || !row.event_date) {
        throw new Error('region_group, shop_id, advertiser_id, event_date are required');
      }
    }
    const upsert = {
      table: 'tiktok_ads_daily',
      columns: AD_DAILY_COLUMNS,
      conflictColumns: [
        'region_group', 'shop_id', 'advertiser_id', 'event_date',
        'attribution_basis', 'source', 'currency',
      ],
      updateColumns: AD_DAILY_UPDATE_COLUMNS,
      casts: { raw_json: '::jsonb' },
      literals: { synced_at: 'now()' },
    };
    return runChunked(this.pool, upsert, rows);
  }

  /** 计划级每日全量指标（upsert）。 */
  async upsertCampaignDaily({ rows = [] }) {
    if (!rows.length) return 0;
    for (const row of rows) {
      if (!row.region_group || !row.shop_id || !row.advertiser_id || !row.event_date || !row.campaign_id) {
        throw new Error('region_group, shop_id, advertiser_id, event_date, campaign_id are required');
      }
    }
    const upsert = {
      table: 'tiktok_ads_campaign_daily',
      columns: CAMPAIGN_DAILY_COLUMNS,
      conflictColumns: [
        'region_group', 'shop_id', 'advertiser_id', 'event_date', 'campaign_id',
        'attribution_basis', 'source', 'currency',
      ],
      updateColumns: CAMPAIGN_DAILY_UPDATE_COLUMNS,
      casts: { raw_json: '::jsonb' },
      literals: { synced_at: 'now()' },
    };
    return runChunked(this.pool, upsert, rows);
  }

  /** 广告计划元数据（upsert）。 */
  async upsertCampaigns({ rows = [] }) {
    if (!rows.length) return 0;
    for (const row of rows) {
      if (!row.advertiser_id || !row.campaign_id) {
        throw new Error('advertiser_id and campaign_id are required');
      }
    }
    const upsert = {
      table: 'tiktok_ads_campaigns',
      columns: [
        'advertiser_id', 'campaign_id', 'campaign_name', 'objective_type',
        'operation_status', 'secondary_status', 'campaign_type', 'budget',
        'budget_mode', 'create_time', 'modify_time', 'raw_json', 'synced_at',
      ],
      conflictColumns: ['advertiser_id', 'campaign_id'],
      updateColumns: [
        'campaign_name', 'objective_type', 'operation_status', 'secondary_status',
        'campaign_type', 'budget', 'budget_mode', 'create_time', 'modify_time',
        'raw_json', 'synced_at',
      ],
      casts: { raw_json: '::jsonb' },
      literals: { synced_at: 'now()' },
    };
    return runChunked(this.pool, upsert, rows);
  }

  /** 广告账户信息（upsert）。 */
  async upsertAdvertisers({ rows = [] }) {
    if (!rows.length) return 0;
    for (const row of rows) {
      if (!row.advertiser_id) throw new Error('advertiser_id is required');
    }
    const upsert = {
      table: 'tiktok_ads_advertisers',
      columns: [
        'advertiser_id', 'name', 'company', 'country', 'currency', 'timezone',
        'status', 'account_type', 'balance', 'raw_json', 'synced_at',
      ],
      conflictColumns: ['advertiser_id'],
      updateColumns: [
        'name', 'company', 'country', 'currency', 'timezone', 'status',
        'account_type', 'balance', 'raw_json', 'synced_at',
      ],
      casts: { raw_json: '::jsonb' },
      literals: { synced_at: 'now()' },
    };
    return runChunked(this.pool, upsert, rows);
  }

  /** 广告账户级每日明细。 */
  async listAdvertiserDaily({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!regionGroup || !shopId) throw new Error('regionGroup and shopId are required');
    const result = await this.pool.query(
      `SELECT event_date AS "eventDate",
              advertiser_id AS "advertiserId",
              attribution_basis AS "attributionBasis",
              source, currency,
              ${METRIC_SELECT_ALIASES.join(', ')},
              synced_at AS "syncedAt"
         FROM tiktok_ads_daily
        WHERE region_group = $1 AND shop_id = $2
          AND event_date BETWEEN $3::date AND $4::date
        ORDER BY event_date, advertiser_id, attribution_basis`,
      [regionGroup, String(shopId), startDate, endDate],
    );
    return result.rows.map((row) => {
      const out = {
        eventDate: toDateString(row.eventDate),
        advertiserId: String(row.advertiserId),
        attributionBasis: row.attributionBasis,
        source: row.source,
        currency: row.currency || 'UNKNOWN',
        syncedAt: row.syncedAt || null,
      };
      for (const field of METRIC_CAMEL_FIELDS) out[field] = toNumber(row[field]);
      return out;
    });
  }

  /** 计划级每日明细。 */
  async listCampaignDaily({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!regionGroup || !shopId) throw new Error('regionGroup and shopId are required');
    const result = await this.pool.query(
      `SELECT event_date AS "eventDate",
              advertiser_id AS "advertiserId",
              campaign_id AS "campaignId",
              attribution_basis AS "attributionBasis",
              source, currency,
              ${METRIC_SELECT_ALIASES.join(', ')},
              synced_at AS "syncedAt"
         FROM tiktok_ads_campaign_daily
        WHERE region_group = $1 AND shop_id = $2
          AND event_date BETWEEN $3::date AND $4::date
        ORDER BY event_date, advertiser_id, campaign_id, attribution_basis`,
      [regionGroup, String(shopId), startDate, endDate],
    );
    return result.rows.map((row) => {
      const out = {
        eventDate: toDateString(row.eventDate),
        advertiserId: String(row.advertiserId),
        campaignId: String(row.campaignId),
        attributionBasis: row.attributionBasis,
        source: row.source,
        currency: row.currency || 'UNKNOWN',
        syncedAt: row.syncedAt || null,
      };
      for (const field of METRIC_CAMEL_FIELDS) out[field] = toNumber(row[field]);
      return out;
    });
  }

  /** 广告计划元数据列表（可按广告账户过滤）。 */
  async listCampaigns({ advertiserIds = null } = {}) {
    const params = [];
    let where = '';
    if (Array.isArray(advertiserIds)) {
      if (!advertiserIds.length) return [];
      params.push(advertiserIds.map(String));
      where = 'WHERE advertiser_id = ANY($1::text[])';
    }
    const result = await this.pool.query(
      `SELECT advertiser_id AS "advertiserId",
              campaign_id AS "campaignId",
              campaign_name AS "campaignName",
              objective_type AS "objectiveType",
              operation_status AS "operationStatus",
              secondary_status AS "secondaryStatus",
              campaign_type AS "campaignType",
              budget, budget_mode AS "budgetMode",
              create_time AS "createTime", modify_time AS "modifyTime",
              synced_at AS "syncedAt"
         FROM tiktok_ads_campaigns
         ${where}
        ORDER BY advertiser_id, campaign_id`,
      params,
    );
    return result.rows.map(row => ({
      advertiserId: String(row.advertiserId),
      campaignId: String(row.campaignId),
      campaignName: row.campaignName || null,
      objectiveType: row.objectiveType || null,
      operationStatus: row.operationStatus || null,
      secondaryStatus: row.secondaryStatus || null,
      campaignType: row.campaignType || null,
      budget: toNumber(row.budget),
      budgetMode: row.budgetMode || null,
      createTime: row.createTime || null,
      modifyTime: row.modifyTime || null,
      syncedAt: row.syncedAt || null,
    }));
  }

  /** 广告账户信息列表。 */
  async listAdvertisers({ advertiserIds = null } = {}) {
    const params = [];
    let where = '';
    if (Array.isArray(advertiserIds)) {
      if (!advertiserIds.length) return [];
      params.push(advertiserIds.map(String));
      where = 'WHERE advertiser_id = ANY($1::text[])';
    }
    const result = await this.pool.query(
      `SELECT advertiser_id AS "advertiserId", name, company, country, currency,
              timezone, status, account_type AS "accountType", balance,
              synced_at AS "syncedAt"
         FROM tiktok_ads_advertisers
         ${where}
        ORDER BY advertiser_id`,
      params,
    );
    return result.rows.map(row => ({
      advertiserId: String(row.advertiserId),
      name: row.name || null,
      company: row.company || null,
      country: row.country || null,
      currency: row.currency || null,
      timezone: row.timezone || null,
      status: row.status || null,
      accountType: row.accountType || null,
      balance: toNumber(row.balance),
      syncedAt: row.syncedAt || null,
    }));
  }
}

module.exports = {
  METRIC_COLUMNS,
  METRIC_CAMEL_FIELDS,
  TikTokAdsRepository,
};
