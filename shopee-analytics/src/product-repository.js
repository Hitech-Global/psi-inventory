'use strict';

function comparableModel(row) {
  if (!row) return null;
  return {
    modelId: Number(row.model_id ?? row.modelId),
    modelName: row.model_name ?? row.modelName ?? null,
    modelSku: row.model_sku ?? row.modelSku ?? null,
    currentPrice: row.current_price === null || row.current_price === undefined
      ? (row.currentPrice ?? null)
      : Number(row.current_price),
    originalPrice: row.original_price === null || row.original_price === undefined
      ? (row.originalPrice ?? null)
      : Number(row.original_price),
    stock: row.stock === null || row.stock === undefined ? null : Number(row.stock),
  };
}

function priceChanged(before, after) {
  if (!before || !after) return false;
  return (
    String(before.currentPrice ?? null) !== String(after.currentPrice ?? null) ||
    String(before.originalPrice ?? null) !== String(after.originalPrice ?? null)
  );
}

class ShopeeProductRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
      throw new Error('pg Pool with query/connect is required');
    }
    this.pool = pool;
  }

  /**
   * 从平台原始返回里提取商品主图 URL 列表。
   *
   * ★ 各来源的形状不一样，一律按几种常见结构都认：
   *   ADS 的 get_item_base_info  → raw.base_info.image.image_url_list
   *   Product Management 的 item → raw.image.image_url_list / raw.image_url_list
   * 认不出来就退回空数组 —— 不因为多一个字段把整条商品写坏。
   */
  extractImageUrls(raw) {
    const r = raw || {};
    const candidates = [
      r.base_info && r.base_info.image && r.base_info.image.image_url_list,
      r.image && r.image.image_url_list,
      r.image_url_list,
      r.image_list,
    ];
    for (const list of candidates) {
      if (Array.isArray(list)) {
        const urls = list.map(v => (typeof v === 'string' ? v : (v && (v.url || v.image_url)) || null))
          .filter(Boolean);
        if (urls.length) return urls;
      }
    }
    return [];
  }

  async upsertItem({ shopId, item }) {
    const imageUrls = this.extractImageUrls(item && item.raw);
    await this.pool.query(
      `INSERT INTO shopee_products
       (shop_id, item_id, item_name, item_sku, item_status, category_id, update_time, raw_json, image_urls, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,now())
       ON CONFLICT (shop_id, item_id) DO UPDATE SET
        item_name=COALESCE(EXCLUDED.item_name,shopee_products.item_name),
        item_sku=COALESCE(EXCLUDED.item_sku,shopee_products.item_sku),
        item_status=COALESCE(EXCLUDED.item_status,shopee_products.item_status),
        category_id=COALESCE(EXCLUDED.category_id,shopee_products.category_id),
        update_time=COALESCE(EXCLUDED.update_time,shopee_products.update_time),
        raw_json=CASE WHEN EXCLUDED.raw_json='{}'::jsonb THEN shopee_products.raw_json ELSE EXCLUDED.raw_json END,
        image_urls=CASE WHEN jsonb_array_length(EXCLUDED.image_urls)>0 THEN EXCLUDED.image_urls ELSE shopee_products.image_urls END,
        synced_at=now()`,
      [
        shopId, item.itemId, item.itemName || null, item.itemSku || null,
        item.itemStatus || null, item.categoryId ?? null, item.updateTime ?? null,
        JSON.stringify(item.raw || {}),
        JSON.stringify(imageUrls),
      ],
    );
  }

  async replaceModels({ shopId, itemId, models, observedAt = new Date() }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const previousResult = await client.query(
        `SELECT model_id,model_name,model_sku,current_price,original_price,stock
         FROM shopee_product_models
         WHERE shop_id=$1 AND item_id=$2`,
        [shopId, itemId],
      );
      const previousById = new Map(
        previousResult.rows.map(row => [String(row.model_id), comparableModel(row)]),
      );

      await client.query(
        'DELETE FROM shopee_product_models WHERE shop_id=$1 AND item_id=$2',
        [shopId, itemId],
      );

      for (const model of models || []) {
        const current = comparableModel(model);
        const before = previousById.get(String(current.modelId)) || null;

        await client.query(
          `INSERT INTO shopee_product_models
           (shop_id, item_id, model_id, model_name, model_sku, current_price, original_price, stock, raw_json, synced_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,now())
           ON CONFLICT (shop_id, item_id, model_id) DO UPDATE SET
            model_name=EXCLUDED.model_name,
            model_sku=EXCLUDED.model_sku,
            current_price=EXCLUDED.current_price,
            original_price=EXCLUDED.original_price,
            stock=EXCLUDED.stock,
            raw_json=EXCLUDED.raw_json,
            synced_at=now()`,
          [
            shopId, itemId, model.modelId, model.modelName, model.modelSku,
            model.currentPrice, model.originalPrice, model.stock,
            JSON.stringify(model.raw || {}),
          ],
        );

        if (before && priceChanged(before, current)) {
          await client.query(
            `INSERT INTO shopee_operation_history
             (shop_id,item_id,operation_type,reason,before_json,after_json,effective_from)
             VALUES ($1,$2,'PRICE_CHANGE',$3,$4::jsonb,$5::jsonb,$6)`,
            [
              shopId,
              itemId,
              `Price changed for model ${current.modelSku || current.modelName || current.modelId}`,
              JSON.stringify(before),
              JSON.stringify(current),
              observedAt,
            ],
          );
        }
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
   * 商品级促销活动整组替换（get_item_promotion 同步结果）。
   * ★ 只有本次真的从接口拉到该商品（成功列表里）才调用 —— 拉取失败的商品不删旧数据。
   */
  async replacePromotions({ shopId, itemId, promotions }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'DELETE FROM shopee_product_promotions WHERE shop_id=$1 AND item_id=$2',
        [shopId, itemId],
      );
      for (const promo of promotions || []) {
        const promotionId = Number(promo.promotionId ?? promo.promotion_id);
        if (!Number.isSafeInteger(promotionId) || promotionId <= 0) continue;
        const rawModelId = Number(promo.modelId ?? promo.model_id);
        const modelId = Number.isSafeInteger(rawModelId) && rawModelId > 0 ? rawModelId : 0;
        await client.query(
          `INSERT INTO shopee_product_promotions
           (shop_id, item_id, promotion_id, model_id, promotion_type, start_time, end_time,
            promotion_staging, promotion_price, reserved_stock, raw_json, synced_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,now())
           ON CONFLICT (shop_id, item_id, promotion_id, model_id) DO UPDATE SET
            promotion_type=EXCLUDED.promotion_type,
            start_time=EXCLUDED.start_time,
            end_time=EXCLUDED.end_time,
            promotion_staging=EXCLUDED.promotion_staging,
            promotion_price=EXCLUDED.promotion_price,
            reserved_stock=EXCLUDED.reserved_stock,
            raw_json=EXCLUDED.raw_json,
            synced_at=now()`,
          [
            shopId, itemId, promotionId, modelId,
            promo.promotionType ?? null,
            promo.startTime ?? null,
            promo.endTime ?? null,
            promo.staging ?? null,
            promo.promotionPrice ?? null,
            promo.reservedStock ?? null,
            JSON.stringify(promo.raw || promo || {}),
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

  async insertRecommendedRoi({ shopId, itemId, observedAt = new Date(), recommendation }) {
    await this.pool.query(
      `INSERT INTO shopee_recommended_roi_history
       (shop_id, item_id, observed_at,
        lower_value, lower_percentile, exact_value, exact_percentile,
        upper_value, upper_percentile, raw_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
       ON CONFLICT (shop_id, item_id, observed_at) DO NOTHING`,
      [
        shopId, itemId, observedAt,
        recommendation.lower.value, recommendation.lower.percentile,
        recommendation.exact.value, recommendation.exact.percentile,
        recommendation.upper.value, recommendation.upper.percentile,
        JSON.stringify(recommendation.raw || {}),
      ],
    );
  }

  /**
   * 商品经营指标（AMS get_product_performance）：按天按商品写入。
   * ★ 主键 (shop_id, item_id, event_date)，同一天重抓覆盖更新。
   */
  async upsertPerformanceDaily({ shopId, eventDate, rows }) {
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.itemId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_product_performance_daily
           (shop_id, item_id, event_date, sales, items_sold, orders, clicks,
            est_commission, roi, total_buyers, new_buyers, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,now())
         ON CONFLICT (shop_id, item_id, event_date) DO UPDATE SET
           sales = EXCLUDED.sales,
           items_sold = EXCLUDED.items_sold,
           orders = EXCLUDED.orders,
           clicks = EXCLUDED.clicks,
           est_commission = EXCLUDED.est_commission,
           roi = EXCLUDED.roi,
           total_buyers = EXCLUDED.total_buyers,
           new_buyers = EXCLUDED.new_buyers,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, row.itemId, eventDate,
          row.sales, row.itemsSold, row.orders, row.clicks,
          row.commission, row.roi, row.totalBuyers, row.newBuyers,
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  /**
   * AMS 商品绩效多周期 / 分渠道快照。
   * ★ 主键含 period_type / order_type / channel，重抓覆盖更新。
   */
  async upsertPerformancePeriod({ shopId, periodType, orderType, channel, fetchedDateRange, rows }) {
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.itemId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_product_performance_period
           (shop_id, item_id, period_type, order_type, channel, fetched_date_range,
            sales, items_sold, orders, clicks, est_commission, roi, total_buyers,
            new_buyers, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,now())
         ON CONFLICT (shop_id, item_id, period_type, order_type, channel) DO UPDATE SET
           fetched_date_range = EXCLUDED.fetched_date_range,
           sales = EXCLUDED.sales,
           items_sold = EXCLUDED.items_sold,
           orders = EXCLUDED.orders,
           clicks = EXCLUDED.clicks,
           est_commission = EXCLUDED.est_commission,
           roi = EXCLUDED.roi,
           total_buyers = EXCLUDED.total_buyers,
           new_buyers = EXCLUDED.new_buyers,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, row.itemId, periodType, orderType, channel, fetchedDateRange || null,
          row.sales, row.itemsSold, row.orders, row.clicks,
          row.commission, row.roi, row.totalBuyers, row.newBuyers,
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }
}

module.exports = {
  comparableModel,
  priceChanged,
  ShopeeProductRepository,
};
