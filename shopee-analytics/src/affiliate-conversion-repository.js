'use strict';

function numericOrNull(value) {
  if (value === null || value === undefined || value === '' || value === '--') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function timestampOrNull(value) {
  if (value === null || value === undefined || value === '' || value === '--') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return timestampOrNull(Number(text));
  const normalized = text.replace(' ', 'T');
  const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

class ShopeeAffiliateConversionRepository {
  constructor({ pool }) {
    this.pool = pool;
  }

  async upsertRange({ shopId, rows }) {
    if (!this.pool) throw new Error('pool is required');
    // Upsert only: an empty or partially delayed API response must never erase
    // conversion rows that were already collected.
    let written = 0;
    for (const row of rows || []) {
      const orderSn = String(row.order_sn ?? row.orderSn ?? '').trim();
      if (!orderSn) continue;
      const affiliateId = String(row.affiliate_id ?? row.affiliateId ?? '');
      const values = [
        shopId,
        row.eventDate,
        orderSn,
        affiliateId,
        row.affiliate_name ?? null,
        row.affiliate_username ?? null,
        row.channel ?? null,
        row.order_type ?? null,
        row.order_status ?? null,
        row.verified_status ?? null,
        row.buyer_status ?? null,
        timestampOrNull(row.place_order_time),
        timestampOrNull(row.order_completed_time),
        timestampOrNull(row.conversion_completed_time),
        numericOrNull(row.order_brand_commission),
        row.linked_mcn ?? null,
        row.campaign_partner ?? null,
        JSON.stringify(Array.isArray(row.items) ? row.items : []),
        JSON.stringify(row),
      ];
      await this.pool.query(
        `INSERT INTO shopee_affiliate_conversion
         (shop_id,event_date,order_sn,affiliate_id,affiliate_name,affiliate_username,channel,
          order_type,order_status,verified_status,buyer_status,place_order_time,order_completed_time,
          conversion_completed_time,order_brand_commission,linked_mcn,campaign_partner,items,raw_json)
         VALUES ($1,$2::date,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19::jsonb)
         ON CONFLICT (shop_id, order_sn, affiliate_id) DO UPDATE SET
           event_date=EXCLUDED.event_date,
           affiliate_name=EXCLUDED.affiliate_name,
           affiliate_username=EXCLUDED.affiliate_username,
           channel=EXCLUDED.channel,
           order_type=EXCLUDED.order_type,
           order_status=EXCLUDED.order_status,
           verified_status=EXCLUDED.verified_status,
           buyer_status=EXCLUDED.buyer_status,
           place_order_time=EXCLUDED.place_order_time,
           order_completed_time=EXCLUDED.order_completed_time,
           conversion_completed_time=EXCLUDED.conversion_completed_time,
           order_brand_commission=EXCLUDED.order_brand_commission,
           linked_mcn=EXCLUDED.linked_mcn,
           campaign_partner=EXCLUDED.campaign_partner,
           items=EXCLUDED.items,
           raw_json=EXCLUDED.raw_json,
           synced_at=now()`,
        values,
      );
      written += 1;
    }
    return written;
  }

  async listPartnerChannels({ shopId, affiliateUsername = null, affiliateId = null, affiliateName = null }) {
    const result = await this.pool.query(
      `SELECT channel,
              count(DISTINCT order_sn)::int AS orders,
              sum(order_brand_commission) AS commission,
              min(event_date)::text AS first_date,
              max(event_date)::text AS last_date
         FROM shopee_affiliate_conversion
        WHERE shop_id=$1
          AND (
            ($2::text IS NOT NULL AND lower(affiliate_username)=lower($2))
            OR ($2::text IS NULL AND $3::text IS NOT NULL AND affiliate_id=$3::text)
            OR ($2::text IS NULL AND $3::text IS NULL AND lower(affiliate_name)=lower($4))
          )
        GROUP BY channel
        ORDER BY count(DISTINCT order_sn) DESC, channel NULLS LAST`,
      [shopId, affiliateUsername || null, affiliateId || null, affiliateName || null],
    );
    return result.rows.map(row => ({
      channel: row.channel || null,
      orders: Number(row.orders) || 0,
      commission: numericOrNull(row.commission),
      firstDate: row.first_date || null,
      lastDate: row.last_date || null,
    }));
  }
}

module.exports = { ShopeeAffiliateConversionRepository, timestampOrNull };
