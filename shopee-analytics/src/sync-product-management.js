'use strict';

/**
 * 商品管理（后台 Product Management · Live 2058445）这一类的商品同步。
 *
 * ★ 为什么不用 ADS 应用那套（get_item_list / get_item_base_info / get_model_list）——
 *   那三个接口是**广告应用顺带给的商品读数**：item 与 model 能拿到，
 *   但拿不到商品的权威刊登状态与类目。
 *   官方 App Category 边界写着：Product Management 类管的是商品本身
 *   （商品列表、类目、属性、批量上下架），拿不到订单、流量、广告、联盟、直播。
 *   → 所以商品的**状态、价格、库存**要用这一组接口取。
 *
 * ★ 平台返回的字段名各版本不完全一样 ——
 *   product_list / item_list / items 都见过，
 *   价格在 price_info 或 price 里，库存在 stock_info 或 stock_info_v2 里。
 *   → 这里一律**按几种形状都认**，
 *     并且把原始返回整份记进快照表，
 *     认错了还能回头看原样。
 */

const { ENDPOINTS } = require('./catalog');
const { recordPages } = require('./raw-snapshot');
const { summarizeStock, priceFields } = require('./sync-product');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function toId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function firstArray(...candidates) {
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }
  return [];
}

/** 一条商品（listing）—— product 级。 */
function normalizeListing(row) {
  const itemIds = firstArray(row.item_id_list, row.item_ids, row.items)
    .map(item => toId(typeof item === 'object' ? item.item_id : item))
    .filter(Boolean);
  return {
    productId: toId(row.product_id ?? row.productId),
    itemIds,
    categoryId: row.category_id ?? row.categoryId ?? null,
    status: row.status ?? row.product_status ?? row.item_status ?? null,
    updateTime: row.update_time ?? row.updateTime ?? null,
    raw: row,
  };
}

/** 一条商品（item 级）—— 带 SKU 的价格与库存。 */
function normalizeListingItem(row) {
  const models = firstArray(row.models, row.model_list, row.modelList).map(model => {
    const price = priceFields(model.price_info);
    const stock = summarizeStock(model.stock_info_v2);
    return {
      modelId: toId(model.model_id ?? model.modelId),
      modelName: model.model_name ?? model.modelName ?? null,
      modelSku: model.model_sku ?? model.modelSku ?? null,
      currentPrice: price.currentPrice ?? model.current_price ?? model.price ?? null,
      originalPrice: price.originalPrice ?? model.original_price ?? null,
      stock: stock ?? (model.stock ?? model.stock_info?.stock ?? null),
      raw: model,
    };
  }).filter(model => model.modelId);

  // ★ 单规格商品没有 models —— 价格与库存在 item 级；合成一条 model_id=0 的规格行，
  //   页面聚合才有价可读、有库存可算（和 ADS 路径的合成规则一致）。
  if (!models.length) {
    const price = priceFields(row.price_info);
    const stock = summarizeStock(row.stock_info_v2);
    const currentPrice = price.currentPrice ?? row.current_price ?? null;
    const originalPrice = price.originalPrice ?? row.original_price ?? null;
    if (currentPrice !== null || stock !== null) {
      models.push({
        modelId: 0,
        modelName: null,
        modelSku: row.item_sku ?? row.itemSku ?? null,
        currentPrice,
        originalPrice,
        stock,
        raw: { synthetic: true, source: 'product_management_item', has_model: false },
      });
    }
  }

  return {
    itemId: toId(row.item_id ?? row.itemId),
    productId: toId(row.product_id ?? row.productId),
    itemName: row.item_name ?? row.itemName ?? null,
    itemSku: row.item_sku ?? row.itemSku ?? null,
    itemStatus: row.status ?? row.item_status ?? row.itemStatus ?? null,
    categoryId: row.category_id ?? row.categoryId ?? null,
    updateTime: row.update_time ?? row.updateTime ?? null,
    models,
    raw: row,
  };
}

/** 商品列表（product 级）。 */
async function fetchProductListing({
  client,
  shopId,
  accessToken,
  offset = 0,
  limit = 100,
  updateTimeFrom = null,
  updateTimeTo = null,
}) {
  const endpoint = ENDPOINTS.productListing;
  const allRows = [];
  const rawPages = [];
  let totalCount = null;
  let pageOffset = offset;
  // ★ 分页拉全：get_product_list 一页最多 100 条，早期实现只拉第一页——
  //   商品总数超过 100 的店会静默漏掉后面的商品。这里按 total_count 递增 offset
  //   直到拉满或返回空页。每一页仍是同一条 shopRequest，自带限流退避，逐页顺序请求天然节流。
  //   maxPages 是硬上限，防止平台异常返回导致死循环。
  const maxPages = 200;
  for (let page = 0; page < maxPages; page += 1) {
    const query = { offset: pageOffset, limit };
    if (updateTimeFrom) query.update_time_from = updateTimeFrom;
    if (updateTimeTo) query.update_time_to = updateTimeTo;
    const payload = await client.shopRequest({
      path: endpoint.path,
      shopId,
      accessToken,
      method: endpoint.method,
      query,
    });
    const response = unwrap(payload);
    const rows = firstArray(response.product_list, response.item_list, response.items);
    rawPages.push({ query, payload });
    if (totalCount === null) {
      totalCount = Number(response.total_count ?? rows.length) || null;
    }
    allRows.push(...rows.map(normalizeListing));
    // 终止条件：本页为空，或已拉满 total_count，或本页不足一页。
    if (!rows.length) break;
    if (rows.length < limit) break;
    if (totalCount !== null && allRows.length >= totalCount) break;
    pageOffset += limit;
  }
  return {
    rows: allRows,
    rawPages,
    totalCount,
  };
}

/** 商品明细（item 级，含 SKU 价格与库存）。 */
async function fetchProductItems({ client, shopId, accessToken, productIds, limit = 100 }) {
  const endpoint = ENDPOINTS.productListingItems;
  const ids = [...new Set((productIds || []).map(toId).filter(Boolean))];
  const rows = [];
  const rawPages = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const query = { product_id_list: chunk, limit };
    const payload = await client.shopRequest({
      path: endpoint.path,
      shopId,
      accessToken,
      method: endpoint.method,
      query,
    });
    rawPages.push({ query, payload });
    const response = unwrap(payload);
    rows.push(...firstArray(response.item_list, response.items).map(normalizeListingItem));
  }
  return { rows, rawPages };
}

/**
 * 拉这家店的商品，写进库。
 *
 * ★ 落的是既有的两张表（shopee_products / shopee_product_models）——
 *   商品档案本来就在那儿，页面读的是同一份，
 *   换应用不必换一张表，也不必让页面分「哪来的商品」。
 */
async function syncProductManagement({
  client,
  accessToken,
  shopId,
  productRepository,
  rawRepository,
  updateTimeFrom = null,
  updateTimeTo = null,
  limit = 100,
}) {
  const listing = await fetchProductListing({
    client, shopId, accessToken, updateTimeFrom, updateTimeTo, limit,
  });
  await recordPages({
    repository: rawRepository,
    appRole: 'PRODUCT',
    endpointKey: 'productListing',
    shopId,
    pages: listing.rawPages,
  });

  const productIds = listing.rows.map(row => row.productId).filter(Boolean);
  let itemCount = 0;
  let modelCount = 0;
  if (productIds.length) {
    const items = await fetchProductItems({ client, shopId, accessToken, productIds, limit });
    await recordPages({
      repository: rawRepository,
      appRole: 'PRODUCT',
      endpointKey: 'productListingItems',
      shopId,
      pages: items.rawPages,
    });
    for (const item of items.rows) {
      if (!item.itemId) continue;
      const listingRow = listing.rows.find(row => row.productId && row.productId === item.productId);
      const merged = {
        itemId: item.itemId,
        itemName: item.itemName || null,
        itemSku: item.itemSku || null,
        itemStatus: item.itemStatus || (listingRow ? listingRow.status : null),
        categoryId: item.categoryId ?? (listingRow ? listingRow.categoryId : null),
        updateTime: item.updateTime ?? (listingRow ? listingRow.updateTime : null),
        raw: { product_management: item.raw, listing: listingRow ? listingRow.raw : null },
      };
      if (productRepository) {
        await productRepository.upsertItem({ shopId, item: merged });
        if (item.models.length) {
          await productRepository.replaceModels({ shopId, itemId: item.itemId, models: item.models });
        }
      }
      itemCount += 1;
      modelCount += item.models.length;
    }
  }

  return {
    productCount: listing.rows.length,
    itemCount,
    modelCount,
    totalCount: listing.totalCount,
  };
}

module.exports = {
  fetchProductListing,
  fetchProductItems,
  normalizeListing,
  normalizeListingItem,
  syncProductManagement,
};
