'use strict';

class ShopeeShopBiRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  /**
   * 这些数是同步来的，还是一次导入进来的。
   *
   * ★ 页面上要标出「这个数是导进来的，只到某一天」——
   *   而表里没有写来源，得从写入的痕迹上看：
   *   一次导入把一批行在**同一瞬间**写进去，
   *   所以写入时刻挨得极近；同步是每天一次，时刻各不相干。
   */
  async importFacts({ shopId, startDate, endDate } = {}) {
    const result = await this.pool.query(
      `SELECT
         count(*)::int AS row_count,
         count(DISTINCT date_trunc('second', synced_at))::int AS distinct_writes,
         COALESCE(EXTRACT(EPOCH FROM (max(synced_at) - min(synced_at))), 0)::float AS write_span_seconds,
         max(synced_at) AS latest_write_at,
         max(event_date) AS last_data_date,
         -- ★ 这一批数是从哪儿来的 ——
         --   表里写着来源，比从写入痕迹猜要准：
         --   写入痕迹只能看出「是一次性写完的」，
         --   而一次同步也可能碰上网络中断写了两批。
         count(*) FILTER (WHERE data_source='SELLER_CENTRE_EXPORT')::int AS exported_rows,
         count(*) FILTER (WHERE data_source='PLATFORM_API')::int AS api_rows
       FROM shopee_shop_bi_daily
       WHERE ($1::bigint IS NULL OR shop_id=$1)
         AND ($2::date IS NULL OR event_date >= $2::date)
         AND ($3::date IS NULL OR event_date <= $3::date)`,
      [shopId || null, startDate || null, endDate || null],
    );
    const row = result.rows[0] || {};
    return {
      rowCount: Number(row.row_count || 0),
      distinctWrites: Number(row.distinct_writes || 0),
      writeSpanSeconds: Number(row.write_span_seconds || 0),
      latestWriteAt: row.latest_write_at || null,
      lastDataDate: row.last_data_date || null,
      exportedRows: Number(row.exported_rows || 0),
      apiRows: Number(row.api_rows || 0),
    };
  }

  async upsertDaily({ eventDate, detail }) {
    await this.pool.query(
      `INSERT INTO shopee_shop_bi_daily
       (shop_id, event_date, sales, orders, units_sold, product_clicks, product_views,
        unique_visitors, item_conversion_rate, order_conversion_rate, voucher_sales,
        voucher_buyers, voucher_usage_rate, voucher_cir, voucher_cost,
        data_source, raw_json, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'PLATFORM_API',$16::jsonb,now())
       ON CONFLICT (shop_id, event_date, order_status) DO UPDATE SET
        sales=EXCLUDED.sales,
        orders=EXCLUDED.orders,
        units_sold=EXCLUDED.units_sold,
        product_clicks=EXCLUDED.product_clicks,
        product_views=EXCLUDED.product_views,
        unique_visitors=EXCLUDED.unique_visitors,
        item_conversion_rate=EXCLUDED.item_conversion_rate,
        order_conversion_rate=EXCLUDED.order_conversion_rate,
        voucher_sales=EXCLUDED.voucher_sales,
        voucher_buyers=EXCLUDED.voucher_buyers,
        voucher_usage_rate=EXCLUDED.voucher_usage_rate,
        voucher_cir=EXCLUDED.voucher_cir,
        voucher_cost=EXCLUDED.voucher_cost,
        data_source=EXCLUDED.data_source,
        raw_json=EXCLUDED.raw_json,
        synced_at=now()`,
      [
        detail.shopId, eventDate, detail.sales, detail.orders, detail.unitsSold,
        detail.productClicks, detail.productViews, detail.uniqueVisitors,
        detail.itemConversionRate, detail.orderConversionRate, detail.voucherSales,
        detail.voucherBuyers, detail.voucherUsageRate, detail.voucherCir,
        detail.voucherCost, JSON.stringify(detail.raw || {}),
      ],
    );
  }

  /**
   * 每家店最新的一天的店铺经营数据。
   *
   * 「最新」是每家店自己最新的一天 —— 有的店昨天没同步，
   * 那它最新的一天就停在前天。把它写出来，读者才知道拿到的数是哪天的。
   */
  async listLatest({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT DISTINCT ON (shop_id) *
       FROM shopee_shop_bi_daily
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
       ORDER BY shop_id, event_date DESC`,
      [shopIds],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date,
      sales: row.sales === null ? null : Number(row.sales),
      orders: row.orders === null ? null : Number(row.orders),
      unitsSold: row.units_sold === null ? null : Number(row.units_sold),
      productClicks: row.product_clicks === null ? null : Number(row.product_clicks),
      productViews: row.product_views === null ? null : Number(row.product_views),
      uniqueVisitors: row.unique_visitors === null ? null : Number(row.unique_visitors),
      itemConversionRate: row.item_conversion_rate === null ? null : Number(row.item_conversion_rate),
      orderConversionRate: row.order_conversion_rate === null ? null : Number(row.order_conversion_rate),
      voucherSales: row.voucher_sales === null ? null : Number(row.voucher_sales),
      voucherBuyers: row.voucher_buyers === null ? null : Number(row.voucher_buyers),
      voucherUsageRate: row.voucher_usage_rate === null ? null : Number(row.voucher_usage_rate),
      voucherCir: row.voucher_cir === null ? null : Number(row.voucher_cir),
      voucherCost: row.voucher_cost === null ? null : Number(row.voucher_cost),
      // ★ 卖家中心「店铺数据（Shop Statistics）」报表导入的扩展指标 ——
      //   库里早就有这些列，之前仓储没读出来，前端因此一直没显示。
      salesPerOrder: row.sales_per_order === null ? null : Number(row.sales_per_order),
      cancelledOrders: row.cancelled_orders === null ? null : Number(row.cancelled_orders),
      cancelledSales: row.cancelled_sales === null ? null : Number(row.cancelled_sales),
      returnedOrders: row.returned_orders === null ? null : Number(row.returned_orders),
      returnedSales: row.returned_sales === null ? null : Number(row.returned_sales),
      buyers: row.buyers === null ? null : Number(row.buyers),
      newBuyers: row.new_buyers === null ? null : Number(row.new_buyers),
      existingBuyers: row.existing_buyers === null ? null : Number(row.existing_buyers),
      potentialBuyers: row.potential_buyers === null ? null : Number(row.potential_buyers),
      repeatPurchaseRate: row.repeat_purchase_rate === null ? null : Number(row.repeat_purchase_rate),
    }));
  }

  /**
   * 某一家店最近若干天的每日数据 —— 从新到旧。
   */
  async listDaily({ shopId, limit = 30 } = {}) {
    const result = await this.pool.query(
      `SELECT * FROM shopee_shop_bi_daily
       WHERE shop_id = $1
       ORDER BY event_date DESC
       LIMIT $2`,
      [shopId, limit],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date,
      sales: row.sales === null ? null : Number(row.sales),
      orders: row.orders === null ? null : Number(row.orders),
      unitsSold: row.units_sold === null ? null : Number(row.units_sold),
      productClicks: row.product_clicks === null ? null : Number(row.product_clicks),
      productViews: row.product_views === null ? null : Number(row.product_views),
      uniqueVisitors: row.unique_visitors === null ? null : Number(row.unique_visitors),
      itemConversionRate: row.item_conversion_rate === null ? null : Number(row.item_conversion_rate),
      orderConversionRate: row.order_conversion_rate === null ? null : Number(row.order_conversion_rate),
      voucherSales: row.voucher_sales === null ? null : Number(row.voucher_sales),
      voucherUsageRate: row.voucher_usage_rate === null ? null : Number(row.voucher_usage_rate),
      salesPerOrder: row.sales_per_order === null ? null : Number(row.sales_per_order),
      cancelledOrders: row.cancelled_orders === null ? null : Number(row.cancelled_orders),
      cancelledSales: row.cancelled_sales === null ? null : Number(row.cancelled_sales),
      returnedOrders: row.returned_orders === null ? null : Number(row.returned_orders),
      returnedSales: row.returned_sales === null ? null : Number(row.returned_sales),
      buyers: row.buyers === null ? null : Number(row.buyers),
      newBuyers: row.new_buyers === null ? null : Number(row.new_buyers),
      existingBuyers: row.existing_buyers === null ? null : Number(row.existing_buyers),
      potentialBuyers: row.potential_buyers === null ? null : Number(row.potential_buyers),
      repeatPurchaseRate: row.repeat_purchase_rate === null ? null : Number(row.repeat_purchase_rate),
    }));
  }

  /**
   * 有多少天数据、覆盖到哪天 —— 用来说明「这项能力我们拿到了多少」。
   */
  async coverage({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT shop_id, count(*)::int AS days, min(event_date) AS first_date, max(event_date) AS last_date
       FROM shopee_shop_bi_daily
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
       GROUP BY shop_id`,
      [shopIds],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      days: row.days,
      firstDate: row.first_date,
      lastDate: row.last_date,
    }));
  }
}

module.exports = { ShopeeShopBiRepository };
