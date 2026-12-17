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

/* ───────────────────────── 详情解析小工具 ─────────────────────────
 * ★ 详情字段全部来自已入库的 raw_json.base_info（get_item_base_info 的原始返回），
 *   不额外调平台接口；字段缺失就返回 null / 空，不编造。
 */

function textOrNull(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text || null;
}

/** 商品描述：Shopee 新版是 extended_description.field_list[].text；老版是纯文本。 */
function extractDescription(base) {
  const info = (base && base.description_info) || {};
  const ext = info.extended_description;
  if (ext && Array.isArray(ext.field_list)) {
    const parts = ext.field_list
      .map(field => (field && typeof field.text === 'string' ? field.text.trim() : ''))
      .filter(Boolean);
    if (parts.length) return parts.join('\n\n');
  }
  if (typeof info.description === 'string' && info.description.trim()) return info.description.trim();
  if (typeof base.description === 'string' && base.description.trim()) return base.description.trim();
  return null;
}

/** 属性列表 → [{ name, value }]，多值用「, 」连接并带单位。 */
function extractAttributes(base) {
  const list = Array.isArray(base && base.attribute_list) ? base.attribute_list : [];
  return list.map(attr => {
    const name = textOrNull(attr && attr.original_attribute_name) || textOrNull(attr && attr.attribute_name);
    const values = (Array.isArray(attr && attr.attribute_value_list) ? attr.attribute_value_list : [])
      .map(item => {
        const value = textOrNull(item && item.original_value_name) || textOrNull(item && item.value_name) || textOrNull(item && item.display_value_name);
        if (!value) return null;
        const unit = textOrNull(item && item.value_unit);
        return unit ? `${value} ${unit}` : value;
      })
      .filter(Boolean);
    return name && values.length ? { name, value: values.join(', ') } : null;
  }).filter(Boolean);
}

/** 商品图片：优先 image_url_list，退回已落库的 image_urls 列。 */
function extractImages(base, imageUrls) {
  const list = base && base.image && Array.isArray(base.image.image_url_list) ? base.image.image_url_list : [];
  const clean = list.filter(url => typeof url === 'string' && url.trim());
  if (clean.length) return clean;
  return Array.isArray(imageUrls) ? imageUrls.filter(url => typeof url === 'string' && url.trim()) : [];
}

/** 视频：Shopee 是数组，取第一条；没有就 null。 */
function extractVideo(base) {
  const list = base && Array.isArray(base.video_info) ? base.video_info : [];
  const first = list.find(item => item && (item.video_url || item.thumbnail_url));
  if (!first) return null;
  return {
    url: textOrNull(first.video_url),
    thumbnailUrl: textOrNull(first.thumbnail_url),
    duration: first.duration === null || first.duration === undefined ? null : Number(first.duration),
  };
}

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
   * 排序白名单：前端传的是语义名（name/updated/price/...），
   * 这里映射成固定的 SQL 片段 —— 绝不把用户输入拼进 ORDER BY（防注入）。
   * ★ 聚合别名（sku_count/stock_total/price_min）可以直接 ORDER BY；
   *   NULL 统一排最后，免得「没报库存」的商品插在最前面。
   */
  static get SORT_COLUMNS() {
    return Object.freeze({
      name: 'p.item_name',
      updated: 'p.update_time',
      synced: 'p.synced_at',
      sku: 'sku_count',
      stock: 'stock_total',
      price: 'price_min',
    });
  }

  /**
   * 商品明细（带 SKU 汇总：价格区间、库存、SKU 数）。
   * ★ 支持：状态/关键词/类目筛选、白名单排序、可调单页上限（导出时放大）。
   */
  async listItems({
    shopIds, status = '', query = '', categoryId = null,
    sortBy = '', sortDir = '', limit = 50, offset = 0, maxLimit = 200,
  }) {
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
    // ★ 类目筛选放在关键词之后，保证前三个参数口径不变（status、q 的位置固定）。
    const category = Number(categoryId);
    if (Number.isSafeInteger(category) && category > 0) {
      params.push(category);
      where.push(`p.category_id = $${params.length}`);
    }
    const whereSql = where.join(' AND ');
    const sortColumn = ProductManagementRepository.SORT_COLUMNS[String(sortBy || '')] || 'p.synced_at';
    const sortDirection = String(sortDir || '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const orderBy = `${sortColumn} ${sortDirection} NULLS LAST, p.item_id`;
    const cap = Math.max(1, Number(maxLimit) || 200);
    const size = Math.max(1, Math.min(Number(limit) || 50, cap));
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
                max(m.current_price) AS price_max,
                -- ★ 多规格商品光看区间不知道「哪个 SKU 卖多少钱」——
                --   把每个规格的价格、库存原样带出来，前端点开能逐个看。
                --   单规格商品（含合成的 model_id=0）也在这，只是前端不折叠。
                COALESCE((
                  SELECT jsonb_agg(jsonb_build_object(
                           'modelId', mm.model_id,
                           'modelName', mm.model_name,
                           'modelSku', mm.model_sku,
                           'currentPrice', mm.current_price,
                           'stock', mm.stock
                         ) ORDER BY mm.current_price NULLS LAST, mm.model_id)
                    FROM shopee_product_models mm
                   WHERE mm.shop_id = p.shop_id AND mm.item_id = p.item_id
                ), '[]'::jsonb) AS models
           FROM shopee_products p
           LEFT JOIN shopee_product_models m
                  ON m.shop_id = p.shop_id AND m.item_id = p.item_id
           LEFT JOIN shopee_categories c
                  ON c.category_id = p.category_id
          WHERE ${whereSql}
          GROUP BY p.shop_id, p.item_id, p.item_name, p.item_sku, p.item_status,
                   p.category_id, p.category_name, c.category_name, p.image_urls,
                   p.update_time, p.synced_at
          ORDER BY ${orderBy}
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
        models: (Array.isArray(row.models) ? row.models : []).map(model => ({
          modelId: model.modelId === null || model.modelId === undefined ? null : Number(model.modelId),
          modelName: model.modelName || null,
          modelSku: model.modelSku || null,
          currentPrice: model.currentPrice === null || model.currentPrice === undefined ? null : Number(model.currentPrice),
          stock: model.stock === null || model.stock === undefined ? null : Number(model.stock),
        })),
      })),
      total: Number((totalResult.rows[0] || {}).total || 0),
    };
  }

  /**
   * 商品风险清单 —— 只返回【数据事实】，不在此处下结论、不给建议。
   * ★ 规则（全部基于已入库字段，缺数据就不报，不编造）：
   *   - OUT_OF_STOCK   : 有 SKU 库存为 0（平台报了库存才判，没报=不算风险）
   *   - STALE          : synced_at 早于 staleDays 天以前（默认 7 天）
   *   - BAD_STATUS     : 被封禁 / 审核中 / 待上架 / 展示中隐藏
   *   - PRICE_OUTLIER  : 同一商品多规格最高价 >= 最低价 × priceRatio（默认 5），最低价>0
   * ★ 建议动作在前端规则库里生成，并明确标成「AI 推测建议」——事实与推测分开。
   */
  async listRiskItems({ shopIds, staleDays = 7, priceRatio = 5, limit = 200 }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    if (!ids.length) return [];
    const days = Math.max(1, Math.min(Number(staleDays) || 7, 365));
    const ratio = Math.max(1, Math.min(Number(priceRatio) || 5, 1000));
    const cap = Math.max(1, Math.min(Number(limit) || 200, 500));
    const result = await this.pool.query(
      `SELECT p.shop_id,
              p.item_id,
              p.item_name,
              p.item_sku,
              p.item_status,
              COALESCE(p.category_name, c.category_name) AS category_name,
              p.synced_at,
              count(m.model_id) AS sku_count,
              CASE WHEN count(m.stock) = 0 THEN NULL
                   ELSE count(m.model_id) FILTER (WHERE m.stock = 0) END AS out_of_stock_sku_count,
              CASE WHEN count(m.stock) = 0 THEN NULL ELSE COALESCE(sum(m.stock), 0) END AS stock_total,
              min(m.current_price) AS price_min,
              max(m.current_price) AS price_max
         FROM shopee_products p
         LEFT JOIN shopee_product_models m
                ON m.shop_id = p.shop_id AND m.item_id = p.item_id
         LEFT JOIN shopee_categories c ON c.category_id = p.category_id
        WHERE p.shop_id = ANY($1::bigint[])
        GROUP BY p.shop_id, p.item_id, p.item_name, p.item_sku, p.item_status,
                 p.category_name, c.category_name, p.synced_at
       HAVING count(m.model_id) FILTER (WHERE m.stock = 0) > 0
           OR upper(p.item_status) IN ('BANNED', 'IN_REVIEW', 'PENDING', 'DISPLAY_HIDDEN')
           OR (p.synced_at IS NOT NULL AND p.synced_at < now() - ($2::int * interval '1 day'))
           OR (min(m.current_price) > 0 AND max(m.current_price) >= min(m.current_price) * $3::numeric)
        ORDER BY p.synced_at DESC NULLS LAST, p.item_id
        LIMIT $4`,
      [ids, days, ratio, cap],
    );
    return result.rows.map(row => {
      const risks = [];
      const out = row.out_of_stock_sku_count === null || row.out_of_stock_sku_count === undefined
        ? null : Number(row.out_of_stock_sku_count);
      if (out && out > 0) {
        risks.push({ code: 'OUT_OF_STOCK', severity: 'high', fact: `${out} 个规格库存为 0` });
      }
      const badStatuses = ['BANNED', 'IN_REVIEW', 'PENDING', 'DISPLAY_HIDDEN'];
      const state = String(row.item_status || '').toUpperCase();
      if (badStatuses.includes(state)) {
        risks.push({ code: 'BAD_STATUS', severity: state === 'BANNED' ? 'high' : 'medium', fact: `商品状态为 ${state}` });
      }
      if (row.synced_at) {
        const ageDays = Math.floor((Date.now() - new Date(row.synced_at).getTime()) / 86400000);
        if (ageDays >= days) {
          risks.push({ code: 'STALE', severity: 'low', fact: `已 ${ageDays} 天未同步` });
        }
      }
      const min = row.price_min === null || row.price_min === undefined ? null : Number(row.price_min);
      const max = row.price_max === null || row.price_max === undefined ? null : Number(row.price_max);
      if (min && max && min > 0 && max >= min * ratio) {
        risks.push({ code: 'PRICE_OUTLIER', severity: 'medium', fact: `规格价差 ${(max / min).toFixed(1)} 倍（${min} ~ ${max}）` });
      }
      return {
        shopId: Number(row.shop_id),
        itemId: Number(row.item_id),
        itemName: row.item_name || `商品 ${row.item_id}`,
        itemSku: row.item_sku || null,
        itemStatus: row.item_status || null,
        categoryName: row.category_name || null,
        syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
        risks,
      };
    });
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
  /**
   * 商品详情：一只商品的全貌 —— 图片、视频、描述、属性、品牌/重量/尺寸/预购、
   * 以及每个规格的价格与库存。
   * ★ 只读已入库的数据（shopee_products.raw_json.base_info + shopee_product_models），
   *   不实时调平台；查不到（不在可见店铺里 / 商品不存在）返回 null。
   */
  async getItemDetail({ shopIds, shopId, itemId }) {
    const ids = (shopIds || []).map(Number).filter(Number.isSafeInteger);
    const sid = Number(shopId);
    const iid = Number(itemId);
    if (!ids.length || !Number.isSafeInteger(sid) || !Number.isSafeInteger(iid)) return null;
    if (!ids.includes(sid)) return null;
    const [productResult, modelsResult] = await Promise.all([
      this.pool.query(
        `SELECT p.shop_id,
                p.item_id,
                p.item_name,
                p.item_sku,
                p.item_status,
                p.category_id,
                COALESCE(p.category_name, c.category_name) AS category_name,
                p.image_urls,
                p.raw_json,
                p.update_time,
                p.synced_at
           FROM shopee_products p
           LEFT JOIN shopee_categories c ON c.category_id = p.category_id
          WHERE p.shop_id = $1 AND p.item_id = $2
          LIMIT 1`,
        [sid, iid],
      ),
      this.pool.query(
        `SELECT model_id, model_name, model_sku, current_price, original_price, stock
           FROM shopee_product_models
          WHERE shop_id = $1 AND item_id = $2
          ORDER BY current_price NULLS LAST, model_id`,
        [sid, iid],
      ),
    ]);
    const row = productResult.rows[0];
    if (!row) return null;
    const raw = row.raw_json && typeof row.raw_json === 'object' ? row.raw_json : {};
    const base = raw.base_info && typeof raw.base_info === 'object' ? raw.base_info : raw;
    const models = modelsResult.rows.map(model => ({
      modelId: Number(model.model_id),
      modelName: model.model_name || null,
      modelSku: model.model_sku || null,
      currentPrice: model.current_price === null || model.current_price === undefined ? null : Number(model.current_price),
      originalPrice: model.original_price === null || model.original_price === undefined ? null : Number(model.original_price),
      stock: model.stock === null || model.stock === undefined ? null : Number(model.stock),
    }));
    const prices = models.map(model => model.currentPrice).filter(value => value !== null && Number.isFinite(value));
    const stocks = models.map(model => model.stock).filter(value => value !== null && Number.isFinite(value));
    const brand = base.brand && typeof base.brand === 'object' ? base.brand : {};
    const dimension = base.dimension && typeof base.dimension === 'object' ? base.dimension : {};
    const preOrder = base.pre_order && typeof base.pre_order === 'object' ? base.pre_order : {};
    const logisticList = Array.isArray(base.logistic_info) ? base.logistic_info : [];
    const toNumber = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))
      ? null : Number(value));
    return {
      shopId: Number(row.shop_id),
      itemId: Number(row.item_id),
      itemName: row.item_name || null,
      itemSku: row.item_sku || null,
      itemStatus: row.item_status || null,
      categoryId: row.category_id === null || row.category_id === undefined ? null : Number(row.category_id),
      categoryName: row.category_name || null,
      brandName: textOrNull(brand.original_brand_name),
      brandId: toNumber(brand.brand_id),
      condition: textOrNull(base.condition),
      hasModel: base.has_model === true || base.has_model === 'true' ? true : (base.has_model === false || base.has_model === 'false' ? false : null),
      weight: toNumber(base.weight),
      dimension: {
        length: toNumber(dimension.package_length),
        width: toNumber(dimension.package_width),
        height: toNumber(dimension.package_height),
      },
      preOrder: Boolean(preOrder.is_pre_order),
      daysToShip: toNumber(preOrder.days_to_ship),
      hasPromotion: base.has_promotion === true ? true : (base.has_promotion === false ? false : null),
      createTime: toNumber(base.create_time),
      updateTime: toNumber(row.update_time) === null ? toNumber(base.update_time) : toNumber(row.update_time),
      syncedAt: row.synced_at ? new Date(row.synced_at).toISOString() : null,
      images: extractImages(base, row.image_urls),
      video: extractVideo(base),
      description: extractDescription(base),
      attributes: extractAttributes(base),
      logistics: logisticList
        .map(item => textOrNull(item && item.logistic_name))
        .filter(Boolean),
      models,
      priceMin: prices.length ? Math.min(...prices) : null,
      priceMax: prices.length ? Math.max(...prices) : null,
      stockTotal: stocks.length ? stocks.reduce((sum, value) => sum + value, 0) : null,
    };
  }
}

module.exports = { ProductManagementRepository };
