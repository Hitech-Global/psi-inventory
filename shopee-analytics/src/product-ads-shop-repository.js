'use strict';

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function numberOrZero(value) {
  return numberOrNull(value) ?? 0;
}

function shopScope({ shopId, shopIds }, column = 'shop_id') {
  if (Array.isArray(shopIds) && shopIds.length) {
    return { clause: `${column}=ANY($1::bigint[])`, params: [shopIds], startIndex: 2 };
  }
  return { clause: `${column}=$${1}`, params: [shopId], startIndex: 2 };
}

class ShopeeProductAdsShopRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  async upsertMany({ shopId, rows = [], queryable = this.pool }) {
    if (!rows.length) return { rowCount: 0 };
    const payload = rows.map(row => ({
      event_date: row.eventDate,
      impressions: numberOrZero(row.impressions),
      clicks: numberOrZero(row.clicks),
      ctr: numberOrNull(row.ctr),
      direct_orders: numberOrZero(row.directOrders),
      broad_orders: numberOrZero(row.broadOrders),
      direct_units: numberOrZero(row.directUnits),
      broad_units: numberOrZero(row.broadUnits),
      direct_cvr: numberOrNull(row.directCvr),
      broad_cvr: numberOrNull(row.broadCvr),
      direct_gmv: numberOrNull(row.directGmv),
      broad_gmv: numberOrNull(row.broadGmv),
      expense: numberOrNull(row.expense),
      cpc: numberOrNull(row.cpc),
      cost_per_conversion: numberOrNull(row.costPerConversion),
      cost_per_direct_conversion: numberOrNull(row.costPerDirectConversion),
      direct_roas: numberOrNull(row.directRoas),
      broad_roas: numberOrNull(row.broadRoas),
      direct_acos: numberOrNull(row.directAcos),
      broad_acos: numberOrNull(row.broadAcos),
      raw_json: row.raw || {},
    }));

    await queryable.query(
      `INSERT INTO shopee_product_ads_shop_daily
        (shop_id,event_date,impressions,clicks,ctr,direct_orders,broad_orders,direct_units,broad_units,direct_cvr,broad_cvr,direct_gmv,broad_gmv,expense,cpc,cost_per_conversion,cost_per_direct_conversion,direct_roas,broad_roas,direct_acos,broad_acos,raw_json,synced_at)
       SELECT $1,x.event_date,x.impressions,x.clicks,x.ctr,x.direct_orders,x.broad_orders,x.direct_units,x.broad_units,x.direct_cvr,x.broad_cvr,x.direct_gmv,x.broad_gmv,x.expense,x.cpc,x.cost_per_conversion,x.cost_per_direct_conversion,x.direct_roas,x.broad_roas,x.direct_acos,x.broad_acos,x.raw_json,now()
       FROM jsonb_to_recordset($2::jsonb) AS x(
         event_date date,
         impressions bigint,
         clicks bigint,
         ctr numeric,
         direct_orders bigint,
         broad_orders bigint,
         direct_units bigint,
         broad_units bigint,
         direct_cvr numeric,
         broad_cvr numeric,
         direct_gmv numeric,
         broad_gmv numeric,
         expense numeric,
         cpc numeric,
         cost_per_conversion numeric,
         cost_per_direct_conversion numeric,
         direct_roas numeric,
         broad_roas numeric,
         direct_acos numeric,
         broad_acos numeric,
         raw_json jsonb
       )
       ON CONFLICT (shop_id,event_date) DO UPDATE SET
         impressions=EXCLUDED.impressions,
         clicks=EXCLUDED.clicks,
         ctr=EXCLUDED.ctr,
         direct_orders=EXCLUDED.direct_orders,
         broad_orders=EXCLUDED.broad_orders,
         direct_units=EXCLUDED.direct_units,
         broad_units=EXCLUDED.broad_units,
         direct_cvr=EXCLUDED.direct_cvr,
         broad_cvr=EXCLUDED.broad_cvr,
         direct_gmv=EXCLUDED.direct_gmv,
         broad_gmv=EXCLUDED.broad_gmv,
         expense=EXCLUDED.expense,
         cpc=EXCLUDED.cpc,
         cost_per_conversion=EXCLUDED.cost_per_conversion,
         cost_per_direct_conversion=EXCLUDED.cost_per_direct_conversion,
         direct_roas=EXCLUDED.direct_roas,
         broad_roas=EXCLUDED.broad_roas,
         direct_acos=EXCLUDED.direct_acos,
         broad_acos=EXCLUDED.broad_acos,
         raw_json=EXCLUDED.raw_json,
         synced_at=now()`,
      [shopId, JSON.stringify(payload)],
    );
    return { rowCount: rows.length };
  }

  async hourlySummary({ shopId, shopIds, startDate, endDate, byShop = false }) {
    const scope = shopScope({ shopId, shopIds });
    const dateStart = scope.startIndex;
    const dateEnd = scope.startIndex + 1;
    const result = await this.pool.query(
      `SELECT ${byShop ? 'shop_id,' : ''} hour,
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
       WHERE ${scope.clause} AND event_date BETWEEN $${dateStart} AND $${dateEnd}
       GROUP BY ${byShop ? 'shop_id,' : ''} hour
       ORDER BY ${byShop ? 'shop_id,' : ''} hour`,
      [...scope.params, startDate, endDate],
    );
    return result.rows.map(row => {
      const impressions = Number(row.impressions || 0);
      const clicks = Number(row.clicks || 0);
      const expense = row.expense == null ? null : Number(row.expense);
      const broadGmv = row.broad_gmv == null ? null : Number(row.broad_gmv);
      const directGmv = row.direct_gmv == null ? null : Number(row.direct_gmv);
      const broadOrders = Number(row.broad_orders || 0);
      const directOrders = Number(row.direct_orders || 0);
      return {
        ...(byShop ? { shopId: Number(row.shop_id) } : {}),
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

  async list({ shopId, shopIds, startDate, endDate }) {
    const scope = shopScope({ shopId, shopIds });
    const dateStart = scope.startIndex;
    const dateEnd = scope.startIndex + 1;
    const result = await this.pool.query(
      `SELECT shop_id,event_date::text AS event_date,impressions,clicks,ctr,direct_orders,broad_orders,direct_units,broad_units,direct_cvr,broad_cvr,direct_gmv,broad_gmv,expense,cpc,cost_per_conversion,cost_per_direct_conversion,direct_roas,broad_roas,direct_acos,broad_acos,raw_json,synced_at
       FROM shopee_product_ads_shop_daily
       WHERE ${scope.clause} AND event_date BETWEEN $${dateStart} AND $${dateEnd}
       ORDER BY event_date ASC,shop_id ASC`,
      [...scope.params, startDate, endDate],
    );
    return result.rows;
  }

  async listShopCurrencies({ shopIds }) {
    if (!Array.isArray(shopIds) || !shopIds.length) return [];
    const result = await this.pool.query(
      `SELECT shop_id,country_code,currency FROM shopee_shop_profiles WHERE shop_id=ANY($1::bigint[])`,
      [shopIds],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      countryCode: row.country_code || null,
      currency: row.currency || null,
    }));
  }

  async dataStatus({ shopId, shopIds, startDate, endDate }) {
    const scope = shopScope({ shopId, shopIds });
    const dateStart = scope.startIndex;
    const dateEnd = scope.startIndex + 1;
    const endpoints = [
      'adsAllCpcDailyPerformance', 'adsDailyPerformance:manual',
      'adsHourlyPerformance:manual', 'adsCampaignSettings',
      'adsCampaignSettings:manual', 'adsGmsCampaignPerformance',
      'adsGmsItemPerformance', 'adsRecommendedRoi', 'adsDeletedGmsItems',
    ];
    const [snapshots, latestSnapshot, tables] = await Promise.all([
      this.pool.query(
        `SELECT endpoint_key,COUNT(*)::int AS snapshot_count,MAX(synced_at) AS last_synced_at,
                MAX(event_date_to)::text AS latest_data_date
         FROM shopee_raw_api_snapshots
         WHERE ${scope.clause} AND app_role='ADS'
           AND event_date_from <= $${dateEnd}::date AND event_date_to >= $${dateStart}::date
           AND endpoint_key = ANY($${dateEnd + 1}::text[])
         GROUP BY endpoint_key`,
        [...scope.params, startDate, endDate, endpoints],
      ),
      this.pool.query(
        `SELECT shop_id,endpoint_key,request_json,response_json,synced_at,event_date_from::text AS event_date_from,event_date_to::text AS event_date_to
         FROM shopee_raw_api_snapshots
         WHERE ${scope.clause} AND app_role='ADS' AND endpoint_key='adsAllCpcDailyPerformance'
           AND event_date_from <= $${dateEnd}::date AND event_date_to >= $${dateStart}::date
         ORDER BY synced_at DESC LIMIT 1`,
        [...scope.params, startDate, endDate],
      ),
      this.pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM shopee_product_ads_shop_daily WHERE ${scope.clause} AND event_date BETWEEN $${dateStart} AND $${dateEnd}) AS shop_daily_rows,
           (SELECT COUNT(*)::int FROM shopee_ad_campaign_daily WHERE ${scope.clause} AND event_date BETWEEN $${dateStart} AND $${dateEnd}) AS campaign_daily_rows,
           (SELECT COUNT(*)::int FROM shopee_ad_campaign_hourly WHERE ${scope.clause} AND event_date BETWEEN $${dateStart} AND $${dateEnd}) AS campaign_hourly_rows,
           (SELECT COUNT(*)::int FROM shopee_ad_item_daily WHERE ${scope.clause} AND event_date BETWEEN $${dateStart} AND $${dateEnd}) AS item_daily_rows,
           (SELECT COUNT(*)::int FROM shopee_ad_campaign_setting_history WHERE ${scope.clause}) AS setting_snapshots`,
        [...scope.params, startDate, endDate],
      ),
    ]);
    const latest = latestSnapshot.rows[0] || null;
    const response = latest && latest.response_json && typeof latest.response_json === 'object' ? latest.response_json : {};
    return {
      snapshots: snapshots.rows.map(row => ({
        endpointKey: row.endpoint_key,
        snapshotCount: Number(row.snapshot_count || 0),
        lastSyncedAt: row.last_synced_at,
        latestDataDate: row.latest_data_date,
      })),
      latestSnapshot: latest ? {
        shopId: Number(latest.shop_id),
        endpointKey: latest.endpoint_key,
        request: latest.request_json || {},
        requestId: response.request_id || null,
        warning: response.warning || null,
        syncedAt: latest.synced_at,
        eventDateFrom: latest.event_date_from,
        eventDateTo: latest.event_date_to,
      } : null,
      tables: Object.fromEntries(Object.entries(tables.rows[0] || {}).map(([key, value]) => [key, Number(value || 0)])),
    };
  }

  /**
   * 店铺的广告花费，拆成「能归因的」与「归不了因的」。
   *
   * ★ 店铺级那一行（get_all_cpc_ads_daily_performance）是**这家店广告的总账**：
   *   商品广告、GMV Max，还有店里其它格式的广告（店铺广告、直播广告、品牌广告…），
   *   平台把它们**算在一起**。
   * ★ 而能一份份列出来的只有商品级活动与 GMS ——
   *   其它格式没有端点，也没有格式维度。
   * ★ 所以差额就是「归不了因的那部分」。
   *   这不是我们漏了 —— 是平台没有给这一维。
   *
   * @returns {Promise<{productAds: object, gms: object, unattributed: object}>}
   */
  async attribution({ shopId, shopIds, startDate, endDate, byShop = false }) {
    const scope = shopScope({ shopId, shopIds }, 'd.shop_id');
    const dateStart = scope.startIndex;
    const dateEnd = scope.startIndex + 1;
    const result = await this.pool.query(
      `SELECT ${byShop ? 'd.shop_id,' : ''} c.campaign_type_normalized AS campaign_type,
              COALESCE(SUM(d.expense), 0) AS expense,
              COALESCE(SUM(d.impressions), 0) AS impressions,
              COALESCE(SUM(d.clicks), 0) AS clicks
         FROM shopee_ad_campaign_daily d
         JOIN shopee_ad_campaigns c
           ON c.shop_id = d.shop_id AND c.campaign_id = d.campaign_id
        WHERE ${scope.clause} AND d.event_date BETWEEN $${dateStart} AND $${dateEnd}
        GROUP BY ${byShop ? 'd.shop_id,' : ''} c.campaign_type_normalized`,
      [...scope.params, startDate, endDate],
    );
    const rows = result.rows.map(row => ({
      ...(byShop ? { shopId: Number(row.shop_id) } : {}),
      campaignType: String(row.campaign_type || '').toUpperCase() === 'GMS' ? 'gms' : 'productAds',
      expense: Number(row.expense || 0),
      impressions: Number(row.impressions || 0),
      clicks: Number(row.clicks || 0),
    }));
    if (byShop) return rows;
    const productAds = { expense: 0, impressions: 0, clicks: 0 };
    const gms = { expense: 0, impressions: 0, clicks: 0 };
    for (const row of rows) {
      const bucket = row.campaignType === 'gms' ? gms : productAds;
      bucket.expense += row.expense;
      bucket.impressions += row.impressions;
      bucket.clicks += row.clicks;
    }
    return { productAds, gms };
  }
}

function ratio(numerator, denominator) {
  const n = Number(numerator || 0);
  const d = Number(denominator || 0);
  return d ? n / d : 0;
}

function summarizeProductAdsRows(rows = []) {
  const totals = rows.reduce((acc, row) => {
    acc.impressions += Number(row.impressions || 0);
    acc.clicks += Number(row.clicks || 0);
    acc.directOrders += Number(row.direct_orders ?? row.directOrders ?? 0);
    acc.broadOrders += Number(row.broad_orders ?? row.broadOrders ?? 0);
    acc.directUnits += Number(row.direct_units ?? row.directUnits ?? 0);
    acc.broadUnits += Number(row.broad_units ?? row.broadUnits ?? 0);
    acc.directGmv += Number(row.direct_gmv ?? row.directGmv ?? 0);
    acc.broadGmv += Number(row.broad_gmv ?? row.broadGmv ?? 0);
    acc.expense += Number(row.expense || 0);
    for (const key of ['addToCart','voucherAmount','voucheredSales']) {
      if (row[key] === null || row[key] === undefined) acc[key + 'Complete'] = false;
      else acc[key] += Number(row[key] || 0);
    }
    return acc;
  }, {
    impressions: 0,
    clicks: 0,
    directOrders: 0,
    broadOrders: 0,
    directUnits: 0,
    broadUnits: 0,
    directGmv: 0,
    broadGmv: 0,
    expense: 0,
    addToCart: 0, voucherAmount: 0, voucheredSales: 0,
    addToCartComplete: rows.length > 0, voucherAmountComplete: rows.length > 0, voucheredSalesComplete: rows.length > 0,
  });
  return {
    ...totals,
    ctr: ratio(totals.clicks, totals.impressions),
    directCvr: ratio(totals.directOrders, totals.clicks),
    broadCvr: ratio(totals.broadOrders, totals.clicks),
    directRoas: ratio(totals.directGmv, totals.expense),
    broadRoas: ratio(totals.broadGmv, totals.expense),
    cpc: ratio(totals.expense, totals.clicks),
    costPerConversion: ratio(totals.expense, totals.broadOrders),
    costPerDirectConversion: ratio(totals.expense, totals.directOrders),
    broadAcos: ratio(totals.expense, totals.broadGmv),
    directAcos: ratio(totals.expense, totals.directGmv),
    addToCart: totals.addToCartComplete ? totals.addToCart : null,
    addToCartRate: totals.addToCartComplete ? ratio(totals.addToCart, totals.clicks) : null,
    voucherAmount: totals.voucherAmountComplete ? totals.voucherAmount : null,
    voucheredSales: totals.voucheredSalesComplete ? totals.voucheredSales : null,
  };
}

module.exports = { ShopeeProductAdsShopRepository, summarizeProductAdsRows };
