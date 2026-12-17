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

/** 接口字段里第一个像 URL 的值；平台不返回时就是 null。 */
function firstUrl(...values) {
  for (const value of values) {
    if (typeof value === 'string' && /^https?:\/\//i.test(value.trim())) return value.trim();
  }
  return null;
}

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
   * 这一天的明细（每条内容 / 每个达人）有没有同步过。
   *
   * ★ 按天表在明细表之前就有了 —— 老行只有加总、没有明细。
   *   明细有没有落过，记在 raw_json.details_synced 上（只标记 PLATFORM_API 的行）。
   */
  async detailsSynced({ shopId, eventDate }) {
    const result = await this.pool.query(
      `SELECT 1 AS present
         FROM shopee_affiliate_daily
        WHERE shop_id=$1 AND event_date=$2
          AND raw_json->>'data_source'='PLATFORM_API'
          AND raw_json->>'details_synced'='true'
        LIMIT 1`,
      [shopId, eventDate],
    );
    return Boolean(result.rows && result.rows.length);
  }

  /**
   * 一家店一天的内容明细（每条内容一行）。
   *
   * ★ 整天的明细一次换掉，而不是一条条加 —— 平台某天重算后，
   *   前一天还在榜上的内容可能不在了；只增不减会留下幽灵行。
   */
  async replaceContentRows({ shopId, eventDate, rows }) {
    await this.pool.query(
      'DELETE FROM shopee_affiliate_content_daily WHERE shop_id=$1 AND event_date=$2',
      [shopId, eventDate],
    );
    for (const row of rows || []) {
      const contentId = String(row.content_id ?? row.contentId ?? '');
      if (!contentId) continue;
      const postTime = Number(row.post_time);
      await this.pool.query(
        `INSERT INTO shopee_affiliate_content_daily
         (shop_id, event_date, content_id, channel, title, affiliate_name, affiliate_username,
          post_time, products, views, likes, comments, sales, orders, items_sold, cover_image_url,
          raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,now())
         ON CONFLICT (shop_id, event_date, content_id) DO UPDATE SET
          channel=EXCLUDED.channel, title=EXCLUDED.title,
          affiliate_name=EXCLUDED.affiliate_name, affiliate_username=EXCLUDED.affiliate_username,
          post_time=EXCLUDED.post_time, products=EXCLUDED.products,
          views=EXCLUDED.views, likes=EXCLUDED.likes, comments=EXCLUDED.comments,
          sales=EXCLUDED.sales, orders=EXCLUDED.orders, items_sold=EXCLUDED.items_sold,
          cover_image_url=COALESCE(EXCLUDED.cover_image_url, shopee_affiliate_content_daily.cover_image_url),
          raw_json=EXCLUDED.raw_json, synced_at=now()`,
        [
          shopId, eventDate, contentId,
          row.channel == null ? null : String(row.channel),
          row.content_title == null ? null : String(row.content_title),
          row.affiliate_name == null ? null : String(row.affiliate_name),
          row.affiliate_username == null ? null : String(row.affiliate_username),
          Number.isFinite(postTime) && postTime > 0 ? new Date(postTime * 1000).toISOString() : null,
          numberOrNull(row.products), numberOrNull(row.views),
          numberOrNull(row.likes), numberOrNull(row.comments),
          numberOrNull(row.sales), numberOrZero(row.orders), numberOrZero(row.items_sold),
          firstUrl(row.cover_image_url, row.cover_image, row.content_cover, row.cover, row.content_image, row.thumbnail),
          JSON.stringify(row),
        ],
      );
    }
    return (rows || []).length;
  }

  /**
   * 一家店一天的达人明细（每个达人一行）。
   */
  async replacePartnerRows({ shopId, eventDate, rows }) {
    await this.pool.query(
      'DELETE FROM shopee_affiliate_partner_daily WHERE shop_id=$1 AND event_date=$2',
      [shopId, eventDate],
    );
    for (const row of rows || []) {
      const affiliateId = String(row.affiliate_id ?? row.affiliateId ?? '');
      if (!affiliateId) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_partner_daily
         (shop_id, event_date, affiliate_id, affiliate_name, affiliate_username,
          sales, orders, items_sold, clicks, est_commission, roi, total_buyers, new_buyers, avatar_url,
          raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,now())
         ON CONFLICT (shop_id, event_date, affiliate_id) DO UPDATE SET
          affiliate_name=EXCLUDED.affiliate_name, affiliate_username=EXCLUDED.affiliate_username,
          sales=EXCLUDED.sales, orders=EXCLUDED.orders, items_sold=EXCLUDED.items_sold,
          clicks=EXCLUDED.clicks, est_commission=EXCLUDED.est_commission, roi=EXCLUDED.roi,
          total_buyers=EXCLUDED.total_buyers, new_buyers=EXCLUDED.new_buyers,
          avatar_url=COALESCE(EXCLUDED.avatar_url, shopee_affiliate_partner_daily.avatar_url),
          raw_json=EXCLUDED.raw_json, synced_at=now()`,
        [
          shopId, eventDate, affiliateId,
          row.affiliate_name == null ? null : String(row.affiliate_name),
          row.affiliate_username == null ? null : String(row.affiliate_username),
          numberOrNull(row.sales), numberOrZero(row.orders), numberOrZero(row.items_sold),
          numberOrZero(row.clicks), numberOrNull(row.est_commission), numberOrNull(row.roi),
          numberOrNull(row.total_buyers), numberOrNull(row.new_buyers),
          firstUrl(row.avatar_url, row.affiliate_avatar, row.affiliate_avatar_url, row.avatar),
          JSON.stringify(row),
        ],
      );
    }
    return (rows || []).length;
  }

  /**
   * 还没有封面的视频内容（每个内容一条）。
   *
   * ★ 只看 ShopeeVideo 且编号是纯数字的行 —— 直播内容没有分享页封面；
   *   失败过的（not_found）隔几天再试，别每次都去敲平台。
   */
  async listContentCoverCandidates({ shopIds = null, limit = 50, retry = false } = {}) {
    const result = await this.pool.query(
      `SELECT DISTINCT ON (c.content_id)
              c.content_id, c.shop_id, c.channel, c.affiliate_username,
              UPPER(COALESCE(s.region, 'ID')) AS region
         FROM shopee_affiliate_content_daily c
         LEFT JOIN shopee_affiliate_content_media m ON m.content_id = c.content_id
         LEFT JOIN shopee_shops s ON s.shop_id = c.shop_id
        WHERE ($1::bigint[] IS NULL OR c.shop_id = ANY($1::bigint[]))
          AND c.channel = 'ShopeeVideo'
          AND c.content_id ~ '^[0-9]{1,20}$'
          AND (
            m.content_id IS NULL
            OR (m.cover_image_url IS NULL AND (
              $3::boolean
              OR (m.status = 'failed' AND m.checked_at < now() - interval '1 day')
              OR (m.error = 'NO_VIDEO_ON_PAGE' AND m.checked_at < now() - interval '1 day')
              OR (m.status <> 'failed' AND m.checked_at < now() - interval '7 days')
            ))
          )
        ORDER BY c.content_id, c.event_date DESC
        LIMIT $2`,
      [shopIds, Math.max(1, Number(limit) || 50), retry === true],
    );
    return result.rows.map(row => ({
      contentId: String(row.content_id),
      shopId: row.shop_id == null ? null : Number(row.shop_id),
      channel: row.channel || null,
      affiliateUsername: row.affiliate_username || null,
      region: row.region ? String(row.region).toUpperCase() : 'ID',
    }));
  }

  /**
   * 记下一条内容的封面解析结果。
   * 已经拿到封面的，后续解析失败也不覆盖掉（COALESCE 保留旧图）。
   */
  async saveContentCover({
    contentId,
    shopId = null,
    channel = null,
    coverImageUrl = null,
    status = 'resolved',
    error = null,
  }) {
    const id = String(contentId == null ? '' : contentId).trim();
    if (!id) return;
    await this.pool.query(
      `INSERT INTO shopee_affiliate_content_media
         (content_id, shop_id, channel, cover_image_url, source, status, error, resolved_at, checked_at)
       VALUES ($1,$2,$3,$4,'SHOPEE_SHARE_PAGE',$5,$6,
               CASE WHEN $5 = 'resolved' THEN now() ELSE NULL END, now())
       ON CONFLICT (content_id) DO UPDATE SET
         shop_id = COALESCE(EXCLUDED.shop_id, shopee_affiliate_content_media.shop_id),
         channel = COALESCE(EXCLUDED.channel, shopee_affiliate_content_media.channel),
         cover_image_url = COALESCE(EXCLUDED.cover_image_url, shopee_affiliate_content_media.cover_image_url),
         status = CASE
                    WHEN shopee_affiliate_content_media.cover_image_url IS NOT NULL THEN shopee_affiliate_content_media.status
                    ELSE EXCLUDED.status
                  END,
         error = EXCLUDED.error,
         resolved_at = COALESCE(EXCLUDED.resolved_at, shopee_affiliate_content_media.resolved_at),
         checked_at = now()`,
      [
        id,
        shopId == null ? null : Number(shopId),
        channel == null ? null : String(channel),
        coverImageUrl || null,
        status,
        error == null ? null : String(error).slice(0, 200),
      ],
    );
  }

  /**
   * 记下这一天已经落过明细（只动接口同步来的那一行；导出导入的行不碰）。
   */
  async markDetailsSynced({ shopId, eventDate, contentCount, partnerCount }) {
    await this.pool.query(
      `UPDATE shopee_affiliate_daily
          SET raw_json = raw_json || jsonb_build_object(
                'details_synced', true,
                'detail_content_rows', $3::int,
                'detail_affiliate_rows', $4::int)
        WHERE shop_id=$1 AND event_date=$2
          AND raw_json->>'data_source'='PLATFORM_API'`,
      [shopId, eventDate, Number(contentCount) || 0, Number(partnerCount) || 0],
    );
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
