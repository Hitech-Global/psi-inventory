'use strict';

/**
 * TikTok Marketing API 扩展数据集同步与查询。
 * ============================================================================================
 * 目的：把「当前授权实测能拿到、但原有广告同步器未覆盖」的只读数据补齐，
 *       落到 tiktok_marketing_extras / tiktok_marketing_report_rows /
 *       tiktok_marketing_sync_status 三张表，供 TikTok 广告（Marketing）页展示。
 *
 * ★ 口径纪律
 *   1. 本服务只存 Marketing API 的原始维度、指标与元数据，**不参与经营口径推导**，
 *      不改 tiktok_shop_daily / tiktok_ads_daily 等已锁口径的表。
 *   2. 每个数据集独立 try/catch，单项失败只记录原因，不中断主报表同步，
 *      也不伪造空数据充当「已同步成功」。
 *   3. 只读操作，绝不调用任何写端点。
 */

const { buildUpsert } = require('./tiktok-data-repository');

/** 单次请求上限与报表分窗上限（平台硬限制 30 天）。 */
const PAGE_SIZE = 100;
const MAX_REPORT_DAYS = 30;
const MAX_PAGES = 50;
const MAX_ROWS_PER_STATEMENT = 300;

/** 与 src/tiktok-marketing-sync-runner.js 的 INTEGRATED_METRICS 同源（21 项实测可用指标）。 */
const INTEGRATED_METRICS = Object.freeze([
  'spend', 'impressions', 'clicks', 'ctr', 'cpc', 'cpm', 'reach', 'frequency',
  'conversion', 'cost_per_conversion', 'conversion_rate', 'total_purchase_value',
  'video_play_actions', 'video_watched_2s', 'video_watched_6s',
  'likes', 'comments', 'shares', 'follows', 'profile_visits', 'live_views',
]);

/** 全部扩展数据集（供前端展示覆盖范围与同步状态）。 */
const DATASETS = Object.freeze([
  'stores',
  'store_products',
  'adgroups',
  'ads',
  'identities',
  'advertiser_list',
  'assets',
  'video_performance',
  'integrated_adgroup_daily',
  'integrated_ad_daily',
  'audience_daily',
]);

/** 把日期区间拆成不超过 30 天的窗口。 */
function splitWindows(startDate, endDate, maxDays = MAX_REPORT_DAYS) {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return [];
  }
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

/** 从响应里取列表（平台不同端点返回 list / store_list / identity_list / rows）。 */
function pickList(data, keys = ['list', 'store_list', 'store_products', 'identity_list', 'rows']) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

/** 翻页拉完一个只读端点；返回原始行数组。 */
async function fetchAllPages(fetchOne) {
  const rows = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = await fetchOne(page);
    const batch = pickList(data);
    rows.push(...batch);
    const pageInfo = data && data.page_info;
    const totalPage = Number(pageInfo && pageInfo.total_page);
    if (!batch.length || !Number.isFinite(totalPage) || page >= totalPage) break;
  }
  return rows;
}

/** 校验并规范化日期。 */
function normalizeDate(value) {
  if (!value) return null;
  const text = String(value);
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

/** 从 dimensions 里取事件日期。 */
function eventDateOf(dimensions) {
  return normalizeDate(
    dimensions && (dimensions.stat_time_day || dimensions.event_date || dimensions.day),
  );
}

/** 把一行报表拆成 dimensions / metrics。 */
function splitReportRow(row) {
  const dimensions = (row && row.dimensions && typeof row.dimensions === 'object') ? row.dimensions : {};
  const metrics = (row && row.metrics && typeof row.metrics === 'object') ? row.metrics : {};
  return { dimensions, metrics };
}

/** 稳定 dimension_key，含全部维度，避免不同维度组合互相覆盖。 */
function dimensionKeyOf(dimensions) {
  return Object.keys(dimensions).sort().map(key => `${key}=${String(dimensions[key])}`).join('&') || 'all';
}

/** JSONB 分片 upsert。 */
async function chunkedUpsert(pool, args, rows) {
  for (let offset = 0; offset < rows.length; offset += MAX_ROWS_PER_STATEMENT) {
    const upsert = buildUpsert({ ...args, rows: rows.slice(offset, offset + MAX_ROWS_PER_STATEMENT) });
    if (!upsert) continue;
    await pool.query(upsert.sql, upsert.params);
  }
  return rows.length;
}

/** 错误码提取（保留平台原始 code 供页面如实展示）。 */
function errorInfo(error) {
  const code = (error && (error.code || error.kind)) ? String(error.code || error.kind) : null;
  const message = (error && error.message) ? String(error.message).slice(0, 400) : String(error || 'unknown error');
  return { code, message };
}

class TikTokMarketingExtrasService {
  /**
   * @param {object} options
   * @param {object} options.pool pg 连接池
   * @param {object} options.client TikTokMarketingClient
   * @param {(args: {advertiserId: string}) => Promise<string>} options.accessTokenProvider
   * @param {object} [options.env]
   * @param {Function} [options.now]
   */
  constructor({ pool, client, accessTokenProvider, env = process.env, now = () => new Date() } = {}) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    if (!client) throw new Error('marketing client is required');
    if (typeof accessTokenProvider !== 'function') throw new Error('accessTokenProvider is required');
    this.pool = pool;
    this.client = client;
    this.accessTokenProvider = accessTokenProvider;
    this.env = env;
    this.now = now;
  }

  /**
   * 同步单个广告账户的全部扩展数据集。
   *
   * @param {object} options
   * @param {string} options.advertiserId
   * @param {string} [options.startDate]
   * @param {string} [options.endDate]
   * @param {boolean} [options.includeAdvertiserList] 是否顺带拉应用授权账户清单（全批一次即可）
   * @returns {Promise<object>} { advertiserId, datasets, written, failedCount }
   */
  async syncAdvertiser({
    advertiserId,
    startDate,
    endDate,
    includeAdvertiserList = false,
  } = {}) {
    if (!advertiserId) throw new Error('advertiserId is required');
    const accessToken = await this.accessTokenProvider({ advertiserId: String(advertiserId) });
    const advertiser = String(advertiserId);
    const nowIso = this.now().toISOString();
    const dates = {
      startDate: normalizeDate(startDate) || new Date(this.now().getTime() - 13 * 86400000).toISOString().slice(0, 10),
      endDate: normalizeDate(endDate) || nowIso.slice(0, 10),
    };
    const windows = splitWindows(dates.startDate, dates.endDate);

    // 每个数据集的结果：{ dataset, ok, count, code, message }
    const results = [];
    const extrasRows = [];
    const reportRows = [];
    let advertiserListRows = [];
    let storesCache = null;
    let adsCache = null;

    const runDataset = async (dataset, fn) => {
      try {
        const outcome = await fn();
        const rows = Array.isArray(outcome) ? outcome : (outcome && outcome.rows ? outcome.rows : []);
        if (Array.isArray(outcome) && outcome.advertiserList) advertiserListRows = outcome.advertiserList;
        results.push({ dataset, ok: true, count: rows.length, code: null, message: null });
        return rows;
      } catch (error) {
        const info = errorInfo(error);
        results.push({ dataset, ok: false, count: 0, code: info.code, message: info.message });
        return [];
      }
    };

    const pushExtras = (dataset, rows, idOf) => {
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const itemId = String(idOf(row));
        if (!itemId || itemId === 'undefined') continue;
        extrasRows.push({
          advertiser_id: advertiser,
          dataset,
          item_id: itemId,
          payload: row,
          raw_json: row,
          synced_at: nowIso,
        });
      }
    };

    const pushReports = (dataset, rows) => {
      for (const raw of rows) {
        const { dimensions, metrics } = splitReportRow(raw);
        const eventDate = eventDateOf(dimensions);
        if (!eventDate) continue;
        reportRows.push({
          advertiser_id: advertiser,
          dataset,
          event_date: eventDate,
          dimension_key: dimensionKeyOf(dimensions),
          dimensions,
          metrics,
          raw_json: raw,
          synced_at: nowIso,
        });
      }
    };

    // 1. GMV Max 绑定店铺
    const stores = await runDataset('stores', async () => {
      storesCache = await fetchAllPages(page => this.client.gmvMaxStoreList({ accessToken, advertiserId: advertiser, page, pageSize: PAGE_SIZE }));
      return storesCache;
    });
    pushExtras('stores', stores, row => row.store_id || row.store_code);

    // 2. GMV Max 可投商品 SPU（必填 bc_id，从店铺授权 BC 取得）
    await runDataset('store_products', async () => {
      const out = [];
      const storeList = storesCache || stores;
      for (const store of storeList) {
        const storeId = store && (store.store_id || store.store_code);
        if (!storeId) continue;
        const bcId = (store.store_authorized_bc_info && store.store_authorized_bc_info.bc_id)
          || store.store_authorized_bc_id;
        if (!bcId) continue;
        const items = await fetchAllPages(page => this.client.storeProducts({
          accessToken, advertiserId: advertiser, storeId: String(storeId), bcId: String(bcId), page, pageSize: PAGE_SIZE,
        }));
        for (const item of items) out.push({ ...item, store_id: String(storeId), bc_id: String(bcId) });
      }
      return out;
    }).then(rows => pushExtras('store_products', rows, row => `${row.store_id}|${row.item_group_id || row.product_id || row.title || row.quantity}`));

    // 3. 广告组元数据
    await runDataset('adgroups', async () => fetchAllPages(page => this.client.adgroups({
      accessToken, advertiserId: advertiser, page, pageSize: PAGE_SIZE,
    }))).then(rows => pushExtras('adgroups', rows, row => row.adgroup_id));

    // 4. 广告元数据
    await runDataset('ads', async () => {
      adsCache = await fetchAllPages(page => this.client.ads({
        accessToken, advertiserId: advertiser, page, pageSize: PAGE_SIZE,
      }));
      return adsCache;
    }).then(rows => pushExtras('ads', rows, row => row.ad_id));

    // 5. 身份 / 主页
    await runDataset('identities', async () => fetchAllPages(page => this.client.identities({
      accessToken, advertiserId: advertiser, page, pageSize: PAGE_SIZE,
    }))).then(rows => pushExtras('identities', rows, row => row.identity_id));

    // 6. 应用授权账户清单（只读一次，需 app_id + secret）
    if (includeAdvertiserList) {
      await runDataset('advertiser_list', async () => {
        const appId = String(this.env.TIKTOK_MARKETING_APP_ID || '').trim();
        const secret = String(this.env.TIKTOK_MARKETING_APP_SECRET || '').trim();
        if (!appId || !secret) throw new Error('TIKTOK_MARKETING_APP_ID / SECRET 未配置');
        const data = await this.client.advertiserList({ accessToken, appId, secret });
        const list = pickList(data);
        advertiserListRows = list;
        return list;
      });
    }

    // 7. 素材库（视频 + 图片；空素材库如实记 0 行）
    await runDataset('assets', async () => {
      const video = await fetchAllPages(page => this.client.assetVideosSearch({
        accessToken, advertiserId: advertiser, page, pageSize: PAGE_SIZE,
      }));
      const image = await fetchAllPages(page => this.client.assetImagesSearch({
        accessToken, advertiserId: advertiser, page, pageSize: PAGE_SIZE,
      }));
      const out = [
        ...video.map(row => ({ ...row, asset_type: 'video' })),
        ...image.map(row => ({ ...row, asset_type: 'image' })),
      ];
      // 有素材时进一步补全详情
      const videoIds = video.map(row => row.video_id).filter(Boolean).slice(0, 60);
      if (videoIds.length) {
        try {
          const info = await this.client.assetVideoInfo({ accessToken, advertiserId: advertiser, videoIds });
          const infoMap = new Map(pickList(info, ['list', 'videos']).map(item => [String(item.video_id), item]));
          for (const row of out) {
            if (row.asset_type === 'video' && infoMap.has(String(row.video_id))) {
              row.detail = infoMap.get(String(row.video_id));
            }
          }
        } catch { /* 详情补全失败不影响素材清单 */ }
      }
      const imageIds = image.map(row => row.image_id).filter(Boolean).slice(0, 60);
      if (imageIds.length) {
        try {
          const info = await this.client.assetImageInfo({ accessToken, advertiserId: advertiser, imageIds });
          const infoMap = new Map(pickList(info, ['list', 'images']).map(item => [String(item.image_id), item]));
          for (const row of out) {
            if (row.asset_type === 'image' && infoMap.has(String(row.image_id))) {
              row.detail = infoMap.get(String(row.image_id));
            }
          }
        } catch { /* 详情补全失败不影响素材清单 */ }
      }
      return out;
    }).then(rows => pushExtras('assets', rows, row => row.video_id || row.image_id || row.id));

    // 8. 视频表现报表（需 filtering 为对象且含 campaign_ids/adgroup_ids/ad_ids）
    await runDataset('video_performance', async () => {
      const adIds = (adsCache || ads).map(row => row.ad_id).filter(Boolean).slice(0, 100);
      if (!adIds.length) return [];
      const out = [];
      for (const win of windows) {
        const data = await this.client.videoPerformance({
          accessToken, advertiserId: advertiser,
          dimensions: ['stat_time_day'],
          metrics: ['video_play_actions', 'video_watched_2s', 'video_watched_6s', 'likes', 'comments', 'shares'],
          filtering: { ad_ids: adIds.map(String) },
          startDate: win.startDate, endDate: win.endDate, page: 1, pageSize: PAGE_SIZE,
        });
        out.push(...pickList(data));
      }
      return out;
    }).then(rows => pushExtras('video_performance', rows, row => `${eventDateOf(row.dimensions) || 'day'}|${dimensionKeyOf(row.dimensions || {})}`));

    // 9. 广告组级整合报表（21 指标）
    await runDataset('integrated_adgroup_daily', async () => {
      const out = [];
      for (const win of windows) {
        const rows = await fetchAllPages(page => this.client.integratedReport({
          accessToken, advertiserId: advertiser, reportType: 'BASIC',
          dataLevel: 'AUCTION_ADGROUP',
          dimensions: ['stat_time_day', 'adgroup_id'],
          metrics: INTEGRATED_METRICS,
          startDate: win.startDate, endDate: win.endDate, page, pageSize: PAGE_SIZE,
        }));
        out.push(...rows);
      }
      return out;
    }).then(rows => pushReports('integrated_adgroup_daily', rows));

    // 10. 广告级整合报表（21 指标）
    await runDataset('integrated_ad_daily', async () => {
      const out = [];
      for (const win of windows) {
        const rows = await fetchAllPages(page => this.client.integratedReport({
          accessToken, advertiserId: advertiser, reportType: 'BASIC',
          dataLevel: 'AUCTION_AD',
          dimensions: ['stat_time_day', 'ad_id'],
          metrics: INTEGRATED_METRICS,
          startDate: win.startDate, endDate: win.endDate, page, pageSize: PAGE_SIZE,
        }));
        out.push(...rows);
      }
      return out;
    }).then(rows => pushReports('integrated_ad_daily', rows));

    // 11. 受众画像报表（年龄维度）
    await runDataset('audience_daily', async () => {
      const out = [];
      for (const win of windows) {
        const rows = await fetchAllPages(page => this.client.integratedReport({
          accessToken, advertiserId: advertiser, reportType: 'AUDIENCE',
          dataLevel: 'AUCTION_ADVERTISER',
          dimensions: ['stat_time_day', 'age'],
          metrics: ['spend', 'impressions', 'clicks', 'ctr', 'cpc', 'cpm', 'reach', 'frequency', 'conversion'],
          startDate: win.startDate, endDate: win.endDate, page, pageSize: PAGE_SIZE,
        }));
        out.push(...rows);
      }
      return out;
    }).then(rows => pushReports('audience_daily', rows));

    // 落库：元数据 / 报表 / 同步状态三张表各自独立，互不覆盖。
    const dedupedExtras = [...new Map(extrasRows.map(row => [
      `${row.advertiser_id}|${row.dataset}|${row.item_id}`, row,
    ])).values()];
    const dedupedReports = [...new Map(reportRows.map(row => [
      `${row.advertiser_id}|${row.dataset}|${row.event_date}|${row.dimension_key}`, row,
    ])).values()];

    let written = 0;
    try {
      written += await chunkedUpsert(this.pool, {
        table: 'tiktok_marketing_extras',
        columns: ['advertiser_id', 'dataset', 'item_id', 'payload', 'raw_json', 'synced_at'],
        conflictColumns: ['advertiser_id', 'dataset', 'item_id'],
        updateColumns: ['payload', 'raw_json', 'synced_at'],
        casts: { payload: '::jsonb', raw_json: '::jsonb' },
      }, dedupedExtras);
    } catch (error) {
      results.push({ dataset: 'tiktok_marketing_extras', ok: false, count: 0, ...errorInfo(error) });
    }

    try {
      written += await chunkedUpsert(this.pool, {
        table: 'tiktok_marketing_report_rows',
        columns: ['advertiser_id', 'dataset', 'event_date', 'dimension_key', 'dimensions', 'metrics', 'raw_json', 'synced_at'],
        conflictColumns: ['advertiser_id', 'dataset', 'event_date', 'dimension_key'],
        updateColumns: ['dimensions', 'metrics', 'raw_json', 'synced_at'],
        casts: { dimensions: '::jsonb', metrics: '::jsonb', raw_json: '::jsonb' },
      }, dedupedReports);
    } catch (error) {
      results.push({ dataset: 'tiktok_marketing_report_rows', ok: false, count: 0, ...errorInfo(error) });
    }

    // 授权账户清单按 advertiser_id 落库。
    try {
      if (advertiserListRows.length) {
        written += await chunkedUpsert(this.pool, {
          table: 'tiktok_marketing_extras',
          columns: ['advertiser_id', 'dataset', 'item_id', 'payload', 'raw_json', 'synced_at'],
          conflictColumns: ['advertiser_id', 'dataset', 'item_id'],
          updateColumns: ['payload', 'raw_json', 'synced_at'],
          casts: { payload: '::jsonb', raw_json: '::jsonb' },
        }, advertiserListRows.map(row => ({
          advertiser_id: advertiser,
          dataset: 'advertiser_list',
          item_id: String(row.advertiser_id),
          payload: row,
          raw_json: row,
          synced_at: nowIso,
        })));
      }
    } catch (error) {
      results.push({ dataset: 'advertiser_list', ok: false, count: 0, ...errorInfo(error) });
    }

    for (const item of results) {
      try {
        await this.pool.query(
          `INSERT INTO tiktok_marketing_sync_status (advertiser_id, dataset, ok, row_count, code, message, synced_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (advertiser_id, dataset) DO UPDATE SET
             ok=EXCLUDED.ok, row_count=EXCLUDED.row_count, code=EXCLUDED.code,
             message=EXCLUDED.message, synced_at=EXCLUDED.synced_at`,
          [advertiser, item.dataset, Boolean(item.ok), Number(item.count || 0), item.code || null, item.message || null, nowIso],
        );
      } catch { /* 状态写不进去不影响已落库的数据 */ }
    }

    return {
      advertiserId: advertiser,
      datasets: results,
      written,
      failedCount: results.filter(item => !item.ok).length,
    };
  }

  /**
   * 批量同步所有已授权广告账户（与 sync-runner 共用 token 刷新逻辑）。
   *
   * @param {object} options
   * @param {Array<string|number>} [options.advertiserIds]
   * @param {string} [options.startDate]
   * @param {string} [options.endDate]
   */
  async syncAll({ advertiserIds = [], startDate, endDate } = {}) {
    let targets = advertiserIds.map(id => String(id)).filter(Boolean);
    if (!targets.length) {
      const result = await this.pool.query('SELECT DISTINCT advertiser_id FROM tiktok_marketing_tokens');
      targets = result.rows.map(row => String(row.advertiser_id));
    }
    const results = [];
    for (let index = 0; index < targets.length; index += 1) {
      try {
        results.push(await this.syncAdvertiser({
          advertiserId: targets[index],
          startDate,
          endDate,
          includeAdvertiserList: index === 0,
        }));
      } catch (error) {
        results.push({
          advertiserId: targets[index],
          datasets: [{ dataset: 'sync', ok: false, count: 0, ...errorInfo(error) }],
          written: 0,
          failedCount: 1,
        });
      }
    }
    return {
      advertiserCount: targets.length,
      written: results.reduce((sum, item) => sum + (item.written || 0), 0),
      failedCount: results.reduce((sum, item) => sum + (item.failedCount || 0), 0),
      results,
    };
  }

  /**
   * 查询已落库的全部扩展数据，含已有账户/计划表的全量原始字段。
   *
   * @param {object} [options]
   * @param {Array<string>} [options.advertiserIds]
   * @param {string} [options.startDate]
   * @param {string} [options.endDate]
   */
  async query({ advertiserIds = [], startDate, endDate } = {}) {
    const [extras, reports, status, advertisers, campaigns] = await Promise.all([
      this.pool.query(
        `SELECT advertiser_id, dataset, item_id, payload, raw_json, synced_at
           FROM tiktok_marketing_extras
           ORDER BY dataset, advertiser_id, synced_at DESC`,
      ),
      this.pool.query(
        `SELECT advertiser_id, dataset, event_date, dimensions, metrics, raw_json, synced_at
           FROM tiktok_marketing_report_rows
          WHERE ($1::date IS NULL OR event_date >= $1::date)
            AND ($2::date IS NULL OR event_date <= $2::date)
          ORDER BY event_date DESC, dataset, advertiser_id`,
        [normalizeDate(startDate), normalizeDate(endDate)],
      ),
      this.pool.query(
        `SELECT advertiser_id, dataset, ok, row_count, code, message, synced_at
           FROM tiktok_marketing_sync_status
          ORDER BY dataset, advertiser_id`,
      ),
      this.pool.query(
        `SELECT advertiser_id, name, company, country, currency, timezone, status,
                account_type, balance, raw_json, synced_at
           FROM tiktok_ads_advertisers ORDER BY advertiser_id`,
      ),
      this.pool.query(
        `SELECT advertiser_id, campaign_id, campaign_name, objective_type,
                operation_status, secondary_status, campaign_type, budget,
                budget_mode, create_time, modify_time, raw_json, synced_at
           FROM tiktok_ads_campaigns ORDER BY advertiser_id, campaign_id`,
      ),
    ]);

    const filterIds = advertiserIds.map(id => String(id)).filter(Boolean);
    const allow = row => !filterIds.length || filterIds.includes(String(row.advertiser_id));

    return {
      datasets: DATASETS,
      extras: extras.rows.filter(allow),
      reports: reports.rows.filter(allow),
      status: status.rows.filter(allow),
      rawFields: {
        advertisers: advertisers.rows.filter(allow),
        campaigns: campaigns.rows.filter(allow),
      },
      startDate: normalizeDate(startDate) || null,
      endDate: normalizeDate(endDate) || null,
      generatedAt: this.now().toISOString(),
    };
  }
}

module.exports = {
  DATASETS,
  INTEGRATED_METRICS,
  TikTokMarketingExtrasService,
  splitWindows,
  pickList,
  dimensionKeyOf,
};
