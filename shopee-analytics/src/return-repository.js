'use strict';

class ShopeeReturnRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
      throw new Error('pg Pool with query/connect is required');
    }
    this.pool = pool;
  }

  async upsertReturn({ shopId, returnRecord }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO shopee_returns
         (shop_id, return_sn, order_sn, status, reason, currency, refund_amount, create_time, update_time, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,now())
         ON CONFLICT (shop_id, return_sn) DO UPDATE SET
          order_sn=EXCLUDED.order_sn,
          status=EXCLUDED.status,
          reason=EXCLUDED.reason,
          currency=EXCLUDED.currency,
          refund_amount=EXCLUDED.refund_amount,
          create_time=EXCLUDED.create_time,
          update_time=EXCLUDED.update_time,
          raw_json=EXCLUDED.raw_json,
          synced_at=now()`,
        [
          shopId, returnRecord.returnSn, returnRecord.orderSn, returnRecord.status,
          returnRecord.reason, returnRecord.currency, returnRecord.refundAmount,
          returnRecord.createTime, returnRecord.updateTime,
          JSON.stringify(returnRecord.raw || {}),
        ],
      );
      await client.query('DELETE FROM shopee_return_items WHERE shop_id=$1 AND return_sn=$2', [shopId, returnRecord.returnSn]);
      for (const item of returnRecord.items || []) {
        await client.query(
          `INSERT INTO shopee_return_items
           (shop_id, return_sn, item_id, model_id, quantity, item_price, refund_amount, raw_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
           ON CONFLICT (shop_id, return_sn, item_id, model_id) DO UPDATE SET
            quantity=EXCLUDED.quantity,
            item_price=EXCLUDED.item_price,
            refund_amount=EXCLUDED.refund_amount,
            raw_json=EXCLUDED.raw_json`,
          [
            shopId, returnRecord.returnSn, item.itemId, item.modelId || 0,
            item.quantity, item.itemPrice, item.refundAmount,
            JSON.stringify(item.raw || {}),
          ],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * 每家店的退货情况：多少单、退了多少钱、最后一次是什么时候。
   *
   * ★ 退货是 ERP 那一套里唯一「一单一单」的明细 ——
   *   别的都是每天一个数。所以这里给的是账，不是流水。
   */
  async summarise({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT shop_id,
              count(*)::int AS return_count,
              COALESCE(sum(refund_amount), 0) AS refund_total,
              max(update_time) AS last_update,
              max(create_time) AS last_create
       FROM shopee_returns
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
       GROUP BY shop_id`,
      [shopIds],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      returnCount: row.return_count,
      refundTotal: Number(row.refund_total),
      lastUpdate: row.last_update === null ? null : Number(row.last_update),
      lastCreate: row.last_create === null ? null : Number(row.last_create),
    }));
  }

  /**
   * 退货退款明细（带商品行与平台原因原文）—— ERP 页面用。
   *
   * ★ 以前只给数量与金额合计，看不到「哪一单、退了什么、为什么退」。
   *   这里把退货单连同 shopee_return_items 一起带出来，
   *   金额仍是平台原币，折人民币在路由里按当前汇率算。
   */
  async listDetails({ shopIds = null, limit = 500 } = {}) {
    const result = await this.pool.query(
      `SELECT r.shop_id, r.return_sn, r.order_sn, r.status, r.reason, r.currency, r.refund_amount,
              r.create_time, r.update_time,
              r.raw_json->>'text_reason' AS text_reason,
              r.raw_json->>'return_solution' AS return_solution,
              r.raw_json->>'return_refund_type' AS return_refund_type,
              r.raw_json->>'tracking_number' AS tracking_number,
              r.raw_json->>'logistics_status' AS logistics_status,
              r.raw_json->>'needs_logistics' AS needs_logistics,
              COALESCE(it.items, '[]'::json) AS items
       FROM shopee_returns r
       LEFT JOIN (
         SELECT shop_id, return_sn,
                json_agg(json_build_object(
                  'itemId', item_id, 'modelId', model_id, 'quantity', quantity,
                  'itemPrice', item_price, 'refundAmount', refund_amount,
                  'name', raw_json->>'name',
                  'itemSku', raw_json->>'item_sku',
                  'variationSku', raw_json->>'variation_sku'
                ) ORDER BY item_id, model_id) AS items
         FROM shopee_return_items
         WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
         GROUP BY shop_id, return_sn
       ) it ON it.shop_id = r.shop_id AND it.return_sn = r.return_sn
       WHERE ($1::bigint[] IS NULL OR r.shop_id = ANY($1::bigint[]))
       ORDER BY r.create_time DESC NULLS LAST
       LIMIT $2`,
      [shopIds, limit],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      returnSn: row.return_sn,
      orderSn: row.order_sn,
      status: row.status,
      reason: row.reason,
      currency: row.currency,
      refundAmount: row.refund_amount === null ? null : Number(row.refund_amount),
      createTime: row.create_time === null ? null : Number(row.create_time),
      updateTime: row.update_time === null ? null : Number(row.update_time),
      textReason: row.text_reason || null,
      returnSolution: row.return_solution || null,
      returnRefundType: row.return_refund_type || null,
      trackingNumber: row.tracking_number || null,
      logisticsStatus: row.logistics_status || null,
      needsLogistics: row.needs_logistics === null ? null : String(row.needs_logistics) === 'true',
      items: Array.isArray(row.items) ? row.items.map(item => ({
        itemId: item.itemId === null || item.itemId === undefined ? null : Number(item.itemId),
        modelId: item.modelId === null || item.modelId === undefined ? null : Number(item.modelId),
        quantity: item.quantity === null || item.quantity === undefined ? null : Number(item.quantity),
        itemPrice: item.itemPrice === null || item.itemPrice === undefined ? null : Number(item.itemPrice),
        refundAmount: item.refundAmount === null || item.refundAmount === undefined ? null : Number(item.refundAmount),
        name: item.name || null,
        itemSku: item.itemSku || null,
        variationSku: item.variationSku || null,
      })) : [],
    }));
  }

  /**
   * 订单页专用：按申请日期（各店本地时区）、状态与关键词分页查询。
   * 日期边界由路由按店铺时区换算成 epoch，避免跨店日期口径不一致。
   */
  async listDetailsPage({ shopIds = null, dateRanges = [], status = '', search = '', limit = 20, offset = 0 } = {}) {
    const conditions = [];
    const params = [];
    if (shopIds) {
      params.push(shopIds);
      conditions.push(`r.shop_id = ANY($${params.length}::bigint[])`);
    }
    const dateConditions = [];
    for (const range of dateRanges || []) {
      params.push(Number(range.shopId), Number(range.start), Number(range.end));
      const base = params.length - 2;
      dateConditions.push(`(r.shop_id = $${base} AND r.create_time BETWEEN $${base + 1} AND $${base + 2})`);
    }
    // 多店日期边界必须 OR；若直接 AND，没有任何一行能同时属于所有店铺。
    if (dateConditions.length) conditions.push(`(${dateConditions.join(' OR ')})`);
    if (status) {
      params.push(status);
      conditions.push(`r.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(r.return_sn ILIKE $${params.length} OR r.order_sn ILIKE $${params.length})`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const countResult = await this.pool.query(`SELECT count(*)::int AS total FROM shopee_returns r ${where}`, params);
    const pageWhere = where.replace(/\br\./g, 'p.');
    const result = await this.pool.query(
      `WITH page AS MATERIALIZED (
         SELECT p.* FROM shopee_returns p ${pageWhere}
          ORDER BY p.create_time DESC NULLS LAST, p.return_sn DESC
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}
       )
       SELECT r.shop_id, r.return_sn, r.order_sn, r.status, r.reason, r.currency, r.refund_amount,
              r.create_time, r.update_time,
              r.raw_json->>'text_reason' AS text_reason,
              r.raw_json->>'return_solution' AS return_solution,
              r.raw_json->>'return_refund_type' AS return_refund_type,
              r.raw_json->>'tracking_number' AS tracking_number,
              r.raw_json->>'logistics_status' AS logistics_status,
              r.raw_json->>'needs_logistics' AS needs_logistics,
              COALESCE(it.items, '[]'::json) AS items
         FROM page r
         LEFT JOIN LATERAL (
           SELECT json_agg(json_build_object(
             'itemId', item_id, 'modelId', model_id, 'quantity', quantity,
             'itemPrice', item_price, 'refundAmount', refund_amount,
             'name', raw_json->>'name',
             'itemSku', raw_json->>'item_sku',
             'variationSku', raw_json->>'variation_sku'
           ) ORDER BY item_id, model_id) AS items
           FROM shopee_return_items ri
           WHERE ri.shop_id = r.shop_id AND ri.return_sn = r.return_sn
         ) it ON true
        ORDER BY r.create_time DESC NULLS LAST, r.return_sn DESC`,
      [...params, safeLimit, safeOffset],
    );
    return {
      total: countResult.rows[0].total,
      rows: result.rows.map(row => ({
        shopId: Number(row.shop_id), returnSn: row.return_sn, orderSn: row.order_sn,
        status: row.status, reason: row.reason, currency: row.currency,
        refundAmount: row.refund_amount === null ? null : Number(row.refund_amount),
        createTime: row.create_time === null ? null : Number(row.create_time),
        updateTime: row.update_time === null ? null : Number(row.update_time),
        textReason: row.text_reason || null, returnSolution: row.return_solution || null,
        returnRefundType: row.return_refund_type || null, trackingNumber: row.tracking_number || null,
        logisticsStatus: row.logistics_status || null,
        needsLogistics: row.needs_logistics === null ? null : String(row.needs_logistics) === 'true',
        items: Array.isArray(row.items) ? row.items.map(item => ({
          itemId: item.itemId === null || item.itemId === undefined ? null : Number(item.itemId),
          modelId: item.modelId === null || item.modelId === undefined ? null : Number(item.modelId),
          quantity: item.quantity === null || item.quantity === undefined ? null : Number(item.quantity),
          itemPrice: item.itemPrice === null || item.itemPrice === undefined ? null : Number(item.itemPrice),
          refundAmount: item.refundAmount === null || item.refundAmount === undefined ? null : Number(item.refundAmount),
          name: item.name || null, itemSku: item.itemSku || null, variationSku: item.variationSku || null,
        })) : [],
      })),
    };
  }

  /** 订单管理当前页的退货摘要：只查这一页订单关联的退货单，避免整表扫描。 */
  async listForOrderCards(orderKeys = []) {
    const keys = (Array.isArray(orderKeys) ? orderKeys : [])
      .map(row => ({ shopId: Number(row && row.shopId), orderSn: String(row && row.orderSn || '') }))
      .filter(row => row.shopId > 0 && row.orderSn);
    if (!keys.length) return [];
    const params = [];
    const conditions = keys.map(row => {
      params.push(row.shopId, row.orderSn);
      const base = params.length - 1;
      return `(r.shop_id = $${base} AND r.order_sn = $${base + 1})`;
    });
    const result = await this.pool.query(
      `SELECT r.shop_id, r.return_sn, r.order_sn, r.status, r.currency,
              r.refund_amount, r.create_time, r.update_time
         FROM shopee_returns r
        WHERE ${conditions.join(' OR ')}
        ORDER BY r.create_time DESC NULLS LAST, r.return_sn DESC`,
      params,
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id), returnSn: row.return_sn, orderSn: row.order_sn,
      status: row.status, currency: row.currency,
      refundAmount: row.refund_amount === null ? null : Number(row.refund_amount),
      createTime: row.create_time === null ? null : Number(row.create_time),
      updateTime: row.update_time === null ? null : Number(row.update_time),
    }));
  }

  /** 最近若干条退货明细 —— 拿来看「都是些什么理由退的」。 */
  async listRecent({ shopIds = null, limit = 60 } = {}) {
    const result = await this.pool.query(
      `SELECT shop_id, return_sn, order_sn, status, reason, currency, refund_amount, create_time, update_time
       FROM shopee_returns
       WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
       ORDER BY shop_id, create_time DESC
       LIMIT $2`,
      [shopIds, limit],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      returnSn: row.return_sn,
      orderSn: row.order_sn,
      status: row.status,
      reason: row.reason,
      currency: row.currency,
      refundAmount: row.refund_amount === null ? null : Number(row.refund_amount),
      createTime: row.create_time === null ? null : Number(row.create_time),
      updateTime: row.update_time === null ? null : Number(row.update_time),
    }));
  }
}

module.exports = { ShopeeReturnRepository };
