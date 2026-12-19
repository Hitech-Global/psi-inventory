'use strict';

const {
  describeShopTimezone,
  resolveShopTimezone,
  effectiveShopTimezone,
} = require('./shop-timezone');
const { localIsoDate } = require('./sync-cycle-utils');
const { normalizeAllMetrics } = require('./sync-account-health');
const { erpLikePattern, erpSortClause } = require('./erp-detail-query');
const { productMediaFields } = require('./shopee-product-media');

// 绩效事件可排序的列（白名单；别的落回默认事件日期）。
const ERP_EVENT_SORTS = Object.freeze({
  eventDate: 'event_date',
  shopId: 'shop_id',
  kind: 'event_kind',
});

// 只认这几种事件类型 —— 下拉框里给什么就传什么，别的当没传。
const ERP_EVENT_KINDS = new Set(['metric_source', 'penalty_point', 'punishment', 'listing_issue', 'late_order']);
function erpEventKind(value) {
  const text = value === null || value === undefined ? '' : String(value).trim();
  return ERP_EVENT_KINDS.has(text) ? text : null;
}

function mapHealthEventRow(row) {
  return {
    shopId: Number(row.shop_id),
    eventDate: row.event_date,
    kind: row.event_kind,
    eventId: row.event_id,
    metricKey: row.metric_key,
    reasonCode: row.reason_code,
    orderSn: row.order_sn,
    itemId: row.item_id === null ? null : Number(row.item_id),
    title: row.title,
    detail: row.detail,
    severity: row.severity,
  };
}

// 事件筛选 + 去重的公共 CTE：$1 店铺数组、$2 单店、$3/$4 日期、$5 类型、$6 搜索词。
// ★ 同一笔事件会被反复同步，按 (shop, kind, event_id) 只留 event_date 最新的那条 ——
//   与原来在内存里「按 event_date DESC 取第一条」的口径一致。
const ERP_EVENT_DEDUP_PARAMS = 6;
const ERP_EVENT_DEDUP_CTE = `
  WITH dedup AS (
    SELECT DISTINCT ON (e.shop_id, e.event_kind, e.event_id)
           e.shop_id, e.event_date, e.event_kind, e.event_id, e.metric_key,
           e.reason_code, e.order_sn, e.item_id, e.title, e.detail, e.severity
    FROM shopee_shop_health_events e
    WHERE ($1::bigint[] IS NULL OR e.shop_id = ANY($1::bigint[]))
      AND ($2::bigint IS NULL OR e.shop_id = $2::bigint)
      AND ($3::date IS NULL OR e.event_date >= $3::date)
      AND ($4::date IS NULL OR e.event_date <= $4::date)
      AND ($5::text IS NULL OR e.event_kind = $5)
      AND ($6::text IS NULL OR e.title ILIKE $6 OR e.metric_key ILIKE $6 OR e.order_sn ILIKE $6
           OR e.reason_code ILIKE $6 OR e.detail ILIKE $6)
    ORDER BY e.shop_id, e.event_kind, e.event_id, e.event_date DESC
  )`;

/**
 * A shop's score and fulfilment, as it stood on a given day.
 *
 * ★ ERP `account_health/get_shop_performance` 只回答「本期 / 上期」两个
 *   滚动读数，不给历史某天的真值。以前 backfill 把当期读数按 endDate
 *   写进历史日期，制造了 11-30、12-02 那批假历史。这里做最后一道闸：
 *   API 同步路径只允许落店铺当地的「今天」，历史日期一律拒绝。
 */
class ShopeeShopHealthRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  /**
   * 这些数是同步来的，还是导进来的。
   *
   * ★ 表里不写来源，得从写入的痕迹上看：
   *   一次导入把一批行在**同一瞬间**写进去，
   *   于是写入时刻挨得极近；
   *   应用同步是每天一次，彼此各不相干。
   *
   * ★ 商品流量明细是卖家中心导出来的 ——
   *   而它跟度量摆在同一个抽屉里，
   *   读者看到「转化率」会以为是实时的。
   */
  async importFacts({ table, shopIds = null, startDate = null, endDate = null } = {}) {
    // ★ 表名不能由外面随便给 ——
    //   它要拼进 SQL，所以只认这张表里写着的。
    const allowed = new Set(['shopee_shop_health_daily', 'shopee_product_traffic_daily']);
    if (!allowed.has(table)) throw new Error(`unknown table for the source facts: ${table}`);
    const result = await this.pool.query(
      `SELECT
         count(*)::int AS row_count,
         count(DISTINCT date_trunc('second', synced_at))::int AS distinct_writes,
         COALESCE(EXTRACT(EPOCH FROM (max(synced_at) - min(synced_at))), 0)::float AS write_span_seconds,
         max(synced_at) AS latest_write_at,
         max(event_date) AS last_data_date,
         min(event_date) AS first_data_date
       FROM ${table}
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
         AND ($2::date IS NULL OR event_date >= $2::date)
         AND ($3::date IS NULL OR event_date <= $3::date)`,
      [shopIds && shopIds.length ? shopIds : null, startDate || null, endDate || null],
    );
    const row = result.rows[0] || {};
    return {
      rowCount: Number(row.row_count || 0),
      distinctWrites: Number(row.distinct_writes || 0),
      writeSpanSeconds: Number(row.write_span_seconds || 0),
      latestWriteAt: row.latest_write_at || null,
      lastDataDate: row.last_data_date || null,
      firstDataDate: row.first_data_date || null,
    };
  }

  /**
   * Reject a current-period reading that is being filed under a past date.
   * The endpoint cannot answer "what was it on 11-30", so there is no way
   * to backfill a real value: leaving the hole is honest, filling it is not.
   *
   * `allowHistorical` exists only for a genuinely sourced historical import
   * (with its source recorded); the API sync paths never set it.
   */
  async assertCurrentObservationDate({ shopId, eventDate, allowHistorical = false }) {
    if (allowHistorical) return null;
    const result = await this.pool.query(
      `SELECT timezone,country_code,marketplace_region
         FROM shopee_shop_profiles WHERE shop_id=$1 LIMIT 1`,
      [shopId],
    );
    const profile = result.rows[0] || null;
    const timezone = effectiveShopTimezone(profile);
    const today = localIsoDate(new Date(), timezone);
    if (eventDate !== today) {
      throw new Error(
        `SHOP_HEALTH_HISTORY_NOT_BACKFILLABLE: shop ${shopId} health reading is a current-period `
        + `snapshot and may only be recorded on ${today} (${timezone}, `
        + `${describeShopTimezone(profile).source}); refusing to write ${eventDate}`
      );
    }
    return timezone;
  }

  async upsertDaily({ eventDate, health, allowHistorical = false }) {
    await this.assertCurrentObservationDate({ shopId: health.shopId, eventDate, allowHistorical });
    await this.pool.query(
      `INSERT INTO shopee_shop_health_daily
       (shop_id, event_date, shop_rating, csat_rate, response_rate, late_shipment_rate,
        non_fulfillment_rate, preparation_time, cancellation_rate, return_refund_rate,
        pre_order_listing_rate, pre_order_listing_amount, severe_listing_violations,
        other_listing_violations, prohibited_listings, counterfeit_ip_infringement,
        spam_listings, fulfillment_failed, listing_failed, custom_service_failed,
        targets_json, raw_json, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22::jsonb,now())
       ON CONFLICT (shop_id, event_date) DO UPDATE SET
        shop_rating=EXCLUDED.shop_rating,
        csat_rate=EXCLUDED.csat_rate,
        response_rate=EXCLUDED.response_rate,
        late_shipment_rate=EXCLUDED.late_shipment_rate,
        non_fulfillment_rate=EXCLUDED.non_fulfillment_rate,
        preparation_time=EXCLUDED.preparation_time,
        cancellation_rate=EXCLUDED.cancellation_rate,
        return_refund_rate=EXCLUDED.return_refund_rate,
        pre_order_listing_rate=EXCLUDED.pre_order_listing_rate,
        pre_order_listing_amount=EXCLUDED.pre_order_listing_amount,
        severe_listing_violations=EXCLUDED.severe_listing_violations,
        other_listing_violations=EXCLUDED.other_listing_violations,
        prohibited_listings=EXCLUDED.prohibited_listings,
        counterfeit_ip_infringement=EXCLUDED.counterfeit_ip_infringement,
        spam_listings=EXCLUDED.spam_listings,
        fulfillment_failed=EXCLUDED.fulfillment_failed,
        listing_failed=EXCLUDED.listing_failed,
        custom_service_failed=EXCLUDED.custom_service_failed,
        targets_json=EXCLUDED.targets_json,
        raw_json=EXCLUDED.raw_json,
        synced_at=now()`,
      [
        health.shopId,
        eventDate,
        health.shopRating,
        health.csatRate,
        health.responseRate,
        health.lateShipmentRate,
        health.nonFulfillmentRate,
        health.preparationTime,
        health.cancellationRate,
        health.returnRefundRate,
        health.preOrderListingRate,
        health.preOrderListingAmount,
        health.severeListingViolations,
        health.otherListingViolations,
        health.prohibitedListings,
        health.counterfeitIpInfringement,
        health.spamListings,
        health.fulfillmentFailed,
        health.listingFailed,
        health.customServiceFailed,
        JSON.stringify(health.targets || {}),
        JSON.stringify(health.raw || {}),
      ],
    );
  }

  /**
   * What the shop's products drew.
   *
   * The visits, the pages they looked at, what they put in the basket and
   * what they saved for later — none of which the open platform gives.
   *
   * The product's own row is kept apart from its variations': the product
   * row is the shop's view of it, and the variation rows are the detail.
   */
  async listProductTraffic({ shopIds = null, rowKind = 'PRODUCT', limit = 500 } = {}) {
    const result = await this.pool.query(
      `SELECT t.shop_id, t.event_date, t.item_id, t.parent_sku, t.sku, t.variation_id, t.row_kind,
              t.item_name, t.item_status, t.sales, t.orders, t.units_sold, t.buyers,
              t.product_impression, t.product_clicks, t.ctr, t.unique_product_impressions,
              t.unique_product_clicks, t.product_visitors, t.product_page_views,
              t.bounce_visitors, t.bounce_rate, t.search_clicks, t.likes,
              t.add_to_cart_visitors, t.add_to_cart_units, t.add_to_cart_rate,
              p.image_urls, s.region AS shop_region
       FROM shopee_product_traffic_daily t
       LEFT JOIN shopee_products p ON p.shop_id = t.shop_id AND p.item_id = t.item_id
       LEFT JOIN shopee_shops s ON s.shop_id = t.shop_id
       WHERE ($1::bigint[] IS NULL OR t.shop_id = ANY($1::bigint[]))
         AND ($2::text IS NULL OR t.row_kind = $2::text)
       ORDER BY t.product_visitors DESC NULLS LAST, t.item_id
       LIMIT $3`,
      [shopIds, rowKind, limit],
    );
    return result.rows.map(row => {
      const itemId = Number(row.item_id);
      return {
        shopId: Number(row.shop_id),
        eventDate: row.event_date,
        itemId,
        parentSku: row.parent_sku,
        sku: row.sku,
        variationId: row.variation_id,
        rowKind: row.row_kind,
        itemName: row.item_name,
        itemStatus: row.item_status,
        ...productMediaFields({ region: row.shop_region, shopId: Number(row.shop_id), itemId, imageUrls: row.image_urls }),
        sales: row.sales === null ? null : Number(row.sales),
      orders: row.orders === null ? null : Number(row.orders),
      unitsSold: row.units_sold === null ? null : Number(row.units_sold),
      buyers: row.buyers === null ? null : Number(row.buyers),
      productImpression: row.product_impression === null ? null : Number(row.product_impression),
      productClicks: row.product_clicks === null ? null : Number(row.product_clicks),
      ctr: row.ctr === null ? null : Number(row.ctr),
      uniqueProductImpressions: row.unique_product_impressions === null ? null : Number(row.unique_product_impressions),
      uniqueProductClicks: row.unique_product_clicks === null ? null : Number(row.unique_product_clicks),
      productVisitors: row.product_visitors === null ? null : Number(row.product_visitors),
      productPageViews: row.product_page_views === null ? null : Number(row.product_page_views),
      bounceVisitors: row.bounce_visitors === null ? null : Number(row.bounce_visitors),
      bounceRate: row.bounce_rate === null ? null : Number(row.bounce_rate),
      searchClicks: row.search_clicks === null ? null : Number(row.search_clicks),
      likes: row.likes === null ? null : Number(row.likes),
      addToCartVisitors: row.add_to_cart_visitors === null ? null : Number(row.add_to_cart_visitors),
      addToCartUnits: row.add_to_cart_units === null ? null : Number(row.add_to_cart_units),
      addToCartRate: row.add_to_cart_rate === null ? null : Number(row.add_to_cart_rate),
      };
    });
  }

  /**
   * The products, gathered under the parent they share.
   *
   * A parent is a family of products — a memory card sold in several
   * capacities, say — and the shop's figures for each of them are kept
   * apart. Read together they say how the family is doing; read one at a
   * time they say how one capacity is doing.
   *
   * The figures are taken from the products' own rows and added up, never
   * from the variations beneath them: the product's row already says what
   * its variations said together, so adding both would count twice.
   */
  async listProductTrafficByParentSku({ shopIds = null, limit = 500 } = {}) {
    const rows = await this.listProductTraffic({ shopIds, rowKind: 'PRODUCT', limit });
    const groups = new Map();
    for (const row of rows) {
      const parent = row.parentSku && row.parentSku !== '-' ? row.parentSku : null;
      const key = parent ? `parent:${parent}` : `item:${row.itemId}`;
      if (!groups.has(key)) {
        groups.set(key, {
          groupKey: key,
          parentSku: parent,
          itemId: row.itemId,
          imageUrl: row.imageUrl || null,
          productUrl: row.productUrl || null,
          itemIds: [],
          itemNames: [],
          productVisitors: 0,
          productPageViews: 0,
          bounceVisitors: 0,
          bounceRate: null,
          searchClicks: 0,
          likes: 0,
          addToCartVisitors: 0,
          addToCartUnits: 0,
          addToCartRate: null,
          unitsSold: 0,
          buyers: 0,
          sales: 0,
          productCount: 0,
          hasVisits: false,
        });
      }
      const group = groups.get(key);
      if (!group.imageUrl && row.imageUrl) {
        group.imageUrl = row.imageUrl;
        group.productUrl = row.productUrl || null;
      }
      group.itemIds.push(row.itemId);
      group.itemNames.push(row.itemName);
      group.productCount += 1;
      group.productVisitors += row.productVisitors || 0;
      group.productPageViews += row.productPageViews || 0;
      group.bounceVisitors += row.bounceVisitors || 0;
      group.searchClicks += row.searchClicks || 0;
      group.likes += row.likes || 0;
      group.addToCartVisitors += row.addToCartVisitors || 0;
      group.addToCartUnits += row.addToCartUnits || 0;
      group.unitsSold += row.unitsSold || 0;
      group.buyers += row.buyers || 0;
      group.sales += row.sales || 0;
      if (row.productVisitors) group.hasVisits = true;
      if (row.bounceRate !== null) group.bounceRate = (group.bounceRate || 0) + row.bounceRate;
    }
    const out = [...groups.values()].map(group => ({
      ...group,
      itemName: group.itemNames.filter(Boolean).slice(0, 2).join(' / ')
        + (group.itemNames.length > 2 ? ` 等 ${group.productCount} 个` : ''),
      bounceRate: group.hasVisits && group.bounceRate !== null && group.productVisitors
        ? group.bounceVisitors / group.productVisitors : null,
      addToCartRate: group.productVisitors ? group.addToCartVisitors / group.productVisitors : null,
    }));
    out.sort((a, b) => b.productVisitors - a.productVisitors);
    return out;
  }

  /**
   * The events behind the figures.
   */
  async upsertEvents({ eventDate, events, allowHistorical = false }) {
    if (!events.length) return;
    // ★ 事件行和日读数是同一次抓取写下来的，日期必须同一个「今天」。
    await this.assertCurrentObservationDate({ shopId: events[0].shopId, eventDate, allowHistorical });
    for (const event of events) {
      await this.pool.query(
        `INSERT INTO shopee_shop_health_events
         (shop_id, event_date, event_kind, event_id, metric_key, reason_code,
          order_sn, item_id, title, detail, severity, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,now())
         ON CONFLICT (shop_id, event_date, event_kind, event_id) DO UPDATE SET
          metric_key=EXCLUDED.metric_key,
          reason_code=EXCLUDED.reason_code,
          order_sn=EXCLUDED.order_sn,
          item_id=EXCLUDED.item_id,
          title=EXCLUDED.title,
          detail=EXCLUDED.detail,
          severity=EXCLUDED.severity,
          raw_json=EXCLUDED.raw_json,
          synced_at=now()`,
        [
          event.shopId,
          eventDate,
          event.kind,
          event.eventId,
          event.metricKey || null,
          event.reasonCode || null,
          event.orderSn || null,
          event.itemId === undefined || event.itemId === null ? null : Number(event.itemId),
          event.title || null,
          event.detail || null,
          event.severity || null,
          JSON.stringify(event.raw || {}),
        ],
      );
    }
  }

  /**
   * The events behind a shop's figures, most recent first.
   */
  async listEvents({ shopIds = null, limit = 200 } = {}) {
    // ★ limit = null 表示**不截断** —— 传进 SQL 就是 LIMIT NULL（PostgreSQL 里即无上限）。
    //   绩效页以前只取 200 条（库里实际有 5000+ 条），
    //   页面上就只显示了一小截；要展示 ERP 拿到的全部事件，就得允许不限量。
    const result = await this.pool.query(
      `SELECT e.shop_id, e.event_date, e.event_kind, e.event_id, e.metric_key,
              e.reason_code, e.order_sn, e.item_id, e.title, e.detail, e.severity
       FROM shopee_shop_health_events e
       WHERE ($1::bigint[] IS NULL OR e.shop_id = ANY($1::bigint[]))
       ORDER BY e.shop_id, e.event_date DESC, e.event_kind, e.event_id
       LIMIT $2`,
      [shopIds, limit === undefined ? 200 : limit],
    );
    // ★ 同一笔记录会被反复同步 —— 罚分是「本季度累计」，
    //   平台每次都把整份清单给回来，我们每次都存一遍。
    //   按 (shop, kind, event_id) 去重，只留最新那次，
    //   否则「几笔罚分」会一天一天地涨。
    // ★ 去重键必须带 shop_id：两家店可能拿到同一个 event_id（平台按主体下发），
    //   不带店铺会把另一家店的记录吞掉。
    const seen = new Set();
    const rows = [];
    for (const row of result.rows) {
      const key = `${row.shop_id}|${row.event_kind}|${row.event_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
    return rows.map(mapHealthEventRow);
  }

  /**
   * ERP 页的绩效事件：按类型 / 日期 / 店铺 / 关键词筛选后分页 + 排序。
   *
   * ★ 以前 ERP 页一次 listEvents({limit:null}) 把 5000+ 条全拉回去、全渲染 ——
   *   打开页面就卡，也没法搜「某一单」。
   *   这里把去重（(shop, kind, event_id) 只留最新一天那条）、筛选、排序、分页
   *   都放进 SQL，页面每次只取一页。
   * ★ 筛选参数与 countEvents / summariseEvents 共用同一段 CTE，口径一致。
   */
  async listEventsPage({
    shopIds = null,
    limit = 20,
    offset = 0,
    shopId = null,
    startDate = null,
    endDate = null,
    kind = null,
    q = null,
    sort = 'eventDate',
    order = 'desc',
  } = {}) {
    const orderBy = erpSortClause(sort, order, ERP_EVENT_SORTS, 'eventDate');
    const result = await this.pool.query(
      `${ERP_EVENT_DEDUP_CTE}
       SELECT * FROM dedup
       ORDER BY ${orderBy} NULLS LAST, shop_id ASC, event_kind ASC, event_id ASC
       LIMIT $7 OFFSET $8`,
      [shopIds, shopId, startDate, endDate, erpEventKind(kind), erpLikePattern(q), limit, offset],
    );
    return result.rows.map(mapHealthEventRow);
  }

  /** 与 listEventsPage 同一套筛选条件下的总条数（去重后）。 */
  async countEvents({ shopIds = null, shopId = null, startDate = null, endDate = null, kind = null, q = null } = {}) {
    const result = await this.pool.query(
      `${ERP_EVENT_DEDUP_CTE}
       SELECT count(*)::int AS total FROM dedup`,
      [shopIds, shopId, startDate, endDate, erpEventKind(kind), erpLikePattern(q)],
    );
    return Number((result.rows[0] || {}).total) || 0;
  }

  /**
   * 绩效事件按「店铺 × 类型」汇总（去重后）—— ERP 页的概览数字与类型筛选下拉都靠它。
   * 不再把全部事件行搬进内存再数。
   */
  async summariseEvents({ shopIds = null, shopId = null, startDate = null, endDate = null, kind = null, q = null } = {}) {
    const result = await this.pool.query(
      `${ERP_EVENT_DEDUP_CTE}
       SELECT shop_id, event_kind, count(*)::int AS count, max(event_date) AS last_date
       FROM dedup
       GROUP BY shop_id, event_kind`,
      [shopIds, shopId, startDate, endDate, erpEventKind(kind), erpLikePattern(q)],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      kind: row.event_kind,
      count: Number(row.count) || 0,
      lastDate: row.last_date || null,
    }));
  }

  /**
   * 平台最近一次说的「这家店本季度扣了几条分、处罚几条」。
   *
   * ★ 存在快照表里（shopee_raw_api_snapshots）——
   *   那是接口响应的原样存档，本来就带着 endpoint_key / shop_id / synced_at 索引。
   *   ★ 为什么不加两列到日读数表：改表结构会触发部署闸门
   *   （schema 文件一变，自动部署就拒绝继续），代价太大。
   *
   * 返回 null = 平台没说过（还没同步到）；0 = 平台说了「一条都没有」。
   */
  async latestViolationSnapshots(shopIds = null) {
    const result = await this.pool.query(
      `SELECT DISTINCT ON (endpoint_key, shop_id)
              endpoint_key, shop_id, response_json, synced_at
         FROM shopee_raw_api_snapshots
        WHERE endpoint_key IN ('penaltyPointHistory','punishmentHistory')
          AND ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY endpoint_key, shop_id, synced_at DESC`,
      [shopIds],
    );
    const byShop = new Map();
    for (const row of result.rows) {
      const entry = byShop.get(Number(row.shop_id)) || { penaltyPointCount: null, punishmentCount: null, syncedAt: null };
      const response = (row.response_json && row.response_json.response) || {};
      const count = Number(response.total_count);
      if (row.endpoint_key === 'penaltyPointHistory') {
        entry.penaltyPointCount = Number.isFinite(count) ? count : 0;
      } else {
        // 两个 status 各存一条快照（进行中 / 已结束），这里加起来。
        entry.punishmentCount = (entry.punishmentCount || 0) + (Number.isFinite(count) ? count : 0);
      }
      if (!entry.syncedAt || new Date(row.synced_at) > new Date(entry.syncedAt)) {
        entry.syncedAt = row.synced_at;
      }
      byShop.set(Number(row.shop_id), entry);
    }
    return byShop;
  }

  /**
   * The latest reading for each shop, with the shop's own details.
   *
   * A shop with no reading is left out rather than shown as a shop with
   * nothing wrong with it — it has not been looked at, which is different
   * from having looked and found it well.
   */
  async listWithShops({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT DISTINCT ON (h.shop_id)
         h.shop_id, h.event_date, h.shop_rating, h.csat_rate, h.response_rate,
         h.late_shipment_rate, h.non_fulfillment_rate, h.preparation_time,
         h.cancellation_rate, h.return_refund_rate, h.pre_order_listing_rate,
         h.severe_listing_violations, h.other_listing_violations,
         h.prohibited_listings, h.counterfeit_ip_infringement, h.spam_listings,
         h.fulfillment_failed, h.listing_failed, h.custom_service_failed,
         h.targets_json, h.raw_json, h.synced_at,
         p.display_name, p.operator_label, p.country_code, p.brand_code,
         p.brand_name, p.currency, p.timezone, p.import_source_shop_name
       FROM shopee_shop_health_daily h
       LEFT JOIN shopee_shop_profiles p ON p.shop_id = h.shop_id
       WHERE ($1::bigint[] IS NULL OR h.shop_id = ANY($1::bigint[]))
       ORDER BY h.shop_id, h.event_date DESC`,
      [shopIds],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date,
      displayName: row.operator_label || row.display_name || `Shop ${row.shop_id}`,
      countryCode: row.country_code,
      brandCode: row.brand_code,
      brandName: row.brand_name,
      currency: row.currency,
      timezone: resolveShopTimezone(row),
      timezoneSource: describeShopTimezone(row).source,
      importSourceShopName: row.import_source_shop_name,
      shopRating: row.shop_rating === null ? null : Number(row.shop_rating),
      csatRate: row.csat_rate === null ? null : Number(row.csat_rate),
      responseRate: row.response_rate === null ? null : Number(row.response_rate),
      lateShipmentRate: row.late_shipment_rate === null ? null : Number(row.late_shipment_rate),
      nonFulfillmentRate: row.non_fulfillment_rate === null ? null : Number(row.non_fulfillment_rate),
      preparationTime: row.preparation_time === null ? null : Number(row.preparation_time),
      cancellationRate: row.cancellation_rate === null ? null : Number(row.cancellation_rate),
      returnRefundRate: row.return_refund_rate === null ? null : Number(row.return_refund_rate),
      preOrderListingRate: row.pre_order_listing_rate === null ? null : Number(row.pre_order_listing_rate),
      severeListingViolations: row.severe_listing_violations === null ? null : Number(row.severe_listing_violations),
      otherListingViolations: row.other_listing_violations === null ? null : Number(row.other_listing_violations),
      prohibitedListings: row.prohibited_listings === null ? null : Number(row.prohibited_listings),
      counterfeitIpInfringement: row.counterfeit_ip_infringement === null ? null : Number(row.counterfeit_ip_infringement),
      spamListings: row.spam_listings === null ? null : Number(row.spam_listings),
      fulfillmentFailed: row.fulfillment_failed === null ? null : Number(row.fulfillment_failed),
      listingFailed: row.listing_failed === null ? null : Number(row.listing_failed),
      customServiceFailed: row.custom_service_failed === null ? null : Number(row.custom_service_failed),
      targets: row.targets_json || {},
      // 平台本次返回的**全部**指标（含上期值、达标线和以前没呈现的项）。
      // 从 raw_json 还原，不改表结构，历史行也能立刻看到。
      allMetrics: normalizeAllMetrics(row.raw_json || {}),
      syncedAt: row.synced_at,
    }));
  }

  /**
   * The latest reading for each shop, or the reading on a given day.
   */
  async listLatest({ shopIds = null, eventDate = null } = {}) {
    const result = await this.pool.query(
      `SELECT DISTINCT ON (h.shop_id)
         h.shop_id, h.event_date, h.shop_rating, h.csat_rate, h.response_rate,
         h.late_shipment_rate, h.non_fulfillment_rate, h.preparation_time,
         h.cancellation_rate, h.return_refund_rate, h.fulfillment_failed,
         h.listing_failed, h.custom_service_failed, h.synced_at
       FROM shopee_shop_health_daily h
       WHERE ($1::bigint[] IS NULL OR h.shop_id = ANY($1::bigint[]))
         AND ($2::date IS NULL OR h.event_date = $2::date)
       ORDER BY h.shop_id, h.event_date DESC`,
      [shopIds, eventDate],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date,
      shopRating: row.shop_rating === null ? null : Number(row.shop_rating),
      csatRate: row.csat_rate === null ? null : Number(row.csat_rate),
      responseRate: row.response_rate === null ? null : Number(row.response_rate),
      lateShipmentRate: row.late_shipment_rate === null ? null : Number(row.late_shipment_rate),
      nonFulfillmentRate: row.non_fulfillment_rate === null ? null : Number(row.non_fulfillment_rate),
      preparationTime: row.preparation_time === null ? null : Number(row.preparation_time),
      cancellationRate: row.cancellation_rate === null ? null : Number(row.cancellation_rate),
      returnRefundRate: row.return_refund_rate === null ? null : Number(row.return_refund_rate),
      fulfillmentFailed: row.fulfillment_failed === null ? null : Number(row.fulfillment_failed),
      listingFailed: row.listing_failed === null ? null : Number(row.listing_failed),
      customServiceFailed: row.custom_service_failed === null ? null : Number(row.custom_service_failed),
      syncedAt: row.synced_at,
    }));
  }

  /**
   * 哪些天真的有一行，以及这家店第一次有读数是什么时候。
   *
   * ★ 两个范围不一样，是有意的：
   *   firstDataDate 取**全表**最早 —— 用来区分「还没接入」和「漏抓」；
   *   presentDates 只取检查窗口 —— 每日告警只关心最近这几天。
   *   只拿窗口里的第一天当起点会漏掉「这家店早接过、但最近全漏」的情况。
   */
  async listDailyPresence({ shopId, startDate = null, endDate = null } = {}) {
    const result = await this.pool.query(
      `SELECT MIN(event_date)::text AS first_data_date,
              COALESCE(array_agg(event_date::text) FILTER (
                WHERE ($2::date IS NULL OR event_date >= $2::date)
                  AND ($3::date IS NULL OR event_date <= $3::date)
              ), ARRAY[]::text[]) AS present_dates
       FROM shopee_shop_health_daily
       WHERE shop_id = $1`,
      [shopId, startDate || null, endDate || null],
    );
    const row = result.rows[0] || {};
    return {
      firstDataDate: row.first_data_date ? String(row.first_data_date).slice(0, 10) : null,
      presentDates: (row.present_dates || []).map(value => String(value).slice(0, 10)),
    };
  }
}

module.exports = { ShopeeShopHealthRepository };
