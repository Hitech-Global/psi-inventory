'use strict';

const { countryName } = require('./country-names');
const { buildShopType } = require('./shop-type');
const { normalizePerformance } = require('./metrics');
const { sumSourceAwarePerformance } = require('./source-aware-metrics');
const {
  COUNTRY_TIMEZONES,
  describeShopTimezone,
  resolveShopTimezone,
  effectiveShopTimezone,
} = require('./shop-timezone');
const { describeShopCurrency, resolveShopCurrency } = require('./shop-currency');
const { productMediaFields } = require('./shopee-product-media');
const { ShopeeAffiliateCampaignRepository } = require('./affiliate-campaign-repository');

function nullableNumber(value) {
  return value === null || value === undefined ? null : Number(value);
}

/**
 * A brand's display name must not vary by case from shop to shop.
 * `brand_code` is the canonical key (e.g. REDRAGON); some rows used to
 * carry `brand_name` as "Redragon" while their siblings left it blank,
 * so the same brand rendered as both REDRAGON and Redragon. When the two
 * fields differ only by case, return the canonical code; keep a genuinely
 * different display name untouched.
 */
function canonicalBrandName(brandCode, brandName) {
  const code = String(brandCode || '').trim();
  const name = String(brandName || '').trim();
  if (name && code && name.toUpperCase() === code.toUpperCase()) return code;
  return brandName || null;
}

function directMetricComplete(value) {
  return value === true || value === 't' || value === 1 || value === '1';
}

/**
 * get_product_level_campaign_setting_info 的原始快照里，除了状态/预算/ROAS，
 * 还带着关键词出价、发现广告位出价和投放起止时间。这里统一解析，接口与页面共用。
 */
function settingRawDetails(rawJson) {
  const raw = rawJson && typeof rawJson === 'object' ? rawJson : {};
  const common = raw.common_info && typeof raw.common_info === 'object' ? raw.common_info : {};
  const manual = raw.manual_bidding_info && typeof raw.manual_bidding_info === 'object' ? raw.manual_bidding_info : {};
  const auto = raw.auto_bidding_info && typeof raw.auto_bidding_info === 'object' ? raw.auto_bidding_info : {};
  const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
  const selectedKeywords = (Array.isArray(manual.selected_keywords) ? manual.selected_keywords : [])
    .filter(row => row && typeof row === 'object')
    .map(row => ({
      keyword: row.keyword === undefined ? null : String(row.keyword),
      matchType: row.match_type === undefined ? null : String(row.match_type),
      bidPricePerClick: num(row.bid_price_per_click),
      status: row.status === undefined ? null : String(row.status),
    }));
  const discoveryAdLocations = (Array.isArray(manual.discovery_ads_locations) ? manual.discovery_ads_locations : [])
    .filter(row => row && typeof row === 'object')
    .map(row => ({
      location: row.location === undefined ? null : String(row.location),
      bidPrice: num(row.bid_price),
      status: row.status === undefined ? null : String(row.status),
    }));
  const durationSource = common.campaign_duration && typeof common.campaign_duration === 'object'
    ? common.campaign_duration
    : null;
  const campaignDuration = durationSource
    ? {
      startTime: num(durationSource.start_time),
      endTime: num(durationSource.end_time),
    }
    : null;
  let enhancedCpc = null;
  if (manual.enhanced_cpc === true || manual.enhanced_cpc === 'true') enhancedCpc = true;
  else if (manual.enhanced_cpc === false || manual.enhanced_cpc === 'false') enhancedCpc = false;
  return {
    adName: common.ad_name || null,
    campaignPlacement: common.campaign_placement || null,
    campaignDuration,
    enhancedCpc,
    selectedKeywords,
    discoveryAdLocations,
    selectedKeywordCount: selectedKeywords.length,
    targetRoasFromAuto: num(auto.roas_target),
    itemIds: (Array.isArray(common.item_id_list) ? common.item_id_list : [])
      .map(value => Number(value)).filter(Number.isSafeInteger),
    adType: common.ad_type == null ? null : String(common.ad_type),
  };
}

/**
 * 内容页查询的日期区间条件与总条数。
 *
 * ★ 日期用参数化条件动态拼，没传日期时 SQL 与参数保持原样（既有调用方不受影响）。
 * ★ 总条数用 COUNT(*) OVER() 在 LIMIT 之前算出来，页面才能如实说
 *   「库里共 N 条、这次只载入了最近的 M 条」，而不是把截断后的条数当成全部。
 */
function contentDateSql(column, startDate, endDate, params) {
  let sql = '';
  if (startDate) {
    params.push(startDate);
    sql += ` AND ${column} >= $${params.length}::date`;
  }
  if (endDate) {
    params.push(endDate);
    sql += ` AND ${column} <= $${params.length}::date`;
  }
  return sql;
}

function withTotal(rows, rawRows) {
  if (!Array.isArray(rows)) return rows;
  const total = rawRows && rawRows.length
    ? (Number(rawRows[0].total_count) || rows.length)
    : 0;
  Object.defineProperty(rows, 'total', { value: total, enumerable: false, configurable: true });
  return rows;
}

/** 平台数字可能是字符串或 "--" —— 不是有限数就当没有。 */
function contentNumberOrNull(value) {
  if (value === null || value === undefined || value === '' || value === '--') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** 平台的小时趋势数组 → 只保留已知字段，数值统一转成 number。 */
function normalizeTrendSeries(list, keys) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(row => row && typeof row === 'object')
    .map(row => {
      const out = { dateTime: row.dateTime == null ? null : String(row.dateTime) };
      for (const [alias, source] of Object.entries(keys)) out[alias] = contentNumberOrNull(row[source]);
      return out;
    });
}

function textOrNull(value) {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text === '' ? null : text;
}

/** AMS 转化报告里的商品明细（items[] 的一项）。 */
function mapConversionItem(item) {
  return {
    itemId: textOrNull(item.item_id),
    itemName: textOrNull(item.item_name),
    modelId: textOrNull(item.model_id),
    qty: contentNumberOrNull(item.qty),
    price: contentNumberOrNull(item.price),
    purchaseValue: contentNumberOrNull(item.purchase_value),
    refundAmount: contentNumberOrNull(item.refund_amount),
    brandCommission: contentNumberOrNull(item.item_brand_commission),
    commissionToAffiliate: contentNumberOrNull(item.item_brand_commission_to_affiliate),
    commissionToMcn: contentNumberOrNull(item.item_brand_commission_to_mcn),
    affiliateCommissionRate: textOrNull(item.item_brand_commission_rate_to_affiliate),
    mcnCommissionRate: textOrNull(item.item_brand_commission_rate_to_mcn),
    serviceFee: contentNumberOrNull(item.seller_service_fee),
    serviceFeeRate: textOrNull(item.seller_service_fee_rate),
    sellerCampaignType: textOrNull(item.seller_campaign_type),
    attrCampaignId: textOrNull(item.attr_campaign_id),
    promotionId: textOrNull(item.promotion_id),
    l1CategoryId: textOrNull(item.l1_category_id),
    l2CategoryId: textOrNull(item.l2_category_id),
    l3CategoryId: textOrNull(item.l3_category_id),
  };
}

/** shopee_affiliate_conversion 的一行 → 接口给页面的形状（含商品明细与合计）。 */
function mapConversionRow(row) {
  const items = (Array.isArray(row.items) ? row.items : [])
    .filter(item => item && typeof item === 'object')
    .map(mapConversionItem);
  const sumItems = key => {
    let total = null;
    for (const item of items) {
      if (item[key] === null || item[key] === undefined) continue;
      total = (total === null ? 0 : total) + Number(item[key]);
    }
    return total;
  };
  const iso = value => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  };
  const brandCommission = contentNumberOrNull(row.order_brand_commission);
  return {
    shopId: Number(row.shop_id),
    eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
    orderSn: row.order_sn == null ? null : String(row.order_sn),
    affiliateId: row.affiliate_id == null ? null : String(row.affiliate_id),
    affiliateName: row.affiliate_name || null,
    affiliateUsername: row.affiliate_username || null,
    channel: row.channel || null,
    orderType: row.order_type || null,
    orderStatus: row.order_status || null,
    verifiedStatus: row.verified_status || null,
    buyerStatus: row.buyer_status || null,
    placeOrderTime: iso(row.place_order_time),
    orderCompletedTime: iso(row.order_completed_time),
    conversionCompletedTime: iso(row.conversion_completed_time),
    brandCommission: brandCommission !== null ? brandCommission : sumItems('brandCommission'),
    linkedMcn: row.linked_mcn || null,
    campaignPartner: row.campaign_partner || null,
    items,
    itemCount: items.length,
    units: sumItems('qty'),
    purchaseValue: sumItems('purchaseValue'),
    refundAmount: sumItems('refundAmount'),
    affiliateCommission: sumItems('commissionToAffiliate'),
    mcnCommission: sumItems('commissionToMcn'),
    serviceFee: sumItems('serviceFee'),
  };
}

class ShopeeQueryRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  /** AMS 扩展数据（活动表现 / 开放推广商品 / 结算账单与对账明细 / 平台更新时间）。 */
  affiliateCampaignRepository() {
    if (!this._affiliateCampaignRepository) {
      this._affiliateCampaignRepository = new ShopeeAffiliateCampaignRepository({ pool: this.pool });
    }
    return this._affiliateCampaignRepository;
  }

  async listAffiliateUpdateTimes(options = {}) {
    return this.affiliateCampaignRepository().listUpdateTimes(options);
  }

  async listAffiliateCampaignKeyMetrics(options = {}) {
    return this.affiliateCampaignRepository().listCampaignKeyMetrics(options);
  }

  async listAffiliateOpenCampaignPerformance(options = {}) {
    return this.affiliateCampaignRepository().listOpenCampaignPerformance(options);
  }

  async listAffiliateTargetedCampaignPerformance(options = {}) {
    return this.affiliateCampaignRepository().listTargetedCampaignPerformance(options);
  }

  async listAffiliateOpenCampaignProducts(options = {}) {
    return this.affiliateCampaignRepository().listOpenCampaignProducts(options);
  }

  async listAffiliateValidationBills(options = {}) {
    return this.affiliateCampaignRepository().listValidationBills(options);
  }

  async listAffiliateValidationReport(options = {}) {
    return this.affiliateCampaignRepository().listValidationReport(options);
  }

  async listAffiliateTargetedCampaigns(options = {}) {
    return this.affiliateCampaignRepository().listTargetedCampaigns(options);
  }

  async listAffiliateTargetedCampaignItems(options = {}) {
    return this.affiliateCampaignRepository().listTargetedCampaignItems(options);
  }

  async listAffiliateTargetedCampaignAffiliates(options = {}) {
    return this.affiliateCampaignRepository().listTargetedCampaignAffiliates(options);
  }

  async listAffiliateShopSettings(options = {}) {
    return this.affiliateCampaignRepository().listShopSettings(options);
  }

  async listAffiliateOpenCampaignNotAddedProducts(options = {}) {
    return this.affiliateCampaignRepository().listOpenCampaignNotAddedProducts(options);
  }

  async listAffiliateTargetedCampaignAddableProducts(options = {}) {
    return this.affiliateCampaignRepository().listTargetedCampaignAddableProducts(options);
  }

  async listAffiliateProfiles(options = {}) {
    return this.affiliateCampaignRepository().listAffiliateProfiles(options);
  }

  async listAffiliateOptimizationSuggestions(options = {}) {
    return this.affiliateCampaignRepository().listOptimizationSuggestions(options);
  }

  async listAffiliateProductSuggestedRates(options = {}) {
    return this.affiliateCampaignRepository().listProductSuggestedRates(options);
  }

  async listShops({ activeOnly = true } = {}) {
    const result = await this.pool.query(
      `SELECT
         p.shop_id,p.display_name,p.country_code,p.country_name,p.brand_code,p.brand_name,
         p.currency,p.timezone,p.brand_portal_timezone,p.brand_portal_principal_id,p.marketplace_region,
         p.video_user_id,p.livestream_user_id,
         to_char(p.analytics_start_date,'YYYY-MM-DD') AS analytics_start_date,
         p.active,p.sort_order,p.note,p.updated_at,p.operator_label,p.import_source_shop_name,p.data_source_capability,
         -- ★ 卖家账号分组（3PF）—— 一个账号下面挂着好几个不同的 shop_id。
         p.account_group,
         s.shop_name AS api_shop_name,s.region AS api_region,s.status AS api_status,s.synced_at AS api_synced_at,
         -- ★ 店铺类型（本土店 / 跨境店-3PF）——
         --   判定依据只有平台返回的 shop_info 原始字段（存在 raw_json 里）。
         --   没有这些字段时不要猜，见 buildShopType。
         s.raw_json->>'is_cb' AS shop_is_cb,
         s.raw_json->>'is_sip' AS shop_is_sip,
         s.raw_json->>'shop_fulfillment_flag' AS shop_fulfillment_flag,
         EXISTS (SELECT 1 FROM shopee_app_tokens t WHERE t.app_role='ADS' AND t.shop_id=p.shop_id) AS oauth_authorized,
         EXISTS (SELECT 1 FROM shopee_app_tokens t WHERE t.app_role='ERP' AND t.shop_id=p.shop_id) AS erp_authorized,
         EXISTS (SELECT 1 FROM shopee_app_tokens t WHERE t.app_role='MARKETING' AND t.shop_id=p.shop_id) AS marketing_authorized,
         -- ★ 商品管理（Product Management）——
         --   商品列表、刊登状态、类目与 SKU 价格库存走它。
         EXISTS (SELECT 1 FROM shopee_app_tokens t WHERE t.app_role='PRODUCT' AND t.shop_id=p.shop_id) AS product_authorized,
         -- The backend's Marketing app (Live 2041936) is the one that may read the shop's own traffic; the MARKETING role is the affiliate app (Live 2045585), which may not.
         EXISTS (SELECT 1 FROM shopee_app_tokens t WHERE t.app_role='STORE_OPS_BRAIN' AND t.shop_id=p.shop_id) AS store_ops_brain_authorized,
         -- ★ Brand Portal 的令牌记在**品牌主体**上，不是记在店铺上 ——
         --   所以这里比的是 principal_id，不是 shop_id。
         -- ★ 而店铺的访客/浏览/点击/转化率就来自这一类应用
         --   （v2.principal.get_shop_sales_performance_detail），
         --   不是来自后台那个 Marketing 应用（它实测调不通）。
         EXISTS (SELECT 1 FROM shopee_app_tokens t
                  WHERE t.app_role='BRAND_PORTAL'
                    AND p.brand_portal_principal_id IS NOT NULL
                    AND t.shop_id = p.brand_portal_principal_id) AS brand_portal_authorized
       FROM shopee_shop_profiles p
       LEFT JOIN shopee_shops s ON s.shop_id=p.shop_id
       WHERE ($1::boolean=false OR p.active=true)
       ORDER BY p.country_code,p.brand_code,p.sort_order,p.display_name,p.shop_id`,
      [activeOnly],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      displayName: row.operator_label || row.display_name,
      operatorLabel: row.operator_label,
      importSourceShopName: row.import_source_shop_name,
      // ★ 卖家账号分组（3PF）——
      //   同一个卖家账号下面挂着好几个不同的 shop_id，
      //   页面上要把它们归到一起，读者才认得出哪几家是同一个账号。
      accountGroup: row.account_group || null,
      // ★ 店铺类型（本土店 / 跨境店-3PF）——
      //   依据是平台返回的 shop_info 原始字段（is_cb 等），
      //   读不到时如实标「类型未同步」，不拿店名反推。
      shopType: buildShopType({
        isCb: row.shop_is_cb,
        isSip: row.shop_is_sip,
        fulfillmentFlag: row.shop_fulfillment_flag,
      }),
      dataSourceCapability: row.data_source_capability,
      countryCode: row.country_code,
      countryName: countryName(row.country_code, row.country_name),
      brandCode: row.brand_code,
      brandName: canonicalBrandName(row.brand_code, row.brand_name),
      // ★ 库里多数店 currency 是空的（按店铺登记只填了国家）——
      //   空币种让折人民币算不出来，页面却按国家显示 IDR/MYR，
      //   于是汇率明明配好了仍报「未配置汇率」。和 timezone 一样按国家推断，
      //   不写回数据库；推断不出来的保持 null。
      currency: resolveShopCurrency(row),
      currencySource: describeShopCurrency(row).source,
      // ★ 库里 7 家活跃店有 5 家没填 timezone —— 按 country_code 推断，
      //   但把来源写在旁边：推断值绝不冒充「档案里已经配好」。
      //   不写回数据库，只影响「按哪一天算」。
      timezone: resolveShopTimezone(row),
      timezoneSource: describeShopTimezone(row).source,
      timezoneConfigured: Boolean(String(row.timezone || '').trim()),
      brandPortalTimezone: row.brand_portal_timezone,
      brandPortalPrincipalId: row.brand_portal_principal_id == null ? null : Number(row.brand_portal_principal_id),
      // The videos and the livestreams belong to the person behind the
      // shop, and that person's number is what the calls are made in.
      videoUserId: row.video_user_id == null ? null : Number(row.video_user_id),
      livestreamUserId: row.livestream_user_id == null ? null : Number(row.livestream_user_id),
      marketplaceRegion: row.marketplace_region,
      analyticsStartDate: row.analytics_start_date ? String(row.analytics_start_date).slice(0, 10) : null,
      active: row.active,
      sortOrder: Number(row.sort_order || 0),
      note: row.note,
      updatedAt: row.updated_at,
      apiShopName: row.api_shop_name,
      apiRegion: row.api_region,
      apiStatus: row.api_status,
      apiSyncedAt: row.api_synced_at,
      oauthAuthorized: Boolean(row.oauth_authorized),
      // 每个应用各自有没有接上 ——
      //   广告、退货与评分、经营数据分属不同的应用类别，
      //   一家的店可能只接了其中一两个。
      erpAuthorized: Boolean(row.erp_authorized),
      marketingAuthorized: Boolean(row.marketing_authorized),
      storeOpsBrainAuthorized: Boolean(row.store_ops_brain_authorized),
      brandPortalAuthorized: Boolean(row.brand_portal_authorized),
      productAuthorized: Boolean(row.product_authorized),
    }));
  }


  async loadCampaignOperations({ shopId, campaignId, startDate, endDate }) {
    // ★ 时区先按档案取、缺了按 country_code 推断，再作为参数交给 SQL ——
    //   以前 SQL 里直接 COALESCE(p.timezone,'UTC')，档案没填就静默按 UTC
    //   算日子，UTC 16:00–24:00 那一段会和雅加达日历差一天。
    const profileResult = await this.pool.query(
      `SELECT timezone,country_code,marketplace_region
         FROM shopee_shop_profiles WHERE shop_id=$1 LIMIT 1`,
      [shopId],
    );
    const timezone = effectiveShopTimezone(profileResult.rows[0] || null);
    const result = await this.pool.query(
      `SELECT o.operation_type,o.reason,o.before_json,o.after_json,o.effective_from,o.effective_to,o.item_id,
              o.actor_type,o.operator_raw,o.platform_raw,o.event_type_raw,o.source_format,
              to_char((o.effective_from AT TIME ZONE $5),'YYYY-MM-DD') AS effective_date,
              to_char((o.effective_from AT TIME ZONE $5),'HH24:MI:SS') AS effective_time
       FROM shopee_operation_history o
       WHERE o.shop_id=$1 AND o.campaign_id=$2
         AND (o.effective_from AT TIME ZONE $5)::date >= $3::date
         AND (o.effective_from AT TIME ZONE $5)::date <= $4::date
       ORDER BY o.effective_from ASC`,
      [shopId, campaignId, startDate, endDate, timezone],
    );
    return result.rows.map(row => ({
      operationType: row.operation_type,
      reason: row.reason,
      before: row.before_json,
      after: row.after_json,
      effectiveFrom: row.effective_from,
      effectiveDate: row.effective_date || null,
      effectiveTime: row.effective_time || null,
      effectiveTo: row.effective_to,
      itemId: row.item_id == null ? null : Number(row.item_id),
      actorType: row.actor_type || null,
      operatorRaw: row.operator_raw || null,
      platformRaw: row.platform_raw || null,
      eventTypeRaw: row.event_type_raw || null,
      sourceFormat: row.source_format || null,
    }));
  }

  async resolveAdGroupOperationCampaign({ shopId, groupStartDate, itemCount = null }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(groupStartDate || ''))) return { campaignId: null, match: 'NO_START_DATE', candidates: [] };
    const result = await this.pool.query(
      `SELECT DISTINCT campaign_id,
              NULLIF(after_json->>'itemCount','') AS item_count
       FROM shopee_operation_history
       WHERE shop_id=$1
         AND source_format='SHOPEE_AD_OPERATION_LOG_EXPORT'
         AND operation_type='CAMPAIGN_CREATED'
         AND campaign_id IS NOT NULL
         AND LEFT(COALESCE(after_json->>'startTime',''),10)=$2
       ORDER BY campaign_id`,
      [shopId, groupStartDate],
    );
    const candidates = result.rows.map(row => ({
      campaignId: Number(row.campaign_id),
      itemCount: /^\d+$/.test(String(row.item_count || '')) ? Number(row.item_count) : null,
    }));
    if (candidates.length === 1) return { campaignId: candidates[0].campaignId, match: 'START_DATE_UNIQUE', candidates };
    const expectedCount = Number(itemCount);
    if (Number.isSafeInteger(expectedCount) && expectedCount >= 0) {
      const exact = candidates.filter(row => row.itemCount === expectedCount);
      if (exact.length === 1) return { campaignId: exact[0].campaignId, match: 'START_DATE_ITEM_COUNT', candidates };
    }
    return { campaignId: null, match: candidates.length ? 'AMBIGUOUS' : 'NOT_FOUND', candidates };
  }

  async getPortfolioOverview({
    startDate,
    endDate,
    countryCode = null,
    brandCode = null,
    shopIds = [],
  }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    const result = await this.pool.query(
      `WITH selected AS (
         SELECT *
         FROM shopee_shop_profiles p
         WHERE p.active=true
           AND ($3::text IS NULL OR p.country_code=$3)
           AND ($4::text IS NULL OR p.brand_code=$4)
           AND (cardinality($5::bigint[])=0 OR p.shop_id=ANY($5::bigint[]))
       ),
       bi AS (
         SELECT
           b.shop_id,
           COALESCE(SUM(b.sales),0) AS sales,
           COALESCE(SUM(b.orders),0) AS orders,
           COALESCE(SUM(b.units_sold),0) AS units_sold,
           COALESCE(SUM(b.product_clicks),0) AS product_clicks,
           COALESCE(SUM(b.product_views),0) AS product_views,
           COALESCE(SUM(b.unique_visitors),0) AS visitor_days,
           AVG(b.item_conversion_rate) AS avg_item_conversion_rate,
           AVG(b.order_conversion_rate) AS avg_order_conversion_rate,
           COALESCE(SUM(b.voucher_sales),0) AS voucher_sales,
           COALESCE(SUM(b.voucher_buyers),0) AS voucher_buyers,
           COALESCE(SUM(b.voucher_cost),0) AS voucher_cost,
           COUNT(*)::int AS bi_days
         FROM shopee_shop_bi_daily b
         JOIN selected s ON s.shop_id=b.shop_id
         WHERE b.event_date BETWEEN $1 AND $2
         GROUP BY b.shop_id
       ),
       ads AS (
         SELECT
           d.shop_id,
           COALESCE(SUM(d.impressions),0) AS ad_impressions,
           COALESCE(SUM(d.clicks),0) AS ad_clicks,
           COALESCE(SUM(d.expense),0) AS ad_expense,
           COALESCE(SUM(d.broad_gmv),0) AS broad_gmv,
           COALESCE(SUM(d.broad_orders),0) AS broad_orders,
           CASE WHEN BOOL_AND(d.direct_gmv IS NOT NULL) THEN SUM(d.direct_gmv) ELSE NULL END AS direct_gmv,
           COALESCE(BOOL_AND(d.direct_gmv IS NOT NULL),false) AS direct_metric_complete,
           COALESCE(SUM(d.direct_orders),0) AS direct_orders,
           COUNT(DISTINCT d.event_date)::int AS ad_days
         FROM shopee_ad_campaign_daily d
         JOIN selected s ON s.shop_id=d.shop_id
         WHERE d.event_date BETWEEN $1 AND $2
         GROUP BY d.shop_id
       ),
       returns AS (
         SELECT
           r.shop_id,
           COUNT(*)::bigint AS return_count,
           COALESCE(SUM(r.refund_amount),0) AS refund_amount
         FROM shopee_returns r
         JOIN selected s ON s.shop_id=r.shop_id
         -- ★ 档案没填 timezone 时按 country_code 查同一张映射表（$6），
         --   而不是让 AT TIME ZONE NULL 把这一天的退货悄悄过滤掉。
         WHERE (to_timestamp(r.create_time) AT TIME ZONE COALESCE(
                  NULLIF(btrim(s.timezone),''),
                  ($6::jsonb ->> upper(s.country_code)),
                  'UTC'))::date BETWEEN $1 AND $2
         GROUP BY r.shop_id
       )
       SELECT
         s.shop_id,s.display_name,s.country_code,s.country_name,s.brand_code,s.brand_name,
         s.currency,s.timezone,s.marketplace_region,
         COALESCE(cfg.ad_spend_ratio_limit,0.15) AS ad_spend_ratio_limit,
         COALESCE(bi.sales,0) AS sales,
         COALESCE(bi.orders,0) AS orders,
         COALESCE(bi.units_sold,0) AS units_sold,
         COALESCE(bi.product_clicks,0) AS product_clicks,
         COALESCE(bi.product_views,0) AS product_views,
         COALESCE(bi.visitor_days,0) AS visitor_days,
         bi.avg_item_conversion_rate,
         bi.avg_order_conversion_rate,
         COALESCE(bi.voucher_sales,0) AS voucher_sales,
         COALESCE(bi.voucher_buyers,0) AS voucher_buyers,
         COALESCE(bi.voucher_cost,0) AS voucher_cost,
         COALESCE(bi.bi_days,0) AS bi_days,
         COALESCE(ads.ad_impressions,0) AS ad_impressions,
         COALESCE(ads.ad_clicks,0) AS ad_clicks,
         COALESCE(ads.ad_expense,0) AS ad_expense,
         COALESCE(ads.broad_gmv,0) AS broad_gmv,
         COALESCE(ads.broad_orders,0) AS broad_orders,
         ads.direct_gmv AS direct_gmv,
         COALESCE(ads.direct_metric_complete,false) AS direct_metric_complete,
         COALESCE(ads.direct_orders,0) AS direct_orders,
         COALESCE(ads.ad_days,0) AS ad_days,
         COALESCE(returns.return_count,0) AS return_count,
         COALESCE(returns.refund_amount,0) AS refund_amount
       FROM selected s
       LEFT JOIN shopee_shop_strategy_config cfg ON cfg.shop_id=s.shop_id
       LEFT JOIN bi ON bi.shop_id=s.shop_id
       LEFT JOIN ads ON ads.shop_id=s.shop_id
       LEFT JOIN returns ON returns.shop_id=s.shop_id
       ORDER BY s.country_code,s.brand_code,s.sort_order,s.display_name,s.shop_id`,
      [
        startDate,
        endDate,
        countryCode || null,
        brandCode || null,
        ids,
        JSON.stringify(COUNTRY_TIMEZONES),
      ],
    );

    const shops = result.rows.map(row => {
      const adExpense = Number(row.ad_expense || 0);
      const broadGmv = Number(row.broad_gmv || 0);
      const sales = Number(row.sales || 0);
      const productClicks = Number(row.product_clicks || 0);
      const orders = Number(row.orders || 0);
      const shopBiDays = Number(row.bi_days || 0);
      const adDays = Number(row.ad_days || 0);
      return {
        shopId: Number(row.shop_id),
        displayName: row.display_name,
        countryCode: row.country_code,
        countryName: countryName(row.country_code, row.country_name),
        brandCode: row.brand_code,
        brandName: row.brand_name,
        // ★ 这里不推断币种：经营概览按币种分桶，档案没填的店就得单独落一桶
        //   （dimensions.currencies 里的 null），不能被算进某个市场的币种里。
        currency: row.currency,
        timezone: resolveShopTimezone(row),
        timezoneSource: describeShopTimezone(row).source,
        timezoneConfigured: Boolean(String(row.timezone || '').trim()),
        marketplaceRegion: row.marketplace_region,
        adSpendRatioLimit: Number(row.ad_spend_ratio_limit || 0.15),
        shopBiAvailable: shopBiDays > 0,
        shopBiDays,
        adDataAvailable: adDays > 0,
        adDays,
        sales,
        orders,
        unitsSold: Number(row.units_sold || 0),
        productClicks,
        productViews: Number(row.product_views || 0),
        visitorDays: Number(row.visitor_days || 0),
        avgItemConversionRate: row.avg_item_conversion_rate === null ? null : Number(row.avg_item_conversion_rate),
        avgOrderConversionRate: row.avg_order_conversion_rate === null ? null : Number(row.avg_order_conversion_rate),
        voucherSales: Number(row.voucher_sales || 0),
        voucherBuyers: Number(row.voucher_buyers || 0),
        voucherCost: Number(row.voucher_cost || 0),
        adImpressions: Number(row.ad_impressions || 0),
        adClicks: Number(row.ad_clicks || 0),
        adExpense,
        broadGmv,
        broadOrders: Number(row.broad_orders || 0),
        directGmv: nullableNumber(row.direct_gmv),
        directMetricComplete: directMetricComplete(row.direct_metric_complete),
        dataQualityFlags: directMetricComplete(row.direct_metric_complete) ? [] : ['SOURCE_DIRECT_GMV_MISSING'],
        directOrders: Number(row.direct_orders || 0),
        returnCount: Number(row.return_count || 0),
        refundAmount: Number(row.refund_amount || 0),
        adSpendRatioToBiSales: sales > 0 ? adExpense / sales : null,
        adGmvShareOfBiSales: sales > 0 ? broadGmv / sales : null,
        estimatedNaturalSales: sales - broadGmv,
        adAttributionExceedsBiSales: broadGmv > sales,
        broadRoas: adExpense > 0 ? broadGmv / adExpense : 0,
        adCtr: Number(row.ad_impressions || 0) > 0
          ? Number(row.ad_clicks || 0) / Number(row.ad_impressions || 0)
          : 0,
        orderPerProductClick: productClicks > 0 ? orders / productClicks : null,
      };
    });

    const byCurrency = new Map();
    for (const shop of shops) {
      if (!byCurrency.has(shop.currency)) {
        byCurrency.set(shop.currency, {
          currency: shop.currency,
          shopCount: 0,
          sales: 0,
          adExpense: 0,
          broadGmv: 0,
          voucherSales: 0,
          voucherCost: 0,
          refundAmount: 0,
          estimatedNaturalSales: 0,
          adSpendRatioLimitMin: null,
          adSpendRatioLimitMax: null,
          orders: 0,
          broadOrders: 0,
          directOrders: 0,
        });
      }
      const group = byCurrency.get(shop.currency);
      group.shopCount += 1;
      group.sales += shop.sales;
      group.adExpense += shop.adExpense;
      group.broadGmv += shop.broadGmv;
      group.voucherSales += shop.voucherSales;
      group.voucherCost += shop.voucherCost;
      group.refundAmount += shop.refundAmount;
      group.estimatedNaturalSales += shop.estimatedNaturalSales;
      group.adSpendRatioLimitMin = group.adSpendRatioLimitMin === null
        ? shop.adSpendRatioLimit
        : Math.min(group.adSpendRatioLimitMin, shop.adSpendRatioLimit);
      group.adSpendRatioLimitMax = group.adSpendRatioLimitMax === null
        ? shop.adSpendRatioLimit
        : Math.max(group.adSpendRatioLimitMax, shop.adSpendRatioLimit);
      group.orders += shop.orders;
      group.broadOrders += shop.broadOrders;
      group.directOrders += shop.directOrders;
    }

    const currencyGroups = Array.from(byCurrency.values()).map(group => ({
      ...group,
      broadRoas: group.adExpense > 0 ? group.broadGmv / group.adExpense : 0,
      adSpendRatioToBiSales: group.sales > 0 ? group.adExpense / group.sales : null,
      adGmvShareOfBiSales: group.sales > 0 ? group.broadGmv / group.sales : null,
    }));

    const byBusinessGroup = new Map();
    for (const shop of shops) {
      const key = [shop.countryCode, shop.brandCode, shop.currency].join('|');
      if (!byBusinessGroup.has(key)) {
        byBusinessGroup.set(key, {
          countryCode: shop.countryCode,
          countryName: shop.countryName,
          brandCode: shop.brandCode,
          brandName: shop.brandName,
          currency: shop.currency,
          shopCount: 0,
          sales: 0,
          orders: 0,
          unitsSold: 0,
          productClicks: 0,
          productViews: 0,
          adExpense: 0,
          broadGmv: 0,
          directGmv: 0,
          directMetricComplete: true,
          broadOrders: 0,
          directOrders: 0,
          refundAmount: 0,
          returnCount: 0,
          estimatedNaturalSales: 0,
        });
      }
      const group = byBusinessGroup.get(key);
      group.shopCount += 1;
      group.sales += shop.sales;
      group.orders += shop.orders;
      group.unitsSold += shop.unitsSold;
      group.productClicks += shop.productClicks;
      group.productViews += shop.productViews;
      group.adExpense += shop.adExpense;
      group.broadGmv += shop.broadGmv;
      if (!shop.directMetricComplete || shop.directGmv === null) group.directMetricComplete = false;
      else group.directGmv += shop.directGmv;
      group.broadOrders += shop.broadOrders;
      group.directOrders += shop.directOrders;
      group.refundAmount += shop.refundAmount;
      group.returnCount += shop.returnCount;
      group.estimatedNaturalSales += shop.estimatedNaturalSales;
    }
    const businessGroups = Array.from(byBusinessGroup.values())
      .map(group => {
        const {
          adSpendRatioLimitMin,
          adSpendRatioLimitMax,
          ...base
        } = group;
        const sameLimit = adSpendRatioLimitMin !== null &&
          adSpendRatioLimitMax !== null &&
          Math.abs(adSpendRatioLimitMin - adSpendRatioLimitMax) < 1e-12;
        return {
          ...base,
          directGmv: base.directMetricComplete ? base.directGmv : null,
          dataQualityFlags: base.directMetricComplete ? [] : ['SOURCE_DIRECT_GMV_MISSING'],
          adSpendRatioLimit: sameLimit ? adSpendRatioLimitMin : null,
          mixedAdSpendRatioLimits: !sameLimit,
          adSpendRatioToBiSales: group.sales > 0 ? group.adExpense / group.sales : null,
          adGmvShareOfBiSales: group.sales > 0 ? group.broadGmv / group.sales : null,
          broadRoas: group.adExpense > 0 ? group.broadGmv / group.adExpense : 0,
        };
      })
      .sort((a, b) =>
        a.countryCode.localeCompare(b.countryCode) ||
        a.brandCode.localeCompare(b.brandCode) ||
        a.currency.localeCompare(b.currency)
      );

    const countries = Array.from(new Set(shops.map(shop => shop.countryCode))).sort();
    const brands = Array.from(new Set(shops.map(shop => shop.brandCode))).sort();
    const currencies = Array.from(new Set(shops.map(shop => shop.currency))).sort();

    return {
      shops,
      businessGroups,
      currencyGroups,
      dimensions: {
        countries,
        brands,
        currencies,
        multiCurrency: currencies.length > 1,
      },
      totals: {
        shopCount: shops.length,
        orders: shops.reduce((sum, shop) => sum + shop.orders, 0),
        unitsSold: shops.reduce((sum, shop) => sum + shop.unitsSold, 0),
        broadOrders: shops.reduce((sum, shop) => sum + shop.broadOrders, 0),
        directOrders: shops.reduce((sum, shop) => sum + shop.directOrders, 0),
        returnCount: shops.reduce((sum, shop) => sum + shop.returnCount, 0),
      },
    };
  }

  /**
   * Daily traffic funnel for one shop.
   *
   * The shop's own reporting row carries the traffic half of the funnel and
   * the order records carry the sales half. They are read side by side so
   * that a day with only one of them still produces a row, with the half
   * that is missing left empty.
   *
   * Refunds and cancellations are counted by the day they happened, in the
   * shop's own timezone, because a report that mixes timezones moves a
   * day's refunds onto the wrong side of midnight.
   */
  /**
   * How far each source has been filled in, for every shop at once.
   *
   * The connection page asks about several sources per shop, so the counts
   * are gathered in one pass rather than a query each. Only the most recent
   * day matters to a reader: it says whether the source is current, and how
   * far back it reaches.
   */
  /**
   * The videos of each shop, most recent first.
   *
   * A reader wants to see the videos that were published and how they
   * did, so the ones with no readings at all are left out rather than
   * shown as a row of nothing.
   */
  async listVideoPerformance({ shopIds = null, limit = 100, startDate = null, endDate = null } = {}) {
    const params = [shopIds, limit];
    const dateSql = contentDateSql('v.event_date', startDate, endDate, params);
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              v.shop_id,
              v.video_id,
              v.event_date,
              v.title,
              v.status,
              v.published_at,
              v.cover_image_url,
              v.video_url,
              v.duration_seconds,
              v.completion_rate,
              v.post_type,
              v.views,
              v.effective_views,
              v.viewers,
              v.watch_duration_seconds,
              v.likes,
              v.shares,
              v.comments,
              v.buyers,
              v.add_to_cart,
              v.orders,
              v.units_sold,
              v.sales,
              v.confirmed_orders,
              v.confirmed_sales,
              v.confirmed_units,
              -- raw_json 存的是整次接口响应（{list:[...]}），上传 ID 要从 list 里按 post_id 取。
              (SELECT item->>'video_upload_id'
                 FROM jsonb_array_elements(COALESCE(v.raw_json->'list', '[]'::jsonb)) AS item
                WHERE item->>'post_id' = v.video_id
                LIMIT 1) AS video_upload_id,
              v.synced_at
       FROM shopee_video_item v
       WHERE ($1::bigint[] IS NULL OR v.shop_id = ANY($1::bigint[]))${dateSql}
       ORDER BY v.event_date DESC, v.shop_id, v.views DESC NULLS LAST
       LIMIT $2`,
      params,
    );
    const rows = result.rows.map(row => ({
      shopId: Number(row.shop_id),
      // ★ 视频编号是平台给的字符串（post_id 形如 "dcLWUUBoCgBtwadaAAAAAA=="）——
      //   Number() 会把它变成 NaN，页面上「视频 123」就成了「视频 NaN」。
      videoId: row.video_id == null ? null : String(row.video_id),
      eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
      title: row.title || null,
      status: row.status || null,
      publishedAt: row.published_at || null,
      // ★ 视频的卡片信息：封面、原视频链接、时长（秒）、完播率、类型。
      coverImageUrl: row.cover_image_url || null,
      videoUrl: row.video_url || null,
      durationSeconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
      completionRate: row.completion_rate == null ? null : Number(row.completion_rate),
      postType: row.post_type == null ? null : Number(row.post_type),
      views: row.views == null ? null : Number(row.views),
      effectiveViews: row.effective_views == null ? null : Number(row.effective_views),
      viewers: row.viewers == null ? null : Number(row.viewers),
      watchDurationSeconds: row.watch_duration_seconds == null ? null : Number(row.watch_duration_seconds),
      likes: row.likes == null ? null : Number(row.likes),
      shares: row.shares == null ? null : Number(row.shares),
      comments: row.comments == null ? null : Number(row.comments),
      buyers: row.buyers == null ? null : Number(row.buyers),
      addToCart: row.add_to_cart == null ? null : Number(row.add_to_cart),
      orders: row.orders == null ? null : Number(row.orders),
      unitsSold: row.units_sold == null ? null : Number(row.units_sold),
      sales: row.sales == null ? null : Number(row.sales),
      confirmedOrders: row.confirmed_orders == null ? null : Number(row.confirmed_orders),
      confirmedSales: row.confirmed_sales == null ? null : Number(row.confirmed_sales),
      confirmedUnits: row.confirmed_units == null ? null : Number(row.confirmed_units),
      videoUploadId: row.video_upload_id || null,
    }));
    return withTotal(rows, result.rows);
  }

  /**
   * The shop's videos day by day, so that a reader can see the trend.
   */
  async listVideoDaily({ shopIds = null, limit = 200, startDate = null, endDate = null } = {}) {
    const params = [shopIds, limit];
    const dateSql = contentDateSql('event_date', startDate, endDate, params);
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id,
              event_date,
              videos, views, effective_views, viewers,
              watch_duration_seconds, likes, shares, comments, new_followers,
              buyers, add_to_cart, orders, units_sold, sales, raw_json
       FROM shopee_video_daily
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))${dateSql}
       ORDER BY event_date DESC, shop_id
       LIMIT $2`,
      params,
    );
    const rows = result.rows.map(row => {
      // ★ 平台概览接口在 raw_json 里还给了很多按天指标 —— 确认口径、转化率、
      //   ABS / GPM、转化单与发现场单拆分、带货视频数、小时趋势 —— 以前只落了
      //   基础列，前端看不到。这里直接从 raw_json 摊平出来，不改表结构。
      const raw = row.raw_json && typeof row.raw_json === 'object' ? row.raw_json : {};
      const keyMetric = raw.key_metric && typeof raw.key_metric === 'object' ? raw.key_metric : {};
      const conversion = raw.conversion && typeof raw.conversion === 'object' ? raw.conversion : {};
      return {
        shopId: Number(row.shop_id),
        eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
        videos: row.videos == null ? null : Number(row.videos),
        views: row.views == null ? null : Number(row.views),
        effectiveViews: row.effective_views == null ? null : Number(row.effective_views),
        viewers: row.viewers == null ? null : Number(row.viewers),
        watchDurationSeconds: row.watch_duration_seconds == null ? null : Number(row.watch_duration_seconds),
        likes: row.likes == null ? null : Number(row.likes),
        shares: row.shares == null ? null : Number(row.shares),
        comments: row.comments == null ? null : Number(row.comments),
        newFollowers: row.new_followers == null ? null : Number(row.new_followers),
        buyers: row.buyers == null ? null : Number(row.buyers),
        addToCart: row.add_to_cart == null ? null : Number(row.add_to_cart),
        orders: row.orders == null ? null : Number(row.orders),
        unitsSold: row.units_sold == null ? null : Number(row.units_sold),
        sales: row.sales == null ? null : Number(row.sales),
        // 确认口径（平台按「确认订单」结算口径另算一份）
        confirmedOrders: contentNumberOrNull(keyMetric.confirmed_orders),
        confirmedSales: contentNumberOrNull(keyMetric.confirmed_sales),
        confirmedUnits: contentNumberOrNull(keyMetric.confirmed_item_sold),
        // 转化与效率（raw_json->conversion / engagement 原样取出）
        confirmedBuyers: contentNumberOrNull(conversion.confirmed_buyers),
        ctr: contentNumberOrNull(conversion.ctr),
        placedCoRate: contentNumberOrNull(conversion.placed_co_rate),
        confirmedCoRate: contentNumberOrNull(conversion.confirmed_co_rate),
        placedAbs: contentNumberOrNull(conversion.placed_abs),
        confirmedAbs: contentNumberOrNull(conversion.confirmed_abs),
        placedGpm: contentNumberOrNull(conversion.placed_gpm),
        confirmedGpm: contentNumberOrNull(conversion.confirmed_gpm),
        placedRevenueGeneratingVideos: contentNumberOrNull(conversion.placed_revenue_generating_videos),
        confirmedRevenueGeneratingVideos: contentNumberOrNull(conversion.confirmed_revenue_generating_videos),
        videoWithProducts: contentNumberOrNull(conversion.video_with_products),
        // 转化单 vs 发现场单拆分
        placedConversionOrders: contentNumberOrNull(keyMetric.placed_conversion_orders),
        placedConversionSales: contentNumberOrNull(keyMetric.placed_conversion_sales),
        confirmedConversionOrders: contentNumberOrNull(keyMetric.confirmed_conversion_orders),
        confirmedConversionSales: contentNumberOrNull(keyMetric.confirmed_conversion_sales),
        placedDiscoveryOrders: contentNumberOrNull(keyMetric.placed_discovery_orders),
        placedDiscoverySales: contentNumberOrNull(keyMetric.placed_discovery_sales),
        confirmedDiscoveryOrders: contentNumberOrNull(keyMetric.confirmed_discovery_orders),
        confirmedDiscoverySales: contentNumberOrNull(keyMetric.confirmed_discovery_sales),
        // 小时趋势（4 小时一桶）
        orderTrends: normalizeTrendSeries(keyMetric.order_trends, {
          placedOrders: 'placedOrders',
          confirmedOrders: 'confirmedOrders',
          placedDiscoveryOrders: 'placedDiscoveryOrders',
          confirmedDiscoveryOrders: 'confirmedDiscoveryOrders',
        }),
        salesTrends: normalizeTrendSeries(keyMetric.sales_trends, {
          placedSales: 'placedSales',
          confirmedSales: 'confirmedSales',
          placedDiscoverySales: 'placedDiscoverySales',
          confirmedDiscoverySales: 'confirmedDiscoverySales',
        }),
      };
    });
    return withTotal(rows, result.rows);
  }

  /**
   * The livestreams of each shop, most recent first.
   */
  async listLivestreamSessions({ shopIds = null, limit = 100, startDate = null, endDate = null } = {}) {
    const params = [shopIds, limit];
    const dateSql = contentDateSql('event_date', startDate, endDate, params);
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id, session_id, event_date, title, started_at, ended_at,
              views, viewers, peak_viewers, watch_duration_seconds, clicks,
              add_to_cart, orders, units_sold, buyers, sales, comments, shares
       FROM shopee_livestream_session
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))${dateSql}
       ORDER BY event_date DESC, shop_id, started_at DESC NULLS LAST
       LIMIT $2`,
      params,
    );
    const rows = result.rows.map(row => ({
      shopId: Number(row.shop_id),
      sessionId: Number(row.session_id),
      eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
      title: row.title || null,
      startedAt: row.started_at || null,
      endedAt: row.ended_at || null,
      views: row.views == null ? null : Number(row.views),
      viewers: row.viewers == null ? null : Number(row.viewers),
      peakViewers: row.peak_viewers == null ? null : Number(row.peak_viewers),
      watchDurationSeconds: row.watch_duration_seconds == null ? null : Number(row.watch_duration_seconds),
      clicks: row.clicks == null ? null : Number(row.clicks),
      addToCart: row.add_to_cart == null ? null : Number(row.add_to_cart),
      orders: row.orders == null ? null : Number(row.orders),
      unitsSold: row.units_sold == null ? null : Number(row.units_sold),
      buyers: row.buyers == null ? null : Number(row.buyers),
      sales: row.sales == null ? null : Number(row.sales),
      comments: row.comments == null ? null : Number(row.comments),
      shares: row.shares == null ? null : Number(row.shares),
    }));
    return withTotal(rows, result.rows);
  }

  /**
   * 店铺级的直播日表现（Brand Portal 口径）。
   *
   * ★ 和上面的「直播场次」不是同一路数据 ——
   *   场次来自 ONLINE 应用，一场一条；
   *   这一份来自 Brand Portal 的 get_shop_livestream_performance，一家店一天一条，
   *   只有场次数、直播时长、观看、访客和确认成交这些汇总数，
   *   所以两张表分开摆，不混在一起加。
   */
  async listShopLivestreamDaily({ shopIds = null, limit = 200, startDate = null, endDate = null } = {}) {
    const params = [shopIds, limit];
    const dateSql = contentDateSql('event_date', startDate, endDate, params);
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id, event_date, live_sessions, live_hours, live_views, live_viewers,
              confirmed_orders, confirmed_sales, raw_json
       FROM shopee_shop_livestream_daily
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))${dateSql}
       ORDER BY event_date DESC, shop_id
       LIMIT $2`,
      params,
    );
    const rows = result.rows.map(row => {
      const raw = row.raw_json && typeof row.raw_json === 'object' ? row.raw_json : {};
      // ★ 这一张表有两个来源 ——
      //   Brand Portal 同步的行（raw_json 是接口原样），
      //   与卖家中心导出导入的行（data_source = SELLER_CENTRE_EXPORT）。
      const dataSource = raw.data_source === 'SELLER_CENTRE_EXPORT'
        ? 'SELLER_EXPORT'
        : (Object.keys(raw).length ? 'PLATFORM_API' : null);
      return {
        shopId: Number(row.shop_id),
        eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
        liveSessions: row.live_sessions == null ? null : Number(row.live_sessions),
        liveHours: row.live_hours == null ? null : Number(row.live_hours),
        liveViews: row.live_views == null ? null : Number(row.live_views),
        liveViewers: row.live_viewers == null ? null : Number(row.live_viewers),
        confirmedOrders: row.confirmed_orders == null ? null : Number(row.confirmed_orders),
        confirmedSales: row.confirmed_sales == null ? null : Number(row.confirmed_sales),
        dataSource,
      };
    });
    return withTotal(rows, result.rows);
  }

  /**
   * 联盟营销的一天（店铺 × 日期）。
   *
   * ★ 这张表有两个来源，字段不一样多 ——
   *   · AMS 接口同步的行：raw_json.data_source = 'PLATFORM_API'，
   *     带 ROI、买家 / 新买家、内容点赞评论订单销量、达人汇总；
   *   · 卖家中心导出导入的行：raw_json 是报表原样（没有 data_source），
   *     有内容观众（content_viewers）和样品数（free_samples），但没有佣金与达人拆分。
   *   没有的字段一律回 null（不知道），不是 0。
   */
  async listAffiliateDaily({ shopIds = null, limit = 500, startDate = null, endDate = null } = {}) {
    const params = [shopIds, limit];
    const dateSql = contentDateSql('event_date', startDate, endDate, params);
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id, event_date, gmv, orders, units, commission, free_samples,
              content_views, content_viewers, product_clicks, raw_json, synced_at
       FROM shopee_affiliate_daily
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))${dateSql}
       ORDER BY event_date DESC, shop_id
       LIMIT $2`,
      params,
    );
    const optional = value => {
      if (value === null || value === undefined || value === '') return null;
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    };
    const rows = result.rows.map(row => {
      const raw = row.raw_json && typeof row.raw_json === 'object' ? row.raw_json : {};
      const hasRaw = Object.keys(raw).length > 0;
      const dataSource = raw.data_source === 'PLATFORM_API'
        ? 'PLATFORM_API'
        : (hasRaw ? 'SELLER_EXPORT' : null);
      return {
        shopId: Number(row.shop_id),
        eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
        gmv: row.gmv == null ? null : Number(row.gmv),
        orders: row.orders == null ? null : Number(row.orders),
        units: row.units == null ? null : Number(row.units),
        commission: row.commission == null ? null : Number(row.commission),
        freeSamples: row.free_samples == null ? null : Number(row.free_samples),
        contentViews: row.content_views == null ? null : Number(row.content_views),
        contentViewers: row.content_viewers == null ? null : Number(row.content_viewers),
        productClicks: row.product_clicks == null ? null : Number(row.product_clicks),
        roi: optional(raw.roi),
        buyers: optional(raw.buyers),
        newBuyers: optional(raw.new_buyers),
        contentLikes: optional(raw.content_likes),
        contentComments: optional(raw.content_comments),
        contentOrders: optional(raw.content_orders),
        contentItemsSold: optional(raw.content_items_sold),
        contentCount: optional(raw.content_count),
        ctr: optional(raw.ctr),
        affiliateCount: optional(raw.affiliate_count),
        affiliateSales: optional(raw.affiliate_sales),
        affiliateOrders: optional(raw.affiliate_orders),
        affiliateClicks: optional(raw.affiliate_clicks),
        affiliateCommission: optional(raw.affiliate_commission),
        dataSource,
        syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
      };
    });
    return withTotal(rows, result.rows);
  }

  /**
   * 联盟营销 · 订单级转化明细（AMS get_conversion_report）。
   *
   * ★ 一笔订单 × 一个达人一行（主键 shop_id, order_sn, affiliate_id）；
   *   items 是这笔订单里的商品明细 JSON 数组。
   * ★ 服务端分页 + 搜索：全库七千多行，不能像按天表那样整表塞进页面。
   */
  async listAffiliateConversions({
    shopIds = null,
    startDate = null,
    endDate = null,
    search = null,
    limit = 20,
    offset = 0,
  } = {}) {
    const params = [shopIds];
    const dateSql = contentDateSql('event_date', startDate, endDate, params);
    const keyword = search == null ? '' : String(search).trim().slice(0, 120);
    let searchSql = '';
    if (keyword) {
      params.push(`%${keyword}%`);
      const idx = params.length;
      searchSql = ` AND (order_sn ILIKE $${idx}
        OR coalesce(affiliate_name, '') ILIKE $${idx}
        OR coalesce(affiliate_username, '') ILIKE $${idx}
        OR coalesce(linked_mcn, '') ILIKE $${idx}
        OR coalesce(campaign_partner, '') ILIKE $${idx}
        OR items::text ILIKE $${idx})`;
    }
    params.push(Math.min(Math.max(Number(limit) || 20, 1), 100));
    const limitIdx = params.length;
    params.push(Math.max(Number(offset) || 0, 0));
    const offsetIdx = params.length;
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id, event_date, order_sn, affiliate_id, affiliate_name, affiliate_username,
              channel, order_type, order_status, verified_status, buyer_status,
              place_order_time, order_completed_time, conversion_completed_time,
              order_brand_commission, linked_mcn, campaign_partner, items
       FROM shopee_affiliate_conversion
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))${dateSql}${searchSql}
       ORDER BY place_order_time DESC NULLS LAST, event_date DESC, order_sn DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      params,
    );
    const rows = result.rows.map(mapConversionRow);
    const total = result.rows.length ? (Number(result.rows[0].total_count) || rows.length) : 0;
    return { rows, total };
  }

  /**
   * 联盟营销 · 每条内容（视频 / 直播）的按天明细。
   *
   * 同一套口径：一家店一天一条内容一行，最近的天在前、同一天里播放高的在前。
   */
  async listAffiliateContent({ shopIds = null, limit = 400, startDate = null, endDate = null } = {}) {
    const params = [shopIds, limit];
    const dateSql = contentDateSql('c.event_date', startDate, endDate, params);
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              c.shop_id, c.event_date, c.content_id, c.channel, c.title, c.affiliate_name, c.affiliate_username,
              c.post_time, c.products, c.views, c.likes, c.comments, c.sales, c.orders, c.items_sold,
              COALESCE(
                NULLIF(c.cover_image_url, ''),
                NULLIF(m.cover_image_url, ''),
                NULLIF(c.raw_json->>'cover_image_url', ''),
                NULLIF(c.raw_json->>'cover_image', ''),
                NULLIF(c.raw_json->>'content_cover', ''),
                NULLIF(c.raw_json->>'cover', ''),
                NULLIF(c.raw_json->>'content_image', ''),
                NULLIF(c.raw_json->>'thumbnail', '')
              ) AS cover_image_url
       FROM shopee_affiliate_content_daily c
       -- ★ 封面缓存在单独的表里（明细每天重写，不能把封面放行上）；
       --   这里把解析到的封面接回来。
       LEFT JOIN shopee_affiliate_content_media m ON m.content_id = c.content_id
       WHERE ($1::bigint[] IS NULL OR c.shop_id = ANY($1::bigint[]))${dateSql}
       -- ★ 先按日期倒序（各店一起比），再看同一天的播放 ——
       --   若先按店铺排，行数一多就只剩头几家店的日子。
       ORDER BY c.event_date DESC, c.shop_id, c.views DESC NULLS LAST, c.content_id
       LIMIT $2`,
      params,
    );
    const optional = value => {
      if (value === null || value === undefined || value === '') return null;
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    };
    const rows = result.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
      contentId: row.content_id == null ? null : String(row.content_id),
      channel: row.channel || null,
      title: row.title || null,
      affiliateName: row.affiliate_name || null,
      affiliateUsername: row.affiliate_username || null,
      postTime: row.post_time ? new Date(row.post_time).toISOString() : null,
      products: optional(row.products),
      views: optional(row.views),
      likes: optional(row.likes),
      comments: optional(row.comments),
      sales: optional(row.sales),
      orders: optional(row.orders),
      itemsSold: optional(row.items_sold),
      coverImageUrl: row.cover_image_url || null,
    }));
    return withTotal(rows, result.rows);
  }

  /**
   * 联盟营销 · 内容快照合计（播放 / 点赞 / 评论按内容去重后的口径）。
   *
   * ★ AMS 的 get_content_performance 里，同一条内容的 views / likes / comments
   *   跨天是同一个数 —— 那是「截至统计日的累计快照」，不是当天新增；
   *   只有订单、销量、销售额是按天发生的。
   *   ★ 所以「内容播放」不能拿每天的行相加（同一条内容会被重复计好几次），
   *   要把每条内容取日期范围内的最新一天，再合计。
   */
  async getAffiliateContentSnapshot({ shopIds = null, startDate = null, endDate = null } = {}) {
    const params = [shopIds];
    const dateSql = contentDateSql('c.event_date', startDate, endDate, params);
    const result = await this.pool.query(
      `WITH latest AS (
         SELECT DISTINCT ON (c.shop_id, c.content_id)
                c.shop_id, c.content_id, c.event_date, c.views, c.likes, c.comments
         FROM shopee_affiliate_content_daily c
         WHERE ($1::bigint[] IS NULL OR c.shop_id = ANY($1::bigint[]))${dateSql}
         ORDER BY c.shop_id, c.content_id, c.event_date DESC
       )
       SELECT count(*)::int AS contents,
              SUM(latest.views) AS views,
              SUM(latest.likes) AS likes,
              SUM(latest.comments) AS comments,
              max(latest.event_date)::text AS latest_date
       FROM latest`,
      params,
    );
    const row = result.rows[0] || {};
    const optional = value => {
      if (value === null || value === undefined || value === '') return null;
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    };
    const contents = Number(row.contents) || 0;
    return {
      contents,
      views: contents ? optional(row.views) : 0,
      likes: contents ? optional(row.likes) : 0,
      comments: contents ? optional(row.comments) : 0,
      latestDate: row.latest_date ? String(row.latest_date).slice(0, 10) : null,
    };
  }

  /**
   * 联盟营销 · 每个达人的按天明细。
   */
  async listAffiliatePartners({ shopIds = null, limit = 400, startDate = null, endDate = null } = {}) {
    const params = [shopIds, limit];
    const dateSql = contentDateSql('d.event_date', startDate, endDate, params);
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              d.shop_id, d.event_date, d.affiliate_id, d.affiliate_name, d.affiliate_username,
              d.sales, d.orders, d.items_sold, d.clicks, d.est_commission, d.roi,
              d.total_buyers, d.new_buyers,
              COALESCE(
                NULLIF(d.avatar_url, ''),
                NULLIF(d.raw_json->>'avatar_url', ''),
                NULLIF(d.raw_json->>'affiliate_avatar', ''),
                NULLIF(d.raw_json->>'affiliate_avatar_url', ''),
                NULLIF(d.raw_json->>'avatar', ''),
                NULLIF(p.portrait_url, '')
              ) AS avatar_url
       FROM shopee_affiliate_partner_daily d
       LEFT JOIN shopee_affiliate_profile p
         ON p.shop_id = d.shop_id AND p.affiliate_id::text = d.affiliate_id
       WHERE ($1::bigint[] IS NULL OR d.shop_id = ANY($1::bigint[]))${dateSql}
       ORDER BY d.event_date DESC, d.shop_id, d.sales DESC NULLS LAST, d.affiliate_id
       LIMIT $2`,
      params,
    );
    const optional = value => {
      if (value === null || value === undefined || value === '') return null;
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    };
    const rows = result.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
      affiliateId: row.affiliate_id == null ? null : String(row.affiliate_id),
      affiliateName: row.affiliate_name || null,
      affiliateUsername: row.affiliate_username || null,
      sales: optional(row.sales),
      orders: optional(row.orders),
      itemsSold: optional(row.items_sold),
      clicks: optional(row.clicks),
      commission: optional(row.est_commission),
      roi: optional(row.roi),
      buyers: optional(row.total_buyers),
      newBuyers: optional(row.new_buyers),
      avatarUrl: row.avatar_url || null,
    }));
    return withTotal(rows, result.rows);
  }

  /**
   * 一个达人的历史合作记录（不受当前日期筛选影响）。
   *
   * ★ 内容明细表只有 affiliate_username / affiliate_name，没有 affiliate_id；
   *   同一家店里两者按 affiliate_username 能一一对上（实测 153/153），
   *   所以内容按账号关联，账号缺失时退回名字精确匹配。
   * ★ 内容表的 views / likes / comments 是快照（跨天不变），取 MAX；
   *   订单、销量、销售额是按天发生的，求和。
   */
  async getAffiliatePartnerHistory({
    shopId,
    affiliateUsername = null,
    affiliateId = null,
    affiliateName = null,
    limit = 400,
  } = {}) {
    const numericShopId = Number(shopId);
    if (!Number.isFinite(numericShopId) || numericShopId <= 0) {
      throw new Error('shopId is required');
    }
    const username = affiliateUsername == null ? null : String(affiliateUsername).trim() || null;
    const partnerId = affiliateId == null ? null : String(affiliateId).trim() || null;
    const name = affiliateName == null ? null : String(affiliateName).trim() || null;
    if (!username && !partnerId && !name) throw new Error('affiliate identity is required');

    const partnerResult = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              d.shop_id, d.event_date, d.affiliate_id, d.affiliate_name, d.affiliate_username,
              d.sales, d.orders, d.items_sold, d.clicks, d.est_commission, d.roi,
              d.total_buyers, d.new_buyers,
              COALESCE(
                NULLIF(d.avatar_url, ''),
                NULLIF(d.raw_json->>'avatar_url', ''),
                NULLIF(d.raw_json->>'affiliate_avatar', ''),
                NULLIF(d.raw_json->>'affiliate_avatar_url', ''),
                NULLIF(d.raw_json->>'avatar', ''),
                NULLIF(p.portrait_url, '')
              ) AS avatar_url
       FROM shopee_affiliate_partner_daily d
       LEFT JOIN shopee_affiliate_profile p
         ON p.shop_id = d.shop_id AND p.affiliate_id::text = d.affiliate_id
       WHERE d.shop_id = $1
         AND (
           ($2::text IS NOT NULL AND lower(d.affiliate_username) = lower($2))
           OR ($2::text IS NULL AND $3::text IS NOT NULL AND d.affiliate_id = $3::text)
           OR ($2::text IS NULL AND $3::text IS NULL AND lower(d.affiliate_name) = lower($4))
         )
       ORDER BY d.event_date DESC
       LIMIT $5`,
      [numericShopId, username, partnerId, name, limit],
    );

    const contentResult = await this.pool.query(
      `SELECT c.content_id,
              max(c.channel) AS channel,
              max(c.title) AS title,
              max(c.affiliate_name) AS affiliate_name,
              max(c.affiliate_username) AS affiliate_username,
              max(c.post_time) AS post_time,
              max(COALESCE(
                NULLIF(c.cover_image_url, ''),
                NULLIF(m.cover_image_url, ''),
                NULLIF(c.raw_json->>'cover_image_url', ''),
                NULLIF(c.raw_json->>'cover_image', ''),
                NULLIF(c.raw_json->>'content_cover', ''),
                NULLIF(c.raw_json->>'cover', ''),
                NULLIF(c.raw_json->>'content_image', ''),
                NULLIF(c.raw_json->>'thumbnail', '')
              )) AS cover_image_url,
              count(*)::int AS days,
              min(c.event_date)::text AS first_date,
              max(c.event_date)::text AS last_date,
              max(c.views) AS views,
              max(c.likes) AS likes,
              max(c.comments) AS comments,
              sum(c.sales) AS sales,
              sum(c.orders) AS orders,
              sum(c.items_sold) AS items_sold
       FROM shopee_affiliate_content_daily c
       LEFT JOIN shopee_affiliate_content_media m ON m.content_id = c.content_id
       WHERE c.shop_id = $1
         AND (
           ($2::text IS NOT NULL AND lower(c.affiliate_username) = lower($2))
           OR ($2::text IS NULL AND lower(c.affiliate_name) = lower($3))
         )
       GROUP BY c.content_id
       ORDER BY max(c.event_date) DESC, sum(c.sales) DESC NULLS LAST, c.content_id
       LIMIT 200`,
      [numericShopId, username, name],
    );

    const conversionResult = await this.pool.query(
      `SELECT channel,
              count(DISTINCT order_sn)::int AS orders,
              sum(order_brand_commission) AS commission,
              min(event_date)::text AS first_date,
              max(event_date)::text AS last_date
         FROM shopee_affiliate_conversion
        WHERE shop_id = $1
          AND (
            ($2::text IS NOT NULL AND lower(affiliate_username) = lower($2))
            OR ($2::text IS NULL AND $3::text IS NOT NULL AND affiliate_id = $3::text)
            OR ($2::text IS NULL AND $3::text IS NULL AND lower(affiliate_name) = lower($4))
          )
        GROUP BY channel
        ORDER BY count(DISTINCT order_sn) DESC, channel NULLS LAST`,
      [numericShopId, username, partnerId, name],
    );

    // ★ 订单级明细（最近 100 笔）：弹窗里除了按渠道汇总，还能看到每笔订单。
    const orderResult = await this.pool.query(
      `SELECT shop_id, event_date, order_sn, affiliate_id, affiliate_name, affiliate_username,
              channel, order_type, order_status, verified_status, buyer_status,
              place_order_time, order_completed_time, conversion_completed_time,
              order_brand_commission, linked_mcn, campaign_partner, items
         FROM shopee_affiliate_conversion
        WHERE shop_id = $1
          AND (
            ($2::text IS NOT NULL AND lower(affiliate_username) = lower($2))
            OR ($2::text IS NULL AND $3::text IS NOT NULL AND affiliate_id = $3::text)
            OR ($2::text IS NULL AND $3::text IS NULL AND lower(affiliate_name) = lower($4))
          )
        ORDER BY place_order_time DESC NULLS LAST, event_date DESC, order_sn DESC
        LIMIT 100`,
      [numericShopId, username, partnerId, name],
    );

    const optional = value => {
      if (value === null || value === undefined || value === '') return null;
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    };
    const dailyRows = partnerResult.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
      affiliateId: row.affiliate_id == null ? null : String(row.affiliate_id),
      affiliateName: row.affiliate_name || null,
      affiliateUsername: row.affiliate_username || null,
      avatarUrl: row.avatar_url || null,
      sales: optional(row.sales),
      orders: optional(row.orders),
      itemsSold: optional(row.items_sold),
      clicks: optional(row.clicks),
      commission: optional(row.est_commission),
      roi: optional(row.roi),
      buyers: optional(row.total_buyers),
      newBuyers: optional(row.new_buyers),
    }));
    const contentRows = contentResult.rows.map(row => ({
      shopId: numericShopId,
      contentId: row.content_id == null ? null : String(row.content_id),
      channel: row.channel || null,
      title: row.title || null,
      affiliateName: row.affiliate_name || null,
      affiliateUsername: row.affiliate_username || null,
      postTime: row.post_time ? new Date(row.post_time).toISOString() : null,
      coverImageUrl: row.cover_image_url || null,
      days: Number(row.days) || 0,
      firstDate: row.first_date ? String(row.first_date).slice(0, 10) : null,
      lastDate: row.last_date ? String(row.last_date).slice(0, 10) : null,
      views: optional(row.views),
      likes: optional(row.likes),
      comments: optional(row.comments),
      sales: optional(row.sales),
      orders: optional(row.orders),
      itemsSold: optional(row.items_sold),
    }));

    const sumField = key => {
      let total = null;
      for (const row of dailyRows) {
        if (row[key] === null || row[key] === undefined) continue;
        total = (total === null ? 0 : total) + Number(row[key]);
      }
      return total;
    };
    const dates = Array.from(new Set(dailyRows.map(row => row.eventDate).filter(Boolean))).sort();
    const firstFromContents = contentRows.map(row => row.firstDate).filter(Boolean).sort()[0] || null;
    const lastFromContents = contentRows.map(row => row.lastDate).filter(Boolean).sort().slice(-1)[0] || null;
    const firstDate = dates[0] || firstFromContents;
    const lastDate = dates[dates.length - 1] || lastFromContents;
    const sales = sumField('sales');
    const commission = sumField('commission');
    const conversionRows = conversionResult.rows.map(row => ({
      channel: row.channel || null,
      orders: Number(row.orders) || 0,
      commission: optional(row.commission),
      firstDate: row.first_date || null,
      lastDate: row.last_date || null,
    }));
    const identity = dailyRows[0] || contentRows[0] || {};
    const partner = {
      shopId: numericShopId,
      affiliateId: partnerId || identity.affiliateId || null,
      affiliateName: name || identity.affiliateName || null,
      affiliateUsername: username || identity.affiliateUsername || null,
      avatarUrl: dailyRows.find(row => row.avatarUrl)?.avatarUrl || null,
    };
    return {
      partner,
      summary: {
        firstDate,
        lastDate,
        activeDays: dates.length,
        sales,
        orders: sumField('orders'),
        itemsSold: sumField('itemsSold'),
        clicks: sumField('clicks'),
        commission,
        roi: sales !== null && commission !== null && commission > 0 ? sales / commission : null,
        contentCount: contentRows.length,
        conversionOrderCount: conversionRows.reduce((total, row) => total + row.orders, 0),
      },
      daily: dailyRows,
      contents: contentRows,
      conversions: conversionRows,
      orders: orderResult.rows.map(mapConversionRow),
    };
  }

  /**
   * 内容页三类数据的日期覆盖（不受当前筛选日期影响）。
   * 当前日期范围内查不到行时，页面要能说清「库里其实有数据，只是落在别的日期」，
   * 并给出一键跳到有数据区间的入口。
   */
  async getShopContentCoverage({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `WITH cov AS (
         SELECT 'video' AS tab, event_date FROM shopee_video_item WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
         UNION ALL SELECT 'video', event_date FROM shopee_video_daily WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
         UNION ALL SELECT 'live', event_date FROM shopee_livestream_session WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
         UNION ALL SELECT 'live', event_date FROM shopee_shop_livestream_daily WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
         UNION ALL SELECT 'affiliate', event_date FROM shopee_affiliate_daily WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
         UNION ALL SELECT 'affiliate', event_date FROM shopee_affiliate_content_daily WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
         UNION ALL SELECT 'affiliate', event_date FROM shopee_affiliate_partner_daily WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
       )
       SELECT tab,
              to_char(min(event_date), 'YYYY-MM-DD') AS min_date,
              to_char(max(event_date), 'YYYY-MM-DD') AS max_date,
              count(*)::int AS row_count
       FROM cov
       WHERE event_date IS NOT NULL
       GROUP BY tab`,
      [shopIds],
    );
    const coverage = {
      video: { minDate: null, maxDate: null, rows: 0 },
      live: { minDate: null, maxDate: null, rows: 0 },
      affiliate: { minDate: null, maxDate: null, rows: 0 },
    };
    for (const row of result.rows) {
      if (!coverage[row.tab]) continue;
      coverage[row.tab] = {
        minDate: row.min_date || null,
        maxDate: row.max_date || null,
        rows: Number(row.row_count) || 0,
      };
    }
    return coverage;
  }

  async getShopConnectionCoverage() {
    const result = await this.pool.query(
      `SELECT p.shop_id,
              (SELECT COUNT(*) FROM shopee_shop_bi_daily b WHERE b.shop_id=p.shop_id)::int AS bi_days,
              (SELECT MAX(b.event_date) FROM shopee_shop_bi_daily b WHERE b.shop_id=p.shop_id) AS bi_latest,
              (SELECT COUNT(*) FROM shopee_shop_livestream_daily l WHERE l.shop_id=p.shop_id)::int AS livestream_days,
              (SELECT MAX(l.event_date) FROM shopee_shop_livestream_daily l WHERE l.shop_id=p.shop_id) AS livestream_latest,
              (SELECT COUNT(*) FROM shopee_returns r WHERE r.shop_id=p.shop_id)::int AS return_rows,
              (SELECT MAX(r.create_time) FROM shopee_returns r WHERE r.shop_id=p.shop_id) AS return_latest
       FROM shopee_shop_profiles p
       ORDER BY p.country_code, p.brand_code, p.display_name`,
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      biDays: Number(row.bi_days || 0),
      biLatest: row.bi_latest ? String(row.bi_latest).slice(0, 10) : null,
      livestreamDays: Number(row.livestream_days || 0),
      livestreamLatest: row.livestream_latest ? String(row.livestream_latest).slice(0, 10) : null,
      returnRows: Number(row.return_rows || 0),
      returnLatest: row.return_latest ? new Date(Number(row.return_latest) * 1000).toISOString().slice(0, 10) : null,
    }));
  }

  /**
   * The funnel for one shop, or for all of them.
   *
   * The shops are given as a list even when there is only one of them, so
   * that the figures for several shops are worked out the same way as the
   * figures for one: what can be added is added, and what is a rate is
   * worked out from the totals rather than added.
   */
  /**
   * 订单的概览：多少单、多少钱、取消了多少、按天怎么走。
   *
   * ★ 金额**按币种分开** ——
   *   几家店的货币不同，把它们加在一起得到的那个数
   *   什么都不是。
   * ★ 已付款与已取消分开算 ——
   *   取消率是其中一个除以总数，
   *   而金额呢？取消掉的那些不该算进营业额。
   * ★ 「有多少笔有金额」也报出来 ——
   *   平台只在明确要求时才给金额，
   *   而以前没有要求，于是每一笔的金额都是空的。
   *   读者看见「金额 0」时，
   *   得知道这是「没有金额」而不是「没有订单」。
   */
  async getOrderSummary({ shopIds, startDate, endDate, timezone }) {
    const shops = (Array.isArray(shopIds) ? shopIds : [shopIds]).filter(Boolean).map(Number);
    if (!shops.length) throw new Error('至少要有一个店铺');
    const result = await this.pool.query(
      `SELECT
         to_char((to_timestamp(o.create_time) AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS event_date,
         o.order_status,
         o.currency,
         COUNT(*)::int AS orders,
         COUNT(*) FILTER (WHERE o.total_amount IS NOT NULL)::int AS with_amount,
         COALESCE(SUM(o.total_amount), 0) AS amount,
         -- ★ 关联退货退款的订单（一笔订单可能有多条退货记录，先去重再 LEFT JOIN，
         --   避免一笔订单因为多条退货被重复计数）。
         COUNT(*) FILTER (WHERE r.order_sn IS NOT NULL)::int AS return_orders,
         COUNT(*) FILTER (WHERE r.order_sn IS NOT NULL AND o.total_amount IS NOT NULL)::int AS return_with_amount,
         COALESCE(SUM(o.total_amount) FILTER (WHERE r.order_sn IS NOT NULL), 0) AS return_amount
       FROM shopee_orders o
       LEFT JOIN (
         SELECT DISTINCT shop_id, order_sn FROM shopee_returns
       ) r ON r.shop_id = o.shop_id AND r.order_sn = o.order_sn
       WHERE o.shop_id = ANY($1::bigint[])
         AND (to_timestamp(o.create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3
       GROUP BY 1, 2, 3
       ORDER BY 1`,
      [shops, startDate, endDate, timezone || 'UTC'],
    );
    return result.rows;
  }

  /**
   * 订单明细。
   *
   * ★ 一行一笔订单，带它自己的货币 ——
   *   不同店的货币不同，
   *   所以「金额」那一列不能在没有货币的情况下相加。
   */
  async listOrders({
    shopIds, startDate, endDate, timezone,
    status = null, returnsOnly = false, limit = 50, offset = 0,
  }) {
    const shops = (Array.isArray(shopIds) ? shopIds : [shopIds]).filter(Boolean).map(Number);
    if (!shops.length) throw new Error('至少要有一个店铺');
    const params = [shops, startDate, endDate, timezone || 'UTC'];
    let statusClause = '';
    if (status) {
      params.push(status);
      statusClause = ` AND order_status = $${params.length}`;
    }
    // 只看有退货退款记录的订单（订单明细的「只看退货退款」开关）。
    const returnsClause = returnsOnly
      ? `
          AND EXISTS (SELECT 1 FROM shopee_returns r
                WHERE r.shop_id=o.shop_id AND r.order_sn=o.order_sn)`
      : '';
    params.push(limit, offset);
    const limitPos = params.length - 1;
    const offsetPos = params.length;

    const rows = await this.pool.query(
      `SELECT o.shop_id, o.order_sn, o.order_status, o.currency, o.total_amount,
              to_timestamp(o.create_time) AT TIME ZONE $4 AS created_at,
              to_timestamp(o.update_time) AT TIME ZONE $4 AS updated_at,
              (SELECT COUNT(*)::int FROM shopee_order_items i
                WHERE i.shop_id=o.shop_id AND i.order_sn=o.order_sn) AS item_count,
              (SELECT COUNT(*)::int FROM shopee_order_items i
                WHERE i.shop_id=o.shop_id AND i.order_sn=o.order_sn
                  AND i.model_sku <> '' AND i.model_sku IS NOT NULL) AS skus,
              (SELECT COUNT(*)::int FROM shopee_returns r
                WHERE r.shop_id=o.shop_id AND r.order_sn=o.order_sn) AS return_count
         FROM shopee_orders o
        WHERE o.shop_id = ANY($1::bigint[])
          AND (to_timestamp(o.create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3
          ${statusClause}${returnsClause}
        ORDER BY o.create_time DESC
        LIMIT $${limitPos} OFFSET $${offsetPos}`,
      params,
    );
    const total = await this.pool.query(
      `SELECT COUNT(*)::int AS n
         FROM shopee_orders o
        WHERE o.shop_id = ANY($1::bigint[])
          AND (to_timestamp(o.create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3
          ${statusClause}${returnsClause}`,
      params.slice(0, status ? params.length - 2 : params.length - 2),
    );
    return { rows: rows.rows, total: Number((total.rows[0] || {}).n) || 0 };
  }

  /**
   * 订单管理卡片 —— 每单带 raw_json.item_list（商品图 / 规格 / SKU / 数量 / 单价），
   * 以及出货时限、买家留言、退货 / 取消数量。
   *
   * ★ 只取当前这一页的 item_list，不整表展开；
   *   q 搜索走订单号 + 商品名 / SKU（jsonb 数组内匹配），只在已同步订单里找。
   * ★ 时间按店铺时区格式化成 'YYYY-MM-DD"T"HH24:MI' 字符串返回 ——
   *   前端直接显示，不再猜时区。
   */
  async listOrderCards({
    shopIds, startDate, endDate, timezone,
    status = null, q = null, returnFilter = 'all', limit = 20, offset = 0,
  }) {
    const shops = (Array.isArray(shopIds) ? shopIds : [shopIds]).filter(Boolean).map(Number);
    if (!shops.length) throw new Error('至少要有一个店铺');
    const tz = timezone || 'UTC';
    const base = [shops, startDate, endDate, tz];
    const returnExists = `EXISTS (SELECT 1 FROM shopee_returns r
      WHERE r.shop_id = o.shop_id AND r.order_sn = o.order_sn)`;

    const buildExtra = (params, { withStatus, withQuery, withReturnFilter }) => {
      let clause = '';
      if (withStatus && status) {
        params.push(status);
        clause += ` AND o.order_status = $${params.length}`;
      }
      if (withQuery && q) {
        params.push(`%${String(q).replace(/[\\%_]/g, '\\$&')}%`);
        const pos = params.length;
        clause += ` AND (o.order_sn ILIKE $${pos}`
          + ' OR EXISTS (SELECT 1 FROM jsonb_array_elements('
          + "COALESCE(o.raw_json->'item_list', '[]'::jsonb)) it"
          + ` WHERE it->>'item_name' ILIKE $${pos}`
          + ` OR it->>'model_sku' ILIKE $${pos}`
          + ` OR it->>'item_sku' ILIKE $${pos}))`;
      }
      if (withReturnFilter && returnFilter === 'with_returns') clause += ` AND ${returnExists}`;
      if (withReturnFilter && returnFilter === 'without_returns') clause += ` AND NOT ${returnExists}`;
      return clause;
    };

    const filterParams = [...base];
    const filterClause = buildExtra(filterParams, { withStatus: true, withQuery: true, withReturnFilter: true });
    const pageParams = [...filterParams, limit, offset];
    const columns = `SELECT o.shop_id, o.order_sn, o.order_status, o.currency, o.total_amount,
              to_char(to_timestamp(o.create_time) AT TIME ZONE $4, 'YYYY-MM-DD"T"HH24:MI') AS created_at,
              to_char(to_timestamp(o.update_time) AT TIME ZONE $4, 'YYYY-MM-DD"T"HH24:MI') AS updated_at,
              to_char(to_timestamp(NULLIF(NULLIF(o.raw_json->>'ship_by_date', '')::bigint, 0))
                AT TIME ZONE $4, 'YYYY-MM-DD"T"HH24:MI') AS ship_by_at,
              to_char(to_timestamp(NULLIF(NULLIF(o.raw_json->>'return_request_due_date', '')::bigint, 0))
                AT TIME ZONE $4, 'YYYY-MM-DD"T"HH24:MI') AS return_due_at,
              o.raw_json->>'days_to_ship' AS days_to_ship,
              o.raw_json->>'message_to_seller' AS message_to_seller,
              o.raw_json->>'cod' AS cod,
              o.raw_json->'item_list' AS item_list`;
    const where = `FROM shopee_orders o
        WHERE o.shop_id = ANY($1::bigint[])
          AND (to_timestamp(o.create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3
          ${filterClause}`;

    // 一次分组统计同时得到各状态数量与售后数量，避免重复扫描订单表。
    // 状态计数不受当前状态筛选影响；售后计数不受当前售后筛选影响。
    const countParams = [...base];
    const countClause = buildExtra(countParams, { withStatus: false, withQuery: true, withReturnFilter: false });
    const countWhere = `FROM shopee_orders o
        WHERE o.shop_id = ANY($1::bigint[])
          AND (to_timestamp(o.create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3
          ${countClause}`;
    countParams.push(status || null, returnFilter || 'all');
    const statusParam = countParams.length - 1;
    const returnParam = countParams.length;
    const [rows, counts] = await Promise.all([
      this.pool.query(
        `${columns} ${where} ORDER BY o.create_time DESC
          LIMIT $${filterParams.length + 1} OFFSET $${filterParams.length + 2}`,
        pageParams,
      ),
      this.pool.query(
        `WITH scoped AS MATERIALIZED (
           SELECT o.order_status, ${returnExists} AS has_return ${countWhere}
         ), filtered AS (
           SELECT * FROM scoped
            WHERE ($${statusParam}::text IS NULL OR order_status = $${statusParam})
              AND ($${returnParam}::text <> 'with_returns' OR has_return)
              AND ($${returnParam}::text <> 'without_returns' OR NOT has_return)
         ), status_counts AS (
           SELECT order_status AS status, COUNT(*)::int AS n FROM filtered GROUP BY order_status
         )
         SELECT COALESCE(json_agg(row_to_json(s) ORDER BY s.n DESC), '[]'::json) AS statuses,
                (SELECT COUNT(*)::int FROM filtered) AS total,
                (SELECT COUNT(*)::int FROM scoped) AS all_count,
                (SELECT COUNT(*)::int FROM scoped WHERE has_return) AS with_returns,
                (SELECT COUNT(*)::int FROM scoped WHERE NOT has_return) AS without_returns
           FROM status_counts s`,
        countParams,
      ),
    ]);
    const summary = counts.rows[0] || {};
    const statusCounts = (Array.isArray(summary.statuses) ? summary.statuses : [])
      .map(row => ({ status: row.status, count: Number(row.n) || 0 }));
    return {
      rows: rows.rows,
      total: Number(summary.total) || 0,
      statusCounts,
      returnCounts: {
        all: Number(summary.all_count) || 0,
        withReturns: Number(summary.with_returns) || 0,
        withoutReturns: Number(summary.without_returns) || 0,
      },
    };
  }

  async getShopFunnelDaily({ shopIds, startDate, endDate, timezone, orderStatus = 'PAID', rates = null }) {
    const shops = (Array.isArray(shopIds) ? shopIds : [shopIds]).filter(Boolean).map(Number);
    if (!shops.length) throw new Error('至少要有一个店铺');
    const oneShop = shops.length === 1;
    const rateValues = shops.map(shopId => oneShop ? 1 : (rates?.[shopId] ?? null));
    const result = await this.pool.query(
      `WITH dates AS (
         SELECT generate_series($2::date,$3::date,interval '1 day')::date AS event_date
       ),
       shop_rates AS (
         SELECT * FROM unnest($1::bigint[], $7::numeric[]) AS fx(shop_id, rate_per_cny)
       ),
       bi AS (
         SELECT event_date,
                SUM(sales / NULLIF(fx.rate_per_cny,0)) AS sales, SUM(orders) AS orders,
                SUM(product_clicks) AS product_clicks,
                SUM(product_views) AS product_views,
                SUM(unique_visitors) AS unique_visitors,
                -- A rate is not added: the conversion of several shops
                -- together is their orders over their visitors, and the
                -- funnel works that out from the totals.
                CASE WHEN $6::int = 1 THEN MAX(order_conversion_rate) ELSE NULL END
                  AS order_conversion_rate,
                -- ★ 品牌主体经营接口还给了销量、商品转化率与 5 项券指标 ——
                --   库里一直有，漏斗主表以前没读出来。
                SUM(units_sold) AS units_sold,
                CASE WHEN $6::int = 1 THEN MAX(item_conversion_rate) ELSE NULL END
                  AS item_conversion_rate,
                SUM(voucher_sales / NULLIF(fx.rate_per_cny,0)) AS voucher_sales,
                SUM(voucher_buyers) AS voucher_buyers,
                CASE WHEN $6::int = 1 THEN MAX(voucher_usage_rate) ELSE NULL END
                  AS voucher_usage_rate,
                CASE WHEN $6::int = 1 THEN MAX(voucher_cir) ELSE NULL END
                  AS voucher_cir,
                SUM(voucher_cost / NULLIF(fx.rate_per_cny,0)) AS voucher_cost,
                -- ★ 这一天的数是从哪儿来的 ——
                --   访客、点击、转化率与销售额平台取不到，
                --   只能从卖家中心导出的报表里带进来。
                --   ★ 页面要告诉读者这个 ——
                --   导入的只到导入那天为止，同步的每天都有。
                --   多店时有的店导入、有的店同步，
                --   所以两样都要：来源是什么、有几个来源。
                COALESCE(
                  (array_agg(DISTINCT data_source)
                     FILTER (WHERE data_source <> 'UNKNOWN'))[1],
                  'UNKNOWN') AS bi_data_source,
                count(DISTINCT data_source)
                  FILTER (WHERE data_source <> 'UNKNOWN')::int AS bi_source_count,
                -- 这一天到底有没有记录 —— 用来把「没数」和「没接入」分开。
                COUNT(*)::int AS bi_row_count
         FROM shopee_shop_bi_daily b
         JOIN shop_rates fx ON fx.shop_id=b.shop_id
         WHERE b.shop_id = ANY($1::bigint[]) AND b.event_date BETWEEN $2 AND $3
           AND b.order_status=$5
         GROUP BY b.event_date
       ),
       ads AS (
         SELECT event_date,
                COALESCE(SUM(expense / NULLIF(fx.rate_per_cny,0)),0) AS expense,
                COALESCE(SUM(impressions),0) AS ad_impressions,
                COALESCE(SUM(clicks),0) AS ad_clicks,
                COALESCE(SUM(broad_gmv / NULLIF(fx.rate_per_cny,0)),0) AS ad_gmv,
                COALESCE(SUM(broad_orders),0) AS ad_orders,
                COALESCE(SUM(direct_gmv / NULLIF(fx.rate_per_cny,0)),0) AS ad_direct_gmv,
                COALESCE(SUM(direct_orders),0) AS ad_direct_orders
         FROM shopee_ad_campaign_daily ads_src
         JOIN shop_rates fx ON fx.shop_id=ads_src.shop_id
         WHERE ads_src.shop_id = ANY($1::bigint[]) AND ads_src.event_date BETWEEN $2 AND $3
         GROUP BY ads_src.event_date
       ),
       affiliate AS (
         SELECT event_date,
                -- ★ 那天**有没有**联盟营销的行（有没有 ≠ 是不是 0）
                COUNT(*)::int AS affiliate_rows_on_day,
                COALESCE(SUM(afd.gmv / NULLIF(fx.rate_per_cny,0)),0) AS affiliate_gmv,
                COALESCE(SUM(afd.orders),0) AS affiliate_orders,
                COALESCE(SUM(afd.units),0) AS affiliate_units,
                COALESCE(SUM(afd.content_views),0) AS affiliate_content_views,
                -- ★ 这三项**不**加 COALESCE ——
                --   SUM 遇到全是 NULL 的一组，返回的就是 NULL，
                --   那正是我们要的：「这一项平台（或那份报表）没给」。
                --   ★ 加了 COALESCE 就变成 0，
                --   而 0 会被读成「那天没有样品 / 没有人看 / 没有佣金」——
                --   真相是「这一项根本没有」。
                SUM(afd.content_viewers) AS affiliate_content_viewers,
                COALESCE(SUM(afd.product_clicks),0) AS affiliate_product_clicks,
                SUM(afd.commission / NULLIF(fx.rate_per_cny,0)) AS affiliate_commission,
                SUM(afd.free_samples) AS affiliate_free_samples
         FROM shopee_affiliate_daily afd
         JOIN shop_rates fx ON fx.shop_id=afd.shop_id
         WHERE afd.shop_id = ANY($1::bigint[]) AND afd.event_date BETWEEN $2 AND $3
         GROUP BY afd.event_date
       ),
       orders_agg AS (
         SELECT (to_timestamp(create_time) AT TIME ZONE $4)::date AS event_date,
                COUNT(*) FILTER (WHERE order_status <> 'CANCELLED')::int AS paid_orders,
                COUNT(*) FILTER (WHERE order_status = 'CANCELLED')::int AS cancelled_orders,
                COALESCE(SUM(total_amount / NULLIF(fx.rate_per_cny,0)) FILTER (WHERE order_status <> 'CANCELLED'),0) AS order_gmv,
                COALESCE(SUM(total_amount / NULLIF(fx.rate_per_cny,0)) FILTER (WHERE order_status = 'CANCELLED'),0) AS cancelled_sales
         FROM shopee_orders orders_src
         JOIN shop_rates fx ON fx.shop_id=orders_src.shop_id
         WHERE orders_src.shop_id = ANY($1::bigint[])
           AND (to_timestamp(orders_src.create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3
         GROUP BY 1
       ),
       live AS (
         SELECT event_date,
                COALESCE(SUM(live_sessions),0) AS live_sessions,
                COALESCE(SUM(live_hours),0) AS live_hours,
                COALESCE(SUM(live_views),0) AS live_views,
                COALESCE(SUM(live_viewers),0) AS live_viewers,
                COALESCE(SUM(confirmed_orders),0) AS live_confirmed_orders,
                COALESCE(SUM(confirmed_sales / NULLIF(fx.rate_per_cny,0)),0) AS live_confirmed_sales,
                COUNT(*)::int AS live_row_count
         FROM shopee_shop_livestream_daily live_src
         JOIN shop_rates fx ON fx.shop_id=live_src.shop_id
         WHERE live_src.shop_id = ANY($1::bigint[]) AND live_src.event_date BETWEEN $2 AND $3
         GROUP BY live_src.event_date
       ),
       returns_agg AS (
         SELECT (to_timestamp(create_time) AT TIME ZONE $4)::date AS event_date,
                COUNT(*)::int AS refund_orders,
                COALESCE(SUM(refund_amount / NULLIF(fx.rate_per_cny,0)),0) AS refund_amount
         FROM shopee_returns returns_src
         JOIN shop_rates fx ON fx.shop_id=returns_src.shop_id
         WHERE returns_src.shop_id = ANY($1::bigint[])
           AND (to_timestamp(returns_src.create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3
         GROUP BY 1
       ),
       health AS (
         SELECT event_date,
                -- The score is one number for a shop, so several shops are
                -- averaged. The rates below are each a shop's own rate,
                -- and there is no sound way to add them up, so with more
                -- than one shop they are left out rather than guessed at.
                CASE WHEN $6::int = 1 THEN MAX(shop_rating)
                     ELSE AVG(shop_rating) END AS shop_rating,
                CASE WHEN $6::int = 1 THEN MAX(return_refund_rate) ELSE NULL END
                  AS return_refund_rate,
                CASE WHEN $6::int = 1 THEN MAX(cancellation_rate) ELSE NULL END
                  AS cancellation_rate,
                CASE WHEN $6::int = 1 THEN MAX(late_shipment_rate) ELSE NULL END
                  AS late_shipment_rate,
                CASE WHEN $6::int = 1 THEN MAX(csat_rate) ELSE NULL END AS csat_rate,
                CASE WHEN $6::int = 1 THEN MAX(response_rate) ELSE NULL END AS response_rate,
                CASE WHEN $6::int = 1 THEN MAX(preparation_time) ELSE NULL END
                  AS preparation_time,
                COUNT(*)::int AS health_row_count
         FROM shopee_shop_health_daily
         WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2 AND $3
         GROUP BY event_date
       )
       SELECT d.event_date,
              bi.sales, bi.orders, bi.product_clicks, bi.product_views,
              bi.unique_visitors, bi.order_conversion_rate,
              bi.bi_data_source, bi.bi_source_count,
              COALESCE(bi.bi_row_count,0) AS bi_rows_on_day,
              COALESCE(a.expense,0) AS ads_expense,
              COALESCE(a.ad_impressions,0) AS ad_impressions,
              COALESCE(a.ad_clicks,0) AS ad_clicks,
              COALESCE(a.ad_gmv,0) AS ad_gmv,
              COALESCE(a.ad_orders,0) AS ad_orders,
              COALESCE(a.ad_direct_gmv,0) AS ad_direct_gmv,
              COALESCE(a.ad_direct_orders,0) AS ad_direct_orders,
              -- ★ 联盟营销这一组**不加 COALESCE** ——
              --   那一天没有这一组的数，就该显示「—」，
              --   而不是 0 ——
              --   0 会被读成「那天联盟没带来任何东西」，
              --   而真相是「那天没有这一组的记录」。
              --   ★ 平台没给的那两项（样品数、内容观看人数）也保持 NULL：
              --     SUM 遇到全是 NULL 的一组，返回的就是 NULL。
              -- ★ 那天**有没有**联盟营销的行 ——
              --   「有这一组但某项平台没给」与「这一天完全没有这一组」是两回事，
              --   前者显示「—」并写明原因，后者才叫没同步。
              COALESCE(af.affiliate_rows_on_day,0) AS affiliate_rows_on_day,
              af.affiliate_gmv AS affiliate_gmv,
              af.affiliate_orders AS affiliate_orders,
              af.affiliate_units AS affiliate_units,
              af.affiliate_content_views AS affiliate_content_views,
              af.affiliate_content_viewers AS affiliate_content_viewers,
              af.affiliate_product_clicks AS affiliate_product_clicks,
              af.affiliate_commission AS affiliate_commission,
              af.affiliate_free_samples AS affiliate_free_samples,
              bi.units_sold AS units_sold,
              bi.item_conversion_rate AS item_conversion_rate,
              bi.voucher_sales AS voucher_sales,
              bi.voucher_buyers AS voucher_buyers,
              bi.voucher_usage_rate AS voucher_usage_rate,
              bi.voucher_cir AS voucher_cir,
              bi.voucher_cost AS voucher_cost,
              COALESCE(o.paid_orders,0) AS paid_orders,
              COALESCE(o.cancelled_orders,0) AS cancelled_orders,
              COALESCE(o.order_gmv,0) AS order_gmv,
              COALESCE(o.cancelled_sales,0) AS cancelled_sales,
              COALESCE(r.refund_orders,0) AS refund_orders,
              COALESCE(r.refund_amount,0) AS refund_amount,
              COALESCE(l.live_sessions,0) AS live_sessions,
              COALESCE(l.live_hours,0) AS live_hours,
              COALESCE(l.live_views,0) AS live_views,
              COALESCE(l.live_viewers,0) AS live_viewers,
              COALESCE(l.live_confirmed_orders,0) AS live_confirmed_orders,
              COALESCE(l.live_confirmed_sales,0) AS live_confirmed_sales,
              COALESCE(l.live_row_count,0) AS live_rows_on_day,
              (SELECT COUNT(*) FROM shopee_shop_bi_daily
                WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2 AND $3
                  AND order_status=$5) AS shop_report_rows,
              (SELECT COUNT(*) FROM shopee_returns
                WHERE shop_id = ANY($1::bigint[])
                  AND (to_timestamp(create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3) AS return_rows,
              (SELECT COUNT(total_amount) FROM shopee_orders
                WHERE shop_id = ANY($1::bigint[])
                  AND (to_timestamp(create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3) AS order_amount_rows,
              (SELECT COUNT(*) FROM shopee_shop_livestream_daily
                WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2 AND $3) AS livestream_rows,
              h.shop_rating, h.return_refund_rate, h.cancellation_rate,
              h.late_shipment_rate, h.csat_rate, h.response_rate, h.preparation_time,
              COALESCE(h.health_row_count,0) AS health_rows_on_day,
              -- 这家店第一次抓到健康读数的日子：在那之前的空白不是缺口。
              (SELECT MIN(event_date)::text FROM shopee_shop_health_daily
                WHERE shop_id = ANY($1::bigint[])) AS first_health_date,
              (SELECT COUNT(*) FROM shopee_shop_health_daily
                WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2 AND $3) AS shop_health_rows,
              (SELECT COUNT(*) FROM shopee_affiliate_daily
                WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2 AND $3) AS affiliate_rows,
              -- ★ 联盟营销这一组现在有两个来源：
              --   AMS 应用接口同步来的，和卖家中心导出后导入的。
              --   同一张表里都有，所以按行分清。
              (SELECT count(*) FILTER (WHERE raw_json->>'data_source'='SELLER_CENTRE_EXPORT')::int
                 FROM shopee_affiliate_daily
                WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2 AND $3) AS affiliate_export_rows,
              (SELECT count(*) FILTER (WHERE raw_json->>'data_source'='PLATFORM_API')::int
                 FROM shopee_affiliate_daily
                WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2 AND $3) AS affiliate_api_rows,
              -- ★ 平台把 AMS 结算到哪一天了 ——
              --   AMS 的数比日历晚约两天才落库，晚于这一天的格子
              --   是「平台还没算」，不是「漏抓」。
              (SELECT MAX(event_date)::text FROM shopee_affiliate_daily
                WHERE shop_id = ANY($1::bigint[])) AS affiliate_latest_date
       FROM dates d
       LEFT JOIN bi ON bi.event_date=d.event_date
       LEFT JOIN ads a ON a.event_date=d.event_date
       LEFT JOIN affiliate af ON af.event_date=d.event_date
       LEFT JOIN orders_agg o ON o.event_date=d.event_date
       LEFT JOIN returns_agg r ON r.event_date=d.event_date
       LEFT JOIN health h ON h.event_date=d.event_date
       LEFT JOIN live l ON l.event_date=d.event_date
       ORDER BY d.event_date`,
      [shops, startDate, endDate, timezone || 'UTC', orderStatus, oneShop ? 1 : 0, rateValues],
    );

    // Whether a source has anything in it at all, as opposed to having
    // nothing on a particular day. A source that has never been filled in
    // must not be reported as a day of zero.
    const first = result.rows[0] || {};
    // ★ 退货「0 条」和「没同步」要分开说：
    //   只有目标店铺的 ERP 退货回填游标都覆盖了 endDate，
    //   才能把全空的 Refund Order / Refund GMV 判定为真实零退货。
    const returnsBackfill = await this.pool.query(
      `SELECT MIN((cursor_json->>'completedThrough')::date) AS through,
              COUNT(DISTINCT shop_id)::int AS covered_shops
         FROM shopee_sync_state
        WHERE app_role='ERP' AND endpoint_key='BACKFILL_RETURNS'
          AND shop_id = ANY($1::bigint[])
          AND cursor_json->>'completedThrough' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
      [shops],
    );
    const backfillRow = returnsBackfill.rows[0] || {};
    const returnsBackfillThrough = backfillRow.through
      ? String(backfillRow.through).slice(0, 10) : null;
    const sources = {
      shopReport: Number(first.shop_report_rows || 0) > 0,
      returns: Number(first.return_rows || 0) > 0,
      returnsBackfilled: Boolean(
        returnsBackfillThrough
        && returnsBackfillThrough >= endDate
        && Number(backfillRow.covered_shops || 0) >= shops.length,
      ),
      orderAmounts: Number(first.order_amount_rows || 0) > 0,
      livestream: Number(first.livestream_rows || 0) > 0,
      shopHealth: Number(first.shop_health_rows || 0) > 0,
      affiliate: Number(first.affiliate_rows || 0) > 0,
      // ★ 联盟营销这一组现在有两个来源 ——
      //   同步来的（AMS 应用）与导进来的（卖家中心报表）。
      //   页面要按行标出来，不能笼统地说一个。
      affiliateExported: Number(first.affiliate_export_rows || 0) > 0,
      affiliateApi: Number(first.affiliate_api_rows || 0) > 0,
    };

    const days = result.rows.map(row => ({
      eventDate: String(row.event_date).slice(0, 10),
      sales: row.sales === null ? null : Number(row.sales),
      orders: row.orders === null ? null : Number(row.orders),
      productClicks: row.product_clicks === null ? null : Number(row.product_clicks),
      productViews: row.product_views === null ? null : Number(row.product_views),
      uniqueVisitors: row.unique_visitors === null ? null : Number(row.unique_visitors),
      orderConversionRate: row.order_conversion_rate === null ? null : Number(row.order_conversion_rate),
      unitsSold: row.units_sold === null ? null : Number(row.units_sold),
      itemConversionRate: row.item_conversion_rate === null ? null : Number(row.item_conversion_rate),
      voucherSales: row.voucher_sales === null ? null : Number(row.voucher_sales),
      voucherBuyers: row.voucher_buyers === null ? null : Number(row.voucher_buyers),
      voucherUsageRate: row.voucher_usage_rate === null ? null : Number(row.voucher_usage_rate),
      voucherCir: row.voucher_cir === null ? null : Number(row.voucher_cir),
      voucherCost: row.voucher_cost === null ? null : Number(row.voucher_cost),
      // ★ 这一天的数是从哪儿来的 ——
      //   'SELLER_CENTRE_EXPORT' 是从卖家中心导出的报表带进来的，
      //   'PLATFORM_API' 是平台同步来的（访客这一组从来没有过）。
      dataSource: row.bi_data_source || 'UNKNOWN',
      dataSourceCount: Number(row.bi_source_count || 0),
      visitorPresent: Number(row.bi_rows_on_day || 0) > 0,
      livePresent: Number(row.live_rows_on_day || 0) > 0,
      healthPresent: Number(row.health_rows_on_day || 0) > 0,
      affiliatePresent: Number(row.affiliate_rows_on_day || 0) > 0,
      adsExpense: Number(row.ads_expense || 0),
      // The names here are the ones the common table expressions gave
      // their columns: a name given inside them is the name that comes
      // out, with or without a table in front of it.
      adsImpressions: Number(row.ad_impressions || 0),
      adsClicks: Number(row.ad_clicks || 0),
      adsGmv: Number(row.ad_gmv || 0),
      adsOrders: Number(row.ad_orders || 0),
      adsDirectGmv: Number(row.ad_direct_gmv || 0),
      adsDirectOrders: Number(row.ad_direct_orders || 0),
      // ★ 联盟营销这一组：**那天没有记录**与**那天真的是 0**是两件事。
      //   || 0 会把前者变成后者 ——
      //   而「那天没有记录」的意思是「平台还没算到那一天」。
      //   → 所以这里保留 null，让页面显示「—」。
      affiliateGmv: row.affiliate_gmv === null ? null : Number(row.affiliate_gmv),
      affiliateOrders: row.affiliate_orders === null ? null : Number(row.affiliate_orders),
      affiliateUnits: row.affiliate_units === null ? null : Number(row.affiliate_units),
      affiliateContentViews: row.affiliate_content_views === null
        ? null
        : Number(row.affiliate_content_views),
      // ★ 平台没给「内容观看人数」——它给的是播放量。
      //   0 会被读成「那天没有人看」，
      //   而真相是「这一项平台根本没有」。
      affiliateContentViewers: row.affiliate_content_viewers === null
        ? null
        : Number(row.affiliate_content_viewers),
      affiliateProductClicks: row.affiliate_product_clicks === null
        ? null
        : Number(row.affiliate_product_clicks),
      affiliateCommission: row.affiliate_commission === null ? null : Number(row.affiliate_commission),
      affiliateFreeSamples: row.affiliate_free_samples === null ? null : Number(row.affiliate_free_samples),
      paidOrders: Number(row.paid_orders || 0),
      cancelledOrders: Number(row.cancelled_orders || 0),
      orderGmv: Number(row.order_gmv || 0),
      cancelledSales: Number(row.cancelled_sales || 0),
      refundOrders: Number(row.refund_orders || 0),
      refundAmount: Number(row.refund_amount || 0),
      liveSessions: Number(row.live_sessions || 0),
      liveHours: Number(row.live_hours || 0),
      liveViews: Number(row.live_views || 0),
      liveViewers: Number(row.live_viewers || 0),
      liveConfirmedOrders: Number(row.live_confirmed_orders || 0),
      liveConfirmedSales: Number(row.live_confirmed_sales || 0),
      shopRating: row.shop_rating === null ? null : Number(row.shop_rating),
      returnRefundRate: row.return_refund_rate === null ? null : Number(row.return_refund_rate),
      cancellationRate: row.cancellation_rate === null ? null : Number(row.cancellation_rate),
      lateShipmentRate: row.late_shipment_rate === null ? null : Number(row.late_shipment_rate),
      csatRate: row.csat_rate === null ? null : Number(row.csat_rate),
      responseRate: row.response_rate === null ? null : Number(row.response_rate),
      preparationTime: row.preparation_time === null ? null : Number(row.preparation_time),
    }));

    return {
      days,
      sources,
      firstHealthDate: first.first_health_date
        ? String(first.first_health_date).slice(0, 10) : null,
      // ★ 平台把 AMS 结算到哪一天 ——
      //   晚于这一天的格子是「平台还没算」，不是「漏抓」。
      affiliateLatestDate: first.affiliate_latest_date
        ? String(first.affiliate_latest_date).slice(0, 10) : null,
    };
  }

  async getShopDailyTrend({ shopId, startDate, endDate }) {
    const result = await this.pool.query(
      `WITH dates AS (
         SELECT generate_series($2::date,$3::date,interval '1 day')::date AS event_date
       ),
       ads AS (
         SELECT event_date,
                COALESCE(SUM(impressions),0) AS impressions,
                COALESCE(SUM(clicks),0) AS clicks,
                COALESCE(SUM(expense),0) AS expense,
                COALESCE(SUM(broad_gmv),0) AS broad_gmv,
                COALESCE(SUM(broad_orders),0) AS broad_orders,
                CASE WHEN BOOL_AND(direct_gmv IS NOT NULL) THEN SUM(direct_gmv) ELSE NULL END AS direct_gmv,
                COALESCE(BOOL_AND(direct_gmv IS NOT NULL),false) AS direct_metric_complete,
                COALESCE(SUM(direct_orders),0) AS direct_orders
         FROM shopee_ad_campaign_daily
         WHERE shop_id=$1 AND event_date BETWEEN $2 AND $3
         GROUP BY event_date
       )
       SELECT
         d.event_date,
         bi.sales,bi.orders,bi.units_sold,bi.product_clicks,bi.product_views,bi.unique_visitors,
         bi.item_conversion_rate,bi.order_conversion_rate,bi.voucher_sales,bi.voucher_cost,
         COALESCE(a.impressions,0) AS ad_impressions,
         COALESCE(a.clicks,0) AS ad_clicks,
         COALESCE(a.expense,0) AS ad_expense,
         COALESCE(a.broad_gmv,0) AS broad_gmv,
         COALESCE(a.broad_orders,0) AS broad_orders,
         a.direct_gmv AS direct_gmv,
         COALESCE(a.direct_metric_complete,false) AS direct_metric_complete,
         COALESCE(a.direct_orders,0) AS direct_orders
       FROM dates d
       LEFT JOIN shopee_shop_bi_daily bi
         ON bi.shop_id=$1 AND bi.event_date=d.event_date
       LEFT JOIN ads a ON a.event_date=d.event_date
       ORDER BY d.event_date`,
      [shopId, startDate, endDate],
    );

    return result.rows.map(row => {
      const sales = row.sales === null ? null : Number(row.sales);
      const orders = row.orders === null ? null : Number(row.orders);
      const productClicks = row.product_clicks === null ? null : Number(row.product_clicks);
      const adExpense = Number(row.ad_expense || 0);
      const broadGmv = Number(row.broad_gmv || 0);
      const directGmv = nullableNumber(row.direct_gmv);
      const isDirectMetricComplete = directMetricComplete(row.direct_metric_complete);
      return {
        eventDate: String(row.event_date).slice(0, 10),
        sales,
        orders,
        unitsSold: row.units_sold === null ? null : Number(row.units_sold),
        productClicks,
        productViews: row.product_views === null ? null : Number(row.product_views),
        uniqueVisitors: row.unique_visitors === null ? null : Number(row.unique_visitors),
        itemConversionRate: row.item_conversion_rate === null ? null : Number(row.item_conversion_rate),
        orderConversionRate: row.order_conversion_rate === null ? null : Number(row.order_conversion_rate),
        voucherSales: row.voucher_sales === null ? null : Number(row.voucher_sales),
        voucherCost: row.voucher_cost === null ? null : Number(row.voucher_cost),
        adImpressions: Number(row.ad_impressions || 0),
        adClicks: Number(row.ad_clicks || 0),
        adExpense,
        broadGmv,
        broadOrders: Number(row.broad_orders || 0),
        directGmv,
        directMetricComplete: isDirectMetricComplete,
        dataQualityFlags: isDirectMetricComplete ? [] : ['SOURCE_DIRECT_GMV_MISSING'],
        directOrders: Number(row.direct_orders || 0),
        broadRoas: adExpense > 0 ? broadGmv / adExpense : 0,
        directRoas: directGmv !== null && adExpense > 0 ? directGmv / adExpense : null,
        adSpendRatioToSales: sales && sales > 0 ? adExpense / sales : null,
        estimatedNaturalSales: sales === null ? null : sales - broadGmv,
        adAttributionExceedsBiSales: sales !== null && broadGmv > sales,
        clickToOrder: productClicks && productClicks > 0 && orders !== null ? orders / productClicks : null,
        aov: orders && orders > 0 && sales !== null ? sales / orders : null,
      };
    });
  }

  /**
   * 这家店已经导进来的 Product Card 周期有哪些。
   *
   * ★ 商品层数据要求 start_date / end_date 与所选周期**完全相等**才算命中，
   *   差一天就整份用不上。库里明明有数据、页面却说「没有精确 Product Card」，
   *   看起来就像信息丢了。把这些已存在的区间摆出来，读者能自己核对差在哪。
   */
  async getShopProductCardPeriods({ shopId, limit = 12 }) {
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 12));
    const result = await this.pool.query(
      `SELECT start_date, end_date, COUNT(*)::int AS rows
       FROM shopee_product_card_period
       WHERE shop_id=$1
       GROUP BY start_date, end_date
       ORDER BY start_date DESC, end_date DESC
       LIMIT $2`,
      [shopId, safeLimit],
    );
    return result.rows.map(row => ({
      startDate: String(row.start_date).slice(0, 10),
      endDate: String(row.end_date).slice(0, 10),
      rows: Number(row.rows || 0),
    }));
  }

  async getShopSkuOverview({ shopId, startDate, endDate, limit = 100 }) {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    const result = await this.pool.query(
      `WITH ads AS (
         SELECT item_id,
                COALESCE(SUM(impressions),0) AS ad_impressions,
                COALESCE(SUM(clicks),0) AS ad_clicks,
                COALESCE(SUM(expense),0) AS ad_expense,
                COALESCE(SUM(broad_gmv),0) AS broad_gmv,
                COALESCE(SUM(broad_orders),0) AS broad_orders,
                CASE WHEN BOOL_AND(direct_gmv IS NOT NULL) THEN SUM(direct_gmv) ELSE NULL END AS direct_gmv,
                COALESCE(BOOL_AND(direct_gmv IS NOT NULL),false) AS direct_metric_complete,
                CASE WHEN MIN(direct_roas) IS NOT DISTINCT FROM MAX(direct_roas) THEN MIN(direct_roas) ELSE NULL END AS source_direct_roas,
                COALESCE(SUM(direct_orders),0) AS direct_orders
         FROM shopee_ad_item_daily
         WHERE shop_id=$1 AND event_date BETWEEN $2 AND $3
         GROUP BY item_id
       ),
       pc AS (
         SELECT *
         FROM shopee_product_card_period
         WHERE shop_id=$1 AND start_date=$2 AND end_date=$3
       ),
       ids AS (
         SELECT item_id FROM ads
         UNION
         SELECT item_id FROM pc
       )
       SELECT
         ids.item_id,
         COALESCE(pc.item_name,p.item_name) AS item_name,
         COALESCE(pc.item_sku,p.item_sku) AS item_sku,
         pc.parent_sku,
         pc.impressions AS total_impressions,
         pc.clicks AS total_clicks,
         pc.ctr AS total_ctr,
         pc.visitors,
         pc.page_views,
         pc.add_to_cart_visitors,
         pc.add_to_cart_units,
         pc.add_to_cart_rate,
         pc.orders AS total_orders,
         pc.buyers,
         pc.units AS total_units,
         pc.sales AS total_sales,
         pc.conversion_rate AS total_conversion_rate,
         COALESCE(a.ad_impressions,0) AS ad_impressions,
         COALESCE(a.ad_clicks,0) AS ad_clicks,
         COALESCE(a.ad_expense,0) AS ad_expense,
         COALESCE(a.broad_gmv,0) AS broad_gmv,
         COALESCE(a.broad_orders,0) AS broad_orders,
         a.direct_gmv AS direct_gmv,
         COALESCE(a.direct_metric_complete,false) AS direct_metric_complete,
         a.source_direct_roas,
         COALESCE(a.direct_orders,0) AS direct_orders,
         strategy.break_even_roas,
         p.image_urls,
         s.region AS shop_region
       FROM ids
       LEFT JOIN pc ON pc.item_id=ids.item_id
       LEFT JOIN ads a ON a.item_id=ids.item_id
       LEFT JOIN shopee_products p ON p.shop_id=$1 AND p.item_id=ids.item_id
       LEFT JOIN shopee_shops s ON s.shop_id=$1
       LEFT JOIN shopee_item_strategy_config strategy
         ON strategy.shop_id=$1 AND strategy.item_id=ids.item_id
       ORDER BY COALESCE(pc.sales,a.broad_gmv,0) DESC, ids.item_id
       LIMIT $4`,
      [shopId, startDate, endDate, safeLimit],
    );

    return result.rows.map(row => {
      const totalSales = row.total_sales === null ? null : Number(row.total_sales);
      const adExpense = Number(row.ad_expense || 0);
      const broadGmv = Number(row.broad_gmv || 0);
      const directGmv = nullableNumber(row.direct_gmv);
      const isDirectMetricComplete = directMetricComplete(row.direct_metric_complete);
      const sourceDirectRoas = nullableNumber(row.source_direct_roas);
      const itemId = Number(row.item_id);
      return {
        itemId,
        itemName: row.item_name,
        itemSku: row.item_sku,
        ...productMediaFields({ region: row.shop_region, shopId, itemId, imageUrls: row.image_urls }),
        parentSku: row.parent_sku,
        totalImpressions: row.total_impressions === null ? null : Number(row.total_impressions),
        totalClicks: row.total_clicks === null ? null : Number(row.total_clicks),
        totalCtr: row.total_ctr === null ? null : Number(row.total_ctr),
        visitors: row.visitors === null ? null : Number(row.visitors),
        pageViews: row.page_views === null ? null : Number(row.page_views),
        addToCartVisitors: row.add_to_cart_visitors === null ? null : Number(row.add_to_cart_visitors),
        addToCartUnits: row.add_to_cart_units === null ? null : Number(row.add_to_cart_units),
        addToCartRate: row.add_to_cart_rate === null ? null : Number(row.add_to_cart_rate),
        totalOrders: row.total_orders === null ? null : Number(row.total_orders),
        buyers: row.buyers === null ? null : Number(row.buyers),
        totalUnits: row.total_units === null ? null : Number(row.total_units),
        totalSales,
        totalConversionRate: row.total_conversion_rate === null ? null : Number(row.total_conversion_rate),
        breakEvenRoas: row.break_even_roas === null || row.break_even_roas === undefined
          ? null
          : Number(row.break_even_roas),
        adImpressions: Number(row.ad_impressions || 0),
        adClicks: Number(row.ad_clicks || 0),
        adExpense,
        broadGmv,
        broadOrders: Number(row.broad_orders || 0),
        directGmv,
        directMetricComplete: isDirectMetricComplete,
        dataQualityFlags: isDirectMetricComplete ? [] : ['SOURCE_DIRECT_GMV_MISSING'],
        directOrders: Number(row.direct_orders || 0),
        broadRoas: adExpense > 0 ? broadGmv / adExpense : 0,
        directRoas: sourceDirectRoas ?? (directGmv !== null && adExpense > 0 ? directGmv / adExpense : null),
        adSpendRatioToSales: totalSales && totalSales > 0 ? adExpense / totalSales : null,
        directGmvShareOfSales: directGmv !== null && totalSales && totalSales > 0 ? directGmv / totalSales : null,
        // Backward-compatible alias. Item-level total sales must be reconciled with
        // Direct GMV, not Broad GMV, because Broad attribution can include other shop items.
        adGmvShareOfSales: directGmv !== null && totalSales && totalSales > 0 ? directGmv / totalSales : null,
        estimatedNaturalSales: totalSales === null || directGmv === null ? null : totalSales - directGmv,
        adAttributionExceedsTotalSales: directGmv !== null && totalSales !== null && directGmv > totalSales,
        hasProductCard: totalSales !== null,
      };
    });
  }

  async getCampaignSettingHistory({ shopId, campaignId, limit = 40 }) {
    const safeLimit = Math.min(Math.max(Number(limit) || 40, 1), 200);
    const result = await this.pool.query(
      `SELECT observed_at,status,bidding_method,campaign_budget,target_roas,raw_json
       FROM shopee_ad_campaign_setting_history
       WHERE shop_id=$1 AND campaign_id=$2
       ORDER BY observed_at DESC
       LIMIT $3`,
      [shopId, campaignId, safeLimit],
    );
    const rows = result.rows.map(row => {
      const details = settingRawDetails(row.raw_json || {});
      return {
        observedAt: row.observed_at,
        status: row.status,
        biddingMethod: row.bidding_method,
        campaignBudget: row.campaign_budget === null ? null : Number(row.campaign_budget),
        targetRoas: row.target_roas === null ? null : Number(row.target_roas),
        adName: details.adName,
        campaignPlacement: details.campaignPlacement,
        enhancedCpc: details.enhancedCpc,
        selectedKeywordCount: details.selectedKeywordCount,
        discoveryAdLocationCount: details.discoveryAdLocations.length,
        itemIds: details.itemIds,
        adType: details.adType,
        raw: row.raw_json || {},
      };
    });
    // 时间正序比较，给每条变化标出「改了什么」。
    const chronological = rows.slice().reverse();
    const changedByIndex = new Map();
    for (let index = 0; index < chronological.length; index += 1) {
      const current = chronological[index];
      const previous = index > 0 ? chronological[index - 1] : null;
      const changed = [];
      if (previous) {
        if (String(previous.status ?? '') !== String(current.status ?? '')) changed.push('status');
        if (String(previous.biddingMethod ?? '') !== String(current.biddingMethod ?? '')) changed.push('biddingMethod');
        if (String(previous.campaignBudget ?? '') !== String(current.campaignBudget ?? '')) changed.push('campaignBudget');
        if (String(previous.targetRoas ?? '') !== String(current.targetRoas ?? '')) changed.push('targetRoas');
        if (Number(previous.selectedKeywordCount || 0) !== Number(current.selectedKeywordCount || 0)) changed.push('selectedKeywordCount');
      }
      changedByIndex.set(current.observedAt instanceof Date ? current.observedAt.getTime() : String(current.observedAt), changed);
    }
    return rows.map(row => ({
      ...row,
      changedFields: changedByIndex.get(row.observedAt instanceof Date ? row.observedAt.getTime() : String(row.observedAt)) || [],
    }));
  }

  async getShopHourlySummary({ shopId, startDate, endDate }) {
    const result = await this.pool.query(
      `SELECT hour,
              SUM(impressions)::bigint AS impressions,
              SUM(clicks)::bigint AS clicks,
              SUM(expense) AS expense,
              SUM(broad_gmv) AS broad_gmv,
              SUM(broad_orders)::bigint AS broad_orders,
              SUM(COALESCE(broad_units,0))::bigint AS broad_units,
              SUM(direct_gmv) AS direct_gmv,
              SUM(direct_orders)::bigint AS direct_orders,
              SUM(COALESCE(direct_units,0))::bigint AS direct_units,
              MAX(event_date)::text AS latest_event_date,
              MAX(synced_at) AS last_synced_at
       FROM shopee_ad_campaign_hourly
       WHERE shop_id=$1 AND event_date BETWEEN $2 AND $3
       GROUP BY hour
       ORDER BY hour`,
      [shopId, startDate, endDate],
    );
    return result.rows.map(row => {
      const impressions = Number(row.impressions || 0);
      const clicks = Number(row.clicks || 0);
      const expense = row.expense == null ? null : Number(row.expense);
      const broadGmv = row.broad_gmv == null ? null : Number(row.broad_gmv);
      const broadOrders = Number(row.broad_orders || 0);
      const directGmv = row.direct_gmv == null ? null : Number(row.direct_gmv);
      const directOrders = Number(row.direct_orders || 0);
      return {
        hour: Number(row.hour),
        impressions,
        clicks,
        ctr: impressions ? clicks / impressions : 0,
        expense,
        cpc: expense != null && clicks ? expense / clicks : null,
        broadGmv,
        broadOrders,
        broadUnits: Number(row.broad_units || 0),
        broadRoas: expense && broadGmv != null ? broadGmv / expense : null,
        broadCvr: clicks ? broadOrders / clicks : null,
        broadAcos: expense != null && broadGmv ? expense / broadGmv : null,
        directGmv,
        directOrders,
        directUnits: Number(row.direct_units || 0),
        directRoas: expense && directGmv != null ? directGmv / expense : null,
        directCvr: clicks ? directOrders / clicks : null,
        directAcos: expense != null && directGmv ? expense / directGmv : null,
        costPerConversion: expense != null && broadOrders ? expense / broadOrders : null,
        costPerDirectConversion: expense != null && directOrders ? expense / directOrders : null,
        latestEventDate: row.latest_event_date || null,
        lastSyncedAt: row.last_synced_at || null,
      };
    });
  }

  async listCampaignOverview({ shopId, startDate, endDate, campaignTypeNormalized = null }) {
    const result = await this.pool.query(
      `SELECT
         c.campaign_id,c.ad_type,c.campaign_type_raw,c.campaign_type_normalized,c.region,
         s.status,s.bidding_method,s.campaign_budget,s.target_roas,s.ad_name,s.campaign_placement,s.observed_at AS setting_observed_at,
         COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.event_date) FILTER (WHERE d.event_date IS NOT NULL),'[]'::jsonb) AS daily_rows,
         COALESCE(BOOL_AND(d.direct_gmv IS NOT NULL),false) AS direct_metric_complete,
         MAX(d.event_date) AS latest_performance_date
       FROM shopee_ad_campaigns c
       LEFT JOIN LATERAL (
         SELECT status,bidding_method,campaign_budget,target_roas,observed_at,
           raw_json->'common_info'->>'ad_name' AS ad_name,
           raw_json->'common_info'->>'campaign_placement' AS campaign_placement
         FROM shopee_ad_campaign_setting_history s0
         WHERE s0.shop_id=c.shop_id AND s0.campaign_id=c.campaign_id
         ORDER BY observed_at DESC LIMIT 1
       ) s ON true
       LEFT JOIN shopee_ad_campaign_daily d ON d.shop_id=c.shop_id AND d.campaign_id=c.campaign_id AND d.event_date BETWEEN $2 AND $3
       WHERE c.shop_id=$1 AND ($4::text IS NULL OR c.campaign_type_normalized=$4)
       GROUP BY c.campaign_id,c.ad_type,c.campaign_type_raw,c.campaign_type_normalized,c.region,
         s.status,s.bidding_method,s.campaign_budget,s.target_roas,s.ad_name,s.campaign_placement,s.observed_at
       ORDER BY COALESCE(SUM(d.expense),0) DESC,c.campaign_id`,
      [shopId,startDate,endDate,campaignTypeNormalized],
    );
    return result.rows.map(row => {
      const dailyRows = Array.isArray(row.daily_rows) ? row.daily_rows : [];
      const performance = dailyRows.length ? sumSourceAwarePerformance(dailyRows) : normalizePerformance(row);
      const directComplete = dailyRows.length ? performance.directGmv !== null : directMetricComplete(row.direct_metric_complete);
      return {
        campaignId:Number(row.campaign_id),adType:row.ad_type,campaignTypeRaw:row.campaign_type_raw,
        campaignTypeNormalized:row.campaign_type_normalized,region:row.region,status:row.status,biddingMethod:row.bidding_method,
        campaignBudget:nullableNumber(row.campaign_budget),targetRoas:nullableNumber(row.target_roas),adName:row.ad_name,
        campaignPlacement:row.campaign_placement,settingObservedAt:row.setting_observed_at,latestPerformanceDate:row.latest_performance_date,
        performance:{...performance,directMetricComplete:directComplete,dataQualityFlags:performance.dataQualityFlags?.length ? performance.dataQualityFlags : (directComplete ? [] : ['SOURCE_DIRECT_GMV_MISSING'])},
      };
    });
  }

  async listProductAdsOverview({ shopId, startDate, endDate, adType }) {
    const normalized = String(adType || '').toLowerCase();
    if (!['manual', 'auto'].includes(normalized)) throw new Error('adType must be manual or auto');
    return this.listCampaignOverview({
      shopId,
      startDate,
      endDate,
      campaignTypeNormalized: normalized === 'manual' ? 'MANUAL_PRODUCT_AD' : 'AUTO_PRODUCT_AD',
    });
  }

  /**
   * 全店推（GMS）商品明细不在 membership 表里，而在统一导入的 SHOP_GMV_MAX 商品表里。
   * 列表只需要每个 Campaign 的少量商品做缩略图与搜索，这里按最新一天取前几条（优先带主图的）。
   */
  async listGmsCampaignSearchItems({ shopId, endDate, perCampaign = 3 }) {
    const result = await this.pool.query(
      `WITH latest AS (
         SELECT DISTINCT ON (d.campaign_id) d.campaign_id,d.promotion_key,d.period_start,d.period_end
         FROM shopee_ad_promotion_daily d
         WHERE d.shop_id=$1 AND d.promotion_type='SHOP_GMV_MAX' AND d.campaign_id IS NOT NULL
           AND d.period_end <= $2::date
         ORDER BY d.campaign_id,d.period_end DESC,d.period_start DESC
       ), ranked AS (
         SELECT l.campaign_id,i.item_id,
                COALESCE(p.item_name,i.product_name) AS item_name,
                COALESCE(p.item_sku,i.item_sku) AS item_sku,
                p.image_urls,s.region AS shop_region,
                ROW_NUMBER() OVER (
                  PARTITION BY l.campaign_id
                  ORDER BY (p.image_urls->>0 IS NULL),i.item_id
                ) AS rn
         FROM latest l
         JOIN shopee_ad_promotion_item_daily i
           ON i.shop_id=$1 AND i.promotion_key=l.promotion_key
          AND i.period_start=l.period_start AND i.period_end=l.period_end
         LEFT JOIN shopee_products p ON p.shop_id=$1 AND p.item_id=i.item_id
         LEFT JOIN shopee_shops s ON s.shop_id=$1
       )
       SELECT campaign_id,item_id,item_name,item_sku,image_urls,shop_region
       FROM ranked WHERE rn <= $3
       ORDER BY campaign_id,rn`,
      [shopId, endDate, perCampaign],
    );
    const grouped = new Map();
    for (const row of result.rows) {
      const key = Number(row.campaign_id);
      if (!grouped.has(key)) grouped.set(key, []);
      const itemId = Number(row.item_id);
      grouped.get(key).push({
        itemId,
        itemName: row.item_name || null,
        itemSku: row.item_sku || null,
        ...productMediaFields({ region: row.shop_region, shopId, itemId, imageUrls: row.image_urls }),
      });
    }
    return grouped;
  }

  async listCampaignSearchItems({ shopId, endDate, campaignTypeNormalized = null }) {
    if (campaignTypeNormalized === 'GMS') {
      return this.listGmsCampaignSearchItems({ shopId, endDate });
    }
    const result = await this.pool.query(
      `WITH latest AS (
         SELECT m.campaign_id, MAX(m.event_date) AS event_date
         FROM shopee_ad_campaign_membership_daily m
         JOIN shopee_ad_campaigns c ON c.shop_id=m.shop_id AND c.campaign_id=m.campaign_id
         WHERE m.shop_id=$1 AND m.event_date <= $2
           AND ($3::text IS NULL OR c.campaign_type_normalized=$3)
         GROUP BY m.campaign_id
       )
       SELECT m.campaign_id,m.item_id,p.item_name,p.item_sku,p.image_urls,s.region AS shop_region
       FROM shopee_ad_campaign_membership_daily m
       JOIN latest l ON l.campaign_id=m.campaign_id AND l.event_date=m.event_date
       LEFT JOIN shopee_products p ON p.shop_id=m.shop_id AND p.item_id=m.item_id
       LEFT JOIN shopee_shops s ON s.shop_id=m.shop_id
       WHERE m.shop_id=$1
       ORDER BY m.campaign_id,m.item_id`,
      [shopId, endDate, campaignTypeNormalized],
    );
    const grouped = new Map();
    for (const row of result.rows) {
      const key = Number(row.campaign_id);
      if (!grouped.has(key)) grouped.set(key, []);
      const itemId = Number(row.item_id);
      grouped.get(key).push({
        itemId,
        itemName: row.item_name || null,
        itemSku: row.item_sku || null,
        ...productMediaFields({ region: row.shop_region, shopId, itemId, imageUrls: row.image_urls }),
      });
    }
    return grouped;
  }

  async listProductAdItems({ shopId, campaignId, endDate }) {
    const result = await this.pool.query(
      `WITH latest AS (
         SELECT MAX(event_date) AS event_date
         FROM shopee_ad_campaign_membership_daily
         WHERE shop_id=$1 AND campaign_id=$2 AND event_date <= $3
       )
       SELECT m.item_id,p.item_name,p.item_sku,p.image_urls,s.region AS shop_region,m.membership_state,m.event_date
       FROM shopee_ad_campaign_membership_daily m
       JOIN latest l ON l.event_date=m.event_date
       LEFT JOIN shopee_products p ON p.shop_id=m.shop_id AND p.item_id=m.item_id
       LEFT JOIN shopee_shops s ON s.shop_id=m.shop_id
       WHERE m.shop_id=$1 AND m.campaign_id=$2
       ORDER BY m.item_id`,
      [shopId, campaignId, endDate],
    );
    return result.rows.map(row => {
      const itemId = Number(row.item_id);
      return {
        itemId,
        itemName: row.item_name,
        itemSku: row.item_sku,
        membershipState: row.membership_state,
        eventDate: row.event_date,
        ...productMediaFields({ region: row.shop_region, shopId, itemId, imageUrls: row.image_urls }),
      };
    });
  }

  async listCampaignItemPerformance({ shopId, campaignId, startDate, endDate }) {
    const result = await this.pool.query(
      `SELECT d.item_id,d.event_date::text AS event_date,d.impressions,d.clicks,d.expense,
              d.broad_gmv,d.broad_orders,d.broad_units,d.direct_gmv,d.direct_orders,d.direct_units,
              d.direct_roas,d.raw_json,d.synced_at,
              p.item_name,p.item_sku,p.image_urls,s.region AS shop_region
       FROM shopee_ad_item_daily d
       LEFT JOIN shopee_products p ON p.shop_id=d.shop_id AND p.item_id=d.item_id
       LEFT JOIN shopee_shops s ON s.shop_id=d.shop_id
       WHERE d.shop_id=$1 AND d.campaign_id=$2 AND d.event_date BETWEEN $3 AND $4
       ORDER BY d.item_id,d.event_date ASC`,
      [shopId, campaignId, startDate, endDate],
    );
    const grouped = new Map();
    for (const row of result.rows) {
      const itemId = Number(row.item_id);
      if (!grouped.has(itemId)) {
        grouped.set(itemId, {
          itemId,
          itemName: row.item_name || null,
          itemSku: row.item_sku || null,
          ...productMediaFields({ region: row.shop_region, shopId, itemId, imageUrls: row.image_urls }),
          daily: [],
        });
      }
      const report = row.raw_json && typeof row.raw_json === 'object' && row.raw_json.report && typeof row.raw_json.report === 'object'
        ? row.raw_json.report
        : {};
      const sourceNumber = (...keys) => {
        for (const key of keys) {
          if (report[key] !== null && report[key] !== undefined && report[key] !== '') {
            const value = Number(report[key]);
            if (Number.isFinite(value)) return value;
          }
        }
        return null;
      };
      const directRoas = row.direct_roas == null ? sourceNumber('direct_roi', 'direct_roas') : Number(row.direct_roas);
      const directAcos = sourceNumber('direct_cir', 'direct_acos');
      const broadAcos = sourceNumber('broad_cir', 'broad_acos');
      const sourceCpc = sourceNumber('cpc');
      const sourceCpdc = sourceNumber('cpdc');
      const impressions = Number(row.impressions || 0);
      const clicks = Number(row.clicks || 0);
      const expense = row.expense == null ? null : Number(row.expense);
      grouped.get(itemId).daily.push({
        eventDate: row.event_date,
        impressions,
        clicks,
        expense,
        broadGmv: row.broad_gmv == null ? null : Number(row.broad_gmv),
        broadOrders: Number(row.broad_orders || 0),
        broadUnits: Number(row.broad_units || 0),
        directGmv: row.direct_gmv == null ? null : Number(row.direct_gmv),
        directOrders: Number(row.direct_orders || 0),
        directUnits: Number(row.direct_units || 0),
        ctr: sourceNumber('ctr') ?? (impressions ? clicks / impressions : 0),
        broadCvr: sourceNumber('cr', 'broad_cvr') ?? (clicks ? Number(row.broad_orders || 0) / clicks : 0),
        directCvr: sourceNumber('direct_cr', 'direct_cvr') ?? (clicks ? Number(row.direct_orders || 0) / clicks : 0),
        cpc: expense != null && clicks ? expense / clicks : null,
        sourceCostPerConversion: sourceCpc == null ? null : sourceCpc / 100000,
        sourceCostPerDirectConversion: sourceCpdc == null ? null : sourceCpdc / 100000,
        costPerConversion: sourceCpc == null ? (expense != null && Number(row.broad_orders || 0) ? expense / Number(row.broad_orders) : null) : sourceCpc / 100000,
        costPerDirectConversion: sourceCpdc == null ? (expense != null && Number(row.direct_orders || 0) ? expense / Number(row.direct_orders) : null) : sourceCpdc / 100000,
        broadRoas: sourceNumber('broad_roi', 'broad_roas'),
        directRoas,
        broadAcos,
        directAcos,
        source: report,
        syncedAt: row.synced_at,
      });
    }
    return Array.from(grouped.values()).map(item => {
      const totals = item.daily.reduce((acc, row) => {
        for (const key of ['impressions','clicks','expense','broadGmv','broadOrders','broadUnits','directOrders','directUnits']) {
          acc[key] += Number(row[key] || 0);
        }
        if (row.directGmv !== null) acc.directGmv += Number(row.directGmv);
        else acc.directGmvAvailable = false;
        return acc;
      }, { impressions:0, clicks:0, expense:0, broadGmv:0, broadOrders:0, broadUnits:0, directGmv:0, directOrders:0, directUnits:0, directGmvAvailable:true });
      // Item API does not return Direct GMV. Aggregate source Direct ROAS exactly as an
      // expense-weighted harmonic ratio; Direct GMV itself remains unavailable.
      const directRoasCoverage = item.daily.reduce((acc, row) => {
        if (Number(row.expense || 0) <= 0) return acc;
        acc.expense += Number(row.expense);
        if (row.directRoas === null || row.directRoas === undefined || Number(row.directRoas) < 0) acc.complete = false;
        else acc.attributedGmv += Number(row.expense) * Number(row.directRoas);
        return acc;
      }, { expense: 0, attributedGmv: 0, complete: true });
      const directRoas = directRoasCoverage.complete && directRoasCoverage.expense > 0
        ? directRoasCoverage.attributedGmv / directRoasCoverage.expense
        : null;
      const directAcos = directRoas && directRoas > 0 ? 1 / directRoas : null;
      const sourceCosts = item.daily.reduce((acc, row) => {
        if (row.costPerConversion !== null && row.costPerConversion !== undefined) {
          acc.broadCost += Number(row.costPerConversion) * Number(row.broadOrders || 0);
          acc.broadComplete = acc.broadComplete && Number(row.broadOrders || 0) > 0;
        } else if (Number(row.broadOrders || 0) > 0) acc.broadComplete = false;
        if (row.costPerDirectConversion !== null && row.costPerDirectConversion !== undefined) {
          acc.directCost += Number(row.costPerDirectConversion) * Number(row.directOrders || 0);
          acc.directComplete = acc.directComplete && Number(row.directOrders || 0) > 0;
        } else if (Number(row.directOrders || 0) > 0) acc.directComplete = false;
        return acc;
      }, { broadCost: 0, directCost: 0, broadComplete: true, directComplete: true });
      const costPerConversion = sourceCosts.broadComplete && totals.broadOrders
        ? sourceCosts.broadCost / totals.broadOrders
        : (totals.broadOrders ? totals.expense / totals.broadOrders : null);
      const costPerDirectConversion = sourceCosts.directComplete && totals.directOrders
        ? sourceCosts.directCost / totals.directOrders
        : (totals.directOrders ? totals.expense / totals.directOrders : null);
      const preciseBroadExpense = sourceCosts.broadComplete && totals.broadOrders ? sourceCosts.broadCost : totals.expense;
      return {
        itemId: item.itemId,
        itemName: item.itemName,
        itemSku: item.itemSku,
        imageUrl: item.imageUrl,
        imageUrls: item.imageUrls,
        productUrl: item.productUrl,
        days: item.daily.length,
        firstEventDate: item.daily[0]?.eventDate || null,
        lastEventDate: item.daily[item.daily.length - 1]?.eventDate || null,
        lastSyncedAt: item.daily[item.daily.length - 1]?.syncedAt || null,
        ...totals,
        directGmv: totals.directGmvAvailable ? totals.directGmv : null,
        ctr: totals.impressions ? totals.clicks / totals.impressions : 0,
        broadCvr: totals.clicks ? totals.broadOrders / totals.clicks : 0,
        directCvr: totals.clicks ? totals.directOrders / totals.clicks : 0,
        cpc: totals.clicks ? totals.expense / totals.clicks : null,
        costPerConversion,
        costPerDirectConversion,
        broadRoas: totals.expense ? totals.broadGmv / totals.expense : null,
        broadAcos: totals.broadGmv ? preciseBroadExpense / totals.broadGmv : null,
        directRoas,
        directAcos,
        directRoasAggregation: directRoas === null ? null : 'EXPENSE_WEIGHTED_SOURCE_ROAS',
        directGmvAvailable: totals.directGmvAvailable,
        daily: item.daily,
      };
    }).sort((a, b) => b.expense - a.expense || a.itemId - b.itemId);
  }

  async getLatestCampaignSetting({ shopId, campaignId }) {
    const result = await this.pool.query(
      `SELECT status,bidding_method,campaign_budget,target_roas,observed_at,raw_json
       FROM shopee_ad_campaign_setting_history
       WHERE shop_id=$1 AND campaign_id=$2
       ORDER BY observed_at DESC
       LIMIT 1`,
      [shopId, campaignId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const details = settingRawDetails(row.raw_json || {});
    return {
      status: row.status,
      biddingMethod: row.bidding_method,
      campaignBudget: row.campaign_budget === null ? null : Number(row.campaign_budget),
      targetRoas: row.target_roas === null ? null : Number(row.target_roas),
      observedAt: row.observed_at,
      raw: row.raw_json || {},
      adName: details.adName,
      campaignPlacement: details.campaignPlacement,
      campaignDuration: details.campaignDuration,
      enhancedCpc: details.enhancedCpc,
      selectedKeywords: details.selectedKeywords,
      discoveryAdLocations: details.discoveryAdLocations,
      selectedKeywordCount: details.selectedKeywordCount,
      itemIds: details.itemIds,
      adType: details.adType,
    };
  }

  async getLatestRecommendedRoiMap({ shopId, itemIds }) {
    const ids = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return new Map();
    const result = await this.pool.query(
      `SELECT DISTINCT ON (item_id)
         item_id, observed_at, lower_value, lower_percentile,
         exact_value, exact_percentile, upper_value, upper_percentile
       FROM shopee_recommended_roi_history
       WHERE shop_id=$1 AND item_id = ANY($2::bigint[])
       ORDER BY item_id, observed_at DESC`,
      [shopId, ids],
    );
    return new Map(result.rows.map(row => [
      String(row.item_id),
      {
        observedAt: row.observed_at,
        lower: { value: row.lower_value === null ? null : Number(row.lower_value), percentile: row.lower_percentile },
        exact: { value: row.exact_value === null ? null : Number(row.exact_value), percentile: row.exact_percentile },
        upper: { value: row.upper_value === null ? null : Number(row.upper_value), percentile: row.upper_percentile },
      },
    ]));
  }

  async getProductCardPeriodMap({ shopId, startDate, endDate, itemIds }) {
    const ids = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return new Map();
    const result = await this.pool.query(
      `SELECT item_id,item_name,parent_sku,item_sku,impressions,clicks,ctr,visitors,page_views,
              add_to_cart_visitors,add_to_cart_units,add_to_cart_rate,orders,buyers,units,sales,
              conversion_rate,source_file,imported_at
       FROM shopee_product_card_period
       WHERE shop_id=$1 AND start_date=$2 AND end_date=$3
         AND item_id = ANY($4::bigint[])`,
      [shopId, startDate, endDate, ids],
    );
    return new Map(result.rows.map(row => [
      String(row.item_id),
      {
        itemName: row.item_name,
        parentSku: row.parent_sku,
        itemSku: row.item_sku,
        impressions: row.impressions === null ? null : Number(row.impressions),
        clicks: row.clicks === null ? null : Number(row.clicks),
        ctr: row.ctr === null ? null : Number(row.ctr),
        visitors: row.visitors === null ? null : Number(row.visitors),
        pageViews: row.page_views === null ? null : Number(row.page_views),
        addToCartVisitors: row.add_to_cart_visitors === null ? null : Number(row.add_to_cart_visitors),
        addToCartUnits: row.add_to_cart_units === null ? null : Number(row.add_to_cart_units),
        addToCartRate: row.add_to_cart_rate === null ? null : Number(row.add_to_cart_rate),
        orders: row.orders === null ? null : Number(row.orders),
        buyers: row.buyers === null ? null : Number(row.buyers),
        units: row.units === null ? null : Number(row.units),
        sales: row.sales === null ? null : Number(row.sales),
        conversionRate: row.conversion_rate === null ? null : Number(row.conversion_rate),
        sourceFile: row.source_file,
        importedAt: row.imported_at,
      },
    ]));
  }

  async getItemTimeline({ shopId, itemId, startDate, endDate }) {
    const startEpoch = Math.floor(new Date(`${startDate}T00:00:00Z`).getTime() / 1000);
    const endEpoch = Math.floor(new Date(`${endDate}T23:59:59Z`).getTime() / 1000);

    const [voucherRows, discountRows, returnRows, roiRows, operationRows] = await Promise.all([
      this.pool.query(
        `SELECT v.voucher_id,v.voucher_name,v.percentage,v.discount_amount,v.min_basket_price,
                v.start_time,v.end_time,v.current_usage,v.usage_quantity
         FROM shopee_vouchers v
         JOIN shopee_voucher_items i
           ON i.shop_id=v.shop_id AND i.voucher_id=v.voucher_id
         WHERE v.shop_id=$1 AND i.item_id=$2
           AND COALESCE(v.end_time,0) >= $3 AND COALESCE(v.start_time,0) <= $4
         ORDER BY v.start_time`,
        [shopId, itemId, startEpoch, endEpoch],
      ),
      this.pool.query(
        `SELECT d.discount_id,d.discount_name,d.status,d.start_time,d.end_time,
                i.model_id,i.original_price,i.promotion_price
         FROM shopee_discounts d
         JOIN shopee_discount_items i
           ON i.shop_id=d.shop_id AND i.discount_id=d.discount_id
         WHERE d.shop_id=$1 AND i.item_id=$2
           AND COALESCE(d.end_time,0) >= $3 AND COALESCE(d.start_time,0) <= $4
         ORDER BY d.start_time,i.model_id`,
        [shopId, itemId, startEpoch, endEpoch],
      ),
      this.pool.query(
        `SELECT r.return_sn,r.order_sn,r.status,r.reason,r.refund_amount,r.currency,r.create_time,
                i.model_id,i.quantity,i.item_price,i.refund_amount AS item_refund_amount
         FROM shopee_returns r
         JOIN shopee_return_items i
           ON i.shop_id=r.shop_id AND i.return_sn=r.return_sn
         WHERE r.shop_id=$1 AND i.item_id=$2
           AND r.create_time BETWEEN $3 AND $4
         ORDER BY r.create_time`,
        [shopId, itemId, startEpoch, endEpoch],
      ),
      this.pool.query(
        `SELECT observed_at,lower_value,exact_value,upper_value
         FROM shopee_recommended_roi_history
         WHERE shop_id=$1 AND item_id=$2
           AND observed_at >= $3::date AND observed_at < ($4::date + interval '1 day')
         ORDER BY observed_at`,
        [shopId, itemId, startDate, endDate],
      ),
      this.pool.query(
        `SELECT operation_type,reason,before_json,after_json,effective_from,effective_to
         FROM shopee_operation_history
         WHERE shop_id=$1 AND item_id=$2
           AND effective_from >= $3::date AND effective_from < ($4::date + interval '1 day')
         ORDER BY effective_from`,
        [shopId, itemId, startDate, endDate],
      ),
    ]);

    const events = [];
    const epochIso = value => value ? new Date(Number(value) * 1000).toISOString() : null;
    for (const row of voucherRows.rows) {
      events.push({
        at: epochIso(row.start_time),
        type: 'VOUCHER_START',
        title: row.voucher_name || `Voucher #${row.voucher_id}`,
        detail: {
          voucherId: Number(row.voucher_id),
          percentage: row.percentage === null ? null : Number(row.percentage),
          discountAmount: row.discount_amount === null ? null : Number(row.discount_amount),
          minBasketPrice: row.min_basket_price === null ? null : Number(row.min_basket_price),
          currentUsage: row.current_usage,
          usageQuantity: row.usage_quantity,
          endAt: epochIso(row.end_time),
        },
      });
    }
    for (const row of discountRows.rows) {
      events.push({
        at: epochIso(row.start_time),
        type: 'DISCOUNT_START',
        title: row.discount_name || `Discount #${row.discount_id}`,
        detail: {
          discountId: Number(row.discount_id),
          status: row.status,
          modelId: Number(row.model_id || 0),
          originalPrice: row.original_price === null ? null : Number(row.original_price),
          promotionPrice: row.promotion_price === null ? null : Number(row.promotion_price),
          endAt: epochIso(row.end_time),
        },
      });
    }
    for (const row of returnRows.rows) {
      events.push({
        at: epochIso(row.create_time),
        type: 'RETURN',
        title: row.reason || 'Return / Refund',
        detail: {
          returnSn: row.return_sn,
          orderSn: row.order_sn,
          status: row.status,
          quantity: row.quantity,
          refundAmount: row.item_refund_amount === null
            ? (row.refund_amount === null ? null : Number(row.refund_amount))
            : Number(row.item_refund_amount),
          currency: row.currency,
        },
      });
    }
    for (const row of roiRows.rows) {
      events.push({
        at: new Date(row.observed_at).toISOString(),
        type: 'RECOMMENDED_ROAS',
        title: '平台预估 ROAS 更新',
        detail: {
          lower: row.lower_value === null ? null : Number(row.lower_value),
          exact: row.exact_value === null ? null : Number(row.exact_value),
          upper: row.upper_value === null ? null : Number(row.upper_value),
        },
      });
    }
    for (const row of operationRows.rows) {
      events.push({
        at: new Date(row.effective_from).toISOString(),
        type: row.operation_type,
        title: row.reason || row.operation_type,
        detail: {
          before: row.before_json,
          after: row.after_json,
          effectiveTo: row.effective_to,
        },
      });
    }

    return events.filter(event => event.at).sort((a, b) => a.at.localeCompare(b.at));
  }

  async listKnownGmsCampaignIds({ shopId }) {
    const result = await this.pool.query(
      `SELECT campaign_id
       FROM shopee_ad_campaigns
       WHERE shop_id=$1
         AND (campaign_type_normalized='GMS' OR campaign_type_raw='GMS')
       ORDER BY campaign_id`,
      [shopId],
    );
    return result.rows.map(row => Number(row.campaign_id));
  }

  async listLatestMembershipItemIds({ shopId }) {
    const result = await this.pool.query(
      `WITH latest AS (
         SELECT MAX(event_date) AS event_date
         FROM shopee_ad_campaign_membership_daily
         WHERE shop_id=$1
       )
       SELECT DISTINCT m.item_id
       FROM shopee_ad_campaign_membership_daily m
       JOIN latest l ON l.event_date=m.event_date
       WHERE m.shop_id=$1
       ORDER BY m.item_id`,
      [shopId],
    );
    return result.rows.map(row => Number(row.item_id));
  }

  async getCampaignCoverageContext({ shopId, campaignId, startDate, endDate }) {
    const [membership, items] = await Promise.all([
      this.pool.query(
        `WITH latest AS (
           SELECT MAX(event_date) AS event_date
           FROM shopee_ad_campaign_membership_daily
           WHERE shop_id=$1 AND campaign_id=$2 AND event_date <= $3
         )
         SELECT COUNT(*)::int AS membership_count
         FROM shopee_ad_campaign_membership_daily m
         JOIN latest l ON l.event_date=m.event_date
         WHERE m.shop_id=$1 AND m.campaign_id=$2`,
        [shopId, campaignId, endDate],
      ),
      this.pool.query(
        `SELECT
           COALESCE(SUM(expense),0) AS item_expense,
           COUNT(DISTINCT item_id) FILTER (
             WHERE expense <> 0 OR impressions <> 0 OR clicks <> 0 OR
                   broad_orders <> 0 OR direct_orders <> 0
           )::int AS performance_item_count,
           COUNT(DISTINCT item_id)::int AS stored_item_count
         FROM shopee_ad_item_daily
         WHERE shop_id=$1 AND campaign_id=$2
           AND event_date BETWEEN $3 AND $4`,
        [shopId, campaignId, startDate, endDate],
      ),
    ]);
    const itemRow = items.rows[0] || {};
    return {
      membershipCount: Number(membership.rows[0] && membership.rows[0].membership_count || 0),
      performanceItemCount: Number(itemRow.performance_item_count || 0),
      storedItemCount: Number(itemRow.stored_item_count || 0),
      itemExpense: Number(itemRow.item_expense || 0),
    };
  }

  async getBackfillCoverage({ shopId, startDate, endDate, timezone }) {
    const result = await this.pool.query(
      `SELECT
         (SELECT COUNT(*)::int
          FROM shopee_ad_campaign_daily
          WHERE shop_id=$1 AND event_date BETWEEN $2 AND $3) AS campaign_day_rows,
         (SELECT COUNT(DISTINCT campaign_id)::int
          FROM shopee_ad_campaign_daily
          WHERE shop_id=$1 AND event_date BETWEEN $2 AND $3) AS campaign_count,
         (SELECT COUNT(DISTINCT event_date)::int
          FROM shopee_ad_campaign_daily
          WHERE shop_id=$1 AND event_date BETWEEN $2 AND $3) AS gms_distinct_days,
         (SELECT COUNT(*)::int
          FROM shopee_shop_bi_daily
          WHERE shop_id=$1 AND event_date BETWEEN $2 AND $3) AS shop_bi_days,
         (SELECT COUNT(*)::int
          FROM shopee_orders
          WHERE shop_id=$1
            AND (to_timestamp(create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3) AS orders,
         (SELECT COUNT(*)::int
          FROM shopee_returns
          WHERE shop_id=$1
            AND (to_timestamp(create_time) AT TIME ZONE $4)::date BETWEEN $2 AND $3) AS returns,
         (SELECT COUNT(*)::int
          FROM shopee_products
          WHERE shop_id=$1) AS products,
         (SELECT COUNT(*)::int
          FROM shopee_vouchers
          WHERE shop_id=$1) AS vouchers,
         (SELECT COUNT(*)::int
          FROM shopee_discounts
          WHERE shop_id=$1) AS discounts,
         (SELECT COUNT(*)::int
          FROM shopee_product_card_period
          WHERE shop_id=$1 AND start_date=$2 AND end_date=$3) AS product_card_period_rows,
         (SELECT COUNT(DISTINCT event_date)::int
          FROM shopee_ad_campaign_membership_daily
          WHERE shop_id=$1 AND event_date BETWEEN $2 AND $3) AS membership_snapshot_days`,
      [shopId, startDate, endDate, timezone],
    );
    const row = result.rows[0] || {};
    return {
      campaignDayRows: Number(row.campaign_day_rows || 0),
      campaignCount: Number(row.campaign_count || 0),
      gmsDistinctDays: Number(row.gms_distinct_days || 0),
      shopBiDays: Number(row.shop_bi_days || 0),
      orders: Number(row.orders || 0),
      returns: Number(row.returns || 0),
      products: Number(row.products || 0),
      vouchers: Number(row.vouchers || 0),
      discounts: Number(row.discounts || 0),
      productCardPeriodRows: Number(row.product_card_period_rows || 0),
      membershipSnapshotDays: Number(row.membership_snapshot_days || 0),
    };
  }

  async getSystemStatus({ shopId }) {
    const [sourcesResult, tokensResult, syncResult, healthResult] = await Promise.all([
      this.pool.query(
        `SELECT source, last_synced_at, latest_data_date
         FROM (
           SELECT 'GMS_ADS'::text AS source,
                  MAX(synced_at) AS last_synced_at,
                  MAX(event_date)::text AS latest_data_date
           FROM shopee_ad_campaign_daily WHERE shop_id=$1
           UNION ALL
           SELECT 'ORDERS', MAX(synced_at),
                  to_char(to_timestamp(MAX(update_time)), 'YYYY-MM-DD')
           FROM shopee_orders WHERE shop_id=$1
           UNION ALL
           SELECT 'RETURNS', MAX(synced_at),
                  to_char(to_timestamp(MAX(update_time)), 'YYYY-MM-DD')
           FROM shopee_returns WHERE shop_id=$1
           UNION ALL
           SELECT 'SHOP_BI', MAX(synced_at), MAX(event_date)::text
           FROM shopee_shop_bi_daily WHERE shop_id=$1
           UNION ALL
           SELECT 'PRODUCT_CARD', MAX(imported_at), MAX(end_date)::text
           FROM shopee_product_card_period WHERE shop_id=$1
           UNION ALL
           SELECT 'PRODUCTS', MAX(synced_at),
                  to_char(to_timestamp(MAX(update_time)), 'YYYY-MM-DD')
           FROM shopee_products WHERE shop_id=$1
           UNION ALL
           -- ★ 促销的「最新数据」取的是**活动开始日**，不是活动结束日。
           --   券是一段活动区间（start_time ~ end_time），
           --   拿 end_time 会显示「最远的一张券到什么时候结束」——
           --   那可能是个未来日期（实测有到 2027-02 的），
           --   看着像「数据是 2027 年的」，其实只是某张券还没到期。
           --   start_time 回答的是「这份数据里最新的一张券从哪天开始」，
           --   落在合理区间内，不会误导。
           SELECT 'PROMOTIONS', MAX(synced_at),
                  to_char(to_timestamp(GREATEST(MAX(voucher_start),MAX(discount_start))), 'YYYY-MM-DD')
           FROM (
             SELECT MAX(synced_at) AS synced_at, MAX(start_time) AS voucher_start, NULL::bigint AS discount_start
             FROM shopee_vouchers WHERE shop_id=$1
             UNION ALL
             SELECT MAX(synced_at), NULL::bigint, MAX(start_time)
             FROM shopee_discounts WHERE shop_id=$1
           ) p
         ) s
         ORDER BY source`,
        [shopId],
      ),
      this.pool.query(
        `SELECT app_role, expires_at, last_refresh_at, refresh_error, updated_at
         FROM shopee_app_tokens
         WHERE shop_id=$1
         ORDER BY app_role`,
        [shopId],
      ),
      this.pool.query(
        `SELECT app_role,endpoint_key,last_success_at,last_error,cursor_json
         FROM shopee_sync_state
         WHERE shop_id=$1
         ORDER BY app_role,endpoint_key`,
        [shopId],
      ),
      // ★ 店铺健康漏抓一天就永久丢一天 —— 状态页要能当天发现。
      //   时区也从档案里带出来：按店铺自己的「今天 / 昨天」算，
      //   不能用服务器的日期，否则跨时区的店会误报。
      this.pool.query(
        `SELECT p.timezone, p.country_code, p.marketplace_region,
                h.event_date::text AS event_date
         FROM (SELECT $1::bigint AS shop_id) s
         LEFT JOIN shopee_shop_profiles p ON p.shop_id = s.shop_id
         LEFT JOIN shopee_shop_health_daily h ON h.shop_id = s.shop_id
         ORDER BY h.event_date`,
        [shopId],
      ),
    ]);

    const healthRows = healthResult.rows || [];
    // ★ 漏抓告警的「昨天」必须按店铺当地日历算。档案没填就按
    //   country_code 推断；连国家都没有才落 UTC，并把 source 交出去告警。
    const healthProfile = healthRows[0] || null;
    return {
      healthCoverageRaw: {
        timezone: effectiveShopTimezone(healthProfile),
        timezoneSource: describeShopTimezone(healthProfile).source,
        presentDates: healthRows
          .map(row => row.event_date ? String(row.event_date).slice(0, 10) : null)
          .filter(Boolean),
      },
      sources: sourcesResult.rows.map(row => ({
        source: row.source,
        lastSyncedAt: row.last_synced_at,
        latestDataDate: row.latest_data_date,
      })),
      tokens: tokensResult.rows.map(row => ({
        appRole: row.app_role,
        expiresAt: row.expires_at,
        lastRefreshAt: row.last_refresh_at,
        refreshError: row.refresh_error,
        updatedAt: row.updated_at,
      })),
      syncStates: syncResult.rows.map(row => ({
        appRole: row.app_role,
        endpointKey: row.endpoint_key,
        lastSuccessAt: row.last_success_at,
        lastError: row.last_error,
        cursor: row.cursor_json || {},
      })),
    };
  }

  async getCampaignItemNames({ shopId, itemIds }) {
    const ids = (itemIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return new Map();
    const result = await this.pool.query(
      `SELECT p.item_id,p.item_name,p.item_sku,p.image_urls,s.region AS shop_region
       FROM shopee_products p
       LEFT JOIN shopee_shops s ON s.shop_id=p.shop_id
       WHERE p.shop_id=$1 AND p.item_id = ANY($2::bigint[])`,
      [shopId, ids],
    );
    return new Map(result.rows.map(row => {
      const itemId = Number(row.item_id);
      return [
        String(row.item_id),
        {
          itemName: row.item_name,
          itemSku: row.item_sku,
          ...productMediaFields({ region: row.shop_region, shopId, itemId, imageUrls: row.image_urls }),
        },
      ];
    }));
  }
}

module.exports = { ShopeeQueryRepository, canonicalBrandName };
