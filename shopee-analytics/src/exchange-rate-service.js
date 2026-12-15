'use strict';

/**
 * 汇率换算：外币金额 → 人民币（CNY）。
 *
 * ★ 口径写死在这里，页面 / 接口都照它执行 ——
 *   · 汇率来自 exchange_rates 表，**手工录入**，不是实时抓取；
 *   · 1 单位外币 = rate_to_cny 人民币；CNY 自身固定为 1；
 *   · 没配汇率的币种返回 null，页面显示「—（未配置汇率）」——
 *     绝不用 0 或相近币种顶替；
 *   · 历史订单用**当前汇率**换算，不保存历史汇率快照；
 *   · 换算值只做展示，不改变原币金额，也不跨币种先加后换 ——
 *     先把每个币种换成 CNY，再相加。
 */

const CNY = 'CNY';

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 数据库行 → { IDR: 0.00045, ... }。非法 / 非正数不进表。 */
function buildRateMap(rows = []) {
  const map = {};
  for (const row of rows || []) {
    const code = String((row && (row.currency || row.currency_code)) || '').trim().toUpperCase();
    const rate = toNumber(row && (row.rateToCny !== undefined ? row.rateToCny : row.rate_to_cny));
    if (!/^[A-Z]{3}$/.test(code) || rate === null || !(rate > 0)) continue;
    if (code === CNY) continue;
    map[code] = rate;
  }
  return map;
}

/** 单笔金额换算。没汇率 / 没金额 / 不是 3 位币种 → null。 */
function convertToCny(amount, currency, rateMap, missing) {
  const code = String(currency || '').trim().toUpperCase();
  const value = toNumber(amount);
  if (!code || value === null) return null;
  if (code === CNY) return value;
  const rate = rateMap[code];
  if (!(rate > 0)) {
    if (missing && missing instanceof Set) missing.add(code);
    return null;
  }
  return value * rate;
}

/**
 * 一个「币种 → 金额」的 map 换成 CNY 合计。
 * ★ 每个币种单独换算后相加，不用一个汇率去套另一个币种。
 */
function convertMoneyMap(map, rateMap, missing) {
  let total = 0;
  let converted = 0;
  const currencies = [];
  for (const [code, amount] of Object.entries(map || {})) {
    const value = convertToCny(amount, code, rateMap, missing);
    if (value === null) continue;
    total += value;
    converted += 1;
    currencies.push(code);
  }
  return {
    amount: converted ? total : null,
    convertedCurrencies: currencies,
  };
}

/** 接口里统一带回去的换算元信息 —— 页面据此提示「哪些币种没换算」。 */
function fxMeta(rateMap, missing) {
  return {
    rates: { ...rateMap, [CNY]: 1 },
    missingCurrencies: missing ? [...missing].sort() : [],
    basis: '按系统设置里当前配置的汇率换算，历史订单不回溯历史汇率；结果仅供展示，不作财务结算依据。',
  };
}

/** /orders/summary */
function attachSummaryCny(result, rateMap) {
  const missing = new Set();
  for (const row of result.byCurrency || []) {
    const converted = convertToCny(row.amount, row.currency, rateMap, missing);
    row.amountCny = converted;
    row.averageOrderValueCny = converted !== null && row.paidOrders
      ? converted / Number(row.paidOrders) : null;
  }
  for (const row of result.byStatus || []) {
    row.amountCny = convertToCny(row.amount, row.currency, rateMap, missing);
  }
  for (const row of result.byDay || []) {
    row.gmvCny = convertToCny(row.gmv, row.currency, rateMap, missing);
  }
  const gmv = convertMoneyMap(
    Object.fromEntries((result.byCurrency || []).map(row => [row.currency, row.amount])),
    rateMap, missing,
  );
  const summary = result.summary || {};
  summary.gmvCny = gmv.amount;
  summary.aovCny = gmv.amount !== null && summary.revenueOrders
    ? gmv.amount / Number(summary.revenueOrders) : null;
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** /orders/stats：KPI 与按天都要有换算金额。 */
function attachStatsCny(result, rateMap) {
  const missing = new Set();
  for (const day of result.byDay || []) {
    const converted = convertMoneyMap(day.gmvByCurrency, rateMap, missing);
    day.gmvCny = converted.amount;
  }
  const summary = result.summary || {};
  const converted = convertMoneyMap(summary.gmvByCurrency, rateMap, missing);
  summary.gmvCny = converted.amount;
  summary.aovCny = converted.amount !== null && summary.revenueOrders
    ? converted.amount / Number(summary.revenueOrders) : null;
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** /orders/regions：国家榜与省份榜各自换算。 */
function attachRegionsCny(result, rateMap) {
  const missing = new Set();
  for (const key of ['countries', 'provinces']) {
    for (const row of result[key] || []) {
      row.moneyCny = convertMoneyMap(row.moneyByCurrency, rateMap, missing).amount;
    }
  }
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** /orders/cards：订单总额 + 每个商品行的单价 / 原价。 */
function attachCardsCny(result, rateMap) {
  const missing = new Set();
  for (const row of result.rows || []) {
    row.totalAmountCny = convertToCny(row.totalAmount, row.currency, rateMap, missing);
    for (const item of row.items || []) {
      item.unitPriceCny = convertToCny(item.unitPrice, row.currency, rateMap, missing);
      item.originalPriceCny = convertToCny(item.originalPrice, row.currency, rateMap, missing);
    }
  }
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** /orders/list */
function attachListCny(result, rateMap) {
  const missing = new Set();
  for (const row of result.rows || []) {
    row.totalAmountCny = convertToCny(row.totalAmount, row.currency, rateMap, missing);
  }
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** /orders/detail：总额、商品行、费用明细行都带换算值。 */
function attachDetailCny(detail, rateMap) {
  const missing = new Set();
  const currency = detail.currency || '';
  detail.totalAmountCny = convertToCny(detail.totalAmount, currency, rateMap, missing);
  for (const item of detail.items || []) {
    const keys = [
      'originalPrice', 'sellingPrice', 'discountedPrice', 'sellerDiscount',
      'shopeeDiscount', 'voucherSeller', 'voucherShopee', 'amsCommission', 'quantity',
    ];
    for (const key of keys) {
      if (item[key] === undefined || item[key] === null) continue;
      // 数量不是金额，不换算。
      if (key === 'quantity') continue;
      item[`${key}Cny`] = convertToCny(item[key], currency, rateMap, missing);
    }
  }
  for (const group of detail.feeGroups || []) {
    for (const row of group.rows || []) {
      if (row.kind !== 'money' || row.value === null || row.value === undefined) continue;
      row.valueCny = convertToCny(row.value, currency, rateMap, missing);
    }
  }
  detail.fx = fxMeta(rateMap, missing);
  return detail;
}

/** TikTok 订单列表：订单实付 / 商品小计 / 结算额 / 退款。 */
function attachTikTokOrdersCny(result, rateMap) {
  const missing = new Set();
  for (const row of result.rows || []) {
    for (const key of ['gmvOrderTotal', 'gmvSubtotal', 'gmvSettled', 'refunds']) {
      row[`${key}Cny`] = convertToCny(row[key], row.currency, rateMap, missing);
    }
  }
  for (const row of result.byStatus || []) {
    row.amountCny = convertToCny(row.amount, row.currency, rateMap, missing);
  }
  for (const row of result.byDay || []) {
    row.gmvCny = convertToCny(row.gmv, row.currency, rateMap, missing);
  }
  for (const row of result.byCurrency || []) {
    row.amountCny = convertToCny(row.amount, row.currency, rateMap, missing);
    row.averageOrderValueCny = row.amountCny !== null && row.paidOrders
      ? row.amountCny / Number(row.paidOrders) : null;
  }
  const summary = result.summary || {};
  const summaryCurrency = summary.currency || '';
  summary.gmvOrderTotalCny = convertToCny(summary.gmvOrderTotal, summaryCurrency, rateMap, missing);
  summary.revenueCny = convertToCny(summary.revenue, summaryCurrency, rateMap, missing);
  result.fx = fxMeta(rateMap, missing);
  return result;
}

module.exports = {
  CNY, buildRateMap, convertToCny, convertMoneyMap, fxMeta,
  attachSummaryCny, attachStatsCny, attachRegionsCny,
  attachCardsCny, attachListCny, attachDetailCny, attachTikTokOrdersCny,
};
