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
