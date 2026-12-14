'use strict';

const { ENDPOINTS } = require('./catalog');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function normalizeOrderItem(row) {
  return {
    // ★ item_id 与 model_id 在表里是 NOT NULL ——
    //   平台偶尔不给，留空会让整笔订单写不进去。
    itemId: row.item_id ?? 0,
    itemName: row.item_name || null,
    itemSku: row.item_sku || null,
    modelId: row.model_id || 0,
    modelName: row.model_name || null,
    modelSku: row.model_sku || null,
    quantity: row.model_quantity_purchased || 0,
    originalPrice: row.model_original_price ?? null,
    discountedPrice: row.model_discounted_price ?? null,
    promotionType: row.promotion_type || null,
    promotionId: row.promotion_id ?? null,
    raw: row,
  };
}

function normalizeOrder(row) {
  // ★ 字段名按官方文档来：`total_amount` 与 `item_list`。
  // ★ 另两个名字也认 —— 有些跨境订单的平台答法不同，
  //   认两个总比认错强。
  const totalAmount = row.total_amount ?? row.escrow_amount ?? null;
  const itemRows = Array.isArray(row.item_list)
    ? row.item_list
    : (Array.isArray(row.item_info) ? row.item_info : []);
  return {
    orderSn: row.order_sn,
    orderStatus: row.order_status || null,
    createTime: row.create_time ?? null,
    updateTime: row.update_time ?? null,
    currency: row.currency || null,
    totalAmount,
    items: itemRows.map(normalizeOrderItem),
    raw: row,
  };
}

async function fetchOrderList({
  client,
  shopId,
  accessToken,
  timeFrom,
  timeTo,
  timeRangeField = 'update_time',
  pageSize = 100,
  orderStatus,
}) {
  const endpoint = ENDPOINTS.orders;
  const rows = [];
  const rawPages = [];
  let cursor = '';

  for (;;) {
    const query = {
      time_range_field: timeRangeField,
      time_from: timeFrom,
      time_to: timeTo,
      page_size: pageSize,
      cursor: cursor || undefined,
      order_status: orderStatus,
      // ★ 订单列表只给订单号 ——
      //   平台明确说了这个端点不认 `response_optional_fields`
      //   （"does not support [total_amount]"），
      //   所以金额和商品只能再问一次详情端点。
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
    const pageRows = Array.isArray(response.order_list) ? response.order_list : [];
    rows.push(...pageRows);
    if (response.more !== true || !response.next_cursor || pageRows.length === 0) break;
    cursor = response.next_cursor;
  }

  return { rows, rawPages };
}

async function fetchOrderDetails({
  client,
  shopId,
  accessToken,
  orderSns,
}) {
  const endpoint = ENDPOINTS.orderDetail;
  const ids = Array.from(new Set((orderSns || []).filter(Boolean)));
  const orders = [];
  const rawPages = [];

  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    // ★★★ 要明说「我要哪些字段」——
    //   平台默认只给 20 个基础字段，
    //   金额和商品都不在里面，
    //   于是三万多次调用抓回来的全是空壳。
    // ★ 官方文档（v2.order.get_order_detail）：
    //   response_optional_fields 可选 total_amount / item_list / payment_method…
    const query = {
      order_sn_list: chunk.join(','),
      response_optional_fields: 'total_amount,item_list',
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
    const pageRows = Array.isArray(response.order_list) ? response.order_list : [];
    orders.push(...pageRows.map(normalizeOrder));
  }

  return { orders, rawPages };
}

module.exports = {
  unwrap,
  normalizeOrderItem,
  normalizeOrder,
  fetchOrderList,
  fetchOrderDetails,
};
