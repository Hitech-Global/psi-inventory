'use strict';

/**
 * 订单费用明细的落库层。
 *
 * ★ 存的是平台原值：raw_json 是接口原始响应，fee_groups 是按平台字段
 *   分组后的行（与页面同一口径），那几列金额是抄来的副本，方便汇总查询。
 * ★ 抓不到就**不写**：宁可这一行空着，也不能写一个凑出来的数。
 */

class ShopeeOrderFeeRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  /**
   * 写一笔费用。
   * 同一笔订单重复抓（状态变了、或者每天刷新）会覆盖成最新的那次。
   */
  async upsertFee({
    shopId,
    orderSn,
    orderStatus = null,
    currency = null,
    rawJson = {},
    feeGroups = [],
    itemFees = [],
    core = {},
    orderStatusAtFetch = null,
    fetchedAt = null,
    source = '/api/v2/payment/get_escrow_detail',
  }) {
    const result = await this.pool.query(
      `INSERT INTO shopee_order_fees
       (shop_id, order_sn, order_status, currency,
        buyer_total_amount, escrow_amount, commission_fee, service_fee,
        seller_transaction_fee, order_ams_commission_fee,
        buyer_paid_shipping_fee, actual_shipping_fee,
        fee_groups, item_fees, raw_json, source, order_status_at_fetch, fetched_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16,$17,
               COALESCE($18::timestamptz, now()))
       ON CONFLICT (shop_id, order_sn) DO UPDATE SET
        order_status=EXCLUDED.order_status,
        currency=EXCLUDED.currency,
        buyer_total_amount=EXCLUDED.buyer_total_amount,
        escrow_amount=EXCLUDED.escrow_amount,
        commission_fee=EXCLUDED.commission_fee,
        service_fee=EXCLUDED.service_fee,
        seller_transaction_fee=EXCLUDED.seller_transaction_fee,
        order_ams_commission_fee=EXCLUDED.order_ams_commission_fee,
        buyer_paid_shipping_fee=EXCLUDED.buyer_paid_shipping_fee,
        actual_shipping_fee=EXCLUDED.actual_shipping_fee,
        fee_groups=EXCLUDED.fee_groups,
        item_fees=EXCLUDED.item_fees,
        raw_json=EXCLUDED.raw_json,
        source=EXCLUDED.source,
        order_status_at_fetch=EXCLUDED.order_status_at_fetch,
        fetched_at=EXCLUDED.fetched_at`,
      [
        shopId,
        orderSn,
        orderStatus,
        currency,
        core.buyerTotalAmount ?? null,
        core.escrowAmount ?? null,
        core.commissionFee ?? null,
        core.serviceFee ?? null,
        core.sellerTransactionFee ?? null,
        core.orderAmsCommissionFee ?? null,
        core.buyerPaidShippingFee ?? null,
        core.actualShippingFee ?? null,
        JSON.stringify(feeGroups || []),
        JSON.stringify(itemFees || []),
        JSON.stringify(rawJson || {}),
        source,
        orderStatusAtFetch,
        fetchedAt,
      ],
    );
    return result.rowCount;
  }

  /** 取一笔已存的费用。库里没有返回 null。 */
  async getFee({ shopId, orderSn }) {
    const result = await this.pool.query(
      `SELECT shop_id, order_sn, order_status, currency,
              buyer_total_amount, escrow_amount, commission_fee, service_fee,
              seller_transaction_fee, order_ams_commission_fee,
              buyer_paid_shipping_fee, actual_shipping_fee,
              fee_groups, item_fees, raw_json, source, order_status_at_fetch, fetched_at
         FROM shopee_order_fees
        WHERE shop_id=$1 AND order_sn=$2`,
      [shopId, orderSn],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      shopId: Number(row.shop_id),
      orderSn: row.order_sn,
      orderStatus: row.order_status,
      currency: row.currency,
      buyerTotalAmount: row.buyer_total_amount === null ? null : Number(row.buyer_total_amount),
      escrowAmount: row.escrow_amount === null ? null : Number(row.escrow_amount),
      commissionFee: row.commission_fee === null ? null : Number(row.commission_fee),
      serviceFee: row.service_fee === null ? null : Number(row.service_fee),
      sellerTransactionFee: row.seller_transaction_fee === null
        ? null : Number(row.seller_transaction_fee),
      orderAmsCommissionFee: row.order_ams_commission_fee === null
        ? null : Number(row.order_ams_commission_fee),
      buyerPaidShippingFee: row.buyer_paid_shipping_fee === null
        ? null : Number(row.buyer_paid_shipping_fee),
      actualShippingFee: row.actual_shipping_fee === null ? null : Number(row.actual_shipping_fee),
      feeGroups: row.fee_groups || [],
      itemFees: row.item_fees || [],
      rawJson: row.raw_json || {},
      source: row.source,
      orderStatusAtFetch: row.order_status_at_fetch,
      fetchedAt: row.fetched_at,
    };
  }

  /**
   * 哪些订单该抓费用。
   *
   * 规则只有两条：
   *   1. 还没抓过的 → 抓；
   *   2. 抓过、但订单**还没到终态**的 → 再抓一次
   *      （待发货 → 待收货 → 已完成，费用在过程中会变，
   *        平台最终结算后才定下来；已终态的就不再重复抓）。
   * 终态单的费用不再变，抓一次就够 —— 抓太勤只是白耗 API 配额。
   */
  async listCandidates({ shopId, lookbackDays = 30, terminalStatuses = [], limit = 500 }) {
    const result = await this.pool.query(
      `SELECT o.order_sn, o.order_status, o.update_time,
              (f.order_sn IS NOT NULL) AS has_fee
         FROM shopee_orders o
         LEFT JOIN shopee_order_fees f
                ON f.shop_id=o.shop_id AND f.order_sn=o.order_sn
        WHERE o.shop_id=$1
          AND o.update_time > (extract(epoch FROM now() - ($2 || ' days')::interval))::bigint
          AND (
                f.order_sn IS NULL
                OR NOT (o.order_status = ANY($3::text[]))
              )
        ORDER BY o.update_time DESC
        LIMIT $4`,
      [shopId, String(lookbackDays), terminalStatuses, limit],
    );
    return result.rows.map(row => ({
      orderSn: row.order_sn,
      orderStatus: row.order_status,
      updateTime: Number(row.update_time),
      hasFee: Boolean(row.has_fee),
    }));
  }

  /** 这家店已经存了多少笔费用。 */
  async coverage({ shopId }) {
    const result = await this.pool.query(
      `SELECT count(*)::int AS rows,
              min(fetched_at) AS first_fetched_at,
              max(fetched_at) AS last_fetched_at
         FROM shopee_order_fees
        WHERE ($1::bigint IS NULL OR shop_id=$1)`,
      [shopId ?? null],
    );
    const row = result.rows[0] || {};
    return {
      rows: Number(row.rows || 0),
      firstFetchedAt: row.first_fetched_at || null,
      lastFetchedAt: row.last_fetched_at || null,
    };
  }
}

module.exports = { ShopeeOrderFeeRepository };
