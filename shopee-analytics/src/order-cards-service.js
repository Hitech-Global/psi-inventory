'use strict';

/**
 * 订单管理卡片 —— 一行订单 → 一张卡片。
 *
 * ★ 所有字段都来自 shopee_orders 表里已同步的原始订单（raw_json.item_list 等）：
 *   · 商品名 / 规格 / SKU / 数量 / 折后单价 / 原价 / 商品图 —— 平台订单接口原样给的；
 *   · 退货 / 退货申请 / 取消数量 —— item_list 里的 returned_qty / return_requested_qty / cancelled_qty；
 *   · 平台这份列表存档里**没有**退款金额、运费、支付方式、物流单号 ——
 *     所以卡片不编这些字段，页面会写明。
 * ★ 金额按订单自己的币种，不跨币种相加。
 */

const REFUND_STATUSES = new Set(['TO_RETURN', 'IN_RETURN', 'REFUNDED']);

function isMissing(value) {
  return value === null || value === undefined || value === '';
}

function toNumberOrNull(value) {
  if (isMissing(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** raw_json.item_list 可能是数组，也可能是还没解析的 JSON 字符串。 */
function parseItemList(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch (error) { list = []; }
  }
  if (!Array.isArray(list)) return [];
  return list.map(item => {
    const row = item && typeof item === 'object' ? item : {};
    const image = row.image_info && typeof row.image_info === 'object' ? row.image_info : {};
    return {
      name: String(row.item_name || ''),
      modelName: String(row.model_name || ''),
      sku: String(row.model_sku || row.item_sku || ''),
      quantity: toInt(row.model_quantity_purchased),
      unitPrice: toNumberOrNull(row.model_discounted_price),
      originalPrice: toNumberOrNull(row.model_original_price),
      imageUrl: String(image.image_url || ''),
      returnedQty: toInt(row.returned_qty),
      returnRequestedQty: toInt(row.return_requested_qty),
      cancelledQty: toInt(row.cancelled_qty),
    };
  });
}

/** 一行数据库结果 → 一张订单卡片。纯函数，方便单测。 */
function buildOrderCard(row) {
  const items = parseItemList(row && row.item_list);
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const refundQty = items.reduce((sum, item) => sum + item.returnedQty + item.returnRequestedQty, 0);
  const cancelledQty = items.reduce((sum, item) => sum + item.cancelledQty, 0);
  const orderStatus = String((row && row.order_status) || '');
  return {
    shopId: Number(row && row.shop_id) || null,
    orderSn: String((row && row.order_sn) || ''),
    orderStatus,
    isRefundStatus: REFUND_STATUSES.has(orderStatus),
    currency: String((row && row.currency) || ''),
    totalAmount: toNumberOrNull(row && row.total_amount),
    createdAt: (row && row.created_at) || null,
    updatedAt: (row && row.updated_at) || null,
    shipByAt: (row && row.ship_by_at) || null,
    daysToShip: toNumberOrNull(row && row.days_to_ship),
    returnDueAt: (row && row.return_due_at) || null,
    messageToSeller: String((row && row.message_to_seller) || ''),
    isCod: row && (row.cod === true || row.cod === 'true'),
    items,
    itemCount: items.length,
    totalQuantity,
    refundQty,
    cancelledQty,
  };
}

module.exports = { buildOrderCard, parseItemList, REFUND_STATUSES };
