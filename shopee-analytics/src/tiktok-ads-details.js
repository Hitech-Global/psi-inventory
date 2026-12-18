'use strict';

/**
 * TikTok 广告全量明细聚合（纯函数，不碰数据库、不发请求）。
 * ============================================================================================
 * 把 tiktok-ads-repository 读出的两类行（广告账户级 / 计划级）整理成诊断页可以直接渲染的
 * 结构：账户信息 + 两套口径的全部指标 + 每日明细 + 计划明细。
 *
 * ★ 口径纪律
 *   paid_only（整合报表）与 platform_attributed（GMV Max）各自聚合，**绝不相加**：
 *     - paid_only：21 个指标（花费/曝光/点击/CTR/CPC/CPM/触达/频次/转化/单次转化成本/
 *       转化率/总购买价值 + 视频播放/2s/6s/点赞/评论/分享/关注/主页访问/直播观看）
 *     - platform_attributed：GMV Max 的 cost（落库列 spend）/ gross_revenue / orders
 *   汇总行的比值一律用「汇总后的分子 ÷ 汇总后的分母」重新计算，不拿每日比值求平均。
 */

const PAID_ADDITIVE_FIELDS = Object.freeze([
  'spend', 'impressions', 'clicks', 'reach', 'conversion', 'totalPurchaseValue',
  'videoPlayActions', 'videoWatched2s', 'videoWatched6s',
  'likes', 'comments', 'shares', 'follows', 'profileVisits', 'liveViews',
]);

const PAID_FIELDS = Object.freeze([
  'spend', 'impressions', 'clicks', 'reach', 'frequency', 'ctr', 'cpc', 'cpm',
  'conversion', 'costPerConversion', 'conversionRate', 'totalPurchaseValue',
  'videoPlayActions', 'videoWatched2s', 'videoWatched6s',
  'likes', 'comments', 'shares', 'follows', 'profileVisits', 'liveViews',
]);

const GMV_FIELDS = Object.freeze(['spend', 'grossRevenue', 'orders']);

function hasValue(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function addValues(a, b) {
  if (!hasValue(a) && !hasValue(b)) return null;
  return (hasValue(a) ? a : 0) + (hasValue(b) ? b : 0);
}

/** 安全相除：分母缺失或为 0 时给 null，不编造 0。 */
function divide(numerator, denominator, multiplier = 1) {
  if (!hasValue(numerator) || !hasValue(denominator) || denominator === 0) return null;
  return (numerator / denominator) * multiplier;
}

function sumField(rows, field) {
  let total = null;
  for (const row of rows) {
    if (!row) continue;
    const value = toNumber(row[field]);
    if (value === null) continue;
    total = (total === null ? 0 : total) + value;
  }
  return total;
}

/** 一行 paid 指标只挑 21 个指标字段，避免把别的口径的列带进来。 */
function pickPaidMetrics(row) {
  const out = {};
  for (const field of PAID_FIELDS) out[field] = toNumber(row[field]);
  // 比率列缺失（例如同日多行合并后比率被置空）时用同一行的分子分母重算，不编造。
  if (out.frequency === null) out.frequency = divide(out.impressions, out.reach);
  if (out.ctr === null) out.ctr = divide(out.clicks, out.impressions, 100);
  if (out.cpc === null) out.cpc = divide(out.spend, out.clicks);
  if (out.cpm === null) out.cpm = divide(out.spend, out.impressions, 1000);
  if (out.conversionRate === null) out.conversionRate = divide(out.conversion, out.clicks, 100);
  if (out.costPerConversion === null) out.costPerConversion = divide(out.spend, out.conversion);
  return out;
}

/** 一行 gmv max 指标。 */
function pickGmvMetrics(row) {
  const spend = toNumber(row.spend);
  const grossRevenue = toNumber(row.grossRevenue);
  const orders = toNumber(row.orders);
  return {
    spend,
    grossRevenue,
    orders,
    roas: divide(grossRevenue, spend),
  };
}

/**
 * 聚合一组 paid 行的区间汇总。
 *
 * ★ 比值（CTR/CPC/CPM/频次/转化率/单次转化成本）由汇总后的分子分母重新计算。
 *   CTR 与转化率按 TikTok 报表的口径以「百分比数值」输出（0.01 表示 0.01%），
 *   与接口逐日返回的 ctr / conversion_rate 保持一致。
 */
function aggregatePaid(rows = []) {
  const totals = {};
  for (const field of PAID_FIELDS) totals[field] = null;
  if (!rows.length) return totals;
  for (const field of PAID_ADDITIVE_FIELDS) totals[field] = sumField(rows, field);
  const spend = totals.spend;
  const impressions = totals.impressions;
  const clicks = totals.clicks;
  const reach = totals.reach;
  const conversion = totals.conversion;
  totals.frequency = divide(impressions, reach);
  totals.ctr = divide(clicks, impressions, 100);
  totals.cpc = divide(spend, clicks);
  totals.cpm = divide(spend, impressions, 1000);
  totals.conversionRate = divide(conversion, clicks, 100);
  totals.costPerConversion = divide(spend, conversion);
  return totals;
}

/** 聚合一组 gmv max 行的区间汇总。 */
function aggregateGmvMax(rows = []) {
  const totals = { spend: null, grossRevenue: null, orders: null, roas: null };
  if (!rows.length) return totals;
  totals.spend = sumField(rows, 'spend');
  totals.grossRevenue = sumField(rows, 'grossRevenue');
  totals.orders = sumField(rows, 'orders');
  totals.roas = divide(totals.grossRevenue, totals.spend);
  return totals;
}

function emptyPaid() {
  const out = {};
  for (const field of PAID_FIELDS) out[field] = null;
  return out;
}

/**
 * 把账户级 / 计划级日明细整理成「日期 → { paid, gmvMax }」。
 *
 * @param {Array<object>} rows 账户级或计划级明细行
 * @returns {Array<object>}
 */
function buildDailyRows(rows = []) {
  const byDate = new Map();
  for (const row of rows) {
    if (!row.eventDate) continue;
    const entry = byDate.get(row.eventDate) || {
      eventDate: row.eventDate,
      currency: row.currency || null,
      paid: null,
      gmvMax: null,
    };
    if (!entry.currency && row.currency && row.currency !== 'UNKNOWN') entry.currency = row.currency;
    if (row.source === 'gmv_max_report' || row.attributionBasis === 'platform_attributed') {
      entry.gmvMax = pickGmvMetrics(row);
    } else {
      entry.paid = pickPaidMetrics(row);
    }
    byDate.set(row.eventDate, entry);
  }
  return [...byDate.values()].sort((a, b) => String(a.eventDate).localeCompare(String(b.eventDate)));
}

/**
 * 生成诊断页的「全量广告数据」区块。
 *
 * @param {object} options
 * @param {Array<object>} [options.advertiserRows] tiktok_ads_daily 行（账户级）
 * @param {Array<object>} [options.campaignDailyRows] tiktok_ads_campaign_daily 行
 * @param {Array<object>} [options.campaigns] tiktok_ads_campaigns 行
 * @param {Array<object>} [options.advertisers] tiktok_ads_advertisers 行
 * @param {string} [options.startDate]
 * @param {string} [options.endDate]
 * @returns {object}
 */
function buildAdsDetails({
  advertiserRows = [],
  campaignDailyRows = [],
  campaigns = [],
  advertisers = [],
  startDate = null,
  endDate = null,
} = {}) {
  const advertiserMeta = new Map();
  for (const row of advertisers) {
    if (row && row.advertiserId) advertiserMeta.set(String(row.advertiserId), row);
  }
  const advertiserIds = new Set([
    ...advertiserMeta.keys(),
    ...advertiserRows.map(row => String(row.advertiserId)),
    ...campaignDailyRows.map(row => String(row.advertiserId)),
  ]);

  const campaignMetaByAdvertiser = new Map();
  for (const row of campaigns) {
    if (!row || !row.advertiserId || !row.campaignId) continue;
    const key = String(row.advertiserId);
    const list = campaignMetaByAdvertiser.get(key) || [];
    list.push(row);
    campaignMetaByAdvertiser.set(key, list);
  }

  const sortedAdvertiserIds = [...advertiserIds].sort();
  const resultAdvertisers = [];
  let overallCurrency = null;
  let latestSyncedAt = null;

  for (const advertiserId of sortedAdvertiserIds) {
    const meta = advertiserMeta.get(advertiserId) || {};
    const accountRows = advertiserRows.filter(row => String(row.advertiserId) === advertiserId);
    const campaignRows = campaignDailyRows.filter(row => String(row.advertiserId) === advertiserId);
    const paidAccountRows = accountRows.filter(row => row.source === 'integrated_report' || row.attributionBasis === 'paid_only');
    const gmvAccountRows = accountRows.filter(row => row.source === 'gmv_max_report' || row.attributionBasis === 'platform_attributed');

    const currency = meta.currency
      || (paidAccountRows.find(row => row.currency && row.currency !== 'UNKNOWN') || {}).currency
      || (gmvAccountRows.find(row => row.currency && row.currency !== 'UNKNOWN') || {}).currency
      || null;
    if (!overallCurrency && currency) overallCurrency = currency;

    for (const row of [...accountRows, ...campaignRows]) {
      if (row.syncedAt && (!latestSyncedAt || new Date(row.syncedAt) > new Date(latestSyncedAt))) {
        latestSyncedAt = row.syncedAt;
      }
    }

    // 计划维度：元数据（/campaign/get/）与每日数据按 campaignId 合并。
    const campaignsForAdvertiser = new Map();
    for (const metaRow of campaignMetaByAdvertiser.get(advertiserId) || []) {
      campaignsForAdvertiser.set(String(metaRow.campaignId), { meta: metaRow, rows: [] });
    }
    for (const row of campaignRows) {
      const campaignId = String(row.campaignId);
      const entry = campaignsForAdvertiser.get(campaignId) || { meta: null, rows: [] };
      entry.rows.push(row);
      campaignsForAdvertiser.set(campaignId, entry);
    }

    const campaignList = [...campaignsForAdvertiser.entries()].map(([campaignId, entry]) => {
      const metaRow = entry.meta || {};
      const rows = entry.rows;
      const paidCampaignRows = rows.filter(row => row.source === 'integrated_report' || row.attributionBasis === 'paid_only');
      const gmvCampaignRows = rows.filter(row => row.source === 'gmv_max_report' || row.attributionBasis === 'platform_attributed');
      const hasPaid = paidCampaignRows.length > 0;
      const hasGmv = gmvCampaignRows.length > 0;
      return {
        advertiserId,
        campaignId,
        campaignName: metaRow.campaignName || null,
        objectiveType: metaRow.objectiveType || null,
        operationStatus: metaRow.operationStatus || null,
        secondaryStatus: metaRow.secondaryStatus || null,
        campaignType: metaRow.campaignType || null,
        budget: toNumber(metaRow.budget),
        budgetMode: metaRow.budgetMode || null,
        createTime: metaRow.createTime || null,
        modifyTime: metaRow.modifyTime || null,
        currency,
        totals: {
          paid: hasPaid ? aggregatePaid(paidCampaignRows) : emptyPaid(),
          gmvMax: hasGmv ? aggregateGmvMax(gmvCampaignRows) : { spend: null, grossRevenue: null, orders: null, roas: null },
        },
        daily: buildDailyRows(rows),
      };
    }).sort((a, b) => {
      const aName = a.campaignName || a.campaignId;
      const bName = b.campaignName || b.campaignId;
      return String(aName).localeCompare(String(bName));
    });

    resultAdvertisers.push({
      advertiserId,
      name: meta.name || null,
      company: meta.company || null,
      country: meta.country || null,
      currency,
      timezone: meta.timezone || null,
      status: meta.status || null,
      accountType: meta.accountType || null,
      balance: toNumber(meta.balance),
      syncedAt: meta.syncedAt || latestSyncedAt || null,
      totals: {
        paid: paidAccountRows.length ? aggregatePaid(paidAccountRows) : emptyPaid(),
        gmvMax: gmvAccountRows.length
          ? aggregateGmvMax(gmvAccountRows)
          : { spend: null, grossRevenue: null, orders: null, roas: null },
      },
      daily: buildDailyRows(accountRows),
      campaigns: campaignList,
    });
  }

  const allPaidRows = advertiserRows.filter(row => row.source === 'integrated_report' || row.attributionBasis === 'paid_only');
  const allGmvRows = advertiserRows.filter(row => row.source === 'gmv_max_report' || row.attributionBasis === 'platform_attributed');
  // 同一家店绑了不同币种的广告账户时，跨账户的合计没有意义 —— 页面据此隐藏汇总、只按账户看。
  const distinctCurrencies = new Set(
    resultAdvertisers.map(item => item.currency).filter(code => code && code !== 'UNKNOWN'),
  );

  return {
    startDate,
    endDate,
    currency: overallCurrency,
    currencyMixed: distinctCurrencies.size > 1,
    syncedAt: latestSyncedAt,
    hasData: advertiserRows.length > 0 || campaignDailyRows.length > 0,
    advertiserCount: resultAdvertisers.length,
    campaignCount: resultAdvertisers.reduce((sum, item) => sum + item.campaigns.length, 0),
    totals: {
      paid: allPaidRows.length ? aggregatePaid(allPaidRows) : emptyPaid(),
      gmvMax: allGmvRows.length
        ? aggregateGmvMax(allGmvRows)
        : { spend: null, grossRevenue: null, orders: null, roas: null },
    },
    advertisers: resultAdvertisers,
  };
}

module.exports = {
  PAID_FIELDS,
  GMV_FIELDS,
  aggregatePaid,
  aggregateGmvMax,
  buildAdsDetails,
  buildDailyRows,
};
