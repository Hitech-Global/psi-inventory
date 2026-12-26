'use strict';

/**
 * 产品管理页要读的那些数。
 *
 * ★ 数据落在既有的两张表里 ——
 *   shopee_products        商品本体（名称、状态、类目、更新时间）
 *   shopee_product_models  SKU（型号、价格、库存）
 *   换应用（ADS → Product Management）不换表，
 *   页面读的是同一份商品档案，不必分「哪来的商品」。
 *
 * ★ 商品是「一家店一个商品」，而这家店可能在多个市场 ——
 *   所以统计一律按 shop_id 分组，不把不同店混在一起。
 */

/* ───────────────────────── 详情解析小工具 ─────────────────────────
 * ★ 详情字段全部来自已入库的 raw_json.base_info（get_item_base_info 的原始返回），
 *   不额外调平台接口；字段缺失就返回 null / 空，不编造。
 */

function textOrNull(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

/** 商品描述：Shopee 新版是 extended_description.field_list[].text；老版是纯文本。 */
function extractDescription(base) {
  const info = (base && base.description_info) || {};
  const ext = info.extended_description;
  if (ext && Array.isArray(ext.field_list)) {
    const parts = ext.field_list
      .map(field => (field && typeof field.text === 'string' ? field.text.trim() : ''))
      .filter(Boolean);
    if (parts.length) return parts.join('\n\n');
  }
  if (typeof info.description === 'string' && info.description.trim()) return info.description.trim();
  if (typeof base.description === 'string' && base.description.trim()) return base.description.trim();
  return null;
}

/** 属性列表 → [{ name, value }]，多值用「, 」连接并带单位。 */
function extractAttributes(base) {
  const list = Array.isArray(base && base.attribute_list) ? base.attribute_list : [];
  return list.map(attr => {
    const name = textOrNull(attr && attr.original_attribute_name) || textOrNull(attr && attr.attribute_name);
    const values = (Array.isArray(attr && attr.attribute_value_list) ? attr.attribute_value_list : [])
      .map(item => {
        const value = textOrNull(item && item.original_value_name) || textOrNull(item && item.value_name) || textOrNull(item && item.display_value_name);
        if (!value) return null;
        const unit = textOrNull(item && item.value_unit);
        return unit ? `${value} ${unit}` : value;
      })
      .filter(Boolean);
    return name && values.length ? {
      attributeId: numberOrNull(attr.attribute_id),
      mandatory: attr.is_mandatory === true,
      name,
      value: values.join(', '),
    } : null;
  }).filter(Boolean);
}

/** 商品图片：优先 image_url_list，退回已落库的 image_urls 列。 */
function extractImages(base, imageUrls) {
  const list = base && base.image && Array.isArray(base.image.image_url_list) ? base.image.image_url_list : [];
  const clean = list.filter(url => typeof url === 'string' && url.trim());
  if (clean.length) return clean;
  return Array.isArray(imageUrls) ? imageUrls.filter(url => typeof url === 'string' && url.trim()) : [];
}

/** 视频：Shopee 是数组，取第一条；没有就 null。 */
function extractVideo(base) {
  const list = base && Array.isArray(base.video_info) ? base.video_info : [];
  const first = list.find(item => item && (item.video_url || item.thumbnail_url));
  if (!first) return null;
  return {
    url: textOrNull(first.video_url),
    thumbnailUrl: textOrNull(first.thumbnail_url),
    duration: first.duration === null || first.duration === undefined ? null : Number(first.duration),
  };
}

/** 数字或 null：空串 / 非数字一律视作「没报」，不拿 0 冒充。 */
function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** 描述块：按原文顺序保留段落与图片（Shopee 新版 extended_description.field_list）。 */
function extractDescriptionBlocks(base) {
  const info = (base && base.description_info) || {};
  const ext = info.extended_description;
  const blocks = [];
  if (ext && Array.isArray(ext.field_list)) {
    for (const field of ext.field_list) {
      if (!field || typeof field !== 'object') continue;
      if (field.field_type === 'image') {
        const url = textOrNull(field.image_info && field.image_info.image_url);
        if (url && /^https?:\/\//i.test(url)) blocks.push({ type: 'image', url });
        continue;
      }
      const text = typeof field.text === 'string' ? field.text.trim() : '';
      if (text) blocks.push({ type: 'text', text });
    }
  }
  if (!blocks.length) {
    const fallback = extractDescription(base);
    if (fallback) blocks.push({ type: 'text', text: fallback });
  }
  return blocks;
}

/** 价格明细：现价 / 原价 / 划线价（平台给的膨胀价，inflated_price_of_current_price）。 */
function extractPriceInfo(base) {
  const list = Array.isArray(base && base.price_info) ? base.price_info : [];
  return list.map(item => ({
    currency: textOrNull(item && item.currency),
    currentPrice: numberOrNull(item && item.current_price),
    originalPrice: numberOrNull(item && item.original_price),
    inflatedPrice: numberOrNull(item && item.inflated_price_of_current_price),
    inflatedOriginalPrice: numberOrNull(item && item.inflated_price_of_original_price),
  })).filter(price => price.currentPrice !== null || price.originalPrice !== null || price.inflatedPrice !== null
    || price.inflatedOriginalPrice !== null);
}

/** 物流详情：名称之外，带上是否启用、是否免运费、是否上门取件、预估运费。 */
function extractLogisticsDetail(base) {
  const list = Array.isArray(base && base.logistic_info) ? base.logistic_info : [];
  return list.map(item => {
    if (!item || typeof item !== 'object') return null;
    const name = textOrNull(item.logistic_name);
    if (!name) return null;
    return {
      logisticId: numberOrNull(item.logistic_id),
      name,
      enabled: item.enabled === true,
      isFree: item.is_free === true,
      includePickup: item.include_pickup === true,
      sizeId: numberOrNull(item.size_id),
      estimatedShippingFee: numberOrNull(item.estimated_shipping_fee),
    };
  }).filter(Boolean);
}

/** 批发阶梯价：[{ minCount, maxCount, unitPrice }]。 */
function extractWholesales(base) {
  const list = Array.isArray(base && base.wholesales) ? base.wholesales : [];
  return list.map(item => ({
    minCount: numberOrNull(item && item.min_count),
    maxCount: numberOrNull(item && item.max_count),
    unitPrice: numberOrNull(item && item.unit_price),
  })).filter(entry => entry.unitPrice !== null);
}

/** 库存细分（stock_info_v2）：卖家仓 / Shopee 仓 / 预留 / 可用 / 在途（可售、运输中）。 */
function extractStockBreakdown(info) {
  if (!info || typeof info !== 'object') return null;
  const sum = list => (Array.isArray(list)
    ? list.reduce((total, entry) => total + (numberOrNull(entry && entry.stock) || 0), 0)
    : 0);
  const summary = info.summary_info && typeof info.summary_info === 'object' ? info.summary_info : {};
  const advance = info.advance_stock && typeof info.advance_stock === 'object' ? info.advance_stock : {};
  return {
    sellerStock: sum(info.seller_stock),
    shopeeStock: sum(info.shopee_stock),
    reservedStock: numberOrNull(summary.total_reserved_stock),
    availableStock: numberOrNull(summary.total_available_stock),
    advanceSellableStock: numberOrNull(advance.sellable_advance_stock),
    advanceInTransitStock: numberOrNull(advance.in_transit_advance_stock),
  };
}

/** 促销图：promotion_image.image_url_list 取第一张 http(s) 直链。 */
function extractPromotionImage(base) {
  const image = base && base.promotion_image;
  if (!image || typeof image !== 'object') return null;
  const list = Array.isArray(image.image_url_list) ? image.image_url_list : [];
  return list.find(url => typeof url === 'string' && /^https?:\/\//i.test(url)) || null;
}

/** 促销 ID：0 或空都视作「没有活动」。 */
function extractPromotionId(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return !text || text === '0' ? null : text;
}

/** 布尔三态：平台没给就是 null，不编造「否」。 */
function booleanOrNull(value) {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return null;
}

/** 履约计划 ID：null / 空 / 0 都视作「没有计划」，避免拿 0 冒充真实 ID。 */
function extractPlanId(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return !text || text === '0' ? null : text;
}

/**
 * 订单口径「近 7 天」窗口：UTC 今天零点往前推 7 天。
 * ★ 与 latestPerformance SQL 里的 date_trunc('day', now()) 窗口对齐。
 */
function orderWindow(startDate, endDate) {
  const now = new Date();
  const endTs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const fmt = ts => new Date(ts).toISOString().slice(0, 10);
  const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  const start = valid(startDate) ? String(startDate) : fmt(endTs - 7 * 86400000);
  const end = valid(endDate) ? String(endDate) : fmt(endTs);
  return { start: start < end ? start : end, end: start < end ? end : start };
}

function performanceSnapshotWindow(startDate, endDate) {
  return orderWindow(startDate, endDate);
}

/**
 * 没有任何经营数据时的缺省结构。
 * ★ 订单口径（全渠道近 7 天）是真实的 0 —— 订单数据覆盖全部店铺，没订单就是没卖；
 *   其余来源缺失一律 null（界面显示「—」），不拿 0 冒充。
 */
function emptyPerformanceSnapshot(startDate, endDate) {
  const win = performanceSnapshotWindow(startDate, endDate);
  return {
    date: null, amsDate: null, trafficDate: null,
    itemsSold: null, orders: null, amsClicks: null, amsSales: null,
    roi: null, estCommission: null, totalBuyers: null, newBuyers: null,
    pageViews: null, visitors: null, impressions: null, trafficClicks: null,
    ctr: null, addToCart: null, addToCartRate: null, conversionRate: null, likes: null,
    // 官方 get_item_extra_info（累计口径）：销量/浏览/点赞
    officialSale: null, officialViews: null, officialLikes: null, extraSyncedAt: null,
    orderUnits: 0, orderCount: 0,
    orderWindowStart: win.start, orderWindowEnd: win.end,
  };
}

/** 把官方扩展信息（累计销量/浏览/点赞）并进经营指标快照。 */
function attachExtra(perf, extra) {
  if (!extra) return perf;
  return {
    ...perf,
    officialSale: extra.sale,
    officialViews: extra.views,
    officialLikes: extra.likes,
    extraSyncedAt: extra.syncedAt,
  };
}

/**
 * 官方评分/评价数 → 与 latestRatings 同结构。
 * ★ rating_star 为 0 且 comment_count 为 0 表示真的没有评价：给 0 条，
 *   评分留 null（不拿 0.0 星冒充）。
 */
function officialRating(extra) {
  if (!extra || extra.commentCount === null || extra.commentCount === undefined) return null;
  const count = Number(extra.commentCount);
  const star = extra.ratingStar !== null && extra.ratingStar !== undefined && Number(extra.ratingStar) > 0
    ? Number(extra.ratingStar) : null;
  return {
    ratingStar: count > 0 ? star : null,
    ratingCount: count,
    breakdown: null,
    source: 'shopee_official',
    site: null,
    syncedAt: extra.syncedAt || null,
  };
}

/** 优先官方评价；官方没有该商品记录时退回第三方服务的数据。 */
function pickRatings(official, thirdParty) {
  if (official && (official.ratingCount === null || official.ratingCount > 0 || official.ratingStar !== null)) {
    return official;
  }
  if (thirdParty) return thirdParty;
  return official || null;
}

const PRODUCT_RISK_RULES = Object.freeze({
  OUT_OF_STOCK: { label: '库存断货缺货', severity: 'P0', tab: 'items', action: '核对实物库存，补货或下架该 SKU，避免超卖' },
  NEGATIVE_MARGIN: { label: '售价低于成本', severity: 'P0', tab: 'discounts', action: '复核成本与售价，停止亏损销售并重新定价' },
  DISCOUNT_NEGATIVE_MARGIN: { label: '折扣负毛利', severity: 'P0', tab: 'discounts', action: '停止该折扣，重新定价，核算毛利' },
  PRICE_OUTLIER: { label: '规格价差过大', severity: 'P0', tab: 'items', action: '核查定价，避免规格价格倒挂、窜货风险' },
  STAGNANT: { label: '商品滞销', severity: 'P1', tab: 'items', action: '评估清仓、降价、投放广告或下架' },
  LOW_RATING: { label: '评价低分', severity: 'P1', tab: 'items', action: '查看差评，排查品控 / 物流问题，跟进售后' },
  LOW_ROAS: { label: '广告低效亏损', severity: 'P1', tab: 'items', action: '关停 / 优化广告计划，调整出价关键词' },
  NO_ADS: { label: '长期无广告', severity: 'P2', tab: 'items', action: '评估是否需要上新广告、维持曝光' },
  STALE: { label: '数据同步陈旧', severity: 'P2', tab: 'risks', action: '触发手动同步 Product Management 接口' },
  BAD_STATUS: { label: '商品状态异常', severity: 'P1', tab: 'items', action: '检查平台通知，处理封禁、审核或下架状态' },
});

function summarizeWorkspaceRisks(rows) {
  const summary = {
    total: new Set(rows.map(row => `${row.shopId}:${row.itemId}`)).size,
    outOfStock: 0, stagnant: 0, priceOutlier: 0, margin: 0,
    p0: 0, p1: 0, p2: 0,
  };
  for (const row of rows) {
    if (row.code === 'OUT_OF_STOCK') summary.outOfStock += 1;
    if (row.code === 'STAGNANT') summary.stagnant += 1;
    if (row.code === 'PRICE_OUTLIER') summary.priceOutlier += 1;
    if (row.code === 'NEGATIVE_MARGIN' || row.code === 'DISCOUNT_NEGATIVE_MARGIN') summary.margin += 1;
    summary[row.severity.toLowerCase()] += 1;
  }
  return summary;
}

function buildWorkspaceRisks(skuRows, rules, previousRows = []) {
  const rows = [];
  const seenItemRisks = new Set();
  const add = (row, code, fact, extra = {}) => {
    const rule = PRODUCT_RISK_RULES[code];
    if (!rule) return;
    rows.push({
      shopId: row.shopId, itemId: row.itemId, modelId: Number(row.modelId || 0),
      itemName: row.itemName, itemSku: row.itemSku || null,
      modelSku: row.modelSku || null, modelName: row.modelName || null,
      itemStatus: row.itemStatus || null, categoryName: row.categoryName || null,
      imageUrls: Array.isArray(row.imageUrls) ? row.imageUrls : [], syncedAt: row.syncedAt || null,
      code, riskLabel: rule.label, severity: rule.severity,
      fact, action: rule.action, tab: rule.tab, ...extra,
    });
  };
  for (const row of skuRows) {
    if (row.stock === 0) add(row, 'OUT_OF_STOCK', `SKU 库存 = 0${row.stock === 0 ? '（平台上报）' : ''}`);
    if (row.grossMargin !== null && row.grossMargin < 0) add(row, 'NEGATIVE_MARGIN', `售价 ${row.currentPrice} < 成本 ${row.costPrice}`);
    const itemRiskKey = `${row.shopId}:${row.itemId}:PRICE_OUTLIER`;
    if (row.itemPriceRatio !== null && row.itemPriceRatio !== undefined && row.itemPriceRatio >= rules.priceRatio && !seenItemRisks.has(itemRiskKey)) {
      seenItemRisks.add(itemRiskKey);
      add(row, 'PRICE_OUTLIER', `同商品规格最高 / 最低价 = ${row.itemPriceRatio.toFixed(1)} 倍`, { threshold: rules.priceRatio, value: row.itemPriceRatio });
    }
    if (row.stock > 0 && Number(row.stagnantOrderUnits ?? row.performance?.orderUnits) === 0) add(row, 'STAGNANT', `近 ${rules.stagnantDays} 天销量 = 0，当前库存 ${row.stock}`, { threshold: rules.stagnantDays, value: 0 });
    if (Number(row.ratings?.ratingStar) > 0 && Number(row.ratings.ratingStar) < rules.lowRating) add(row, 'LOW_RATING', `评分 ${Number(row.ratings.ratingStar).toFixed(2)} < ${rules.lowRating}`, { threshold: rules.lowRating, value: Number(row.ratings.ratingStar) });
    if (Number(row.ads?.expense) > 0 && Number(row.ads?.roas) < rules.lowRoas) add(row, 'LOW_ROAS', `ROAS ${Number(row.ads.roas).toFixed(2)} < ${rules.lowRoas}`, { threshold: rules.lowRoas, value: Number(row.ads.roas) });
    if (row.ads && Number(row.noAdsExpense ?? row.ads.expense) === 0) add(row, 'NO_ADS', `近 ${rules.noAdsDays} 天广告花费 = 0`, { threshold: rules.noAdsDays, value: 0 });
    if (row.syncedAt) {
      const ageDays = Math.floor((Date.now() - Date.parse(row.syncedAt)) / 86400000);
      if (ageDays >= rules.staleDays) add(row, 'STALE', `距上次同步 ${ageDays} 天 ≥ ${rules.staleDays} 天`, { threshold: rules.staleDays, value: ageDays });
    }
    if (['BANNED', 'IN_REVIEW', 'PENDING', 'DISPLAY_HIDDEN'].includes(String(row.itemStatus || '').toUpperCase())) add(row, 'BAD_STATUS', `商品状态为 ${row.itemStatus}`);
  }
  const severityRank = { P0: 0, P1: 1, P2: 2 };
  rows.sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || String(a.itemName).localeCompare(String(b.itemName), 'zh-CN'));
  return { rows, summary: summarizeWorkspaceRisks(rows), previousSummary: summarizeWorkspaceRisks(previousRows) };
}

class ProductManagementRepository {
  constructor({ pool, detailCacheTtlMs = 30000, detailCacheMax = 60 }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
    // ★ 详情短缓存：同一商品短时间内重复打开直接命中，省掉一次重复查询。
    //   只缓存已入库档案快照；权限校验仍在命中前（ids.includes(sid)）执行。
    this.detailCacheTtlMs = Math.max(0, Number(detailCacheTtlMs) || 0);
    this.detailCacheMax = Math.max(1, Number(detailCacheMax) || 60);
    this.detailCache = new Map();
  }

  /**
   * 批量取商品最近一天的经营指标，按 (shopId, itemId) 归并成一个 Map。
   * ★ 两个来源互补，缺哪个就留空，不拿 0 冒充：
   *   · AMS 商品绩效（官方接口，联盟口径）：销量/订单/点击/销售额/ROI/佣金
   *   · 卖家中心商品流量（导出导入，全口径）：浏览/访客/曝光/加购/CTR/转化率
   * ★ 用 DISTINCT ON 取每个商品最近一天，一次查询搞定，避免逐商品 N+1。
   */
  async latestPerformance(shopIds = [], itemIds = [], { startDate, endDate } = {}) {
    const shops = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!shops.length) return new Map();
    const items = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    if (!items.length) return new Map();
    const win = performanceSnapshotWindow(startDate, endDate);
    const params = [shops, items, win.start, win.end];
    const itemClause = ' AND item_id = ANY($2::bigint[])';
    const sql = `
      WITH ams AS (
        SELECT DISTINCT ON (shop_id, item_id)
               shop_id, item_id, event_date, sales, items_sold, orders, clicks,
               est_commission, roi, total_buyers, new_buyers
          FROM shopee_product_performance_daily
         WHERE shop_id = ANY($1::bigint[])${itemClause}
         ORDER BY shop_id, item_id, event_date DESC
      ),
      traffic AS (
        SELECT DISTINCT ON (shop_id, item_id)
               shop_id, item_id, event_date, sales, units_sold, orders, buyers,
               product_impression, product_clicks, ctr, product_visitors, product_page_views,
               add_to_cart_units, add_to_cart_rate, order_conversion_rate, likes,
               unique_product_impressions, unique_product_clicks, search_clicks,
               bounce_visitors, bounce_rate, add_to_cart_visitors,
               NULLIF(raw_json->>'salesPlaced', '')::numeric AS traffic_sales_placed,
               NULLIF(raw_json->>'unitsPlaced', '')::numeric AS traffic_units_placed,
               NULLIF(raw_json->>'buyersPlaced', '')::numeric AS traffic_buyers_placed,
               NULLIF(raw_json->>'salesConfirmed', '')::numeric AS traffic_sales_confirmed,
               NULLIF(raw_json->>'unitsConfirmed', '')::numeric AS traffic_units_confirmed,
               NULLIF(raw_json->>'buyersConfirmed', '')::numeric AS traffic_buyers_confirmed
          FROM shopee_product_traffic_daily
         WHERE row_kind = 'PRODUCT'
           AND shop_id = ANY($1::bigint[])${itemClause}
         ORDER BY shop_id, item_id, event_date DESC
      ),
      orders AS (
        SELECT oi.shop_id, oi.item_id,
               SUM(oi.quantity)::int AS order_units,
               COUNT(DISTINCT oi.order_sn)::int AS order_count,
               SUM(oi.quantity * COALESCE(oi.unit_price, oi.original_price, 0))::numeric AS order_sales
          FROM shopee_order_items oi
          JOIN shopee_orders o
            ON o.shop_id = oi.shop_id AND o.order_sn = oi.order_sn
         WHERE o.shop_id = ANY($1::bigint[])${itemClause}
           AND o.order_status NOT IN ('CANCELLED','UNPAID','IN_CANCEL')
           AND o.create_time >= EXTRACT(EPOCH FROM $3::date)
           AND o.create_time <  EXTRACT(EPOCH FROM ($4::date + interval '1 day'))
         GROUP BY oi.shop_id, oi.item_id
      )
      SELECT COALESCE(a.shop_id, t.shop_id, od.shop_id) AS shop_id,
             COALESCE(a.item_id, t.item_id, od.item_id) AS item_id,
             a.event_date AS ams_date, a.sales AS ams_sales, a.items_sold, a.orders,
             a.clicks AS ams_clicks, a.est_commission, a.roi, a.total_buyers, a.new_buyers,
             t.event_date AS traffic_date, t.sales AS traffic_sales, t.units_sold AS traffic_units,
             t.orders AS traffic_orders, t.buyers AS traffic_buyers,
             t.product_impression, t.product_clicks, t.ctr,
             t.product_visitors, t.product_page_views, t.add_to_cart_units,
             t.add_to_cart_rate, t.order_conversion_rate, t.likes,
             t.unique_product_impressions, t.unique_product_clicks, t.search_clicks,
             t.bounce_visitors, t.bounce_rate, t.add_to_cart_visitors,
             t.traffic_sales_placed, t.traffic_units_placed, t.traffic_buyers_placed,
             t.traffic_sales_confirmed, t.traffic_units_confirmed, t.traffic_buyers_confirmed,
             od.order_units, od.order_count, od.order_sales
        FROM ams a
        FULL JOIN traffic t
          ON t.shop_id = a.shop_id AND t.item_id = a.item_id
        FULL JOIN orders od
          ON od.shop_id = COALESCE(a.shop_id, t.shop_id)
         AND od.item_id = COALESCE(a.item_id, t.item_id)
    `;
    const result = await this.pool.query(sql, params);
    const map = new Map();
    const num = v => (v === null || v === undefined ? null : Number(v));
    const orderWin = win;
    for (const row of result.rows) {
      const sid = Number(row.shop_id);
      const iid = Number(row.item_id);
      const key = `${sid}:${iid}`;
      const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
      const amsDate = fmtDate(row.ams_date);
      const trafficDate = fmtDate(row.traffic_date);
      const date = amsDate || trafficDate || null;
      map.set(key, {
        date,
        // ★ 两个来源的日期各自独立，避免用 AMS 日期冒充浏览数据的日期。
        amsDate,
        trafficDate,
        // 订单口径（全渠道近 7 天，官方订单数据；与 AMS 联盟口径相互独立）
        // ★ 订单数据覆盖全店：该商品出现在 AMS/流量表但近 7 天没订单时就是真实 0，不留 null，
        //   避免列表回退成「单日联盟销量」冒充 7 天销量。
        orderUnits: num(row.order_units) === null ? 0 : num(row.order_units),
        orderCount: num(row.order_count) === null ? 0 : num(row.order_count),
        orderSales: num(row.order_sales) === null ? 0 : num(row.order_sales),
        orderWindowStart: orderWin.start,
        orderWindowEnd: orderWin.end,
        // AMS 口径（联盟营销）
        itemsSold: num(row.items_sold),
        orders: num(row.orders),
        amsClicks: num(row.ams_clicks),
        amsSales: num(row.ams_sales),
        roi: num(row.roi),
        estCommission: num(row.est_commission),
        totalBuyers: num(row.total_buyers),
        newBuyers: num(row.new_buyers),
        // 卖家中心口径（全口径）
        trafficSales: num(row.traffic_sales),
        trafficUnits: num(row.traffic_units),
        trafficOrders: num(row.traffic_orders),
        trafficBuyers: num(row.traffic_buyers),
        pageViews: num(row.product_page_views),
        visitors: num(row.product_visitors),
        impressions: num(row.product_impression),
        trafficClicks: num(row.product_clicks),
        ctr: num(row.ctr),
        addToCart: num(row.add_to_cart_units),
        addToCartRate: num(row.add_to_cart_rate),
        conversionRate: num(row.order_conversion_rate),
        likes: num(row.likes),
        uniqueImpressions: num(row.unique_product_impressions),
        uniqueClicks: num(row.unique_product_clicks),
        searchClicks: num(row.search_clicks),
        bounceVisitors: num(row.bounce_visitors),
        bounceRate: num(row.bounce_rate),
        addToCartVisitors: num(row.add_to_cart_visitors),
        trafficSalesPlaced: num(row.traffic_sales_placed),
        trafficUnitsPlaced: num(row.traffic_units_placed),
        trafficBuyersPlaced: num(row.traffic_buyers_placed),
        trafficSalesConfirmed: num(row.traffic_sales_confirmed),
        trafficUnitsConfirmed: num(row.traffic_units_confirmed),
        trafficBuyersConfirmed: num(row.traffic_buyers_confirmed),
      });
    }
    return map;
  }

  /**
   * 批量取官方商品扩展信息（get_item_extra_info）：
   * sale（累计销量）/ views（浏览量）/ likes（点赞）/ rating_star / comment_count。
   * ★ 缺数据的商品不进 Map。
   */
  async latestExtra(shopIds = [], itemIds = []) {
    const shops = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!shops.length) return new Map();
    const items = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    const params = [shops];
    let itemClause = '';
    if (items.length) {
      params.push(items);
      itemClause = ' AND item_id = ANY($2::bigint[])';
    }
    const sql = `
      SELECT shop_id, item_id, sale, views, likes, rating_star, comment_count, synced_at
        FROM shopee_product_extra
       WHERE shop_id = ANY($1::bigint[])${itemClause}
    `;
    const result = await this.pool.query(sql, params);
    const map = new Map();
    const num = v => (v === null || v === undefined ? null : Number(v));
    for (const row of result.rows) {
      map.set(`${Number(row.shop_id)}:${Number(row.item_id)}`, {
        sale: num(row.sale),
        views: num(row.views),
        likes: num(row.likes),
        ratingStar: num(row.rating_star),
        commentCount: num(row.comment_count),
        syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
      });
    }
    return map;
  }

  /**
   * 批量取 AMS 多周期快照（shopee_product_performance_period）：
   * 每个商品优先取近 7 天（Last7d），没有则退回近 30 天（Last30d）；
   * 只取确认订单 + 全渠道（ConfirmedOrder / AllChannel），与详情页口径一致。
   * ★ 列表页「经营指标」的联盟行以前只读单日快照（可能停在旧日期），
   *   这里补上平台滚动窗口汇总，已入库数据即可点亮更多商品的联盟指标。
   *   表未建 / 查询失败返回空 Map，不影响列表主体。
   */
  async latestAmsPeriods(shopIds = [], itemIds = []) {
    const shops = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!shops.length) return new Map();
    const items = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    const params = [shops];
    let itemClause = '';
    if (items.length) {
      params.push(items);
      itemClause = ' AND item_id = ANY($2::bigint[])';
    }
    let result;
    try {
      result = await this.pool.query(
        `SELECT DISTINCT ON (shop_id, item_id)
                shop_id, item_id, period_type, fetched_date_range,
                sales, items_sold, orders, clicks, est_commission, roi,
                total_buyers, new_buyers, synced_at
           FROM shopee_product_performance_period
          WHERE shop_id = ANY($1::bigint[])${itemClause}
            AND order_type = 'ConfirmedOrder'
            AND channel = 'AllChannel'
            AND period_type IN ('Last7d', 'Last30d')
          ORDER BY shop_id, item_id,
                   CASE period_type WHEN 'Last7d' THEN 0 ELSE 1 END`,
        params,
      );
    } catch (error) {
      return new Map();
    }
    const map = new Map();
    const num = v => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    for (const row of result.rows || []) {
      if (!row || !row.period_type) continue;
      const range = String(row.fetched_date_range || '');
      const match = /^(\d{4})(\d{2})(\d{2})-(\d{4})(\d{2})(\d{2})$/.exec(range);
      map.set(`${Number(row.shop_id)}:${Number(row.item_id)}`, {
        periodType: row.period_type === 'Last7d' ? 'Last7d' : 'Last30d',
        windowDays: row.period_type === 'Last7d' ? 7 : 30,
        dateRange: range || null,
        rangeStart: match ? `${match[1]}-${match[2]}-${match[3]}` : null,
        rangeEnd: match ? `${match[4]}-${match[5]}-${match[6]}` : null,
        sales: num(row.sales),
        itemsSold: num(row.items_sold),
        orders: num(row.orders),
        clicks: num(row.clicks),
        commission: num(row.est_commission),
        roi: num(row.roi),
        totalBuyers: num(row.total_buyers),
        newBuyers: num(row.new_buyers),
        syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
      });
    }
    return map;
  }

  /**
   * 批量取商品级评价数/评分，按 (shopId, itemId) 归并成 Map。
   * ★ 数据来自 shopee_product_reviews（第三方聚合服务，填写了 token 才有）。
   *   商品级评价的官方来源是 get_item_extra_info（见 latestExtra）；调用方用
   *   pickRatings() 让官方优先，这里的数据作为补充。
   *   没有数据的商品不在 Map 里 —— 上层显示「—」，不编造。
   */
  async latestRatings(shopIds = [], itemIds = []) {
    const shops = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!shops.length) return new Map();
    const items = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    const params = [shops];
    let itemClause = '';
    if (items.length) {
      params.push(items);
      itemClause = ' AND item_id = ANY($2::bigint[])';
    }
    const sql = `
      SELECT shop_id, item_id, rating_star, rating_count,
             rating_1, rating_2, rating_3, rating_4, rating_5,
             source, site, synced_at
        FROM shopee_product_reviews
       WHERE shop_id = ANY($1::bigint[])${itemClause}
    `;
    const result = await this.pool.query(sql, params);
    const map = new Map();
    const num = v => (v === null || v === undefined ? null : Number(v));
    for (const row of result.rows) {
      const key = `${Number(row.shop_id)}:${Number(row.item_id)}`;
      const breakdown = [1, 2, 3, 4, 5].map(i => num(row[`rating_${i}`]));
      map.set(key, {
        ratingStar: num(row.rating_star),
        ratingCount: num(row.rating_count),
        breakdown,
        source: row.source || null,
        site: row.site || null,
        syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
      });
    }
    return map;
  }

  /**
   * 商品评论详情（官方 get_comment 已同步到 shopee_product_comments）。
   * 返回最近 limit 条，按评论时间倒序；附图片/视频、规格 ID、买家名。
   * 表为空或尚未同步时返回空数组，不编造。
   */
  async itemCommentsPage(shopId, itemId, { page = 1, pageSize = 10 } = {}) {
    const sid = Number(shopId);
    const iid = Number(itemId);
    if (!Number.isSafeInteger(sid) || !Number.isSafeInteger(iid)) {
      return { rows: [], total: 0, page: 1, pageSize: 10 };
    }
    const size = Math.min(50, Math.max(1, Math.floor(Number(pageSize) || 10)));
    const countResult = await this.pool.query(
      'SELECT count(*)::int AS total FROM shopee_product_comments WHERE shop_id = $1 AND item_id = $2',
      [sid, iid],
    );
    const total = Number((countResult.rows[0] || {}).total || 0);
    const pages = Math.max(1, Math.ceil(total / size));
    const current = Math.min(pages, Math.max(1, Math.floor(Number(page) || 1)));
    const offset = (current - 1) * size;
    const result = await this.pool.query(
      `SELECT comment_id, rating_star, comment, buyer_username, order_sn,
              model_id, media, comment_time, hidden,
              raw_json->'comment_reply' AS comment_reply,
              raw_json->>'editable' AS editable,
              raw_json->'model_id_list' AS model_ids
         FROM shopee_product_comments
        WHERE shop_id = $1 AND item_id = $2
        ORDER BY comment_time DESC NULLS LAST, comment_id DESC
        LIMIT $3 OFFSET $4`,
      [sid, iid, size, offset],
    );
    const rows = result.rows.map(row => {
      const replyRaw = row.comment_reply && typeof row.comment_reply === 'object' ? row.comment_reply : null;
      const replyText = replyRaw && typeof replyRaw.reply === 'string' ? replyRaw.reply.trim() : '';
      const replyTime = replyRaw && replyRaw.create_time !== null && replyRaw.create_time !== undefined
        ? (() => { const t = new Date(Number(replyRaw.create_time) * 1000); return Number.isFinite(t.getTime()) ? t.toISOString() : null; })()
        : null;
      const modelIds = Array.isArray(row.model_ids)
        ? row.model_ids.map(Number).filter(id => Number.isSafeInteger(id) && id > 0)
        : [];
      return {
        commentId: Number(row.comment_id),
        ratingStar: row.rating_star === null || row.rating_star === undefined ? null : Number(row.rating_star),
        comment: row.comment || '',
        buyerUsername: row.buyer_username || null,
        orderSn: row.order_sn || null,
        modelId: row.model_id === null || row.model_id === undefined ? null : Number(row.model_id),
        images: row.media && Array.isArray(row.media.images) ? row.media.images : [],
        videos: row.media && Array.isArray(row.media.videos) ? row.media.videos : [],
        createdAt: row.comment_time ? new Date(row.comment_time).toISOString() : null,
        hidden: row.hidden === null || row.hidden === undefined ? null : Boolean(row.hidden),
        reply: replyText ? {
          text: replyText,
          createdAt: replyTime,
          hidden: replyRaw.hidden === null || replyRaw.hidden === undefined ? null : Boolean(replyRaw.hidden),
        } : null,
        editable: row.editable || null,
        modelIds,
      };
    });
    return { rows, total, page: current, pageSize: size };
  }

  async itemComments(shopId, itemId, limit = 20) {
    const max = Math.min(100, Math.max(1, Number(limit) || 20));
    const page = await this.itemCommentsPage(shopId, itemId, { page: 1, pageSize: Math.min(50, max) });
    return page.rows;
  }

  /**
   * 商品级广告表现（官方 Ads 接口，shopee_ad_item_daily）：近 7 天汇总。
   * 返回曝光/点击/花费/广告 GMV/订单，CTR 与 ROAS 由 SQL 原值算出。
   */
  async latestAds(shopIds = [], itemIds = [], { startDate, endDate } = {}) {
    const shops = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!shops.length) return new Map();
    const items = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    if (!items.length) return new Map();
    const win = performanceSnapshotWindow(startDate, endDate);
    const params = [shops, items, win.start, win.end];
    const itemClause = ' AND item_id = ANY($2::bigint[])';
    const sql = `
      SELECT shop_id, item_id,
             COALESCE(SUM(impressions), 0)::bigint AS ad_impressions,
             COALESCE(SUM(clicks), 0)::bigint AS ad_clicks,
             COALESCE(SUM(expense), 0)::numeric AS ad_expense,
             COALESCE(SUM(broad_gmv), 0)::numeric AS ad_broad_gmv,
             COALESCE(SUM(broad_orders), 0)::bigint AS ad_broad_orders,
             COALESCE(SUM(broad_units), 0)::bigint AS ad_broad_units,
             COALESCE(SUM(direct_orders), 0)::bigint AS ad_direct_orders,
             COALESCE(SUM(direct_units), 0)::bigint AS ad_direct_units,
             COALESCE(SUM(direct_gmv), 0)::numeric AS ad_direct_gmv,
             MAX(event_date) AS ad_latest_date
        FROM shopee_ad_item_daily
       WHERE shop_id = ANY($1::bigint[])${itemClause}
         AND event_date >= $3::date AND event_date <= $4::date
       GROUP BY shop_id, item_id
    `;
    const result = await this.pool.query(sql, params);
    const map = new Map();
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    for (const row of result.rows) {
      if (!row || !('ad_impressions' in row)) continue;
      const impressions = num(row.ad_impressions);
      const clicks = num(row.ad_clicks);
      const expense = num(row.ad_expense);
      const broadGmv = num(row.ad_broad_gmv);
      map.set(`${Number(row.shop_id)}:${Number(row.item_id)}`, {
        impressions,
        clicks,
        expense,
        broadGmv,
        broadOrders: num(row.ad_broad_orders),
        broadUnits: num(row.ad_broad_units),
        directOrders: num(row.ad_direct_orders),
        directUnits: num(row.ad_direct_units),
        directGmv: num(row.ad_direct_gmv),
        ctr: impressions ? clicks / impressions : null,
        roas: expense ? broadGmv / expense : null,
        cpc: clicks ? expense / clicks : null,
        cr: clicks ? (num(row.ad_broad_orders) || 0) / clicks : null,
        directCr: clicks ? (num(row.ad_direct_orders) || 0) / clicks : null,
        costPerDirectOrder: (num(row.ad_direct_orders) || 0) ? expense / num(row.ad_direct_orders) : null,
        directRoi: expense ? (num(row.ad_direct_gmv) || 0) / expense : null,
        latestDate: fmtDate(row.ad_latest_date),
        days: Math.max(1, Math.round((Date.parse(win.end) - Date.parse(win.start)) / 86400000) + 1),
        startDate: win.start,
        endDate: win.end,
      });
    }
    return map;
  }

  /** 风险诊断专用窗口指标：滞销周期订单量 + 无广告周期花费，一次查询完成。 */
  async latestRiskMetrics(shopIds = [], itemIds = [], { stagnantDays = 14, noAdsDays = 7, endDate } = {}) {
    const shops = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    const items = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    const map = new Map();
    if (!shops.length || !items.length) return map;
    const pairs = [...new Map(shops.flatMap(shopId => items.map(itemId => [`${shopId}:${itemId}`, { shopId, itemId }])).values())];
    const end = /^\d{4}-\d{2}-\d{2}$/.test(String(endDate || '')) ? endDate : new Date().toISOString().slice(0, 10);
    const endTs = Date.parse(`${end}T00:00:00Z`);
    const startFor = days => new Date(endTs - (Math.max(1, Number(days) || 1) - 1) * 86400000).toISOString().slice(0, 10);
    const params = [shops, items, JSON.stringify(pairs), startFor(stagnantDays), end, startFor(noAdsDays), end];
    try {
      const result = await this.pool.query(
        `WITH pairs AS (
           SELECT (x->>'shopId')::bigint AS shop_id, (x->>'itemId')::bigint AS item_id
             FROM jsonb_array_elements($3::jsonb) AS x
         ), stagnant AS (
           SELECT oi.shop_id, oi.item_id, SUM(oi.quantity)::numeric AS units
             FROM shopee_order_items oi
             JOIN shopee_orders o ON o.shop_id = oi.shop_id AND o.order_sn = oi.order_sn
            WHERE o.shop_id = ANY($1::bigint[]) AND oi.item_id = ANY($2::bigint[])
              AND o.order_status NOT IN ('CANCELLED','UNPAID','IN_CANCEL')
              AND o.create_time >= EXTRACT(EPOCH FROM $4::date)
              AND o.create_time < EXTRACT(EPOCH FROM ($5::date + interval '1 day'))
            GROUP BY oi.shop_id, oi.item_id
         ), no_ads AS (
           SELECT shop_id, item_id, SUM(expense)::numeric AS expense
             FROM shopee_ad_item_daily
            WHERE shop_id = ANY($1::bigint[]) AND item_id = ANY($2::bigint[])
              AND event_date BETWEEN $6::date AND $7::date
            GROUP BY shop_id, item_id
         )
         SELECT p.shop_id, p.item_id,
                COALESCE(s.units, 0) AS stagnant_units,
                COALESCE(a.expense, 0) AS no_ads_expense,
                (a.shop_id IS NOT NULL) AS has_ads_data
           FROM pairs p
           LEFT JOIN stagnant s ON s.shop_id = p.shop_id AND s.item_id = p.item_id
           LEFT JOIN no_ads a ON a.shop_id = p.shop_id AND a.item_id = p.item_id`,
        params,
      );
      for (const row of result.rows || []) {
        map.set(`${Number(row.shop_id)}:${Number(row.item_id)}`, {
          stagnantOrderUnits: Number(row.stagnant_units || 0),
          noAdsExpense: Number(row.no_ads_expense || 0),
          hasNoAdsData: Boolean(row.has_ads_data),
        });
      }
    } catch (_) {
      // 风险窗口查询失败时退回全局周期指标，不阻塞工作台。
    }
    return map;
  }

  /** 商品当前/即将生效的折扣活动（官方 Discount 接口）。 */
  async itemDiscounts(shopId, itemId) {
    const sql = `
      SELECT d.discount_id, d.discount_name, d.status, d.start_time, d.end_time,
             di.model_id, di.original_price, di.promotion_price, di.promotion_stock,
             di.raw_json->>'model_name' AS model_name,
             di.raw_json->>'item_name' AS item_name,
             NULLIF(di.raw_json->>'normal_stock', '')::numeric AS normal_stock,
             NULLIF(di.raw_json->>'model_normal_stock', '')::numeric AS model_normal_stock,
             NULLIF(di.raw_json->>'purchase_limit', '')::numeric AS purchase_limit,
             NULLIF(di.raw_json->>'model_inflated_price_of_original_price', '')::numeric AS model_inflated_original,
             NULLIF(di.raw_json->>'model_inflated_price_of_promotion_price', '')::numeric AS model_inflated_promotion,
             NULLIF(di.raw_json->>'item_inflated_price_of_original_price', '')::numeric AS item_inflated_original,
             NULLIF(di.raw_json->>'item_inflated_price_of_promotion_price', '')::numeric AS item_inflated_promotion
        FROM shopee_discount_items di
        JOIN shopee_discounts d
          ON d.shop_id = di.shop_id AND d.discount_id = di.discount_id
       WHERE di.shop_id = $1 AND di.item_id = $2
         AND d.status IN ('ongoing', 'upcoming')
       ORDER BY d.end_time DESC NULLS LAST, d.discount_id, di.model_id
    `;
    const result = await this.pool.query(sql, [shopId, itemId]);
    const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
    return result.rows.map(row => ({
      discountId: row.discount_id ? String(row.discount_id) : null,
      discountName: row.discount_name || null,
      status: row.status || null,
      startTime: num(row.start_time),
      endTime: num(row.end_time),
      modelId: num(row.model_id),
      originalPrice: num(row.original_price),
      promotionPrice: num(row.promotion_price),
      promotionStock: num(row.promotion_stock),
      modelName: row.model_name || null,
      itemName: row.item_name || null,
      normalStock: num(row.model_normal_stock) !== null ? num(row.model_normal_stock) : num(row.normal_stock),
      purchaseLimit: num(row.purchase_limit),
      inflatedOriginalPrice: num(row.model_inflated_original) !== null ? num(row.model_inflated_original) : num(row.item_inflated_original),
      inflatedPromotionPrice: num(row.model_inflated_promotion) !== null ? num(row.model_inflated_promotion) : num(row.item_inflated_promotion),
    }));
  }

  /** 折扣活动期销量 / 销售额：订单时间与活动起止时间求交，可选再受全局日期约束。 */
  async discountOrderMetrics(shopIds = [], { startDate, endDate } = {}) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    const map = new Map();
    if (!ids.length) return map;
    const params = [ids];
    let dateClause = '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(startDate || ''))) {
      params.push(startDate); dateClause += ` AND o.create_time >= GREATEST(d.start_time, EXTRACT(EPOCH FROM $${params.length}::date))`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(endDate || ''))) {
      params.push(endDate); dateClause += ` AND o.create_time <= LEAST(COALESCE(NULLIF(d.end_time, 0), EXTRACT(EPOCH FROM now())), EXTRACT(EPOCH FROM ($${params.length}::date + interval '1 day') - interval '1 second'))`;
    }
    try {
      const result = await this.pool.query(
        `SELECT di.shop_id, di.item_id, di.discount_id,
                SUM(oi.quantity)::bigint AS units,
                SUM(oi.quantity * COALESCE(oi.unit_price, oi.original_price, 0))::numeric AS sales
           FROM (SELECT DISTINCT shop_id,item_id,discount_id FROM shopee_discount_items) di
           JOIN shopee_discounts d ON d.shop_id = di.shop_id AND d.discount_id = di.discount_id
           JOIN shopee_order_items oi ON oi.shop_id = di.shop_id AND oi.item_id = di.item_id
           JOIN shopee_orders o ON o.shop_id = oi.shop_id AND o.order_sn = oi.order_sn
          WHERE di.shop_id = ANY($1::bigint[])
            AND o.order_status NOT IN ('CANCELLED','UNPAID','IN_CANCEL')
            AND o.create_time >= d.start_time
            AND o.create_time <= COALESCE(NULLIF(d.end_time, 0), EXTRACT(EPOCH FROM now()))
            ${dateClause}
          GROUP BY di.shop_id, di.item_id, di.discount_id`,
        params,
      );
      for (const row of result.rows || []) map.set(`${Number(row.shop_id)}:${Number(row.item_id)}:${String(row.discount_id)}`, { units: Number(row.units || 0), sales: Number(row.sales || 0) });
    } catch (error) {
      // 缺订单数据时不阻止折扣页展示。
    }
    return map;
  }

  /** 折扣活动期广告花费 / GMV：广告日与活动起止日期求交。 */
  async discountAdMetrics(shopIds = [], { startDate, endDate } = {}) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    const map = new Map();
    if (!ids.length) return map;
    const params = [ids];
    let dateClause = '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(startDate || ''))) {
      params.push(startDate); dateClause += ` AND a.event_date >= GREATEST((to_timestamp(d.start_time) AT TIME ZONE 'UTC')::date, $${params.length}::date)`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(endDate || ''))) {
      params.push(endDate); dateClause += ` AND a.event_date <= LEAST((to_timestamp(COALESCE(NULLIF(d.end_time, 0), EXTRACT(EPOCH FROM now()))) AT TIME ZONE 'UTC')::date, $${params.length}::date)`;
    }
    try {
      const result = await this.pool.query(
        `SELECT di.shop_id, di.item_id, di.discount_id,
                COALESCE(SUM(a.expense), 0)::numeric AS expense,
                COALESCE(SUM(a.broad_gmv), 0)::numeric AS gmv
           FROM (SELECT DISTINCT shop_id,item_id,discount_id FROM shopee_discount_items) di
           JOIN shopee_discounts d ON d.shop_id = di.shop_id AND d.discount_id = di.discount_id
           JOIN shopee_ad_item_daily a ON a.shop_id = di.shop_id AND a.item_id = di.item_id
          WHERE di.shop_id = ANY($1::bigint[])
            AND a.event_date BETWEEN (to_timestamp(d.start_time) AT TIME ZONE 'UTC')::date
                                AND (to_timestamp(COALESCE(NULLIF(d.end_time, 0), EXTRACT(EPOCH FROM now()))) AT TIME ZONE 'UTC')::date
            ${dateClause}
          GROUP BY di.shop_id, di.item_id, di.discount_id`,
        params,
      );
      for (const row of result.rows || []) map.set(`${Number(row.shop_id)}:${Number(row.item_id)}:${String(row.discount_id)}`, { expense: Number(row.expense || 0), gmv: Number(row.gmv || 0) });
    } catch (error) {
      // 缺广告数据时 ROAS 保持 null。
    }
    return map;
  }

  /**
   * 产品管理「折扣活动」页签：按商品反查 ERP 同步的折扣活动。
   * ★ 与 ERP 页的「商品折扣活动」同源（shopee_discounts + shopee_discount_items），
   *   只是视角不同：ERP 页按活动聚合，这里按商品聚合，并沿用商品列表的筛选口径。
   * ★ 只返回有折扣记录的商品；活动状态按平台 d.status（ongoing/upcoming/expired）过滤。
   */
  async listDiscountedItems({
    shopIds, status = '', query = '', categoryId = null,
    discountState = '', limit = 20, offset = 0, maxLimit = 100,
    startDate, endDate,
  }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return { rows: [], total: 0 };
    const state = ['ongoing', 'upcoming', 'expired'].includes(String(discountState || ''))
      ? String(discountState) : null;
    const itemStatus = String(status || '').trim().toUpperCase() || null;
    const keyword = String(query || '').trim();
    const category = Number(categoryId);
    const params = [
      ids,
      state,
      itemStatus,
      keyword ? `%${keyword}%` : null,
      Number.isSafeInteger(category) && category > 0 ? category : null,
    ];
    const baseSql = `
      WITH discount_rows AS (
        SELECT di.shop_id, di.item_id,
               d.discount_id, d.discount_name, d.status AS discount_status,
               d.start_time, d.end_time, di.model_id,
               di.original_price, di.promotion_price, di.promotion_stock,
               di.raw_json->>'model_name' AS model_name,
               di.raw_json->>'item_name' AS item_name,
               NULLIF(di.raw_json->>'normal_stock', '')::numeric AS normal_stock,
               NULLIF(di.raw_json->>'purchase_limit', '')::numeric AS purchase_limit
          FROM shopee_discount_items di
          JOIN shopee_discounts d
            ON d.shop_id = di.shop_id AND d.discount_id = di.discount_id
         WHERE di.shop_id = ANY($1::bigint[])
           AND ($2::text IS NULL OR d.status = $2)
      ),
      agg AS (
        SELECT shop_id, item_id,
               count(*)::int AS row_count,
               count(DISTINCT discount_id)::int AS campaign_count,
               count(*) FILTER (WHERE discount_status = 'ongoing')::int AS ongoing_count,
               count(*) FILTER (WHERE discount_status = 'upcoming')::int AS upcoming_count,
               count(*) FILTER (WHERE discount_status = 'expired')::int AS expired_count,
               max(CASE WHEN original_price > 0 AND promotion_price >= 0 AND promotion_price < original_price
                        THEN 1 - promotion_price / original_price END) AS best_discount,
               jsonb_agg(jsonb_build_object(
                 'discountId', discount_id,
                 'discountName', discount_name,
                 'status', discount_status,
                 'startTime', start_time,
                 'endTime', end_time,
                 'modelId', model_id,
                 'modelName', model_name,
                 'itemName', item_name,
                 'originalPrice', original_price,
                 'promotionPrice', promotion_price,
                 'promotionStock', promotion_stock,
                 'normalStock', normal_stock,
                 'purchaseLimit', purchase_limit,
                 'discountRate', CASE WHEN original_price > 0 AND promotion_price >= 0
                                        AND promotion_price < original_price
                                     THEN 1 - promotion_price / original_price ELSE NULL END
               ) ORDER BY CASE discount_status WHEN 'ongoing' THEN 0 WHEN 'upcoming' THEN 1 ELSE 2 END,
                          end_time DESC NULLS LAST, discount_id, model_id) AS discounts
          FROM discount_rows
         GROUP BY shop_id, item_id
      )`;
    const whereSql = `
       WHERE ($3::text IS NULL OR upper(p.item_status) = $3)
         AND ($4::text IS NULL OR p.item_name ILIKE $4 OR p.item_sku ILIKE $4)
         AND ($5::bigint IS NULL OR p.category_id = $5)`;
    const cap = Math.max(1, Math.min(Number(maxLimit) || 100, 5000));
    const size = Math.max(1, Math.min(Number(limit) || 20, cap));
    const skip = Math.max(0, Number(offset) || 0);
    const [rowsResult, totalResult] = await Promise.all([
      this.pool.query(
        `${baseSql}
         SELECT p.shop_id, p.item_id, p.item_name, p.item_sku, p.item_status,
                p.category_id, COALESCE(p.category_name, c.category_name) AS category_name,
                p.image_urls, p.synced_at,
                a.row_count, a.campaign_count, a.ongoing_count, a.upcoming_count, a.expired_count,
                a.best_discount, a.discounts
           FROM agg a
           LEFT JOIN shopee_products p ON p.shop_id = a.shop_id AND p.item_id = a.item_id
           LEFT JOIN shopee_categories c ON c.category_id = p.category_id
         ${whereSql}
         ORDER BY a.ongoing_count DESC, a.upcoming_count DESC, a.campaign_count DESC,
                  p.synced_at DESC NULLS LAST, a.shop_id, a.item_id
         LIMIT $6 OFFSET $7`,
        [...params, size, skip],
      ),
      this.pool.query(
        `${baseSql}
         SELECT count(*)::int AS total
           FROM agg a
           LEFT JOIN shopee_products p ON p.shop_id = a.shop_id AND p.item_id = a.item_id
         ${whereSql}`,
        params,
      ),
    ]);
    const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
    const itemIds = rowsResult.rows.map(row => Number(row.item_id));
    const [costMap, orderMetrics, adMetrics] = await Promise.all([
      this.latestCosts(ids, itemIds),
      this.discountOrderMetrics(ids, { startDate, endDate }),
      this.discountAdMetrics(ids, { startDate, endDate }),
    ]);
    return {
      rows: rowsResult.rows.map(row => ({
        shopId: Number(row.shop_id),
        itemId: Number(row.item_id),
        itemName: row.item_name || null,
        itemSku: row.item_sku || null,
        itemStatus: row.item_status || null,
        categoryId: num(row.category_id),
        categoryName: row.category_name || null,
        imageUrls: Array.isArray(row.image_urls) ? row.image_urls : [],
        syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
        rowCount: Number(row.row_count || 0),
        campaignCount: Number(row.campaign_count || 0),
        ongoingCount: Number(row.ongoing_count || 0),
        upcomingCount: Number(row.upcoming_count || 0),
        expiredCount: Number(row.expired_count || 0),
        bestDiscount: num(row.best_discount),
        discounts: Array.isArray(row.discounts) ? row.discounts.map(d => {
          const key = `${Number(row.shop_id)}:${Number(row.item_id)}:${String(d.discountId)}`;
          const cost = costMap.get(`${Number(row.shop_id)}:${Number(row.item_id)}:${Number(d.modelId || 0)}`) || null;
          const orders = orderMetrics.get(key) || { units: 0, sales: 0 };
          const ads = adMetrics.get(key) || { expense: 0, gmv: 0 };
          const promotionPrice = num(d.promotionPrice);
          return {
            discountId: d.discountId ? String(d.discountId) : null,
            discountName: d.discountName || null,
            status: d.status || null,
            startTime: num(d.startTime),
            endTime: num(d.endTime),
            modelId: num(d.modelId),
            modelName: d.modelName || null,
            itemName: d.itemName || null,
            originalPrice: num(d.originalPrice),
            promotionPrice,
            promotionStock: num(d.promotionStock),
            normalStock: num(d.normalStock),
            purchaseLimit: num(d.purchaseLimit),
            discountRate: num(d.discountRate),
            sourceType: 'ERP',
            costPrice: cost ? cost.costPrice : null,
            grossMargin: cost && promotionPrice > 0 ? (promotionPrice - cost.costPrice) / promotionPrice : null,
            negativeMargin: Boolean(cost && promotionPrice > 0 && promotionPrice < cost.costPrice),
            periodUnits: orders.units,
            periodSales: orders.sales,
            adExpense: ads.expense,
            adGmv: ads.gmv,
            roas: ads.expense > 0 ? ads.gmv / ads.expense : null,
          };
        }) : [],
      })),
      total: Number((totalResult.rows[0] || {}).total || 0),
    };
  }

  /** 商品当前可用的优惠券（官方 Voucher 接口，通过 voucher_items 关联）。 */
  async itemVouchers(shopId, itemId) {
    const sql = `
      SELECT v.voucher_id, v.voucher_code, v.voucher_name, v.voucher_type, v.reward_type,
             v.percentage, v.discount_amount, v.min_basket_price, v.max_price,
             v.start_time, v.end_time, v.usage_quantity, v.current_usage, v.is_admin,
             v.raw_json->>'display_start_time' AS display_start_time,
             v.raw_json->'display_channel_list' AS display_channels,
             v.raw_json->>'usecase' AS usecase,
             v.raw_json->>'voucher_purpose' AS voucher_purpose,
             v.raw_json->>'target_voucher' AS target_voucher,
             v.raw_json->'item_id_list' AS item_ids
        FROM shopee_voucher_items vi
        JOIN shopee_vouchers v
          ON v.shop_id = vi.shop_id AND v.voucher_id = vi.voucher_id
       WHERE vi.shop_id = $1 AND vi.item_id = $2
         AND v.end_time > EXTRACT(EPOCH FROM now())
       ORDER BY v.end_time
    `;
    const result = await this.pool.query(sql, [shopId, itemId]);
    const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
    return result.rows.map(row => ({
      voucherId: row.voucher_id ? String(row.voucher_id) : null,
      code: row.voucher_code || null,
      name: row.voucher_name || null,
      voucherType: num(row.voucher_type),
      rewardType: num(row.reward_type),
      percentage: num(row.percentage),
      discountAmount: num(row.discount_amount),
      minBasketPrice: num(row.min_basket_price),
      maxPrice: num(row.max_price),
      startTime: num(row.start_time),
      endTime: num(row.end_time),
      usageQuantity: num(row.usage_quantity),
      currentUsage: num(row.current_usage),
      isAdmin: row.is_admin === null || row.is_admin === undefined ? null : Boolean(row.is_admin),
      displayStartTime: num(row.display_start_time),
      displayChannels: Array.isArray(row.display_channels) ? row.display_channels : [],
      usecase: num(row.usecase),
      voucherPurpose: num(row.voucher_purpose),
      targetVoucher: num(row.target_voucher),
      itemCount: Array.isArray(row.item_ids) ? row.item_ids.length : null,
    }));
  }

  /** 商品近 30 天联盟成交汇总（官方 Affiliate Conversion 明细）。 */
  /**
   * AMS 商品绩效多周期与分渠道快照（shopee_product_performance_period）。
   * ★ 按 period_type / order_type / channel 组装，缺数据保持 null，不拿 0 冒充。
   *   AllChannel 为平台合计，三分渠道销售额之和可与之对比得出「其余渠道」差额。
   */
  async itemAmsPeriod(shopId, itemId) {
    const sql = `
      SELECT period_type, order_type, channel, fetched_date_range,
             sales, items_sold, orders, clicks, est_commission, roi,
             total_buyers, new_buyers, synced_at
        FROM shopee_product_performance_period
       WHERE shop_id = $1 AND item_id = $2
       ORDER BY period_type, order_type, channel
    `;
    const result = await this.pool.query(sql, [shopId, itemId]);
    const num = v => (v === null || v === undefined ? null : Number(v));
    const snapshot = row => row ? {
      sales: num(row.sales),
      itemsSold: num(row.items_sold),
      orders: num(row.orders),
      clicks: num(row.clicks),
      commission: num(row.est_commission),
      roi: num(row.roi),
      totalBuyers: num(row.total_buyers),
      newBuyers: num(row.new_buyers),
      dateRange: row.fetched_date_range || null,
      syncedAt: row.synced_at || null,
    } : null;
    const windows = {};
    let hasData = false;
    for (const row of result.rows || []) {
      const period = String(row.period_type || '');
      const orderType = String(row.order_type || '');
      const channel = String(row.channel || '');
      if (!period || !orderType || !channel) continue;
      hasData = true;
      const win = windows[period] || (windows[period] = { confirmed: {}, placed: {} });
      const bucket = orderType === 'PlacedOrder' ? win.placed : win.confirmed;
      bucket[channel] = snapshot(row);
      if (bucket[channel].dateRange) win.dateRange = bucket[channel].dateRange;
    }
    for (const win of Object.values(windows)) {
      const c = win.confirmed.AllChannel;
      const p = win.placed.AllChannel;
      win.confirmRate = (c && p && p.orders > 0 && c.orders !== null) ? c.orders / p.orders : null;
      const sumSales = ['SocialMedia', 'ShopeeVideo', 'LiveStreaming']
        .reduce((acc, ch) => acc + (win.confirmed[ch] && win.confirmed[ch].sales !== null ? win.confirmed[ch].sales : 0), 0);
      const hasAnyChannel = ['SocialMedia', 'ShopeeVideo', 'LiveStreaming']
        .some(ch => win.confirmed[ch] && win.confirmed[ch].sales !== null);
      win.otherSales = (c && c.sales !== null && hasAnyChannel) ? c.sales - sumSales : null;
    }
    return { windows, hasData };
  }

  async itemAffiliateSummary(shopId, itemId) {
    const sql = `
      SELECT COUNT(DISTINCT ac.order_sn)::int AS orders,
             COALESCE(SUM((it->>'qty')::numeric), 0)::int AS units,
             COALESCE(SUM((it->>'item_brand_commission')::numeric), 0)::numeric AS commission,
             COALESCE(SUM(NULLIF(it->>'purchase_value', '')::numeric), 0)::numeric AS gmv,
             COALESCE(SUM(NULLIF(it->>'refund_amount', '')::numeric), 0)::numeric AS refund,
             COUNT(DISTINCT NULLIF(ac.affiliate_id, '')::text)::int AS affiliates,
             COUNT(DISTINCT ac.order_sn) FILTER (WHERE ac.order_status = 'Completed')::int AS completed,
             COUNT(DISTINCT ac.order_sn) FILTER (WHERE ac.order_status = 'Pending')::int AS pending,
             COUNT(DISTINCT ac.order_sn) FILTER (WHERE ac.order_status IN ('Cancelled', 'Refunded'))::int AS cancelled
        FROM shopee_affiliate_conversion ac
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(ac.items, '[]'::jsonb)) it
       WHERE ac.shop_id = $1
         AND (it->>'item_id')::bigint = $2
         AND ac.event_date >= CURRENT_DATE - 29
    `;
    const result = await this.pool.query(sql, [shopId, itemId]);
    const row = (result.rows && result.rows[0]) || {};
    const orders = Number(row.orders || 0);
    const units = Number(row.units || 0);
    const commission = row.commission === null || row.commission === undefined ? null : Number(row.commission);
    const gmv = row.gmv === null || row.gmv === undefined ? null : Number(row.gmv);
    const refund = row.refund === null || row.refund === undefined ? null : Number(row.refund);
    return {
      orders,
      units,
      commission,
      // ★ 近 30 天联盟成交的补充口径：成交额 / 退款 / 客单价 / 件单价 /
      //   佣金率 / 带货达人数 / 订单状态分布，全部来自同一批官方联盟成交明细。
      //   平台没给就是 null（界面显示「—」），不拿 0 冒充。
      gmv,
      refund,
      refundRate: (gmv !== null && gmv > 0 && refund !== null) ? refund / gmv : null,
      aov: (gmv !== null && orders > 0) ? gmv / orders : null,
      avgUnitPrice: (gmv !== null && units > 0) ? gmv / units : null,
      commissionRate: (gmv !== null && gmv > 0 && commission !== null) ? commission / gmv : null,
      affiliates: row.affiliates === null || row.affiliates === undefined ? null : Number(row.affiliates),
      completed: row.completed === null || row.completed === undefined ? null : Number(row.completed),
      pending: row.pending === null || row.pending === undefined ? null : Number(row.pending),
      cancelled: row.cancelled === null || row.cancelled === undefined ? null : Number(row.cancelled),
    };
  }

  /**
   * 商品官方订单口径经营汇总（近 7 / 30 天）。
   * ★ 全部来自已入库的 shopee_orders + shopee_order_items + shopee_returns，不额外调平台。
   *   · 销售额 = Σ(成交单价 × 净成交件数)，净件数已扣掉取消件数与退货件数；
   *   · 退款金额来自退货单（排除已取消的退款申请）；
   *   · 折扣率 = 1 - 实收销售额 / 原价销售额（原价来自订单行 model_original_price）；
   *   · 同店排名 / 占比按该店近 30 天全部商品的实收销售额计算；
   *   · 逐日趋势按近 7 天返回。
   * ★ 没有任何订单行时各指标留 null（界面显示「—」），不拿 0 冒充「有数据」。
   */
  async itemOrderPerformance(shopId, itemId) {
    const sid = Number(shopId);
    const iid = Number(itemId);
    if (!Number.isSafeInteger(sid) || !Number.isSafeInteger(iid)) return null;
    const sql = `
      WITH scoped AS (
        SELECT oi.item_id,
               oi.order_sn,
               oi.quantity,
               COALESCE(oi.unit_price, 0) AS unit_price,
               COALESCE(oi.original_price, 0) AS original_price,
               COALESCE((oi.raw_json->>'cancelled_qty')::numeric, 0) AS cancelled_qty,
               COALESCE((oi.raw_json->>'returned_qty')::numeric, 0) AS returned_qty,
               (jsonb_array_length(COALESCE(oi.raw_json->'promotion_list', '[]'::jsonb)) > 0) AS has_promo,
               o.create_time,
               (o.create_time >= EXTRACT(EPOCH FROM (date_trunc('day', now()) - interval '7 days'))
                AND o.create_time <  EXTRACT(EPOCH FROM date_trunc('day', now()))) AS in7,
               (o.create_time >= EXTRACT(EPOCH FROM (date_trunc('day', now()) - interval '30 days'))
                AND o.create_time <  EXTRACT(EPOCH FROM date_trunc('day', now()))) AS in30
          FROM shopee_order_items oi
          JOIN shopee_orders o ON o.shop_id = oi.shop_id AND o.order_sn = oi.order_sn
         WHERE oi.shop_id = $1 AND oi.item_id = $2
           AND o.order_status NOT IN ('CANCELLED','UNPAID','IN_CANCEL')
           AND o.create_time >= EXTRACT(EPOCH FROM (date_trunc('day', now()) - interval '30 days'))
           AND o.create_time <  EXTRACT(EPOCH FROM date_trunc('day', now()))
      ),
      agg AS (
        SELECT SUM(quantity) FILTER (WHERE in7) AS units7,
               COUNT(DISTINCT order_sn) FILTER (WHERE in7) AS orders7,
               SUM(unit_price * GREATEST(quantity - cancelled_qty - returned_qty, 0)) FILTER (WHERE in7) AS sales7,
               SUM(quantity) FILTER (WHERE in30) AS units30,
               COUNT(DISTINCT order_sn) FILTER (WHERE in30) AS orders30,
               SUM(unit_price * GREATEST(quantity - cancelled_qty - returned_qty, 0)) FILTER (WHERE in30) AS sales30,
               SUM(original_price * quantity) FILTER (WHERE in30) AS original30,
               SUM(cancelled_qty) FILTER (WHERE in30) AS cancelled30,
               SUM(returned_qty) FILTER (WHERE in30) AS returned30,
               COUNT(DISTINCT order_sn) FILTER (WHERE in30 AND has_promo) AS promo_orders30
          FROM scoped
      ),
      refund AS (
        SELECT COALESCE(SUM(ri.refund_amount), 0) AS amount30
          FROM shopee_return_items ri
          JOIN shopee_returns r ON r.shop_id = ri.shop_id AND r.return_sn = ri.return_sn
         WHERE ri.shop_id = $1 AND ri.item_id = $2
           AND r.status <> 'CANCELLED'
           AND r.create_time >= EXTRACT(EPOCH FROM (date_trunc('day', now()) - interval '30 days'))
           AND r.create_time <  EXTRACT(EPOCH FROM date_trunc('day', now()))
      ),
      shop AS (
        -- ★ 同店排名/占比必须基于全店近30天商品，不能用 scoped（那只是本商品）。
        SELECT item_id,
               SUM(unit_price * GREATEST(quantity - cancelled_qty - returned_qty, 0)) AS sales30,
               RANK() OVER (ORDER BY SUM(unit_price * GREATEST(quantity - cancelled_qty - returned_qty, 0)) DESC) AS rank30
          FROM (
            SELECT oi.item_id,
                   COALESCE(oi.unit_price, 0) AS unit_price,
                   oi.quantity,
                   COALESCE((oi.raw_json->>'cancelled_qty')::numeric, 0) AS cancelled_qty,
                   COALESCE((oi.raw_json->>'returned_qty')::numeric, 0) AS returned_qty
              FROM shopee_order_items oi
              JOIN shopee_orders o ON o.shop_id = oi.shop_id AND o.order_sn = oi.order_sn
             WHERE oi.shop_id = $1
               AND o.order_status NOT IN ('CANCELLED','UNPAID','IN_CANCEL')
               AND o.create_time >= EXTRACT(EPOCH FROM (date_trunc('day', now()) - interval '30 days'))
               AND o.create_time <  EXTRACT(EPOCH FROM date_trunc('day', now()))
          ) s
         GROUP BY item_id
      ),
      daily AS (
        SELECT COALESCE(jsonb_agg(d ORDER BY d.date DESC), '[]'::jsonb) AS rows FROM (
          SELECT to_char(to_timestamp(create_time), 'YYYY-MM-DD') AS date,
                 SUM(quantity)::int AS units,
                 SUM(unit_price * GREATEST(quantity - cancelled_qty - returned_qty, 0)) AS sales,
                 COUNT(DISTINCT order_sn)::int AS orders
            FROM scoped WHERE in7 GROUP BY 1
        ) d
      )
      SELECT a.*, r.amount30 AS refund30,
             (SELECT sales30 FROM shop WHERE item_id = $2) AS shop_sales30,
             (SELECT rank30 FROM shop WHERE item_id = $2) AS rank30,
             (SELECT SUM(sales30) FROM shop) AS shop_total30,
             d.rows AS daily
        FROM agg a CROSS JOIN refund r CROSS JOIN daily d
    `;
    const result = await this.pool.query(sql, [sid, iid]);
    const row = (result.rows && result.rows[0]) || {};
    const num = v => (v === null || v === undefined ? null : Number(v));
    const int = v => (v === null || v === undefined ? null : Math.round(Number(v)));
    const sales7 = num(row.sales7);
    const units7 = int(row.units7);
    const orders7 = int(row.orders7);
    const sales30 = num(row.sales30);
    const units30 = int(row.units30);
    const orders30 = int(row.orders30);
    const cancelled30 = num(row.cancelled30);
    const returned30 = num(row.returned30);
    const refund30 = num(row.refund30);
    const original30 = num(row.original30);
    const promoOrders30 = int(row.promo_orders30);
    const shopTotal30 = num(row.shop_total30);
    const win = orderWindow();
    let daily = [];
    try {
      const raw = typeof row.daily === 'string' ? JSON.parse(row.daily) : row.daily;
      daily = Array.isArray(raw) ? raw.map(d => ({
        date: d.date || null,
        units: d.units === null || d.units === undefined ? null : Number(d.units),
        sales: d.sales === null || d.sales === undefined ? null : Number(d.sales),
        orders: d.orders === null || d.orders === undefined ? null : Number(d.orders),
      })) : [];
    } catch (error) {
      daily = [];
    }
    return {
      window7Start: win.start,
      window7End: win.end,
      window30Start: new Date(Date.parse(`${win.end}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10),
      window30End: win.end,
      units7, orders7, sales7,
      units30, orders30, sales30,
      aov7: (sales7 !== null && orders7 > 0) ? sales7 / orders7 : null,
      aov30: (sales30 !== null && orders30 > 0) ? sales30 / orders30 : null,
      avgUnitPrice30: (sales30 !== null && units30 > 0) ? sales30 / units30 : null,
      cancelled30, returned30, refund30, original30, promoOrders30,
      cancelRate30: (cancelled30 !== null && units30 > 0) ? cancelled30 / units30 : null,
      returnRate30: (returned30 !== null && units30 > 0) ? returned30 / units30 : null,
      refundRate30: (refund30 !== null && sales30 > 0) ? refund30 / sales30 : null,
      discountRate30: (original30 !== null && original30 > 0 && sales30 !== null) ? 1 - sales30 / original30 : null,
      promoRatio30: (promoOrders30 !== null && orders30 > 0) ? promoOrders30 / orders30 : null,
      rank30: int(row.rank30),
      shopSales30: num(row.shop_sales30),
      shopTotal30,
      share30: (shopTotal30 !== null && shopTotal30 > 0 && sales30 !== null) ? sales30 / shopTotal30 : null,
      daily,
    };
  }

  /**
   * 商品近 30 天联盟成交明细（官方 Affiliate Conversion 订单级明细）。
   * 每条 = 一笔联盟订单里该商品的那一行；缺数据返回空数组。
   */
  async itemAffiliateOrders(shopId, itemId, limit = 20) {
    const max = Math.min(50, Math.max(1, Number(limit) || 20));
    const result = await this.pool.query(
      `SELECT ac.order_sn, ac.event_date, ac.affiliate_username, ac.affiliate_name, ac.affiliate_id,
              ac.channel, ac.order_status, ac.order_type, ac.verified_status, ac.buyer_status,
              ac.linked_mcn, ac.campaign_partner,
              ac.place_order_time::text AS place_order_time,
              ac.order_completed_time::text AS order_completed_time,
              ac.conversion_completed_time::text AS conversion_completed_time,
              ac.order_brand_commission,
              (it->>'qty')::numeric AS qty,
              (it->>'purchase_value')::numeric AS purchase_value,
              (it->>'price')::numeric AS price,
              (it->>'item_brand_commission')::numeric AS brand_commission,
              (it->>'model_id')::numeric AS model_id,
              (it->>'refund_amount')::numeric AS refund_amount,
              it->>'seller_campaign_type' AS seller_campaign_type,
              (it->>'attr_campaign_id')::bigint AS attr_campaign_id,
              (it->>'item_brand_commission_to_affiliate')::numeric AS affiliate_commission,
              it->>'item_brand_commission_rate_to_affiliate' AS affiliate_commission_rate,
              (it->>'item_brand_commission_to_mcn')::numeric AS mcn_commission,
              it->>'item_brand_commission_rate_to_mcn' AS mcn_commission_rate,
              (it->>'seller_service_fee')::numeric AS seller_service_fee,
              it->>'seller_service_fee_rate' AS seller_service_fee_rate,
              it->>'l1_category_id' AS l1_category_id,
              it->>'l2_category_id' AS l2_category_id,
              it->>'l3_category_id' AS l3_category_id,
              it->>'promotion_id' AS promotion_id,
              it->>'item_name' AS item_name
         FROM shopee_affiliate_conversion ac
         CROSS JOIN LATERAL jsonb_array_elements(COALESCE(ac.items, '[]'::jsonb)) it
        WHERE ac.shop_id = $1
          AND (it->>'item_id')::bigint = $2
          AND ac.event_date >= CURRENT_DATE - 29
        ORDER BY ac.event_date DESC NULLS LAST, ac.order_sn DESC
        LIMIT $3`,
      [shopId, itemId, max],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    return result.rows.map(row => ({
      orderSn: row.order_sn || null,
      eventDate: fmtDate(row.event_date),
      affiliateId: num(row.affiliate_id),
      affiliateUsername: row.affiliate_username || null,
      affiliateName: row.affiliate_name || null,
      channel: row.channel || null,
      orderStatus: row.order_status || null,
      orderType: row.order_type || null,
      verifiedStatus: row.verified_status || null,
      buyerStatus: row.buyer_status || null,
      linkedMcn: row.linked_mcn || null,
      placeOrderTime: row.place_order_time || null,
      orderCompletedTime: row.order_completed_time || null,
      conversionCompletedTime: row.conversion_completed_time || null,
      orderBrandCommission: num(row.order_brand_commission),
      qty: num(row.qty),
      purchaseValue: num(row.purchase_value),
      price: num(row.price),
      brandCommission: num(row.brand_commission),
      modelId: num(row.model_id),
      refundAmount: num(row.refund_amount),
      sellerCampaignType: row.seller_campaign_type || null,
      attrCampaignId: num(row.attr_campaign_id),
      affiliateCommission: num(row.affiliate_commission),
      affiliateCommissionRate: row.affiliate_commission_rate || null,
      mcnCommission: num(row.mcn_commission),
      mcnCommissionRate: row.mcn_commission_rate || null,
      sellerServiceFee: num(row.seller_service_fee),
      sellerServiceFeeRate: row.seller_service_fee_rate || null,
      l1CategoryId: num(row.l1_category_id),
      l2CategoryId: num(row.l2_category_id),
      l3CategoryId: num(row.l3_category_id),
      promotionId: num(row.promotion_id),
      campaignPartner: row.campaign_partner || null,
      itemName: row.item_name || null,
    }));
  }

  /** 商品 AMS 绩效逐日趋势（最近 limit 天，倒序）。 */
  async itemPerformanceDaily(shopId, itemId, limit = 14) {
    const max = Math.min(60, Math.max(1, Number(limit) || 14));
    const result = await this.pool.query(
      `SELECT event_date, sales, items_sold, orders, clicks, est_commission, roi,
              total_buyers, new_buyers
         FROM shopee_product_performance_daily
        WHERE shop_id = $1 AND item_id = $2
        ORDER BY event_date DESC
        LIMIT $3`,
      [shopId, itemId, max],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    return result.rows.map(row => ({
      date: fmtDate(row.event_date),
      sales: num(row.sales),
      itemsSold: num(row.items_sold),
      orders: num(row.orders),
      clicks: num(row.clicks),
      estCommission: num(row.est_commission),
      roi: num(row.roi),
      totalBuyers: num(row.total_buyers),
      newBuyers: num(row.new_buyers),
    }));
  }

  /** 商品广告逐日趋势（shopee_ad_item_daily，最近 limit 天按天汇总，倒序）。 */
  async itemAdsDaily(shopId, itemId, limit = 14) {
    const max = Math.min(60, Math.max(1, Number(limit) || 14));
    const result = await this.pool.query(
      `SELECT event_date,
              COALESCE(SUM(impressions), 0)::bigint AS impressions,
              COALESCE(SUM(clicks), 0)::bigint AS clicks,
              COALESCE(SUM(expense), 0)::numeric AS expense,
              COALESCE(SUM(broad_gmv), 0)::numeric AS broad_gmv,
              COALESCE(SUM(broad_orders), 0)::bigint AS broad_orders,
              COALESCE(SUM(broad_units), 0)::bigint AS broad_units,
              COALESCE(SUM(direct_orders), 0)::bigint AS direct_orders,
              COALESCE(SUM(direct_units), 0)::bigint AS direct_units,
              COALESCE(SUM(direct_gmv), 0)::numeric AS direct_gmv
         FROM shopee_ad_item_daily
        WHERE shop_id = $1 AND item_id = $2
        GROUP BY event_date
        ORDER BY event_date DESC
        LIMIT $3`,
      [shopId, itemId, max],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    return result.rows.map(row => ({
      date: fmtDate(row.event_date),
      impressions: num(row.impressions),
      clicks: num(row.clicks),
      expense: num(row.expense),
      broadGmv: num(row.broad_gmv),
      broadOrders: num(row.broad_orders),
      broadUnits: num(row.broad_units),
      directOrders: num(row.direct_orders),
      directUnits: num(row.direct_units),
      directGmv: num(row.direct_gmv),
    }));
  }

  /** 商品近 N 天按广告系列拆分的表现（shopee_ad_item_daily.campaign_id + 系列名/类型/版位）。 */
  async itemAdsCampaigns(shopId, itemId, days = 7) {
    const span = Math.min(60, Math.max(1, Number(days) || 7));
    const result = await this.pool.query(
      `SELECT d.campaign_id,
              COALESCE(SUM(d.impressions), 0)::bigint AS impressions,
              COALESCE(SUM(d.clicks), 0)::bigint AS clicks,
              COALESCE(SUM(d.expense), 0)::numeric AS expense,
              COALESCE(SUM(d.broad_gmv), 0)::numeric AS broad_gmv,
              COALESCE(SUM(d.broad_orders), 0)::bigint AS broad_orders,
              COALESCE(SUM(d.broad_units), 0)::bigint AS broad_units,
              COALESCE(SUM(d.direct_orders), 0)::bigint AS direct_orders,
              COALESCE(SUM(d.direct_units), 0)::bigint AS direct_units,
              COALESCE(SUM(d.direct_gmv), 0)::numeric AS direct_gmv,
              MAX(d.event_date) AS latest_date,
              MAX(cn.ad_name) AS ad_name,
              MAX(cn.ad_type) AS ad_type,
              MAX(cn.campaign_placement) AS campaign_placement
         FROM shopee_ad_item_daily d
         LEFT JOIN LATERAL (
           SELECT c.raw_json->'campaign'->>'ad_name' AS ad_name,
                  c.raw_json->'campaign'->>'ad_type' AS ad_type,
                  c.raw_json->'campaign'->>'campaign_placement' AS campaign_placement
             FROM shopee_ad_campaign_daily c
            WHERE c.shop_id = d.shop_id AND c.campaign_id = d.campaign_id
            ORDER BY c.event_date DESC
            LIMIT 1
         ) cn ON true
        WHERE d.shop_id = $1 AND d.item_id = $2
          AND d.event_date >= CURRENT_DATE - ($3::int - 1)
        GROUP BY d.campaign_id
        ORDER BY SUM(d.expense) DESC, d.campaign_id
        LIMIT 20`,
      [shopId, itemId, span],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    return result.rows.map(row => {
      const impressions = num(row.impressions);
      const clicks = num(row.clicks);
      const expense = num(row.expense);
      const broadOrders = num(row.broad_orders);
      const directOrders = num(row.direct_orders);
      const broadGmv = num(row.broad_gmv);
      const directGmv = num(row.direct_gmv);
      return {
        campaignId: num(row.campaign_id),
        adName: row.ad_name || null,
        adType: row.ad_type || null,
        campaignPlacement: row.campaign_placement || null,
        latestDate: fmtDate(row.latest_date),
        impressions,
        clicks,
        expense,
        broadGmv,
        broadOrders,
        broadUnits: num(row.broad_units),
        directOrders,
        directUnits: num(row.direct_units),
        directGmv,
        ctr: impressions ? clicks / impressions : null,
        cpc: clicks ? expense / clicks : null,
        cr: clicks ? broadOrders / clicks : null,
        roas: expense ? broadGmv / expense : null,
        directRoi: expense ? directGmv / expense : null,
      };
    });
  }

  /** 商品全站推广（SHOP_GMV_MAX，API 来源）近 7/30 天汇总与逐日趋势。 */
  async itemGmvMax(shopId, itemId) {
    const sumCols = days => {
      const w = `i.event_date >= CURRENT_DATE - (${Number(days)} - 1)`;
      const sum = col => `COALESCE(SUM(${col}) FILTER (WHERE ${w}), 0)`;
      return {
        impressions: `${sum('i.impressions')}::bigint AS impressions_${days}`,
        clicks: `${sum('i.clicks')}::bigint AS clicks_${days}`,
        expense: `${sum('i.expense')}::numeric AS expense_${days}`,
        orders: `${sum('i.orders')}::bigint AS orders_${days}`,
        gmv: `${sum('i.gmv')}::numeric AS gmv_${days}`,
        addToCart: `${sum('i.add_to_cart')}::bigint AS add_to_cart_${days}`,
        directGmv: `${sum('i.direct_gmv')}::numeric AS direct_gmv_${days}`,
      };
    };
    const cols = [...Object.values(sumCols(7)), ...Object.values(sumCols(30)),
      'MAX(i.event_date) AS latest_date', 'COUNT(*)::int AS rows',
      'MAX(d.source_roas) AS source_roas'];
    const summaryResult = await this.pool.query(
      `SELECT ${cols.join(', ')}
         FROM shopee_ad_promotion_item_daily i
         JOIN shopee_ad_promotion_daily d
           ON d.shop_id = i.shop_id AND d.promotion_key = i.promotion_key
          AND d.period_start = i.period_start AND d.period_end = i.period_end
        WHERE i.shop_id = $1 AND i.item_id = $2
          AND d.promotion_type = 'SHOP_GMV_MAX' AND d.data_source = 'SHOPEE_API'`,
      [shopId, itemId],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    const row = summaryResult.rows[0] || {};
    const pack = days => {
      const impressions = num(row[`impressions_${days}`]);
      const clicks = num(row[`clicks_${days}`]);
      const expense = num(row[`expense_${days}`]);
      const orders = num(row[`orders_${days}`]);
      const gmv = num(row[`gmv_${days}`]);
      const directGmv = num(row[`direct_gmv_${days}`]);
      const addToCart = num(row[`add_to_cart_${days}`]);
      return {
        impressions, clicks, expense, orders, gmv, directGmv, addToCart,
        ctr: impressions ? clicks / impressions : null,
        cvr: clicks ? orders / clicks : null,
        roas: expense ? gmv / expense : null,
        directRoi: expense ? directGmv / expense : null,
      };
    };
    const summary30 = pack(30);
    const hasData = Number(row.rows || 0) > 0;
    let daily = [];
    if (hasData) {
      const dailyResult = await this.pool.query(
        `SELECT i.event_date,
                COALESCE(SUM(i.impressions), 0)::bigint AS impressions,
                COALESCE(SUM(i.clicks), 0)::bigint AS clicks,
                COALESCE(SUM(i.expense), 0)::numeric AS expense,
                COALESCE(SUM(i.orders), 0)::bigint AS orders,
                COALESCE(SUM(i.gmv), 0)::numeric AS gmv,
                COALESCE(SUM(i.add_to_cart), 0)::bigint AS add_to_cart,
                COALESCE(SUM(i.direct_gmv), 0)::numeric AS direct_gmv
           FROM shopee_ad_promotion_item_daily i
           JOIN shopee_ad_promotion_daily d
             ON d.shop_id = i.shop_id AND d.promotion_key = i.promotion_key
            AND d.period_start = i.period_start AND d.period_end = i.period_end
          WHERE i.shop_id = $1 AND i.item_id = $2
            AND d.promotion_type = 'SHOP_GMV_MAX' AND d.data_source = 'SHOPEE_API'
          GROUP BY i.event_date
          ORDER BY i.event_date DESC
          LIMIT 14`,
        [shopId, itemId],
      );
      daily = dailyResult.rows.map(item => {
        const impressions = num(item.impressions);
        const clicks = num(item.clicks);
        const expense = num(item.expense);
        const orders = num(item.orders);
        const gmv = num(item.gmv);
        const directGmv = num(item.direct_gmv);
        return {
          date: fmtDate(item.event_date),
          impressions, clicks, expense, orders, gmv,
          addToCart: num(item.add_to_cart),
          directGmv,
          ctr: impressions ? clicks / impressions : null,
          cvr: clicks ? orders / clicks : null,
          roas: expense ? gmv / expense : null,
          directRoi: expense ? directGmv / expense : null,
        };
      });
    }
    return {
      hasData,
      latestDate: fmtDate(row.latest_date),
      sourceRoas: num(row.source_roas),
      days7: pack(7),
      days30: summary30,
      daily,
    };
  }

  /** 商品推荐 ROI 目标（adsRecommendedRoi 历史最新一条）。 */
  async itemRecommendedRoi(shopId, itemId) {
    const result = await this.pool.query(
      `SELECT observed_at, lower_value, lower_percentile, exact_value, exact_percentile,
              upper_value, upper_percentile
         FROM shopee_recommended_roi_history
        WHERE shop_id = $1 AND item_id = $2
        ORDER BY observed_at DESC
        LIMIT 1`,
      [shopId, itemId],
    );
    if (!result.rows.length) return null;
    const num = v => (v === null || v === undefined ? null : Number(v));
    const row = result.rows[0];
    return {
      observedAt: row.observed_at ? new Date(row.observed_at).toISOString() : null,
      lower: num(row.lower_value),
      lowerPercentile: num(row.lower_percentile),
      exact: num(row.exact_value),
      exactPercentile: num(row.exact_percentile),
      upper: num(row.upper_value),
      upperPercentile: num(row.upper_percentile),
    };
  }

  /** 商品所属联盟公开计划（amsOpenCampaignAddedProduct 同步入库）。 */
  async itemAffiliateOpenCampaigns(shopId, itemId) {
    const result = await this.pool.query(
      `SELECT campaign_id, campaign_status, commission_rate, max_commission_rate_current_day,
              period_start_time::text AS period_start_time,
              period_end_time::text AS period_end_time,
              pending_terminated_time::text AS pending_terminated_time,
              commission_protection_list
         FROM shopee_affiliate_open_campaign_product
        WHERE shop_id = $1 AND item_id = $2
        ORDER BY period_end_time DESC NULLS LAST, campaign_id`,
      [shopId, itemId],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    return result.rows.map(row => ({
      campaignId: num(row.campaign_id),
      campaignStatus: row.campaign_status || null,
      commissionRate: num(row.commission_rate),
      maxCommissionRateToday: num(row.max_commission_rate_current_day),
      periodStartTime: row.period_start_time || null,
      periodEndTime: row.period_end_time || null,
      pendingTerminatedTime: row.pending_terminated_time || null,
      protectionList: Array.isArray(row.commission_protection_list) ? row.commission_protection_list : [],
    }));
  }

  /** 联盟公开推广的商品级逐日表现（amsOpenCampaignAddedProduct 表现同步入库）。 */
  async itemAffiliateOpenPerformance(shopId, itemId, limit = 30) {
    const max = Math.min(90, Math.max(1, Number(limit) || 30));
    const result = await this.pool.query(
      `SELECT event_date, item_name, affiliates, item_sold, sales, est_commission
         FROM shopee_affiliate_open_campaign_performance_daily
        WHERE shop_id = $1 AND item_id = $2
        ORDER BY event_date DESC
        LIMIT $3`,
      [shopId, itemId, max],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    return result.rows.map(row => ({
      date: fmtDate(row.event_date),
      itemName: row.item_name || null,
      affiliates: num(row.affiliates),
      itemSold: num(row.item_sold),
      sales: num(row.sales),
      estCommission: num(row.est_commission),
    }));
  }

  /** 联盟结算对账明细（validation report，按商品、按结算月）。 */
  async itemAffiliateReconciliation(shopId, itemId, limit = 50) {
    const max = Math.min(100, Math.max(1, Number(limit) || 50));
    const result = await this.pool.query(
      `SELECT validation_month, validation_id, order_sn, line_no, order_status, verified_status,
              place_order_time::text AS place_order_time,
              order_completed_time::text AS order_completed_time,
              conversion_completed_time::text AS conversion_completed_time,
              affiliate_name, affiliate_username, channel, order_type, buyer_status, campaign_partner,
              model_id, l1_category_id, l2_category_id, l3_category_id, promotion_id,
              price, qty, purchase_value, refund_amount,
              item_brand_commission, item_brand_commission_to_affiliate,
              item_brand_commission_rate_to_affiliate,
              item_brand_commission_to_mcn, item_brand_commission_rate_to_mcn,
              seller_service_fee_rate, seller_service_fee
         FROM shopee_affiliate_validation_report_item
        WHERE shop_id = $1 AND item_id = $2
        ORDER BY validation_month DESC NULLS LAST, place_order_time DESC NULLS LAST, order_sn, line_no
        LIMIT $3`,
      [shopId, itemId, max],
    );
    const num = v => (v === null || v === undefined || v === '' ? null : Number(v));
    return result.rows.map(row => ({
      validationMonth: row.validation_month || null,
      validationId: row.validation_id === null || row.validation_id === undefined ? null : String(row.validation_id),
      orderSn: row.order_sn || null,
      lineNo: num(row.line_no),
      orderStatus: row.order_status || null,
      verifiedStatus: row.verified_status || null,
      placeOrderTime: row.place_order_time || null,
      orderCompletedTime: row.order_completed_time || null,
      conversionCompletedTime: row.conversion_completed_time || null,
      affiliateName: row.affiliate_name || null,
      affiliateUsername: row.affiliate_username || null,
      channel: row.channel || null,
      orderType: row.order_type || null,
      buyerStatus: row.buyer_status || null,
      campaignPartner: row.campaign_partner || null,
      modelId: num(row.model_id),
      l1CategoryId: num(row.l1_category_id),
      l2CategoryId: num(row.l2_category_id),
      l3CategoryId: num(row.l3_category_id),
      promotionId: num(row.promotion_id),
      price: num(row.price),
      qty: num(row.qty),
      purchaseValue: num(row.purchase_value),
      refundAmount: num(row.refund_amount),
      brandCommission: num(row.item_brand_commission),
      affiliateCommission: num(row.item_brand_commission_to_affiliate),
      affiliateCommissionRate: row.item_brand_commission_rate_to_affiliate || null,
      mcnCommission: num(row.item_brand_commission_to_mcn),
      mcnCommissionRate: row.item_brand_commission_rate_to_mcn || null,
      sellerServiceFeeRate: row.seller_service_fee_rate || null,
      sellerServiceFee: num(row.seller_service_fee),
    }));
  }

  /**
   * 商品所属广告系列的分时表现（shopee_ad_campaign_hourly 是系列级，经系列成员关系关联到商品）。
   * 近 7 天按 日期+小时 汇总，最新在前。
   */
  async itemCampaignHourly(shopId, itemId, limit = 72) {
    const max = Math.min(168, Math.max(1, Number(limit) || 72));
    const result = await this.pool.query(
      `SELECT h.event_date, h.hour,
              COALESCE(SUM(h.impressions), 0)::bigint AS impressions,
              COALESCE(SUM(h.clicks), 0)::bigint AS clicks,
              COALESCE(SUM(h.expense), 0)::numeric AS expense,
              COALESCE(SUM(h.broad_gmv), 0)::numeric AS broad_gmv,
              COALESCE(SUM(h.broad_orders), 0)::bigint AS broad_orders,
              COALESCE(SUM(h.broad_units), 0)::bigint AS broad_units,
              COALESCE(SUM(h.direct_gmv), 0)::numeric AS direct_gmv,
              COALESCE(SUM(h.direct_orders), 0)::bigint AS direct_orders,
              COALESCE(SUM(h.direct_units), 0)::bigint AS direct_units,
              COUNT(DISTINCT h.campaign_id)::int AS campaign_count
         FROM shopee_ad_campaign_hourly h
         JOIN (
           SELECT DISTINCT m.shop_id, m.campaign_id
             FROM shopee_ad_campaign_membership_daily m
            WHERE m.shop_id = $1 AND m.item_id = $2
         ) mem ON mem.shop_id = h.shop_id AND mem.campaign_id = h.campaign_id
        WHERE h.shop_id = $1
          AND h.event_date >= CURRENT_DATE - 6
        GROUP BY h.event_date, h.hour
        ORDER BY h.event_date DESC, h.hour DESC
        LIMIT $3`,
      [shopId, itemId, max],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    return result.rows.map(row => {
      const impressions = num(row.impressions);
      const clicks = num(row.clicks);
      const expense = num(row.expense);
      const broadGmv = num(row.broad_gmv);
      const directGmv = num(row.direct_gmv);
      const broadOrders = num(row.broad_orders);
      return {
        date: fmtDate(row.event_date),
        hour: num(row.hour),
        campaignCount: num(row.campaign_count),
        impressions,
        clicks,
        expense,
        broadGmv,
        broadOrders,
        broadUnits: num(row.broad_units),
        directGmv,
        directOrders: num(row.direct_orders),
        directUnits: num(row.direct_units),
        ctr: impressions ? clicks / impressions : null,
        cr: clicks ? broadOrders / clicks : null,
        roas: expense ? broadGmv / expense : null,
        directRoi: expense ? directGmv / expense : null,
      };
    });
  }

  /** 全站推广被删除/移出的商品记录（shopee_ad_gms_deleted_items）。 */
  async itemGmsDeleted(shopId, itemId, limit = 20) {
    const max = Math.min(50, Math.max(1, Number(limit) || 20));
    let result;
    try {
      result = await this.pool.query(
        `SELECT campaign_id, raw_json, synced_at
           FROM shopee_ad_gms_deleted_items
          WHERE shop_id = $1 AND item_id = $2
          ORDER BY synced_at DESC
          LIMIT $3`,
        [shopId, itemId, max],
      );
    } catch (error) {
      return [];
    }
    return result.rows.map(row => ({
      campaignId: row.campaign_id === null || row.campaign_id === undefined ? null : Number(row.campaign_id),
      syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
      raw: row.raw_json && typeof row.raw_json === 'object' ? row.raw_json : null,
    }));
  }

  /** 商品所属广告系列（广告系列成员表最新状态 + 系列名/类型/版位）。 */
  async itemAdCampaignMembership(shopId, itemId, limit = 20) {
    const max = Math.min(50, Math.max(1, Number(limit) || 20));
    const result = await this.pool.query(
      `SELECT t.campaign_id, t.event_date, t.membership_state, t.ad_name, t.ad_type, t.campaign_placement,
              t.setting_status, t.bidding_method, t.campaign_budget, t.target_roas,
              t.setting_observed_at, t.duration_start, t.duration_end, t.setting_item_count
         FROM (
           SELECT DISTINCT ON (m.campaign_id)
                  m.campaign_id, m.event_date, m.membership_state,
                  cn.ad_name, cn.ad_type, cn.campaign_placement,
                  cs.setting_status, cs.bidding_method, cs.campaign_budget, cs.target_roas,
                  cs.observed_at AS setting_observed_at,
                  cs.duration_start, cs.duration_end, cs.item_count AS setting_item_count
             FROM shopee_ad_campaign_membership_daily m
             LEFT JOIN LATERAL (
               SELECT c.raw_json->'campaign'->>'ad_name' AS ad_name,
                      c.raw_json->'campaign'->>'ad_type' AS ad_type,
                      c.raw_json->'campaign'->>'campaign_placement' AS campaign_placement
                 FROM shopee_ad_campaign_daily c
                WHERE c.shop_id = m.shop_id AND c.campaign_id = m.campaign_id
                ORDER BY c.event_date DESC
                LIMIT 1
             ) cn ON true
             LEFT JOIN LATERAL (
               SELECT s.status AS setting_status, s.bidding_method, s.campaign_budget, s.target_roas,
                      s.observed_at,
                      NULLIF(s.raw_json->'common_info'->'campaign_duration'->>'start_time', '')::bigint AS duration_start,
                      NULLIF(s.raw_json->'common_info'->'campaign_duration'->>'end_time', '')::bigint AS duration_end,
                      CASE WHEN jsonb_typeof(s.raw_json->'common_info'->'item_id_list') = 'array'
                           THEN jsonb_array_length(s.raw_json->'common_info'->'item_id_list') END AS item_count
                 FROM shopee_ad_campaign_setting_history s
                WHERE s.shop_id = m.shop_id AND s.campaign_id = m.campaign_id
                ORDER BY s.observed_at DESC
                LIMIT 1
             ) cs ON true
            WHERE m.shop_id = $1 AND m.item_id = $2
            ORDER BY m.campaign_id, m.event_date DESC
         ) t
        ORDER BY t.event_date DESC, t.campaign_id
        LIMIT $3`,
      [shopId, itemId, max],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    return result.rows.map(row => ({
      campaignId: num(row.campaign_id),
      adName: row.ad_name || null,
      adType: row.ad_type || null,
      campaignPlacement: row.campaign_placement || null,
      membershipState: row.membership_state || null,
      eventDate: fmtDate(row.event_date),
      settingStatus: row.setting_status || null,
      biddingMethod: row.bidding_method || null,
      campaignBudget: num(row.campaign_budget),
      targetRoas: num(row.target_roas),
      settingObservedAt: row.setting_observed_at ? new Date(row.setting_observed_at).toISOString() : null,
      durationStart: num(row.duration_start),
      durationEnd: num(row.duration_end),
      settingItemCount: num(row.setting_item_count),
    }));
  }

  /** 商品规格级流量/销量（卖家中心导出 VARIATION 行；含确认/下单两口径）。 */
  async itemTrafficVariations(shopId, itemId, limit = 100) {
    const max = Math.min(200, Math.max(1, Number(limit) || 100));
    const result = await this.pool.query(
      `SELECT event_date, sku, parent_sku, variation_id,
              raw_json->>'variationName' AS variation_name,
              sales, units_sold, add_to_cart_units,
              NULLIF(raw_json->>'salesConfirmed', '')::numeric AS sales_confirmed,
              NULLIF(raw_json->>'unitsConfirmed', '')::numeric AS units_confirmed,
              NULLIF(raw_json->>'salesPlaced', '')::numeric AS sales_placed,
              NULLIF(raw_json->>'unitsPlaced', '')::numeric AS units_placed,
              NULLIF(raw_json->>'addToCartVisitors', '')::numeric AS add_to_cart_visitors
         FROM shopee_product_traffic_daily
        WHERE shop_id = $1 AND item_id = $2 AND row_kind = 'VARIATION'
        ORDER BY event_date DESC, units_sold DESC NULLS LAST, sku
        LIMIT $3`,
      [shopId, itemId, max],
    );
    const num = v => (v === null || v === undefined ? null : Number(v));
    const fmtDate = v => (v ? new Date(v).toISOString().slice(0, 10) : null);
    return result.rows.map(row => ({
      date: fmtDate(row.event_date),
      sku: row.sku || null,
      parentSku: row.parent_sku || null,
      variationId: num(row.variation_id),
      variationName: row.variation_name || null,
      sales: num(row.sales),
      unitsSold: num(row.units_sold),
      addToCartUnits: num(row.add_to_cart_units),
      addToCartVisitors: num(row.add_to_cart_visitors),
      salesConfirmed: num(row.sales_confirmed),
      unitsConfirmed: num(row.units_confirmed),
      salesPlaced: num(row.sales_placed),
      unitsPlaced: num(row.units_placed),
    }));
  }

  /**
   * 每家店的商品概览：多少个商品、多少个在线、多少 SKU、库存多少、最近同步到什么时候。
   */
  async shopSummaries({ shopIds }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return [];
    const result = await this.pool.query(
      `SELECT p.shop_id,
              count(p.item_id) AS item_count,
              count(p.item_id) FILTER (WHERE p.item_status = 'NORMAL') AS normal_item_count,
              count(m.model_id) AS sku_count,
              -- ★ 库存是**不知道**还是「真的是 0」，这两件事要分开 ——
              --   平台没报库存的时候，写成 0 会让读者以为卖光了，
              --   于是这里写成 null（页面显示「—」）。
              CASE WHEN count(m.stock) = 0 THEN NULL ELSE COALESCE(sum(m.stock), 0) END AS stock_total,
              CASE WHEN count(m.stock) = 0 THEN NULL
                   ELSE count(m.model_id) FILTER (WHERE m.stock = 0) END AS out_of_stock_sku_count,
              max(p.synced_at) AS last_synced_at
         FROM shopee_products p
         LEFT JOIN shopee_product_models m
                ON m.shop_id = p.shop_id AND m.item_id = p.item_id
        WHERE p.shop_id = ANY($1::bigint[])
        GROUP BY p.shop_id
        ORDER BY p.shop_id`,
      [ids],
    );
    // ★ 店铺级商品广告日报（近 7 天汇总，shopee_product_ads_shop_daily）。
    //   单独查、失败不影响店铺档案。
    const adsByShop = new Map();
    try {
      const adsResult = await this.pool.query(
        `SELECT shop_id,
                COALESCE(SUM(impressions), 0)::bigint AS impressions,
                COALESCE(SUM(clicks), 0)::bigint AS clicks,
                COALESCE(SUM(expense), 0)::numeric AS expense,
                COALESCE(SUM(broad_gmv), 0)::numeric AS broad_gmv,
                COALESCE(SUM(broad_orders), 0)::bigint AS broad_orders,
                COALESCE(SUM(broad_units), 0)::bigint AS broad_units,
                COALESCE(SUM(direct_gmv), 0)::numeric AS direct_gmv,
                COALESCE(SUM(direct_orders), 0)::bigint AS direct_orders,
                MAX(event_date) AS latest_date
           FROM shopee_product_ads_shop_daily
          WHERE shop_id = ANY($1::bigint[])
            AND event_date >= CURRENT_DATE - 6
          GROUP BY shop_id`,
        [ids],
      );
      const num = v => (v === null || v === undefined ? null : Number(v));
      for (const row of adsResult.rows) {
        const impressions = num(row.impressions);
        const clicks = num(row.clicks);
        const expense = num(row.expense);
        const broadGmv = num(row.broad_gmv);
        const directGmv = num(row.direct_gmv);
        adsByShop.set(Number(row.shop_id), {
          impressions,
          clicks,
          expense,
          broadGmv,
          broadOrders: num(row.broad_orders),
          broadUnits: num(row.broad_units),
          directGmv,
          directOrders: num(row.direct_orders),
          ctr: impressions ? clicks / impressions : null,
          cpc: clicks ? expense / clicks : null,
          broadRoas: expense ? broadGmv / expense : null,
          directRoi: expense ? directGmv / expense : null,
          latestDate: row.latest_date ? new Date(row.latest_date).toISOString().slice(0, 10) : null,
          days: 7,
        });
      }
    } catch (error) {
      // 缺表/缺数据时不给店铺广告汇总，不影响店铺档案。
    }
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      itemCount: Number(row.item_count || 0),
      normalItemCount: Number(row.normal_item_count || 0),
      skuCount: Number(row.sku_count || 0),
      stockTotal: row.stock_total === null || row.stock_total === undefined ? null : Number(row.stock_total),
      outOfStockSkuCount: row.out_of_stock_sku_count === null || row.out_of_stock_sku_count === undefined
        ? null : Number(row.out_of_stock_sku_count),
      lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
      ads: adsByShop.get(Number(row.shop_id)) || null,
    }));
  }

  /**
   * 排序白名单：前端传的是语义名（name/updated/price/...），
   * 这里映射成固定的 SQL 片段 —— 绝不把用户输入拼进 ORDER BY（防注入）。
   * ★ 聚合别名（sku_count/stock_total/price_min）可以直接 ORDER BY；
   *   NULL 统一排最后，免得「没报库存」的商品插在最前面。
   */
  static get SORT_COLUMNS() {
    return Object.freeze({
      name: 'p.item_name',
      updated: 'p.update_time',
      synced: 'p.synced_at',
      sku: 'sku_count',
      stock: 'stock_total',
      price: 'price_min',
    });
  }

  /**
   * 商品明细（带 SKU 汇总：价格区间、库存、SKU 数）。
   * ★ 支持：状态/关键词/类目筛选、白名单排序、可调单页上限（导出时放大）。
   */
  async listItems({
    shopIds, status = '', query = '', categoryId = null,
    sortBy = '', sortDir = '', limit = 50, offset = 0, maxLimit = 200,
    startDate, endDate,
  }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return { rows: [], total: 0 };
    const params = [ids];
    const where = ['p.shop_id = ANY($1::bigint[])'];
    const state = String(status || '').trim().toUpperCase();
    if (state) {
      params.push(state);
      where.push(`upper(p.item_status) = $${params.length}`);
    }
    const keyword = String(query || '').trim();
    if (keyword) {
      params.push(`%${keyword}%`);
      where.push(`(p.item_name ILIKE $${params.length} OR p.item_sku ILIKE $${params.length})`);
    }
    // ★ 类目筛选放在关键词之后，保证前三个参数口径不变（status、q 的位置固定）。
    const category = Number(categoryId);
    if (Number.isSafeInteger(category) && category > 0) {
      params.push(category);
      where.push(`p.category_id = $${params.length}`);
    }
    const whereSql = where.join(' AND ');
    const sortColumn = ProductManagementRepository.SORT_COLUMNS[String(sortBy || '')] || 'p.synced_at';
    const sortDirection = String(sortDir || '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const orderBy = `${sortColumn} ${sortDirection} NULLS LAST, p.item_id`;
    const cap = Math.max(1, Number(maxLimit) || 200);
    const size = Math.max(1, Math.min(Number(limit) || 50, cap));
    const skip = Math.max(0, Number(offset) || 0);

    const [rowsResult, totalResult] = await Promise.all([
      this.pool.query(
        `SELECT p.shop_id,
                p.item_id,
                p.item_name,
                p.item_sku,
                p.item_status,
                p.category_id,
                COALESCE(p.category_name, c.category_name) AS category_name,
                p.image_urls,
                p.update_time,
                p.synced_at,
                count(m.model_id) AS sku_count,
                CASE WHEN count(m.stock) = 0 THEN NULL ELSE COALESCE(sum(m.stock), 0) END AS stock_total,
                CASE WHEN count(m.stock) = 0 THEN NULL
                     ELSE count(m.model_id) FILTER (WHERE m.stock = 0) END AS out_of_stock_sku_count,
                min(m.current_price) AS price_min,
                max(m.current_price) AS price_max,
                min(m.original_price) AS original_price_min,
                max(m.original_price) AS original_price_max,
                -- ★ 多规格商品光看区间不知道「哪个 SKU 卖多少钱」——
                --   把每个规格的价格、库存原样带出来，前端点开能逐个看。
                --   单规格商品（含合成的 model_id=0）也在这，只是前端不折叠。
                COALESCE((
                  SELECT jsonb_agg(jsonb_build_object(
                           'modelId', mm.model_id,
                           'modelName', mm.model_name,
                           'modelSku', mm.model_sku,
                           'currentPrice', mm.current_price,
                           'originalPrice', mm.original_price,
                           'stock', mm.stock
                         ) ORDER BY mm.current_price NULLS LAST, mm.model_id)
                    FROM shopee_product_models mm
                   WHERE mm.shop_id = p.shop_id AND mm.item_id = p.item_id
                ), '[]'::jsonb) AS models
           FROM shopee_products p
           LEFT JOIN shopee_product_models m
                  ON m.shop_id = p.shop_id AND m.item_id = p.item_id
           LEFT JOIN shopee_categories c
                  ON c.category_id = p.category_id
          WHERE ${whereSql}
          GROUP BY p.shop_id, p.item_id, p.item_name, p.item_sku, p.item_status,
                   p.category_id, p.category_name, c.category_name, p.image_urls,
                   p.update_time, p.synced_at
          ORDER BY ${orderBy}
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, size, skip],
      ),
      this.pool.query(
        `SELECT count(*)::int AS total
           FROM shopee_products p
          WHERE ${whereSql}`,
        params,
      ),
    ]);

    // ★ 经营指标：一次批量取回本页所有商品最近一天的数据（缺数据就是 null）。
    const perfMap = await this.latestPerformance(
      ids,
      rowsResult.rows.map(row => Number(row.item_id)),
      { startDate, endDate },
    );
    // ★ 商品扩展信息（官方 get_item_extra_info）：累计销量/浏览/点赞/评分/评价数。
    let extraMap = new Map();
    try {
      extraMap = await this.latestExtra(
        ids,
        rowsResult.rows.map(row => Number(row.item_id)),
      );
    } catch (error) {
      extraMap = new Map();
    }
    // ★ 商品评价（第三方服务）：表可能尚未建/未配置，失败不影响列表主体。
    let ratingMap = new Map();
    try {
      ratingMap = await this.latestRatings(
        ids,
        rowsResult.rows.map(row => Number(row.item_id)),
      );
    } catch (error) {
      ratingMap = new Map();
    }
    // ★ 商品级广告近 7 天汇总（用于列表广告列与 CSV 导出），失败不影响列表主体。
    let adsMap = new Map();
    try {
      adsMap = await this.latestAds(
        ids,
        rowsResult.rows.map(row => Number(row.item_id)),
        { startDate, endDate },
      );
    } catch (error) {
      adsMap = new Map();
    }
    // ★ AMS 多周期快照（近 7 / 30 天，确认订单 + 全渠道）：列表「经营指标」联盟行的
    //   首选来源；没有周期记录时前端再退回单日快照。失败不影响列表主体。
    let periodMap = new Map();
    try {
      periodMap = await this.latestAmsPeriods(
        ids,
        rowsResult.rows.map(row => Number(row.item_id)),
      );
    } catch (error) {
      periodMap = new Map();
    }

    return {
      rows: rowsResult.rows.map(row => {
        const key = `${Number(row.shop_id)}:${Number(row.item_id)}`;
        const extra = extraMap.get(key) || null;
        return {
        shopId: Number(row.shop_id),
        itemId: Number(row.item_id),
        itemName: row.item_name || null,
        itemSku: row.item_sku || null,
        itemStatus: row.item_status || null,
        categoryId: row.category_id === null || row.category_id === undefined ? null : Number(row.category_id),
        categoryName: row.category_name || null,
        imageUrls: Array.isArray(row.image_urls) ? row.image_urls : [],
        updateTime: row.update_time === null || row.update_time === undefined ? null : Number(row.update_time),
        syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
        skuCount: Number(row.sku_count || 0),
        stockTotal: row.stock_total === null || row.stock_total === undefined ? null : Number(row.stock_total),
        outOfStockSkuCount: row.out_of_stock_sku_count === null || row.out_of_stock_sku_count === undefined
          ? null : Number(row.out_of_stock_sku_count),
        priceMin: row.price_min === null || row.price_min === undefined ? null : Number(row.price_min),
        priceMax: row.price_max === null || row.price_max === undefined ? null : Number(row.price_max),
        originalPriceMin: row.original_price_min === null || row.original_price_min === undefined ? null : Number(row.original_price_min),
        originalPriceMax: row.original_price_max === null || row.original_price_max === undefined ? null : Number(row.original_price_max),
        performance: attachExtra(perfMap.get(key) || emptyPerformanceSnapshot(startDate, endDate), extra),
        // ★ 列表页用：AMS 多周期（Last7d 优先 / Last30d 兜底）；详情页另有 item.amsPeriod。
        amsPeriod: periodMap.get(key) || null,
        ratings: pickRatings(officialRating(extra), ratingMap.get(key) || null),
        ads: adsMap.get(key) || null,
        models: (Array.isArray(row.models) ? row.models : []).map(model => ({
          modelId: model.modelId === null || model.modelId === undefined ? null : Number(model.modelId),
          modelName: model.modelName || null,
          modelSku: model.modelSku || null,
          currentPrice: model.currentPrice === null || model.currentPrice === undefined ? null : Number(model.currentPrice),
          originalPrice: model.originalPrice === null || model.originalPrice === undefined ? null : Number(model.originalPrice),
          stock: model.stock === null || model.stock === undefined ? null : Number(model.stock),
        })),
        };
      }),
      total: Number((totalResult.rows[0] || {}).total || 0),
    };
  }

  /** SKU 成本 map；未配置成本的 SKU 不进 Map，界面显示「未配置」。 */
  async latestCosts(shopIds = [], itemIds = []) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return new Map();
    const items = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    const params = [ids];
    let itemClause = '';
    if (items.length) {
      params.push(items);
      itemClause = ' AND item_id = ANY($2::bigint[])';
    }
    try {
      const result = await this.pool.query(
        `SELECT shop_id, item_id, model_id, cost_price, currency, updated_at
           FROM shopee_product_costs
          WHERE shop_id = ANY($1::bigint[])${itemClause}`,
        params,
      );
      const map = new Map();
      for (const row of result.rows || []) {
        if (row.cost_price === null || row.cost_price === undefined) continue;
        map.set(`${Number(row.shop_id)}:${Number(row.item_id)}:${Number(row.model_id || 0)}`, {
          costPrice: Number(row.cost_price),
          currency: row.currency || null,
          updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
        });
      }
      return map;
    } catch (error) {
      return new Map();
    }
  }

  /**
   * 商品明细列表的 SKU 折扣快照：按 shop + item + model 归并全部已同步活动。
   * 同一 SKU 可以同时命中多个活动，不能只取一条覆盖；排序优先级为进行中、未开始、已结束。
   * 表缺失或查询失败时返回空 Map，不阻断商品列表。
   */
  async latestDiscountsBySku(shopIds = [], itemIds = []) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    const items = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    const map = new Map();
    if (!ids.length || !items.length) return map;
    try {
      const result = await this.pool.query(
        `SELECT di.shop_id, di.item_id, di.model_id,
                d.discount_id, d.discount_name, d.status, d.start_time, d.end_time,
                di.original_price, di.promotion_price, di.promotion_stock,
                NULLIF(di.raw_json->>'purchase_limit', '')::integer AS purchase_limit
           FROM shopee_discount_items di
           JOIN shopee_discounts d
             ON d.shop_id = di.shop_id AND d.discount_id = di.discount_id
          WHERE di.shop_id = ANY($1::bigint[])
            AND di.item_id = ANY($2::bigint[])
          ORDER BY CASE d.status WHEN 'ongoing' THEN 0 WHEN 'upcoming' THEN 1 WHEN 'expired' THEN 2 ELSE 3 END,
                   d.end_time DESC NULLS LAST, d.start_time DESC NULLS LAST, d.discount_id`,
        [ids, items],
      );
      const rank = { ongoing: 0, upcoming: 1, expired: 2 };
      for (const row of result.rows || []) {
        const key = `${Number(row.shop_id)}:${Number(row.item_id)}:${Number(row.model_id || 0)}`;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push({
          discountId: row.discount_id === null || row.discount_id === undefined ? null : String(row.discount_id),
          discountName: row.discount_name || null,
          status: row.status || null,
          startTime: row.start_time === null || row.start_time === undefined ? null : Number(row.start_time),
          endTime: row.end_time === null || row.end_time === undefined ? null : Number(row.end_time),
          originalPrice: row.original_price === null || row.original_price === undefined ? null : Number(row.original_price),
          promotionPrice: row.promotion_price === null || row.promotion_price === undefined ? null : Number(row.promotion_price),
          promotionStock: row.promotion_stock === null || row.promotion_stock === undefined ? null : Number(row.promotion_stock),
          purchaseLimit: row.purchase_limit === null || row.purchase_limit === undefined ? null : Number(row.purchase_limit),
        });
      }
      for (const rows of map.values()) {
        rows.sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3)
          || (b.endTime || 0) - (a.endTime || 0)
          || (b.startTime || 0) - (a.startTime || 0)
          || String(a.discountId).localeCompare(String(b.discountId)));
      }
    } catch (error) {
      return new Map();
    }
    return map;
  }

  /** 当前进行中 / 即将开始的折扣中，折后价低于已配置成本的 SKU。 */
  async listNegativeMarginDiscounts(shopIds = []) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return [];
    try {
      const result = await this.pool.query(
        `SELECT di.shop_id,di.item_id,di.model_id,di.promotion_price,c.cost_price,
                p.item_name,p.item_sku,m.model_sku,m.model_name
           FROM shopee_discount_items di
           JOIN shopee_discounts d ON d.shop_id=di.shop_id AND d.discount_id=di.discount_id
           JOIN shopee_product_costs c ON c.shop_id=di.shop_id AND c.item_id=di.item_id AND c.model_id=di.model_id
           LEFT JOIN shopee_products p ON p.shop_id=di.shop_id AND p.item_id=di.item_id
           LEFT JOIN shopee_product_models m ON m.shop_id=di.shop_id AND m.item_id=di.item_id AND m.model_id=di.model_id
          WHERE di.shop_id=ANY($1::bigint[]) AND d.status IN ('ongoing','upcoming')
            AND di.promotion_price < c.cost_price`,
        [ids],
      );
      return result.rows || [];
    } catch (error) {
      return [];
    }
  }

  /**
   * 产品管理工作台：一次返回 SKU 粒度列表、汇总、店铺、风险与类目。
   * 只读取已入库数据；成本缺失时不计算毛利，也不把缺失当 0。
   */
  async listWorkspace({
    shopIds, status = '', query = '', categoryId = null, quick = '',
    sortBy = '', sortDir = '', page = 1, pageSize = 20, startDate, endDate,
    thresholds = {}, riskMode = 'all',
  } = {}) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    const empty = {
      rows: [], total: 0, page: 1, pageSize: 20, itemCount: 0, skuCount: 0,
      summary: {}, categories: [], risks: [], riskSummary: {}, previousRiskSummary: {},
      thresholds: {}, generatedAt: new Date().toISOString(),
    };
    if (!ids.length) return empty;
    const rules = {
      staleDays: Math.max(1, Math.min(Number(thresholds.staleDays) || 7, 365)),
      stagnantDays: Math.max(1, Math.min(Number(thresholds.stagnantDays) || 14, 90)),
      priceRatio: Math.max(1, Math.min(Number(thresholds.priceRatio) || 5, 1000)),
      lowRating: Math.max(1, Math.min(Number(thresholds.lowRating) || 4.2, 5)),
      lowRoas: Math.max(0.1, Number(thresholds.lowRoas) || 1.2),
      noAdsDays: Math.max(1, Math.min(Number(thresholds.noAdsDays) || 7, 90)),
    };
    const baseArgs = {
      shopIds: ids, status, query, categoryId,
      sortBy, sortDir, limit: 5000, offset: 0, maxLimit: 5000,
      startDate, endDate,
    };
    const data = await this.listItems(baseArgs);
    const itemIds = data.rows.map(row => Number(row.itemId));
    const [costs, discountsBySku] = await Promise.all([
      this.latestCosts(ids, itemIds),
      this.latestDiscountsBySku(ids, itemIds),
    ]);
    const riskMetrics = await this.latestRiskMetrics(ids, itemIds, {
      stagnantDays: rules.stagnantDays, noAdsDays: rules.noAdsDays, endDate,
    });
    const skuRows = [];
    for (const item of data.rows) {
      const models = Array.isArray(item.models) && item.models.length
        ? item.models : [{ modelId: 0, modelName: '默认规格', modelSku: item.itemSku, currentPrice: item.priceMin, originalPrice: item.originalPriceMin, stock: item.stockTotal }];
      for (const model of models) {
        const key = `${item.shopId}:${item.itemId}:${Number(model.modelId || 0)}`;
        const cost = costs.get(key) || null;
        const discounts = discountsBySku.get(key) || [];
        const primaryDiscount = discounts[0] || null;
        const price = model.currentPrice === null || model.currentPrice === undefined ? item.priceMin : model.currentPrice;
        const originalPrice = model.originalPrice === null || model.originalPrice === undefined ? item.originalPriceMin : model.originalPrice;
        skuRows.push({
          ...item,
          discounts,
          promotionPrice: primaryDiscount ? primaryDiscount.promotionPrice : null,
          discountStartTime: primaryDiscount ? primaryDiscount.startTime : null,
          discountEndTime: primaryDiscount ? primaryDiscount.endTime : null,
          modelId: Number(model.modelId || 0),
          modelName: model.modelName || '默认规格',
          modelSku: model.modelSku || item.itemSku || null,
          currentPrice: price,
          originalPrice: originalPrice === null || originalPrice === undefined ? null : Number(originalPrice),
          stock: model.stock === null || model.stock === undefined ? null : Number(model.stock),
          costPrice: cost ? cost.costPrice : null,
          costCurrency: cost ? cost.currency : null,
          costUpdatedAt: cost ? cost.updatedAt : null,
          grossMargin: cost && price !== null && price > 0 ? (price - cost.costPrice) / price : null,
          stagnantOrderUnits: riskMetrics.get(`${item.shopId}:${item.itemId}`)?.stagnantOrderUnits ?? null,
          noAdsExpense: riskMetrics.get(`${item.shopId}:${item.itemId}`)?.noAdsExpense ?? null,
          hasNoAdsData: riskMetrics.get(`${item.shopId}:${item.itemId}`)?.hasNoAdsData ?? false,
          skuKey: key,
        });
      }
    }
    const byItem = new Map();
    for (const row of skuRows) {
      const key = `${row.shopId}:${row.itemId}`;
      if (!byItem.has(key)) byItem.set(key, []);
      byItem.get(key).push(row);
    }
    for (const rows of byItem.values()) {
      const prices = rows.map(row => row.currentPrice).filter(value => value !== null && value > 0);
      if (prices.length > 1) {
        const min = Math.min(...prices);
        const max = Math.max(...prices);
        for (const row of rows) {
          row.itemPriceRatio = min > 0 ? max / min : null;
          row.itemPriceMin = min;
          row.itemPriceMax = max;
        }
      }
    }
    const riskResult = buildWorkspaceRisks(skuRows, rules);
    const negativeDiscounts = await this.listNegativeMarginDiscounts(ids);
    const negativeDiscountKeys = new Set(negativeDiscounts.map(row => `${Number(row.shop_id)}:${Number(row.item_id)}`));
    for (const row of negativeDiscounts) {
      riskResult.rows.push({
        shopId: Number(row.shop_id), itemId: Number(row.item_id), modelId: Number(row.model_id || 0),
        itemName: row.item_name || `商品 ${row.item_id}`, modelSku: row.model_sku || row.item_sku || null,
        code: 'DISCOUNT_NEGATIVE_MARGIN', riskLabel: PRODUCT_RISK_RULES.DISCOUNT_NEGATIVE_MARGIN.label,
        severity: 'P0', fact: `折后价 ${Number(row.promotion_price)} < 成本 ${Number(row.cost_price)}`,
        action: PRODUCT_RISK_RULES.DISCOUNT_NEGATIVE_MARGIN.action, tab: 'discounts',
      });
    }
    riskResult.summary = summarizeWorkspaceRisks(riskResult.rows);
    const windowStart = data.rows[0]?.performance?.orderWindowStart;
    const windowEnd = data.rows[0]?.performance?.orderWindowEnd;
    if (windowStart && windowEnd) {
      const startTs = Date.parse(`${windowStart}T00:00:00Z`);
      const endTs = Date.parse(`${windowEnd}T00:00:00Z`);
      const days = Math.max(1, Math.round((endTs - startTs) / 86400000) + 1);
      const prevEnd = new Date(startTs - 86400000).toISOString().slice(0, 10);
      const prevStart = new Date(startTs - days * 86400000).toISOString().slice(0, 10);
      try {
        const previousData = await this.listItems({ ...baseArgs, startDate: prevStart, endDate: prevEnd });
        const previousRiskMetrics = await this.latestRiskMetrics(ids, previousData.rows.map(row => Number(row.item_id)), {
          stagnantDays: rules.stagnantDays, noAdsDays: rules.noAdsDays, endDate: prevEnd,
        });
        const previousSkus = [];
        for (const item of previousData.rows) {
          const models = Array.isArray(item.models) && item.models.length ? item.models : [{ modelId: 0, currentPrice: item.priceMin, stock: item.stockTotal }];
          for (const model of models) {
            const cost = costs.get(`${item.shopId}:${item.itemId}:${Number(model.modelId || 0)}`) || null;
            const price = model.currentPrice === null || model.currentPrice === undefined ? item.priceMin : model.currentPrice;
            previousSkus.push({
              ...item, modelId: Number(model.modelId || 0), currentPrice: price,
              stock: model.stock === null || model.stock === undefined ? null : Number(model.stock),
              costPrice: cost ? cost.costPrice : null,
              grossMargin: cost && price !== null && price > 0 ? (price - cost.costPrice) / price : null,
              stagnantOrderUnits: previousRiskMetrics.get(`${item.shopId}:${item.itemId}`)?.stagnantOrderUnits ?? null,
              noAdsExpense: previousRiskMetrics.get(`${item.shopId}:${item.itemId}`)?.noAdsExpense ?? null,
              hasNoAdsData: previousRiskMetrics.get(`${item.shopId}:${item.itemId}`)?.hasNoAdsData ?? false,
              itemPriceRatio: null,
            });
          }
        }
        riskResult.previousSummary = buildWorkspaceRisks(previousSkus, rules).summary;
      } catch (error) {
        // 上期对比失败不影响当前风险结果。
      }
    }
    let filtered = skuRows;
    if (quick === 'out_of_stock') filtered = filtered.filter(row => row.stock === 0);
    else if (quick === 'stagnant') filtered = filtered.filter(row => row.stock > 0 && Number(row.stagnantOrderUnits ?? row.performance?.orderUnits) === 0);
    else if (quick === 'advertised') filtered = filtered.filter(row => Number(row.ads?.expense) > 0);
    else if (quick === 'low_rating') filtered = filtered.filter(row => row.ratings?.ratingStar !== null && row.ratings?.ratingStar !== undefined && Number(row.ratings.ratingStar) < rules.lowRating);
    else if (quick === 'negative_margin') filtered = filtered.filter(row => (row.grossMargin !== null && row.grossMargin < 0) || negativeDiscountKeys.has(`${row.shopId}:${row.itemId}`));
    const sortKey = String(sortBy || '');
    if (sortKey) {
      const getter = {
        name: row => String(row.itemName || ''), price: row => row.originalPrice ?? row.currentPrice,
        stock: row => row.stock, synced: row => Date.parse(row.syncedAt || '') || 0,
        sales: row => Number(row.performance?.orderUnits) || 0, roas: row => Number(row.ads?.roas) || 0,
        rating: row => Number(row.ratings?.ratingStar) || 0,
      }[sortKey];
      if (getter) filtered = [...filtered].sort((a, b) => {
        const av = getter(a); const bv = getter(b);
        const cmp = typeof av === 'string' ? av.localeCompare(bv, 'zh-CN') : (av < bv ? -1 : av > bv ? 1 : 0);
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    const size = Math.max(1, Math.min(Number(pageSize) || 20, 100));
    const currentPage = Math.max(1, Number(page) || 1);
    const offset = (currentPage - 1) * size;
    // 按商品链接分页，确保展开某一链接时能看到它的全部 SKU，不会被 SKU 分页截断。
    const itemGroups = new Map();
    for (const row of filtered) {
      const key = `${row.shopId}:${row.itemId}`;
      if (!itemGroups.has(key)) itemGroups.set(key, []);
      itemGroups.get(key).push(row);
    }
    const groups = Array.from(itemGroups.values());
    const pageGroups = groups.slice(offset, offset + size);
    const pageRows = pageGroups.flat();
    const pageSkuKeys = new Set(pageRows.map(row => `${row.shopId}:${row.itemId}:${Number(row.modelId || 0)}`));
    const visibleRisks = riskMode === 'all'
      ? riskResult.rows
      : riskResult.rows.filter(row => pageSkuKeys.has(`${row.shopId}:${row.itemId}:${Number(row.modelId || 0)}`));
    const riskSummaryByShop = {};
    for (const risk of riskResult.rows) {
      const key = String(risk.shopId);
      if (!riskSummaryByShop[key]) riskSummaryByShop[key] = { outOfStock: 0, stagnant: 0, high: 0, total: 0 };
      const bucket = riskSummaryByShop[key];
      bucket.total += 1;
      if (risk.code === 'OUT_OF_STOCK') bucket.outOfStock += 1;
      if (risk.code === 'STAGNANT') bucket.stagnant += 1;
      if (risk.severity === 'P0') bucket.high += 1;
    }
    const uniqueItems = new Set(skuRows.map(row => `${row.shopId}:${row.itemId}`));
    const summary = {
      itemCount: uniqueItems.size,
      skuCount: skuRows.length,
      normalItemCount: new Set(skuRows.filter(row => row.itemStatus === 'NORMAL').map(row => `${row.shopId}:${row.itemId}`)).size,
      stockTotal: skuRows.some(row => row.stock === null) ? null : skuRows.reduce((sum, row) => sum + Number(row.stock || 0), 0),
      outOfStockSkuCount: skuRows.filter(row => row.stock === 0).length,
      advertisedSkuCount: skuRows.filter(row => Number(row.ads?.expense) > 0).length,
      lowRatingSkuCount: skuRows.filter(row => Number(row.ratings?.ratingStar) > 0 && Number(row.ratings?.ratingStar) < rules.lowRating).length,
    };
    const categories = [...new Map(data.rows.filter(row => row.categoryId).map(row => [String(row.categoryId), { id: row.categoryId, name: row.categoryName || String(row.categoryId) }])).values()];
    return {
      rows: pageRows,
      total: groups.length,
      skuTotal: filtered.length,
      page: currentPage,
      pageSize: size,
      itemCount: groups.length,
      pageItemCount: pageGroups.length,
      pageSkuCount: pageRows.length,
      summary,
      categories,
      risks: visibleRisks,
      riskScope: riskMode === 'all' ? 'all' : 'page',
      riskSummaryByShop,
      riskSummary: riskResult.summary,
      previousRiskSummary: riskResult.previousSummary,
      thresholds: rules,
      startDate: data.rows[0]?.performance?.orderWindowStart || null,
      endDate: data.rows[0]?.performance?.orderWindowEnd || null,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * 商品风险清单 —— 只返回【数据事实】，不在此处下结论、不给建议。
   * ★ 规则（全部基于已入库字段，缺数据就不报，不编造）：
   *   - OUT_OF_STOCK   : 有 SKU 库存为 0（平台报了库存才判，没报=不算风险）
   *   - STALE          : synced_at 早于 staleDays 天以前（默认 7 天）
   *   - BAD_STATUS     : 被封禁 / 审核中 / 待上架 / 展示中隐藏
   *   - PRICE_OUTLIER  : 同一商品多规格最高价 >= 最低价 × priceRatio（默认 5），最低价>0
   * ★ 建议动作在前端规则库里生成，并明确标成「AI 推测建议」——事实与推测分开。
   */
  async listRiskItems({ shopIds, staleDays = 7, priceRatio = 5, limit = 200 }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return [];
    const days = Math.max(1, Math.min(Number(staleDays) || 7, 365));
    const ratio = Math.max(1, Math.min(Number(priceRatio) || 5, 1000));
    const cap = Math.max(1, Math.min(Number(limit) || 200, 500));
    const result = await this.pool.query(
      `SELECT p.shop_id,
              p.item_id,
              p.item_name,
              p.item_sku,
              p.item_status,
              COALESCE(p.category_name, c.category_name) AS category_name,
              p.image_urls,
              p.synced_at,
              count(m.model_id) AS sku_count,
              CASE WHEN count(m.stock) = 0 THEN NULL
                   ELSE count(m.model_id) FILTER (WHERE m.stock = 0) END AS out_of_stock_sku_count,
              CASE WHEN count(m.stock) = 0 THEN NULL ELSE COALESCE(sum(m.stock), 0) END AS stock_total,
              min(m.current_price) AS price_min,
              max(m.current_price) AS price_max
         FROM shopee_products p
         LEFT JOIN shopee_product_models m
                ON m.shop_id = p.shop_id AND m.item_id = p.item_id
         LEFT JOIN shopee_categories c ON c.category_id = p.category_id
        WHERE p.shop_id = ANY($1::bigint[])
        GROUP BY p.shop_id, p.item_id, p.item_name, p.item_sku, p.item_status,
                 p.category_name, c.category_name, p.image_urls, p.synced_at
       HAVING count(m.model_id) FILTER (WHERE m.stock = 0) > 0
           OR upper(p.item_status) IN ('BANNED', 'IN_REVIEW', 'PENDING', 'DISPLAY_HIDDEN')
           OR (p.synced_at IS NOT NULL AND p.synced_at < now() - ($2::int * interval '1 day'))
           OR (min(m.current_price) > 0 AND max(m.current_price) >= min(m.current_price) * $3::numeric)
        ORDER BY p.synced_at DESC NULLS LAST, p.item_id
        LIMIT $4`,
      [ids, days, ratio, cap],
    );
    return result.rows.map(row => {
      const risks = [];
      const out = row.out_of_stock_sku_count === null || row.out_of_stock_sku_count === undefined
        ? null : Number(row.out_of_stock_sku_count);
      if (out && out > 0) {
        risks.push({ code: 'OUT_OF_STOCK', severity: 'high', fact: `${out} 个规格库存为 0` });
      }
      const badStatuses = ['BANNED', 'IN_REVIEW', 'PENDING', 'DISPLAY_HIDDEN'];
      const state = String(row.item_status || '').toUpperCase();
      if (badStatuses.includes(state)) {
        risks.push({ code: 'BAD_STATUS', severity: state === 'BANNED' ? 'high' : 'medium', fact: `商品状态为 ${state}` });
      }
      if (row.synced_at) {
        const ageDays = Math.floor((Date.now() - new Date(row.synced_at).getTime()) / 86400000);
        if (ageDays >= days) {
          risks.push({ code: 'STALE', severity: 'low', fact: `已 ${ageDays} 天未同步` });
        }
      }
      const min = row.price_min === null || row.price_min === undefined ? null : Number(row.price_min);
      const max = row.price_max === null || row.price_max === undefined ? null : Number(row.price_max);
      if (min && max && min > 0 && max >= min * ratio) {
        risks.push({ code: 'PRICE_OUTLIER', severity: 'medium', fact: `规格价差 ${(max / min).toFixed(1)} 倍（${min} ~ ${max}）` });
      }
      return {
        shopId: Number(row.shop_id),
        itemId: Number(row.item_id),
        itemName: row.item_name || `商品 ${row.item_id}`,
        itemSku: row.item_sku || null,
        itemStatus: row.item_status || null,
        categoryName: row.category_name || null,
        imageUrls: Array.isArray(row.image_urls) ? row.image_urls : [],
        syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
        risks,
      };
    });
  }

  /**
   * 类目分布：每家店的商品都落在哪些类目上。
   */
  async listCategories({ shopIds, limit = 20 }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return [];
    const result = await this.pool.query(
      `SELECT p.shop_id,
              p.category_id,
              COALESCE(p.category_name, c.category_name) AS category_name,
              count(*)::int AS item_count
         FROM shopee_products p
         LEFT JOIN shopee_categories c ON c.category_id = p.category_id
        WHERE p.shop_id = ANY($1::bigint[])
          AND p.category_id IS NOT NULL
        GROUP BY p.shop_id, p.category_id, p.category_name, c.category_name
        ORDER BY item_count DESC, p.category_id
        LIMIT $2`,
      [ids, Math.max(1, Math.min(Number(limit) || 20, 200))],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      categoryId: Number(row.category_id),
      categoryName: row.category_name || null,
      itemCount: Number(row.item_count || 0),
    }));
  }
  /**
   * 商品详情：一只商品的全貌 —— 图片、视频、描述、属性、品牌/重量/尺寸/预购、
   * 以及每个规格的价格与库存。
   * ★ 只读已入库的数据（shopee_products.raw_json.base_info + shopee_product_models），
   *   不实时调平台；查不到（不在可见店铺里 / 商品不存在）返回 null。
   */
  async getItemDetail({ shopIds, shopId, itemId }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    const sid = Number(shopId);
    const iid = Number(itemId);
    if (!ids.length || !Number.isSafeInteger(sid) || !Number.isSafeInteger(iid)) return null;
    if (!ids.includes(sid)) return null;
    const detailCacheKey = `${sid}:${iid}`;
    if (this.detailCacheTtlMs > 0 && this.detailCache) {
      const hit = this.detailCache.get(detailCacheKey);
      if (hit && Date.now() - hit.at < this.detailCacheTtlMs) return hit.item;
    }
    const [productResult, modelsResult, promotionsResult] = await Promise.all([
      this.pool.query(
        `SELECT p.shop_id,
                p.item_id,
                p.item_name,
                p.item_sku,
                p.item_status,
                p.category_id,
                COALESCE(p.category_name, c.category_name) AS category_name,
                p.image_urls,
                p.raw_json,
                p.update_time,
                p.synced_at
           FROM shopee_products p
           LEFT JOIN shopee_categories c ON c.category_id = p.category_id
          WHERE p.shop_id = $1 AND p.item_id = $2
          LIMIT 1`,
        [sid, iid],
      ),
      this.pool.query(
        `SELECT model_id, model_name, model_sku, current_price, original_price, stock, raw_json
           FROM shopee_product_models
          WHERE shop_id = $1 AND item_id = $2
          ORDER BY current_price NULLS LAST, model_id`,
        [sid, iid],
      ),
      this.pool.query(
        `SELECT promotion_id, model_id, promotion_type, start_time, end_time, promotion_staging,
                promotion_price, reserved_stock
           FROM shopee_product_promotions
          WHERE shop_id = $1 AND item_id = $2
          ORDER BY start_time DESC NULLS LAST, promotion_id, model_id`,
        [sid, iid],
      ),
    ]);
    const row = productResult.rows[0];
    if (!row) return null;

    // 类目层级路径：shopee_categories 只有父指针，递归向上拼出「大类 > … > 当前类目」。
    // ★ 单独查（失败不影响详情）：这条仅用于展示可读路径，不是详情存活的必要条件。
    let categoryPath = [];
    if (row.category_id !== null && row.category_id !== undefined) {
      try {
        const pathResult = await this.pool.query(
          `WITH RECURSIVE chain AS (
             SELECT category_id, category_name, parent_category_id, 0 AS depth
               FROM shopee_categories
              WHERE category_id = $1
             UNION ALL
             SELECT c.category_id, c.category_name, c.parent_category_id, chain.depth + 1
               FROM shopee_categories c
               JOIN chain ON c.category_id = chain.parent_category_id
              WHERE chain.depth < 8
           )
           SELECT category_id, category_name FROM chain ORDER BY depth DESC`,
          [Number(row.category_id)],
        );
        categoryPath = (pathResult.rows || [])
          .filter(item => item && item.category_id !== null && item.category_id !== undefined)
          .map(item => ({ categoryId: Number(item.category_id), categoryName: textOrNull(item.category_name) }));
      } catch (error) {
        categoryPath = [];
      }
    }

    const raw = row.raw_json && typeof row.raw_json === 'object' ? row.raw_json : {};
    const base = raw.base_info && typeof raw.base_info === 'object' ? raw.base_info : raw;
    const models = modelsResult.rows.map(model => {
      const modelRaw = model.raw_json && typeof model.raw_json === 'object' ? model.raw_json : {};
      const modelDimension = modelRaw.dimension && typeof modelRaw.dimension === 'object' ? modelRaw.dimension : {};
      const modelPreOrder = modelRaw.pre_order && typeof modelRaw.pre_order === 'object' ? modelRaw.pre_order : {};
      const modelPrice = Array.isArray(modelRaw.price_info) && modelRaw.price_info[0] ? modelRaw.price_info[0] : {};
      return {
        modelId: Number(model.model_id),
        modelName: model.model_name || null,
        modelSku: model.model_sku || null,
        currentPrice: model.current_price === null || model.current_price === undefined ? null : Number(model.current_price),
        originalPrice: model.original_price === null || model.original_price === undefined ? null : Number(model.original_price),
        stock: model.stock === null || model.stock === undefined ? null : Number(model.stock),
        // ★ 以下来自规格自己的 raw_json（get_model_list 原样入库）：
        inflatedPrice: numberOrNull(modelPrice.inflated_price_of_current_price),
        inflatedOriginalPrice: numberOrNull(modelPrice.inflated_price_of_original_price),
        gtinCode: textOrNull(modelRaw.gtin_code),
        modelStatus: textOrNull(modelRaw.model_status),
        hasPromotion: booleanOrNull(modelRaw.has_promotion),
        promotionId: extractPromotionId(modelRaw.promotion_id),
        preOrder: modelPreOrder.is_pre_order === true,
        daysToShip: numberOrNull(modelPreOrder.days_to_ship),
        weight: numberOrNull(modelRaw.weight),
        dimension: {
          length: numberOrNull(modelDimension.package_length),
          width: numberOrNull(modelDimension.package_width),
          height: numberOrNull(modelDimension.package_height),
        },
        tierIndex: Array.isArray(modelRaw.tier_index) ? modelRaw.tier_index.join(',') : null,
        stockBreakdown: extractStockBreakdown(modelRaw.stock_info_v2),
        // ★ 规格级 Shopee 履约 / 履约计划 ID（get_model_list 原始返回里确有，此前未解析展示）。
        //   0 视作「没有计划」，与 promotion_id=0 同口径 —— 不拿 0 冒充一个真实计划。
        isFulfillmentByShopee: booleanOrNull(modelRaw.is_fulfillment_by_shopee),
        sspId: extractPlanId(modelRaw.ssp_id),
        csspId: extractPlanId(modelRaw.cssp_id),
      };
    });
    const prices = models.map(model => model.currentPrice).filter(value => value !== null && Number.isFinite(value));
    const stocks = models.map(model => model.stock).filter(value => value !== null && Number.isFinite(value));
    const promotions = (promotionsResult && Array.isArray(promotionsResult.rows) ? promotionsResult.rows : [])
      .filter(entry => entry && entry.promotion_id !== null && entry.promotion_id !== undefined)
      .map(entry => ({
        promotionId: Number(entry.promotion_id),
        modelId: numberOrNull(entry.model_id) || 0,
        promotionType: entry.promotion_type || null,
        startTime: numberOrNull(entry.start_time),
        endTime: numberOrNull(entry.end_time),
        staging: entry.promotion_staging || null,
        promotionPrice: numberOrNull(entry.promotion_price),
        reservedStock: numberOrNull(entry.reserved_stock),
      }));
    const brand = base.brand && typeof base.brand === 'object' ? base.brand : {};
    const dimension = base.dimension && typeof base.dimension === 'object' ? base.dimension : {};
    const preOrder = base.pre_order && typeof base.pre_order === 'object' ? base.pre_order : {};
    const logisticsDetail = extractLogisticsDetail(base);
    const toNumber = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))
      ? null : Number(value));
    const descriptionBlocks = extractDescriptionBlocks(base);
    const priceInfo = extractPriceInfo(base);
    // 划线价：平台给的 inflated price（促销划线价），挑第一条与现价不同的；没有就 null。
    const inflatedEntry = priceInfo.find(price => price.inflatedPrice !== null && price.currentPrice !== null && price.inflatedPrice !== price.currentPrice)
      || priceInfo.find(price => price.inflatedPrice !== null) || null;
    const purchaseLimitInfo = base.purchase_limit_info && typeof base.purchase_limit_info === 'object' ? base.purchase_limit_info : null;
    // ★ 以下 23 个独立查询并行取（原来逐段串行，每次打开都要排 200~250ms）。
    //   每个任务自带兜底：失败返回空值，不影响详情主体；并发上限 8，避免占满 PG 连接池。
    const detailTasks = [
      () => this.latestExtra([sid], [iid]),                                    // 0 官方扩展信息
      () => this.latestPerformance([sid], [iid]),                              // 1 最近一天经营指标
      () => this.latestRatings([sid], [iid]),                                  // 2 官方评价汇总
      () => this.itemCommentsPage(sid, iid, { page: 1, pageSize: 10 }),        // 3 商品评论首页
      () => this.latestAds([sid], [iid]),                                      // 4 广告汇总
      () => this.itemDiscounts(sid, iid),                                      // 5 折扣活动
      () => this.itemVouchers(sid, iid),                                       // 6 优惠券
      () => this.itemAffiliateSummary(sid, iid),                               // 7 联盟近30天汇总
      () => this.itemOrderPerformance(sid, iid),                               // 8 订单口径经营补充
      () => this.itemAmsPeriod(sid, iid),                                      // 9 AMS 多周期与渠道
      () => this.itemAffiliateOrders(sid, iid, 20),                            // 10 联盟订单明细
      () => this.itemPerformanceDaily(sid, iid, 14),                           // 11 绩效日趋势
      () => this.itemAdsDaily(sid, iid, 14),                                   // 12 广告日趋势
      () => this.itemAdsCampaigns(sid, iid, 7),                                // 13 广告系列
      () => this.itemGmvMax(sid, iid),                                         // 14 全站推广
      () => this.itemRecommendedRoi(sid, iid),                                 // 15 建议 ROI
      () => this.itemAffiliateOpenCampaigns(sid, iid),                         // 16 联盟开放推广
      () => this.itemAdCampaignMembership(sid, iid, 20),                       // 17 广告系列成员
      () => this.itemTrafficVariations(sid, iid, 100),                         // 18 流量规格
      () => this.itemAffiliateOpenPerformance(sid, iid, 30),                   // 19 联盟开放推广表现
      () => this.itemAffiliateReconciliation(sid, iid, 50),                    // 20 联盟结算对账
      () => this.itemCampaignHourly(sid, iid, 72),                             // 21 广告分时
      () => this.itemGmsDeleted(sid, iid, 20),                                 // 22 全站推广删除记录
    ];
    const detailFallbacks = [
      null, null, null, null, null,
      [], [], null, null, null,
      [], [], [], [], null,
      null, [], [], [],
      [], [], [], [],
    ];
    const detailResults = new Array(detailTasks.length).fill(undefined);
    {
      let nextIndex = 0;
      const worker = async () => {
        for (;;) {
          const index = nextIndex;
          nextIndex += 1;
          if (index >= detailTasks.length) return;
          try {
            const value = await detailTasks[index]();
            detailResults[index] = value === undefined ? detailFallbacks[index] : value;
          } catch (error) {
            detailResults[index] = detailFallbacks[index];
          }
        }
      };
      const workerCount = Math.min(8, detailTasks.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    }
    const [
      extraMap, perfMap, ratingMap, commentsPage, adsMap,
      discounts, vouchers, affiliate, orderPerformance, amsPeriod,
      affiliateOrders, performanceDaily, adsDaily, adsCampaigns, gmvMax,
      recommendedRoi, affiliateCampaigns, adCampaignMembership, trafficVariations,
      affiliateOpenPerformance, affiliateReconciliation, campaignHourly, gmsDeleted,
    ] = detailResults;
    const extra = extraMap ? (extraMap.get(`${sid}:${iid}`) || null) : null;
    // ★ 最近一天的经营指标（AMS + 卖家中心），失败不影响详情主体。
    let performance = null;
    try {
      const perfRow = perfMap ? perfMap.get(`${sid}:${iid}`) : null;
      if (perfRow || extra) performance = attachExtra(perfRow || emptyPerformanceSnapshot(), extra);
    } catch (error) {
      performance = extra ? attachExtra(emptyPerformanceSnapshot(), extra) : null;
    }
    // ★ 商品评价：官方 get_item_extra_info 优先，第三方服务兜底。
    let ratings = null;
    try {
      const ratingRow = ratingMap ? ratingMap.get(`${sid}:${iid}`) : null;
      ratings = pickRatings(officialRating(extra), ratingRow || null);
    } catch (error) {
      ratings = officialRating(extra);
    }
    // ★ 商品评论详情（官方 get_comment，最近 10 条）
    let comments = [];
    let commentsTotal = 0;
    let commentsPageSize = 10;
    if (commentsPage) {
      comments = Array.isArray(commentsPage.rows) ? commentsPage.rows : [];
      commentsTotal = Number(commentsPage.total) || 0;
      commentsPageSize = Number(commentsPage.pageSize) || 10;
    }
    const ads = adsMap ? (adsMap.get(`${sid}:${iid}`) || null) : null;
    const detail = {
      shopId: Number(row.shop_id),
      itemId: Number(row.item_id),
      itemName: row.item_name || null,
      itemSku: row.item_sku || null,
      itemStatus: row.item_status || null,
      categoryId: row.category_id === null || row.category_id === undefined ? null : Number(row.category_id),
      categoryName: row.category_name || null,
      categoryPath,
      brandName: textOrNull(brand.original_brand_name),
      brandId: toNumber(brand.brand_id),
      authorisedBrandId: toNumber(base.authorised_brand_id),
      condition: textOrNull(base.condition),
      hasModel: base.has_model === true || base.has_model === 'true' ? true : (base.has_model === false || base.has_model === 'false' ? false : null),
      defaultModelId: toNumber(base.default_model_id),
      weight: toNumber(base.weight),
      dimension: {
        length: toNumber(dimension.package_length),
        width: toNumber(dimension.package_width),
        height: toNumber(dimension.package_height),
      },
      preOrder: Boolean(preOrder.is_pre_order),
      daysToShip: toNumber(preOrder.days_to_ship),
      hasPromotion: base.has_promotion === true ? true : (base.has_promotion === false ? false : null),
      promotionId: extractPromotionId(base.promotion_id),
      promotionImage: extractPromotionImage(base),
      // get_item_promotion 同步到的活动明细（类型/起止时间/活动价/预留库存/状态）
      promotions,
      createTime: toNumber(base.create_time),
      updateTime: toNumber(row.update_time) === null ? toNumber(base.update_time) : toNumber(row.update_time),
      syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
      images: extractImages(base, row.image_urls),
      video: extractVideo(base),
      description: extractDescription(base),
      // ★ 描述类型：extended（图文混排）/ normal（纯文本），get_item_base_info 原始返回里确有。
      descriptionType: textOrNull(base.description_type),
      descriptionBlocks,
      descriptionImages: descriptionBlocks.filter(block => block.type === 'image').map(block => block.url),
      attributes: extractAttributes(base),
      logistics: logisticsDetail.map(item => item.name),
      logisticsDetail,
      priceInfo,
      inflatedPrice: inflatedEntry ? {
        currentPrice: inflatedEntry.currentPrice,
        inflatedPrice: inflatedEntry.inflatedPrice,
        inflatedOriginalPrice: inflatedEntry.inflatedOriginalPrice,
        originalPrice: inflatedEntry.originalPrice,
        currency: inflatedEntry.currency,
      } : null,
      // ★ 以下为「已入库但此前前端没展示」的平台字段：
      gtinCode: textOrNull(base.gtin_code),
      itemDangerous: booleanOrNull(base.item_dangerous),
      purchaseLimit: purchaseLimitInfo ? {
        minPurchaseLimit: toNumber(purchaseLimitInfo.min_purchase_limit),
        maxPurchaseLimit: toNumber(purchaseLimitInfo.max_purchase_limit),
      } : null,
      wholesales: extractWholesales(base),
      stockBreakdown: extractStockBreakdown(base.stock_info_v2),
      deboost: booleanOrNull(base.deboost),
      isFulfillmentByShopee: booleanOrNull(base.is_fulfillment_by_shopee),
      tag: base.tag && typeof base.tag === 'object' ? base.tag : null,
      sizeChartId: textOrNull(base.size_chart_id),
      models,
      priceMin: prices.length ? Math.min(...prices) : null,
      priceMax: prices.length ? Math.max(...prices) : null,
      stockTotal: stocks.length ? stocks.reduce((sum, value) => sum + value, 0) : null,
      performance,
      ratings,
      comments,
      commentsTotal,
      commentsPageSize,
      ads,
      adsDaily,
      discounts,
      vouchers,
      affiliate,
      orderPerformance,
      amsPeriod,
      affiliateOrders,
      performanceDaily,
      adsCampaigns,
      gmvMax,
      recommendedRoi,
      affiliateCampaigns,
      adCampaignMembership,
      trafficVariations,
      affiliateOpenPerformance,
      affiliateReconciliation,
      campaignHourly,
      gmsDeleted,
    };
    if (this.detailCacheTtlMs > 0 && this.detailCache) {
      this.detailCache.set(detailCacheKey, { at: Date.now(), item: detail });
      if (this.detailCache.size > this.detailCacheMax) {
        this.detailCache.delete(this.detailCache.keys().next().value);
      }
    }
    return detail;
  }
}

module.exports = { ProductManagementRepository };
