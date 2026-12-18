'use strict';

const { ENDPOINTS } = require('./catalog');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

/**
 * 库存汇总：平台返回的 stock_info_v2 实际是**对象**——
 *   { seller_stock: [{ stock: 18, ... }], shopee_stock: [...], summary_info: { total_available_stock: 18 } }
 * 旧代码把它当数组（current_stock/normal_stock）去 reduce，永远是 null，
 * 于是页面库存一列全是「—」。两种形状都认：
 *   - 对象：优先 seller_stock[].stock 求和，其次 summary_info.total_available_stock
 *   - 数组（旧形状）：current_stock / normal_stock / stock 求和
 * 都认不出来返回 null（「不知道」和「真的是 0」不能混）。
 */
function summarizeStock(stockInfoV2) {
  if (!stockInfoV2) return null;
  if (Array.isArray(stockInfoV2)) {
    let seen = false;
    let sum = 0;
    for (const entry of stockInfoV2) {
      const value = Number(entry && (entry.current_stock ?? entry.normal_stock ?? entry.stock));
      if (Number.isFinite(value)) { seen = true; sum += value; }
    }
    return seen ? sum : null;
  }
  if (typeof stockInfoV2 === 'object') {
    const seller = Array.isArray(stockInfoV2.seller_stock) ? stockInfoV2.seller_stock : null;
    if (seller) {
      let seen = false;
      let sum = 0;
      for (const entry of seller) {
        const value = Number(entry && entry.stock);
        if (Number.isFinite(value)) { seen = true; sum += value; }
      }
      if (seen) return sum;
    }
    const summary = stockInfoV2.summary_info && stockInfoV2.summary_info.total_available_stock;
    const total = Number(summary);
    if (summary !== undefined && summary !== null && Number.isFinite(total)) return total;
  }
  return null;
}

function priceFields(priceInfo) {
  const info = Array.isArray(priceInfo) ? (priceInfo[0] || {}) : (priceInfo || {});
  return {
    currentPrice: info.current_price ?? null,
    originalPrice: info.original_price ?? null,
  };
}

function normalizeItem(row) {
  return {
    itemId: row.item_id,
    itemStatus: row.item_status || null,
    updateTime: row.update_time ?? null,
    raw: row,
  };
}

function normalizeBaseInfo(row) {
  const price = priceFields(row.price_info);
  return {
    itemId: row.item_id,
    itemName: row.item_name || null,
    itemSku: row.item_sku || null,
    categoryId: row.category_id ?? null,
    updateTime: row.update_time ?? null,
    // ★ 单规格商品（has_model=false）没有 model 行，价格与库存挂在 item 级 ——
    //   把 item 级读数一并带出来，同步时合成一条 model_id=0 的规格行，
    //   否则这类商品的 SKU 数、价格、库存全是「—」。
    hasModel: row.has_model === true,
    currentPrice: price.currentPrice,
    originalPrice: price.originalPrice,
    stock: summarizeStock(row.stock_info_v2),
    raw: row,
  };
}

function normalizeModel(row) {
  const price = priceFields(row.price_info);
  const stock = summarizeStock(row.stock_info_v2);
  return {
    modelId: row.model_id,
    modelName: row.model_name || null,
    modelSku: row.model_sku || null,
    currentPrice: price.currentPrice ?? row.current_price ?? null,
    originalPrice: price.originalPrice ?? row.original_price ?? null,
    stock: stock ?? (row.stock ?? row.stock_info?.stock ?? null),
    raw: row,
  };
}

async function fetchItemList({
  client,
  shopId,
  accessToken,
  itemStatus = ['NORMAL'],
  updateTimeFrom,
  updateTimeTo,
  pageSize = 100,
}) {
  const endpoint = ENDPOINTS.products;
  const rows = [];
  const rawPages = [];
  let offset = 0;

  for (;;) {
    const query = {
      offset,
      page_size: pageSize,
      item_status: itemStatus,
      update_time_from: updateTimeFrom,
      update_time_to: updateTimeTo,
    };
    const payload = await client.shopRequest({
      path: endpoint.path,
      shopId,
      accessToken,
      method: endpoint.method,
      query,
    });
    rawPages.push({ query, payload });
    const response = unwrap(payload);
    const pageRows = Array.isArray(response.item) ? response.item : [];
    rows.push(...pageRows.map(normalizeItem));

    if (response.has_next_page !== true || pageRows.length === 0) break;
    offset = response.next_offset ?? (offset + pageRows.length);
  }

  return { rows, rawPages };
}

async function fetchItemBaseInfo({ client, shopId, accessToken, itemIds }) {
  const endpoint = ENDPOINTS.productBaseInfo;
  const ids = Array.from(new Set((itemIds || []).map(Number).filter(Number.isSafeInteger)));
  const rows = [];
  const rawPages = [];

  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const query = { item_id_list: chunk };
    const payload = await client.shopRequest({
      path: endpoint.path,
      shopId,
      accessToken,
      method: endpoint.method,
      query,
    });
    rawPages.push({ query, payload });
    const response = unwrap(payload);
    const pageRows = Array.isArray(response.item_list) ? response.item_list : [];
    rows.push(...pageRows.map(normalizeBaseInfo));
  }

  return { rows, rawPages };
}

async function fetchModelList({ client, shopId, accessToken, itemId }) {
  const endpoint = ENDPOINTS.productModels;
  const query = { item_id: itemId };
  const payload = await client.shopRequest({
    path: endpoint.path,
    shopId,
    accessToken,
    method: endpoint.method,
    query,
  });
  const response = unwrap(payload);
  const rows = Array.isArray(response.model) ? response.model : [];
  return { rows: rows.map(normalizeModel), query, payload };
}

function normalizePromotion(row) {
  const promotionId = Number(row && row.promotion_id);
  if (!Number.isSafeInteger(promotionId) || promotionId <= 0) return null;
  const priceInfo = Array.isArray(row.promotion_price_info) ? row.promotion_price_info[0] : null;
  const summary = row.promotion_stock_info_v2 && row.promotion_stock_info_v2.summary_info
    ? row.promotion_stock_info_v2.summary_info : null;
  const promotionPrice = priceInfo && priceInfo.promotion_price !== undefined && priceInfo.promotion_price !== null
    ? Number(priceInfo.promotion_price) : null;
  const reservedStock = summary && summary.total_reserved_stock !== undefined && summary.total_reserved_stock !== null
    ? Number(summary.total_reserved_stock) : null;
  // ★ 同一促销活动会按规格分别返回（带 model_id、活动价不同）；无 model_id 即商品级，记 0。
  const rawModelId = Number(row.model_id);
  const modelId = row.model_id !== null && row.model_id !== undefined
    && Number.isSafeInteger(rawModelId) && rawModelId > 0 ? rawModelId : 0;
  return {
    promotionId,
    modelId,
    promotionType: row.promotion_type ? String(row.promotion_type) : null,
    startTime: row.start_time === null || row.start_time === undefined ? null : Number(row.start_time),
    endTime: row.end_time === null || row.end_time === undefined ? null : Number(row.end_time),
    staging: row.promotion_staging ? String(row.promotion_staging) : null,
    promotionPrice: Number.isFinite(promotionPrice) ? promotionPrice : null,
    reservedStock: Number.isFinite(reservedStock) ? reservedStock : null,
    raw: row,
  };
}

/**
 * 商品级促销活动（get_item_promotion）：
 *   入参 item_id_list 分批（每批 50），响应 success_list[].promotion[]。
 *   ★ 返回 rows:[{ itemId, promotions:[...] }] + 每批原始响应 rawPages（留档可回溯）。
 *   ★ failure_list 里的商品不产出 row —— 调用方据此跳过替换，不拿「没拉到」当「没有活动」。
 */
async function fetchItemPromotions({ client, shopId, accessToken, itemIds, chunkSize = 50 }) {
  const endpoint = ENDPOINTS.productPromotions;
  const ids = Array.from(new Set((itemIds || []).map(Number).filter(Number.isSafeInteger)));
  const rows = [];
  const rawPages = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const query = { item_id_list: chunk };
    const payload = await client.shopRequest({
      path: endpoint.path,
      shopId,
      accessToken,
      method: endpoint.method,
      query,
    });
    rawPages.push({ query, payload });
    const response = unwrap(payload);
    const successList = Array.isArray(response.success_list) ? response.success_list : [];
    for (const entry of successList) {
      const itemId = Number(entry && entry.item_id);
      if (!Number.isSafeInteger(itemId)) continue;
      const promotions = (Array.isArray(entry.promotion) ? entry.promotion : [])
        .map(normalizePromotion)
        .filter(Boolean);
      rows.push({ itemId, promotions });
    }
  }
  return { rows, rawPages };
}

module.exports = {
  unwrap,
  summarizeStock,
  priceFields,
  normalizeItem,
  normalizeBaseInfo,
  normalizeModel,
  normalizePromotion,
  fetchItemList,
  fetchItemBaseInfo,
  fetchModelList,
  fetchItemPromotions,
};
