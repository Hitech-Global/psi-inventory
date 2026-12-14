'use strict';

/**
 * 联盟营销的按天数据。
 *
 * ★ 这张表以前只有卖家中心导出的那些行 ——
 *   现在 AMS 应用授权后，同步来的数据也写进同一张表。
 * ★ 同一张表有两个来源，所以要分得清哪一行是哪来的：
 *   同步来的写在 raw_json 里（data_source 记在那一段），
 *   而导入的那些行的 raw_json 是卖家中心报表的原样。
 *   页面要说清这一点：数是一样的数，来源不同、更新节奏不同。
 */

const { numberOrNull, numberOrZero } = require('./sync-ams');

class ShopeeAffiliateRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  /**
   * 写一天。
   *
   * ★ free_samples 与 content_viewers 平台都没有给，
   *   所以写 null（不知道），不是 0 ——
   *   0 会被读成「那天没有样品、没有观众」。
   */
  async upsertDaily({ shopId, eventDate, shop, content, affiliate }) {
    await this.pool.query(
      `INSERT INTO shopee_affiliate_daily
       (shop_id, event_date, gmv, orders, units, commission, free_samples,
        content_views, content_viewers, product_clicks, raw_json, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,now())
       ON CONFLICT (shop_id, event_date) DO UPDATE SET
        gmv=EXCLUDED.gmv,
        orders=EXCLUDED.orders,
        units=EXCLUDED.units,
        commission=EXCLUDED.commission,
        free_samples=EXCLUDED.free_samples,
        content_views=EXCLUDED.content_views,
        content_viewers=EXCLUDED.content_viewers,
        product_clicks=EXCLUDED.product_clicks,
        raw_json=EXCLUDED.raw_json,
        synced_at=now()`,
      [
        shopId,
        eventDate,
        numberOrNull(shop.gmv),
        numberOrZero(shop.orders),
        numberOrZero(shop.units),
        numberOrNull(shop.commission),
        numberOrNull(shop.freeSamples),
        numberOrZero(content.contentViews),
        numberOrNull(content.contentViewers),
        numberOrZero(shop.productClicks),
        JSON.stringify({
          data_source: 'PLATFORM_API',
          source: 'v2.ams',
          roi: numberOrNull(shop.roi),
          buyers: numberOrZero(shop.buyers),
          new_buyers: numberOrZero(shop.newBuyers),
          content_likes: numberOrZero(content.contentLikes),
          content_comments: numberOrZero(content.contentComments),
          content_orders: numberOrZero(content.contentOrders),
          content_items_sold: numberOrZero(content.contentItemsSold),
          content_count: numberOrZero(content.contentCount),
          affiliate_count: numberOrZero(affiliate.affiliateCount),
          affiliate_sales: numberOrZero(affiliate.affiliateSales),
          affiliate_orders: numberOrZero(affiliate.affiliateOrders),
          affiliate_clicks: numberOrZero(affiliate.affiliateClicks),
          affiliate_commission: numberOrZero(affiliate.affiliateCommission),
          shop_raw: shop.raw || {},
        }),
      ],
    );
  }

  /**
   * 这一天有没有数。
   *
   * ★ 补洞时先问这个 ——
   *   AMS 的真值一旦落库就不再变，重抓只是把同样的数覆盖一遍；
   *   而「平台还没算到那一天」只能靠真调用试出来，库里当然没有，
   *   所以先查库能省掉绝大部分 API 调用。
   */
  async hasDaily({ shopId, eventDate }) {
    const result = await this.pool.query(
      `SELECT 1 AS present
         FROM shopee_affiliate_daily
        WHERE shop_id=$1 AND event_date=$2
        LIMIT 1`,
      [shopId, eventDate],
    );
    return Boolean(result.rows && result.rows.length);
  }

  /**
   * 这家店的联盟营销数据覆盖到哪天。
   */
  async coverage({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT count(*)::int AS total_rows,
              count(DISTINCT shop_id)::int AS shops,
              min(event_date)::text AS first_date,
              max(event_date)::text AS last_date
         FROM shopee_affiliate_daily
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))`,
      [shopIds],
    );
    const row = result.rows[0] || {};
    return {
      totalRows: Number(row.total_rows) || 0,
      shops: Number(row.shops) || 0,
      firstDate: row.first_date || null,
      lastDate: row.last_date || null,
    };
  }
}

module.exports = { ShopeeAffiliateRepository };
