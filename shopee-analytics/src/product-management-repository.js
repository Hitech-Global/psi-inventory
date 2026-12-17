'use strict';

/**
 * 产品管理页要读的那些数。
 *
 * ★ 数据落在既有的两张表里 ——
 *   shopee_products        商品本体（名称、状态、类目、更新时间）
 *   shopee_product_models  SKU（型号、价格、库存）
 *   换应用（ADS → Product Management）不换表，
 *   页面读的是同一份商品档案，不必分「哪来的商品」。
 *
 * ★ 商品是「一家店一个商品」，而这家店可能在多个市场 ——
 *   所以统计一律按 shop_id 分组，不把不同店混在一起。
 */

class ProductManagementRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  /**
   * 每家店的商品概览：多少个商品、多少个在线、多少 SKU、库存多少、最近同步到什么时候。
   */
  async shopSummaries({ shopIds }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return [];
    const result = await this.pool.query(
      `SELECT p.shop_id,
              count(p.item_id) AS item_count,
              count(p.item_id) FILTER (WHERE p.item_status = 'NORMAL') AS normal_item_count,
              count(m.model_id) AS sku_count,
              -- ★ 库存是**不知道**还是「真的是 0」，这两件事要分开 ——
              --   平台没报库存的时候，写成 0 会让读者以为卖光了，
              --   于是这里写成 null（页面显示「—」）。
              CASE WHEN count(m.stock) = 0 THEN NULL ELSE COALESCE(sum(m.stock), 0) END AS stock_total,
              CASE WHEN count(m.stock) = 0 THEN NULL
                   ELSE count(m.model_id) FILTER (WHERE m.stock = 0) END AS out_of_stock_sku_count,
              max(p.synced_at) AS last_synced_at
         FROM shopee_products p
         LEFT JOIN shopee_product_models m
                ON m.shop_id = p.shop_id AND m.item_id = p.item_id
        WHERE p.shop_id = ANY($1::bigint[])
        GROUP BY p.shop_id
        ORDER BY p.shop_id`,
      [ids],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      itemCount: Number(row.item_count || 0),
      normalItemCount: Number(row.normal_item_count || 0),
      skuCount: Number(row.sku_count || 0),
      stockTotal: row.stock_total === null || row.stock_total === undefined ? null : Number(row.stock_total),
      outOfStockSkuCount: row.out_of_stock_sku_count === null || row.out_of_stock_sku_count === undefined
        ? null : Number(row.out_of_stock_sku_count),
      lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at).toISOString() : null,
    }));
  }

  /**
   * 商品明细（带 SKU 汇总：价格区间、库存、SKU 数）。
   */
  async listItems({ shopIds, status = '', query = '', limit = 50, offset = 0 }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return { rows: [], total: 0 };
    const params = [ids];
    const where = ['p.shop_id = ANY($1::bigint[])'];
    const state = String(status || '').trim().toUpperCase();
    if (state) {
      params.push(state);
      where.push(`upper(p.item_status) = $${params.length}`);
    }
    const keyword = String(query || '').trim();
    if (keyword) {
      params.push(`%${keyword}%`);
      where.push(`(p.item_name ILIKE $${params.length} OR p.item_sku ILIKE $${params.length})`);
    }
    const whereSql = where.join(' AND ');
    const size = Math.max(1, Math.min(Number(limit) || 50, 200));
    const skip = Math.max(0, Number(offset) || 0);

    const [rowsResult, totalResult] = await Promise.all([
      this.pool.query(
        `SELECT p.shop_id,
                p.item_id,
                p.item_name,
                p.item_sku,
                p.item_status,
                p.category_id,
                COALESCE(p.category_name, c.category_name) AS category_name,
                p.image_urls,
                p.update_time,
                p.synced_at,
                count(m.model_id) AS sku_count,
                CASE WHEN count(m.stock) = 0 THEN NULL ELSE COALESCE(sum(m.stock), 0) END AS stock_total,
                CASE WHEN count(m.stock) = 0 THEN NULL
                     ELSE count(m.model_id) FILTER (WHERE m.stock = 0) END AS out_of_stock_sku_count,
                min(m.current_price) AS price_min,
                max(m.current_price) AS price_max
           FROM shopee_products p
           LEFT JOIN shopee_product_models m
                  ON m.shop_id = p.shop_id AND m.item_id = p.item_id
           LEFT JOIN shopee_categories c
                  ON c.category_id = p.category_id
          WHERE ${whereSql}
          GROUP BY p.shop_id, p.item_id, p.item_name, p.item_sku, p.item_status,
                   p.category_id, p.category_name, c.category_name, p.image_urls,
                   p.update_time, p.synced_at
          ORDER BY p.synced_at DESC, p.item_id
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, size, skip],
      ),
      this.pool.query(
        `SELECT count(*)::int AS total
           FROM shopee_products p
          WHERE ${whereSql}`,
        params,
      ),
    ]);

    return {
      rows: rowsResult.rows.map(row => ({
        shopId: Number(row.shop_id),
        itemId: Number(row.item_id),
        itemName: row.item_name || null,
        itemSku: row.item_sku || null,
        itemStatus: row.item_status || null,
        categoryId: row.category_id === null || row.category_id === undefined ? null : Number(row.category_id),
        categoryName: row.category_name || null,
        imageUrls: Array.isArray(row.image_urls) ? row.image_urls : [],
        updateTime: row.update_time === null || row.update_time === undefined ? null : Number(row.update_time),
        syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
        skuCount: Number(row.sku_count || 0),
        stockTotal: row.stock_total === null || row.stock_total === undefined ? null : Number(row.stock_total),
        outOfStockSkuCount: row.out_of_stock_sku_count === null || row.out_of_stock_sku_count === undefined
          ? null : Number(row.out_of_stock_sku_count),
        priceMin: row.price_min === null || row.price_min === undefined ? null : Number(row.price_min),
        priceMax: row.price_max === null || row.price_max === undefined ? null : Number(row.price_max),
      })),
      total: Number((totalResult.rows[0] || {}).total || 0),
    };
  }

  /**
   * 类目分布：每家店的商品都落在哪些类目上。
   */
  async listCategories({ shopIds, limit = 20 }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return [];
    const result = await this.pool.query(
      `SELECT p.shop_id,
              p.category_id,
              COALESCE(p.category_name, c.category_name) AS category_name,
              count(*)::int AS item_count
         FROM shopee_products p
         LEFT JOIN shopee_categories c ON c.category_id = p.category_id
        WHERE p.shop_id = ANY($1::bigint[])
          AND p.category_id IS NOT NULL
        GROUP BY p.shop_id, p.category_id, p.category_name, c.category_name
        ORDER BY item_count DESC, p.category_id
        LIMIT $2`,
      [ids, Math.max(1, Math.min(Number(limit) || 20, 200))],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      categoryId: Number(row.category_id),
      categoryName: row.category_name || null,
      itemCount: Number(row.item_count || 0),
    }));
  }
}

module.exports = { ProductManagementRepository };
