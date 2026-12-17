'use strict';

const { ENDPOINTS } = require('./catalog');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

/**
 * 统一读取价格字段。Product Management 与 ADS 返回的 price_info
 * 可能是对象，也可能是单元素数组；缺失时保留 null，不能伪造价格。
 */
function priceFields(priceInfo) {
  const value = Array.isArray(priceInfo) ? (priceInfo[0] || {}) : (priceInfo || {});
  return {
    currentPrice: value.current_price ?? value.currentPrice ?? null,
    originalPrice: value.original_price ?? value.originalPrice ?? null,
  };
}

/**
 * 统一汇总库存。只有平台明确返回库存字段时才返回数字；
 * 没有库存信息返回 null，避免把「未知」误写成「售罄」。
 */
function summarizeStock(stockInfo) {
  if (!stockInfo) return null;
  if (Array.isArray(stockInfo)) {
    let seen = false;
    let sum = 0;
    for (const entry of stockInfo) {
      const raw = entry && (entry.current_stock ?? entry.normal_stock ?? entry.stock);
      const value = Number(raw);
      if (raw !== null && raw !== undefined && Number.isFinite(value)) {
        seen = true;
        sum += value;
      }
    }
    return seen ? sum : null;
  }
  if (typeof stockInfo !== 'object') return null;

  // Shopee 当前常见形状：seller_stock[].stock + summary_info.total_available_stock。
  const seller = Array.isArray(stockInfo.seller_stock) ? stockInfo.seller_stock : null;
  if (seller) {
    let seen = false;
    let sum = 0;
    for (const entry of seller) {
      const raw = entry && entry.stock;
      const value = Number(raw);
      if (raw !== null && raw !== undefined && Number.isFinite(value)) {
        seen = true;
        sum += value;
      }
    }
    if (seen) return sum;
  }
  const summary = stockInfo.summary_info && stockInfo.summary_info.total_available_stock;
  if (summary !== null && summary !== undefined && Number.isFinite(Number(summary))) return Number(summary);

  const direct = stockInfo.current_stock ?? stockInfo.normal_stock ?? stockInfo.stock;
  return direct === null || direct === undefined ? null : Number(direct);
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
  return {
    itemId: row.item_id,
    itemName: row.item_name || null,
    itemSku: row.item_sku || null,
    categoryId: row.category_id ?? null,
    updateTime: row.update_time ?? null,
    raw: row,
  };
}

function normalizeModel(row) {
  const priceInfo = Array.isArray(row.price_info) ? row.price_info[0] || {} : (row.price_info || {});
  const stockInfo = Array.isArray(row.stock_info_v2)
    ? row.stock_info_v2.reduce((sum, s) => sum + Number(s.current_stock || s.normal_stock || 0), 0)
    : null;
  return {
    modelId: row.model_id,
    modelName: row.model_name || null,
    modelSku: row.model_sku || null,
    currentPrice: priceInfo.current_price ?? row.current_price ?? null,
    originalPrice: priceInfo.original_price ?? row.original_price ?? null,
    stock: stockInfo,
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

module.exports = {
  unwrap,
  priceFields,
  summarizeStock,
  normalizeItem,
  normalizeBaseInfo,
  normalizeModel,
  fetchItemList,
  fetchItemBaseInfo,
  fetchModelList,
};
