'use strict';

/**
 * 系统优化路线图（P0–P3）的数据接口层。
 *
 * 设计原则：
 *   1. 集中在这里做，不去改 app.js / http-router.js 那两个巨型文件 ——
 *      它们已经几千行，任何插入都有碰坏别的接口的风险。
 *   2. 每个接口都返回「数据 + 口径 + 来源等级 + 状态原因码」，
 *      让前端能照着画出「为什么是这个数、为什么这里空着」。
 *   3. 空结果不是失败：没有数据的格子明确说是哪种空（授权缺/没同步/无端点/结算中），
 *      不让一个「—」替所有情况背锅。
 *
 * 来源等级（跟报告一致）：
 *   A = 系统内部一手（数据库统计 / 授权表）
 *   B = 平台官方端点/文档或实测接口结论
 *   C = 页面呈现与代码核对
 */

const express = require('express');
const { buildRateMap, convertToCny, convertMoneyMap, fxMeta } = require('./exchange-rate-service');
const { ExchangeRateRepository } = require('./exchange-rate-repository');
const { resolveShopCurrency } = require('./shop-currency');
const { attachProductMedia } = require('./shopee-product-media');

// 数据域定义：一个店铺 × 一个数据域 = 健康度矩阵里的一格。
// dateCol / syncCol 按各表真实列名配置（schema.sql 核对过）：
//   - 日表普遍是 event_date；
//   - 订单表没有 date 列（用 update_time），订单费用表既无 date 也无 synced_at。
const DATA_DOMAINS = Object.freeze([
  { key: 'orders', label: '订单', table: 'shopee_orders', dateCol: null, syncCol: 'synced_at', source: 'api', grade: 'A', needs: null },
  { key: 'orderFees', label: '订单费用', table: 'shopee_order_fees', dateCol: null, syncCol: null, source: 'api', grade: 'A', needs: null },
  { key: 'gms', label: '广告日数据', table: 'shopee_ad_campaign_daily', dateCol: 'event_date', syncCol: 'synced_at', source: 'api', grade: 'A', needs: null },
  { key: 'productAds', label: '商品广告', table: 'shopee_ad_item_daily', dateCol: 'event_date', syncCol: 'synced_at', source: 'api', grade: 'A', needs: null },
  { key: 'shopBi', label: '店铺 BI/访客', table: 'shopee_shop_bi_daily', dateCol: 'event_date', syncCol: 'synced_at', source: 'import', grade: 'A', needs: 'brand_portal' },
  { key: 'traffic', label: '访客导入', table: 'shopee_product_traffic_daily', dateCol: 'event_date', syncCol: 'synced_at', source: 'import', grade: 'A', needs: 'brand_portal' },
  { key: 'health', label: '店铺健康', table: 'shopee_shop_health_daily', dateCol: 'event_date', syncCol: 'synced_at', source: 'api', grade: 'A', needs: null },
  { key: 'affiliate', label: '联盟营销', table: 'shopee_affiliate_daily', dateCol: 'event_date', syncCol: 'synced_at', source: 'api', grade: 'A', needs: null },
  { key: 'livestream', label: '直播日数据', table: 'shopee_shop_livestream_daily', dateCol: 'event_date', syncCol: 'synced_at', source: 'api', grade: 'A', needs: 'brand_portal' },
]);

const STATUS = Object.freeze({
  OK: 'ok',
  EMPTY: 'empty',
  NEEDS_BRAND_PORTAL: 'needs_brand_portal',
  NO_ENDPOINT: 'no_endpoint',
  NOT_SYNCED: 'not_synced',
  PENDING_SETTLEMENT: 'pending_settlement',
});

const STATUS_TEXT = Object.freeze({
  [STATUS.OK]: { label: '有数据', hint: '这个数据域已有记录' },
  [STATUS.EMPTY]: { label: '无数据', hint: '当前库里没有该数据域的记录' },
  [STATUS.NEEDS_BRAND_PORTAL]: { label: '需 Brand Portal', hint: '该数据由 Shopee Brand Portal 提供，店铺尚未授权，只能靠卖家中心导出导入' },
  [STATUS.NO_ENDPOINT]: { label: '无投放接口', hint: '平台没有开放对应的投放数据端点，只能卖家中心导出导入' },
  [STATUS.NOT_SYNCED]: { label: '未同步', hint: '今日同步尚未跑过' },
  [STATUS.PENDING_SETTLEMENT]: { label: '待结算', hint: '平台结算晚约两天，尚未落到库中' },
});

function isoDay(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

/**
 * P0-① 数据健康度矩阵：店铺 × 数据域。
 * 逐域独立查询 —— 一张表结构特殊（如订单费用无日期列）不影响其他域。
 * 列名全部来自 DATA_DOMAINS 常量白名单，不接受前端输入，无注入风险。
 */
async function buildHealthMatrix({ pool, shop }) {
  const shopId = shop.shopId;
  const cells = await Promise.all(DATA_DOMAINS.map(async (domain) => {
    const selects = ['count(*)::int AS cnt'];
    if (domain.syncCol) selects.push(`max(${domain.syncCol}) AS last_sync`);
    if (domain.dateCol) selects.push(`max(${domain.dateCol}) AS last_date`);
    const sql = `SELECT ${selects.join(', ')} FROM ${domain.table} WHERE shop_id=$1`;
    let row;
    try {
      const result = await pool.query(sql, [shopId]);
      row = result.rows && result.rows[0] ? result.rows[0] : { cnt: 0 };
    } catch (_) {
      row = { cnt: 0, unavailable: true };
    }
    const count = Number(row.cnt) || 0;
    let status = count > 0 ? STATUS.OK : STATUS.EMPTY;
    if (count === 0 && domain.needs === 'brand_portal') status = STATUS.NEEDS_BRAND_PORTAL;
    const text = STATUS_TEXT[status];
    return {
      key: domain.key,
      label: domain.label,
      status,
      statusLabel: text.label,
      hint: text.hint,
      rows: count,
      lastSyncAt: row.last_sync ? new Date(row.last_sync).toISOString() : null,
      lastDate: isoDay(row.last_date),
      source: domain.source,
      grade: domain.grade,
      unavailable: Boolean(row.unavailable),
    };
  }));
  return {
    shopId,
    shopName: shop.displayName,
    countryCode: shop.countryCode,
    brandCode: shop.brandCode,
    cells,
    okCount: cells.filter(c => c.status === STATUS.OK).length,
    gapCount: cells.filter(c => c.status !== STATUS.OK).length,
  };
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * P1-① 广告决策台：从商品广告日数据里挑出三类可执行动作。
 *   - waste：花了钱但零订单（浪费花费榜）
 *   - scale：ROAS 高、值得放量
 * 口径说明：这里用 broad（宽归因，含自然单），不是广告直接归因，
 *   所以只能当「线索」，不能当「广告带来的订单」。这一点必须写进口径。
 */
function parseDateParam(value) {
  const text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

async function buildAdDecisionBoard({ pool, days, shopIds, startDate, endDate }) {
  const start = parseDateParam(startDate);
  const end = parseDateParam(endDate);
  const useRange = Boolean(start && end && start <= end);
  const rangeDays = useRange
    ? Math.round((new Date(`${end}T00:00:00Z`) - new Date(`${start}T00:00:00Z`)) / 86400000) + 1
    : null;
  const windowDays = useRange
    ? rangeDays
    : (Number(days) > 0 ? Math.min(Number(days), 365) : 30);
  const params = [];
  let dateClause;
  if (useRange) {
    dateClause = 'event_date BETWEEN $1::date AND $2::date';
    params.push(start, end);
  } else {
    dateClause = 'event_date >= (CURRENT_DATE - $1::int)';
    params.push(windowDays);
  }
  let shopFilter = '';
  if (Array.isArray(shopIds) && shopIds.length) {
    shopFilter = ` AND shop_id = ANY($${params.length + 1}::bigint[])`;
    params.push(shopIds);
  }
  const sql = `
    SELECT shop_id, item_id,
           SUM(impressions)::bigint AS impressions,
           SUM(clicks)::bigint AS clicks,
           SUM(expense)::float8 AS expense,
           SUM(broad_orders)::bigint AS orders,
           SUM(broad_gmv)::float8 AS gmv
      FROM shopee_ad_item_daily
     WHERE ${dateClause}${shopFilter}
     GROUP BY shop_id, item_id
     HAVING SUM(expense) > 0`;
  let rows = [];
  try {
    const result = await pool.query(sql, params);
    rows = result.rows || [];
  } catch (_) {
    rows = [];
  }
  // ★ 花费是店铺所在市场的原币（IDR 店的两千万 ≠ 人民币两千万）：
  //   先按店铺档案推币种（档案没填就按国家推，见 shop-currency.js），
  //   再用系统设置里的汇率逐行折成人民币；没配汇率的保留原币、人民币记 null。
  const shopById = new Map();
  try {
    const shopFilterSql = Array.isArray(shopIds) && shopIds.length ? ' WHERE shop_id = ANY($1::bigint[])' : '';
    const s = await pool.query(
      `SELECT shop_id, country_code, currency FROM shopee_shop_profiles${shopFilterSql}`,
      shopFilterSql ? [shopIds] : []);
    for (const row of (s.rows || [])) shopById.set(Number(row.shop_id), row);
  } catch (_) { /* 店铺档案读不到 → 币种未知，不折算 */ }
  let rateMap = {};
  try {
    rateMap = buildRateMap(await new ExchangeRateRepository({ pool }).listRates());
  } catch (_) { /* 汇率表读不到 → 全部按未配置处理，显示原币 */ }
  const missing = new Set();
  let unknownCurrencyCount = 0;
  const enriched = rows.map(row => {
    const expense = num(row.expense);
    const gmv = num(row.gmv);
    const orders = num(row.orders);
    const shopId = Number(row.shop_id);
    const currency = resolveShopCurrency(shopById.get(shopId)) || null;
    if (!currency) unknownCurrencyCount += 1;
    return {
      shopId,
      itemId: Number(row.item_id),
      impressions: num(row.impressions),
      clicks: num(row.clicks),
      expense,
      expenseCny: currency ? convertToCny(expense, currency, rateMap, missing) : null,
      currency,
      orders,
      gmv,
      roas: expense > 0 ? gmv / expense : null,
      cpc: num(row.clicks) > 0 ? expense / num(row.clicks) : null,
    };
  });
  // 跨币种不能直接比原币数字：按折人民币后的花费降序，折不出来的排最后。
  const expenseRank = r => (r.expenseCny === null || r.expenseCny === undefined ? -Infinity : r.expenseCny);
  const waste = enriched
    .filter(r => r.orders === 0 && r.expense > 0)
    .sort((a, b) => expenseRank(b) - expenseRank(a))
    .slice(0, 20);
  const scale = enriched
    .filter(r => r.orders > 0 && r.roas !== null && r.roas >= 3)
    .sort((a, b) => b.roas - a.roas)
    .slice(0, 20);
  // 补上商品名与商品图：这一页原来只有 itemId，看不出是哪个商品。
  await Promise.all([
    attachProductMedia(pool, waste, { fillName: true }),
    attachProductMedia(pool, scale, { fillName: true }),
  ]);
  return {
    windowDays,
    windowStart: useRange ? start : null,
    windowEnd: useRange ? end : null,
    shopIds: Array.isArray(shopIds) ? shopIds : [],
    itemCount: enriched.length,
    waste,
    scale,
    rules: {
      waste: '近 N 天有花费、0 订单，按花费降序 —— 建议暂停或降出价，再查商品页。',
      scale: '近 N 天 ROAS ≥ 3、有订单，按 ROAS 降序 —— 建议检查预算/曝光是否受限后放量。',
    },
    grade: 'A',
    source: 'shopee_ad_item_daily 聚合',
    fx: fxMeta(rateMap, missing),
    unknownCurrencyCount,
    limitations: [
      'broad 口径为宽归因，含自然单，不等于广告直接带来的订单；这里只当线索，不当归因。',
      '设置变更回溯参见 /ad-decision/settings 接口；本榜不判断「改价后有没有变好」。',
      '花费按店铺所在市场币种（无币种时按国家推断）逐行折算为人民币；未配置汇率的币种不折算，显示原币。',
    ],
  };
}

/**
 * P1-① 设置变更回溯：哪些 campaign 最近频繁改设置。
 * 数据来自 shopee_ad_campaign_setting_history（observed_at 时间戳）。
 */
async function buildSettingChanges({ pool, days, shopIds, startDate, endDate }) {
  const start = parseDateParam(startDate);
  const end = parseDateParam(endDate);
  const useRange = Boolean(start && end && start <= end);
  const windowDays = useRange
    ? Math.round((new Date(`${end}T00:00:00Z`) - new Date(`${start}T00:00:00Z`)) / 86400000) + 1
    : (Number(days) > 0 ? Math.min(Number(days), 365) : 30);
  const params = [];
  let dateFilter;
  if (useRange) {
    dateFilter = 'observed_at >= $1::date AND observed_at < ($2::date + 1)';
    params.push(start, end);
  } else {
    dateFilter = 'observed_at >= (now() - $1::int * interval \'1 day\')';
    params.push(windowDays);
  }
  let shopFilter = '';
  if (Array.isArray(shopIds) && shopIds.length) {
    shopFilter = ` AND shop_id = ANY($${params.length + 1}::bigint[])`;
    params.push(shopIds);
  }
  try {
    // ★ 只统计相邻快照之间「真的变了」的次数：
    //   设置同步每次都会写一条历史快照，count(*) 会把快照条数当成变更次数
    //   （实测某 campaign 958 条快照其实只有 1 种配置、一次没改）。
    const result = await pool.query(
      `WITH base AS (
         SELECT shop_id, campaign_id, observed_at, status, bidding_method, campaign_budget, target_roas,
                COALESCE(raw_json->'manual_bidding_info'->>'enhanced_cpc', '') AS enhanced_cpc,
                CASE WHEN jsonb_typeof(raw_json->'manual_bidding_info'->'selected_keywords') = 'array'
                     THEN jsonb_array_length(raw_json->'manual_bidding_info'->'selected_keywords')
                     ELSE 0 END AS keyword_count
           FROM shopee_ad_campaign_setting_history
          WHERE ${dateFilter}${shopFilter}
       ),
       marked AS (
         SELECT b.*,
                ROW_NUMBER() OVER w AS rn,
                LAG(status) OVER w AS p_status,
                LAG(bidding_method) OVER w AS p_bidding_method,
                LAG(campaign_budget) OVER w AS p_campaign_budget,
                LAG(target_roas) OVER w AS p_target_roas,
                LAG(enhanced_cpc) OVER w AS p_enhanced_cpc,
                LAG(keyword_count) OVER w AS p_keyword_count
           FROM base b
         WINDOW w AS (PARTITION BY shop_id, campaign_id ORDER BY observed_at)
       ),
       diffed AS (
         SELECT *,
                (rn > 1 AND (
                   status IS DISTINCT FROM p_status
                   OR bidding_method IS DISTINCT FROM p_bidding_method
                   OR campaign_budget IS DISTINCT FROM p_campaign_budget
                   OR target_roas IS DISTINCT FROM p_target_roas
                   OR enhanced_cpc IS DISTINCT FROM p_enhanced_cpc
                   OR keyword_count IS DISTINCT FROM p_keyword_count
                )) AS changed,
                trim(both ',' FROM concat_ws(',',
                  CASE WHEN rn > 1 AND status IS DISTINCT FROM p_status THEN 'status' END,
                  CASE WHEN rn > 1 AND bidding_method IS DISTINCT FROM p_bidding_method THEN 'biddingMethod' END,
                  CASE WHEN rn > 1 AND campaign_budget IS DISTINCT FROM p_campaign_budget THEN 'campaignBudget' END,
                  CASE WHEN rn > 1 AND target_roas IS DISTINCT FROM p_target_roas THEN 'targetRoas' END,
                  CASE WHEN rn > 1 AND enhanced_cpc IS DISTINCT FROM p_enhanced_cpc THEN 'enhancedCpc' END,
                  CASE WHEN rn > 1 AND keyword_count IS DISTINCT FROM p_keyword_count THEN 'selectedKeywordCount' END
                )) AS changed_fields
           FROM marked
       )
       SELECT shop_id, campaign_id,
              count(*) FILTER (WHERE changed)::int AS changes,
              count(*)::int AS snapshots,
              max(observed_at) FILTER (WHERE changed) AS last_change,
              min(observed_at) FILTER (WHERE changed) AS first_change,
              (array_agg(changed_fields ORDER BY observed_at DESC) FILTER (WHERE changed))[1] AS last_changed_fields
         FROM diffed
        GROUP BY shop_id, campaign_id
       HAVING count(*) FILTER (WHERE changed) > 0
        ORDER BY changes DESC, last_change DESC NULLS LAST
        LIMIT 50`, params);
    return {
      windowDays,
      windowStart: useRange ? start : null,
      windowEnd: useRange ? end : null,
      grade: 'A',
      source: 'shopee_ad_campaign_setting_history',
      campaigns: (result.rows || []).map(r => ({
        shopId: Number(r.shop_id),
        campaignId: Number(r.campaign_id),
        changes: num(r.changes),
        snapshots: num(r.snapshots),
        lastChangedFields: r.last_changed_fields ? String(r.last_changed_fields).split(',').filter(Boolean) : [],
        firstChangeAt: r.first_change ? new Date(r.first_change).toISOString() : null,
        lastChangeAt: r.last_change ? new Date(r.last_change).toISOString() : null,
      })),
      hint: '按相邻快照真实变化的字段统计（不是快照条数）。频繁改设置的 campaign，效果对比要小心：改价/改预算前后不是一个口径。',
    };
  } catch (_) {
    return { windowDays, windowStart: useRange ? start : null, windowEnd: useRange ? end : null, grade: 'A', source: 'shopee_ad_campaign_setting_history', campaigns: [], unavailable: true };
  }
}

/**
 * P1-② 订单费用利润闭环：费用覆盖率 + 可算利润订单数。
 * 关键纪律：费用不是全量覆盖，不能把「没有费用记录」当成「0 成本」。
 * ★ 金额纪律：费用表里各订单币种不同（IDR / THB / MYR / SGD），
 *   不能把原币直接 SUM —— 那会把 9 千万印尼盾显示成 9 千万人民币。
 *   这里按（费用行币种 → 店铺所在市场币种）逐币种分组，再按当前汇率折成人民币相加。
 */
async function buildFeeClosure({ pool, shopIds }) {
  const params = [];
  let ordersFilter = '';
  let feesFilter = '';
  if (Array.isArray(shopIds) && shopIds.length) {
    ordersFilter = ' WHERE shop_id = ANY($1::bigint[])';
    feesFilter = ' WHERE f.shop_id = ANY($1::bigint[])';
    params.push(shopIds);
  }
  let ordersCount = 0;
  let feeCount = 0;
  const commissionByCurrency = {};
  const escrowByCurrency = {};
  let unknownCurrencyCount = 0;
  try {
    const o = await pool.query(`SELECT count(*)::int AS cnt FROM shopee_orders${ordersFilter}`, params);
    ordersCount = o.rows && o.rows[0] ? num(o.rows[0].cnt) : 0;
  } catch (_) { /* 表不存在时按 0 处理并标记 unavailable */ }
  try {
    // 每笔费用先归到币种：费用行自带 currency 优先，没有再按店铺市场币种推（不编造）。
    const f = await pool.query(
      `SELECT f.shop_id,
              f.currency AS fee_currency,
              count(*)::int AS cnt,
              COALESCE(SUM(f.escrow_amount), 0)::float8 AS escrow,
              COALESCE(SUM(f.commission_fee), 0)::float8 AS commission
         FROM shopee_order_fees f${feesFilter}
        GROUP BY f.shop_id, f.currency`, params);
    const shopById = new Map();
    try {
      const shopFilterSql = Array.isArray(shopIds) && shopIds.length ? ' WHERE shop_id = ANY($1::bigint[])' : '';
      const s = await pool.query(
        `SELECT shop_id, country_code, currency FROM shopee_shop_profiles${shopFilterSql}`, params);
      for (const row of (s.rows || [])) shopById.set(Number(row.shop_id), row);
    } catch (_) { /* 店铺档案读不到时退回只用费用行币种 */ }
    for (const row of (f.rows || [])) {
      feeCount += num(row.cnt);
      const raw = String(row.fee_currency || '').trim().toUpperCase();
      let code = /^[A-Z]{3}$/.test(raw) ? raw : null;
      if (!code) code = resolveShopCurrency(shopById.get(Number(row.shop_id))) || null;
      if (!code) { unknownCurrencyCount += num(row.cnt); continue; }
      commissionByCurrency[code] = (commissionByCurrency[code] || 0) + num(row.commission);
      escrowByCurrency[code] = (escrowByCurrency[code] || 0) + num(row.escrow);
    }
  } catch (_) { /* 同上 */ }
  let rateMap = {};
  try {
    rateMap = buildRateMap(await new ExchangeRateRepository({ pool }).listRates());
  } catch (_) { /* 汇率表读不到 → 全部按未配置处理，显示「—」而不是 0 */ }
  const missing = new Set();
  const commission = convertMoneyMap(commissionByCurrency, rateMap, missing);
  const escrow = convertMoneyMap(escrowByCurrency, rateMap, missing);
  return {
    grade: 'A',
    source: 'shopee_orders + shopee_order_fees',
    ordersCount,
    feeCount,
    coverage: ordersCount > 0 ? Math.min(1, feeCount / ordersCount) : null,
    escrowByCurrency,
    commissionByCurrency,
    escrowTotal: escrow.amount,      // 人民币合计（逐币种换算后相加；缺汇率的币种不计入）
    commissionTotal: commission.amount,
    fx: fxMeta(rateMap, missing),
    unknownCurrencyCount,
    hint: '利润类指标只基于费用齐全的订单；费用未覆盖的订单不参与利润计算，不能当 0 成本。',
    limitations: [
      '订单费用由 ERP 结算接口取得，平台结算晚约两天（PENDING_SETTLEMENT）。',
      '覆盖率为「有费用记录的订单 / 总订单」，不等于金额覆盖率。',
      '佣金合计按当前汇率逐币种折算为人民币后相加；未配置汇率的币种不计入合计。',
    ],
  };
}

/**
 * P2-① 直播数据分层：把「直播为空」拆成三种互不相干的原因。
 */
async function buildLivestreamLayers({ pool }) {
  let liveDays = 0;
  let sessions = 0;
  let lastDate = null;
  try {
    const d = await pool.query('SELECT count(*)::int AS cnt, max(event_date) AS last_date FROM shopee_shop_livestream_daily');
    if (d.rows && d.rows[0]) { liveDays = num(d.rows[0].cnt); lastDate = isoDay(d.rows[0].last_date); }
  } catch (_) { /* 空表 */ }
  try {
    const s = await pool.query('SELECT count(*)::int AS cnt FROM shopee_livestream_session');
    if (s.rows && s.rows[0]) sessions = num(s.rows[0].cnt);
  } catch (_) { /* 空表 */ }
  let layer;
  let statusLabel;
  let statusHint;
  if (liveDays > 0) {
    layer = 'has_data'; statusLabel = '有直播日数据';
    statusHint = '库中有直播日汇总，可正常呈现。';
  } else if (sessions > 0) {
    layer = 'session_only'; statusLabel = '仅有场次表现';
    statusHint = '有单场表现记录但没有日汇总；店铺直播总览（几场·几小时·多少人看）需 Brand Portal。';
  } else {
    layer = 'none'; statusLabel = '无场次数据';
    statusHint = '当前库里既没有日汇总也没有场次记录。可能是没开播、未同步，或需要 Brand Portal 授权后才有总览；不能断定店铺从未直播。';
  }
  return {
    grade: 'A',
    source: 'shopee_shop_livestream_daily + shopee_livestream_session',
    liveDays,
    sessions,
    lastDate,
    layer,
    statusLabel,
    statusHint,
    note: 'Live Ads 投放数据（花费/曝光/点击）平台没有端点；单场表现可按已知 session_id 查，但不能列出店铺场次。',
  };
}

/**
 * P3-② 数据新鲜度监控：每个数据域距最近一次同步多久、覆盖了多少店铺、数据截至哪天。
 * 阈值：≤36h 新鲜、36–96h 陈旧、>96h 过期、无记录=从未同步。
 * 只取全库 max(synced_at) 会掩盖「部分店铺漏抓」，因此同时给出覆盖店铺数。
 */
function freshnessGuidance(item) {
  if (item.state === 'fresh') return { reason: '', action: null };
  if (item.needs === 'brand_portal') {
    return {
      reason: 'Brand Portal 授权域：未授权时不能自动更新，需完成品牌授权或从卖家中心导出导入',
      action: item.key === 'livestream' ? 'import_livestream' : 'import_traffic',
    };
  }
  if (item.state === 'never') {
    return { reason: '尚无同步记录：检查该域的应用授权与同步任务配置', action: null };
  }
  return { reason: '自动同步中断或令牌过期：同步恢复后会自动回补缺口日期', action: null };
}

async function buildFreshness({ pool }) {
  const now = Date.now();
  const checks = DATA_DOMAINS.filter(d => d.syncCol).map(async (domain) => {
    const selects = [
      `max(${domain.syncCol}) AS last_sync`,
      `count(DISTINCT shop_id) FILTER (WHERE ${domain.syncCol} IS NOT NULL)::int AS shops_covered`,
    ];
    if (domain.dateCol) selects.push(`max(${domain.dateCol}) AS last_date`);
    const base = {
      key: domain.key, label: domain.label, source: domain.source,
      needs: domain.needs, shopsCovered: 0, shopsTotal: 0, lastDate: null,
    };
    try {
      const result = await pool.query(`SELECT ${selects.join(', ')} FROM ${domain.table}`);
      const row = result.rows && result.rows[0] ? result.rows[0] : {};
      const raw = row.last_sync || null;
      const item = {
        ...base,
        shopsCovered: Number(row.shops_covered) || 0,
        lastDate: isoDay(row.last_date),
      };
      if (!raw) return { ...item, lastSyncAt: null, hoursAgo: null, state: 'never' };
      const last = new Date(raw).getTime();
      const hoursAgo = Number.isFinite(last) ? Math.round((now - last) / 3600000) : null;
      let state = 'stale';
      if (hoursAgo !== null) state = hoursAgo <= 36 ? 'fresh' : hoursAgo <= 96 ? 'stale' : 'old';
      return { ...item, lastSyncAt: new Date(raw).toISOString(), hoursAgo, state };
    } catch (_) {
      return { ...base, lastSyncAt: null, hoursAgo: null, state: 'unavailable' };
    }
  });
  const [rawItems, activeShops] = await Promise.all([
    Promise.all(checks),
    pool.query('SELECT count(*)::int AS cnt FROM shopee_shop_profiles WHERE active=true')
      .catch(() => ({ rows: [{ cnt: 0 }] })),
  ]);
  const shopsTotal = Number(activeShops && activeShops.rows && activeShops.rows[0]
    ? activeShops.rows[0].cnt : 0) || 0;
  const items = rawItems.map(item => {
    const withTotal = { ...item, shopsTotal };
    return { ...withTotal, ...freshnessGuidance(withTotal) };
  });
  return {
    grade: 'A',
    source: '各数据域 max(synced_at) + 覆盖店铺数',
    thresholds: { fresh: '≤36 小时', stale: '36–96 小时', old: '>96 小时' },
    shopsTotal,
    items,
    staleCount: items.filter(i => i.state === 'stale' || i.state === 'old').length,
    oldCount: items.filter(i => i.state === 'old').length,
    neverCount: items.filter(i => i.state === 'never').length,
    attentionCount: items.filter(i => i.state !== 'fresh').length,
  };
}

const DOMAIN_SHORT = Object.freeze({
  orders: '订',
  gms: '商',
  productAds: '广',
  shopBi: 'BI',
  traffic: '导',
  health: '健',
  affiliate: '联',
  livestream: '直',
});

/**
 * P3-② 逐店分域新鲜度：把「数据新鲜度监控」并进店铺主表的数据结构。
 * 与 buildFreshness 共用同一套域白名单与阈值（≤36h 新鲜 / 36–96h 陈旧 / >96h 过期 / 无记录 从未同步），
 * 但按 shop_id 分组，让一行店铺就能看到自己 8 个域各自的圆点，并可下钻原因与操作。
 * summary 仍保留全局「覆盖店铺 / 需关注域数」，收敛到主表顶部一行摘要，信息不丢。
 */
async function buildShopDomainFreshness({ pool, shopIds = [] }) {
  const now = Date.now();
  const domains = DATA_DOMAINS.filter(d => d.syncCol);
  if (!pool) return { domains: [], byShop: {}, summary: null };
  const ids = shopIds.map(Number).filter(n => Number.isInteger(n) && n > 0);
  const [perDomain, summary] = await Promise.all([
    Promise.all(domains.map(async (domain) => {
      const dateExpr = domain.dateCol
        ? `MAX(${domain.dateCol})::text`
        : (domain.key === 'orders'
          ? `to_char(to_timestamp(MAX(update_time)), 'YYYY-MM-DD')`
          : 'NULL::text');
      const sql = `SELECT shop_id, MAX(${domain.syncCol}) AS last_sync, ${dateExpr} AS last_date FROM ${domain.table}`
        + (ids.length ? ' WHERE shop_id = ANY($1::bigint[]) GROUP BY shop_id' : ' GROUP BY shop_id');
      try {
        const result = await pool.query(sql, ids.length ? [ids] : []);
        return { domain, rows: result.rows || [], unavailable: false };
      } catch (_) {
        return { domain, rows: [], unavailable: true };
      }
    })),
    buildFreshness({ pool }),
  ]);

  // 未传 shopIds 时也要覆盖到「全局出现过的店」：先把所有域的 shop_id 并起来，
  // 这样没有任何记录的域（如 Brand Portal 的 BI/访客/直播）也能按店给出 never。
  const allIds = new Set(ids);
  for (const { rows } of perDomain) {
    for (const row of rows) {
      const n = Number(row && row.shop_id);
      if (Number.isInteger(n) && n > 0) allIds.add(n);
    }
  }
  const targets = Array.from(allIds);
  const byShop = {};
  for (const shopId of targets) byShop[shopId] = [];
  for (const { domain, rows, unavailable } of perDomain) {
    const byId = new Map(rows.map(r => [Number(r.shop_id), r]));
    for (const shopId of targets) {
      const row = byId.get(shopId) || {};
      const raw = row.last_sync || null;
      let state = 'never';
      let hoursAgo = null;
      if (unavailable) state = 'unavailable';
      else if (raw) {
        const last = new Date(raw).getTime();
        hoursAgo = Number.isFinite(last) ? Math.max(0, Math.round((now - last) / 3600000)) : null;
        state = hoursAgo === null ? 'never' : (hoursAgo <= 36 ? 'fresh' : hoursAgo <= 96 ? 'stale' : 'old');
      }
      const item = {
        key: domain.key,
        label: domain.label,
        short: DOMAIN_SHORT[domain.key] || domain.label.slice(0, 2),
        source: domain.source,
        needs: domain.needs,
        lastSyncAt: raw ? new Date(raw).toISOString() : null,
        lastDate: isoDay(row.last_date),
        hoursAgo,
        state,
      };
      Object.assign(item, freshnessGuidance(item));
      byShop[shopId].push(item);
    }
  }
  return {
    domains: domains.map(d => ({
      key: d.key, label: d.label, short: DOMAIN_SHORT[d.key] || d.label.slice(0, 2),
      needs: d.needs, source: d.source,
    })),
    byShop,
    summary,
  };
}

function createOptimizationRouter({ pool, queryRepository }) {
  const router = express.Router();

  // P0-① 数据健康度矩阵（全部店铺）
  router.get('/optimization/health-matrix', async (req, res, next) => {
    try {
      let shops = [];
      if (queryRepository && typeof queryRepository.listShops === 'function') {
        shops = await queryRepository.listShops({ activeOnly: true });
      } else if (pool) {
        const result = await pool.query(
          'SELECT shop_id, display_name, country_code, brand_code FROM shopee_shop_profiles WHERE active=true ORDER BY sort_order');
        shops = (result.rows || []).map(r => ({
          shopId: Number(r.shop_id), displayName: r.display_name,
          countryCode: r.country_code, brandCode: r.brand_code,
        }));
      }
      const matrix = await Promise.all(shops.map(shop => buildHealthMatrix({ pool, shop })));
      res.json({
        grade: 'A',
        source: '数据库一手统计',
        domains: DATA_DOMAINS.map(d => ({ key: d.key, label: d.label, needs: d.needs, source: d.source })),
        shopCount: matrix.length,
        totalCells: matrix.reduce((sum, m) => sum + m.cells.length, 0),
        totalGaps: matrix.reduce((sum, m) => sum + m.gapCount, 0),
        shops: matrix,
        limitations: [
          '行数只说明这个数据域有没有落库，不代表覆盖完整日期区间；具体缺口见数据状态页。',
          'Brand Portal 相关域（BI/访客/直播）在无授权时显示「需 Brand Portal」，这是授权问题不是漏抓。',
          'Live Ads / Brand Ads 的投放数据平台没有端点，不在此矩阵内，见广告诊断页。',
        ],
      });
    } catch (error) {
      next(error);
    }
  });

  function parseShopIds(req) {
    const raw = req.query.shop_ids;
    if (!raw) return [];
    return String(raw).split(',').map(v => Number(v.trim())).filter(n => Number.isInteger(n) && n > 0);
  }

  // P1-① 广告决策台：浪费花费榜 + 放量候选
  router.get('/optimization/ad-decision/waste-scale', async (req, res, next) => {
    try {
      res.json(await buildAdDecisionBoard({
        pool, days: req.query.days, shopIds: parseShopIds(req),
        startDate: req.query.start_date, endDate: req.query.end_date,
      }));
    } catch (error) { next(error); }
  });

  // P1-① 设置变更回溯
  router.get('/optimization/ad-decision/settings', async (req, res, next) => {
    try {
      res.json(await buildSettingChanges({
        pool, days: req.query.days, shopIds: parseShopIds(req),
        startDate: req.query.start_date, endDate: req.query.end_date,
      }));
    } catch (error) { next(error); }
  });

  // P1-② 订单费用利润闭环
  router.get('/optimization/fee-closure', async (req, res, next) => {
    try {
      res.json(await buildFeeClosure({ pool, shopIds: parseShopIds(req) }));
    } catch (error) { next(error); }
  });

  // P2-① 直播数据分层
  router.get('/optimization/livestream-layers', async (req, res, next) => {
    try {
      res.json(await buildLivestreamLayers({ pool }));
    } catch (error) { next(error); }
  });

  // P3-② 数据新鲜度监控
  router.get('/optimization/freshness', async (req, res, next) => {
    try {
      res.json(await buildFreshness({ pool }));
    } catch (error) { next(error); }
  });

  return router;
}

module.exports = {
  createOptimizationRouter,
  DATA_DOMAINS,
  STATUS,
  STATUS_TEXT,
  buildHealthMatrix,
  buildAdDecisionBoard,
  buildSettingChanges,
  buildFeeClosure,
  buildLivestreamLayers,
  buildFreshness,
  buildShopDomainFreshness,
};
