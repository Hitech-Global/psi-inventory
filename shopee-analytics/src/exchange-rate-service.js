'use strict';

/**
 * 汇率换算：外币金额 → 人民币（CNY）。
 *
 * ★ 口径写死在这里，页面 / 接口都照它执行 ——
 *   · 汇率来自 exchange_rates 表，**手工录入**，不是实时抓取；
 *   · 1 人民币 = rate_per_cny 单位外币（外币金额 ÷ 汇率 = 人民币）；
 *     CNY 自身固定为 1；
 *   · 没配汇率的币种返回 null，页面显示「—（未配置汇率）」——
 *     绝不用 0 或相近币种顶替；
 *   · 历史订单用**当前汇率**换算，不保存历史汇率快照；
 *   · 换算值只做展示，不改变原币金额，也不跨币种先加后换 ——
 *     先把每个币种换成 CNY，再相加。
 */

const { describeTikTokOrderCurrency } = require('./tiktok-order-currency');

const CNY = 'CNY';

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 数据库行 → { IDR: 2200, USD: 0.13, ... }（1 人民币兑多少外币）。非法 / 非正数不进表。 */
function buildRateMap(rows = []) {
  const map = {};
  for (const row of rows || []) {
    const code = String((row && (row.currency || row.currency_code)) || '').trim().toUpperCase();
    const rate = toNumber(row && (row.ratePerCny !== undefined ? row.ratePerCny : row.rate_per_cny));
    if (!/^[A-Z]{3}$/.test(code) || rate === null || !(rate > 0)) continue;
    if (code === CNY) continue;
    map[code] = rate;
  }
  return map;
}

/** 单笔金额换算：1 人民币 = rate 外币 → 人民币金额 = 外币金额 ÷ rate。没汇率 / 没金额 → null。 */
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
  return value / rate;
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
    basis: '按系统设置里当前配置的汇率（1 人民币 = X 外币）换算，历史订单不回溯历史汇率；结果仅供展示，不作财务结算依据。',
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
  // ★ /orders/summary 的汇总里字段叫 paidOrders（营收订单数），/orders/stats 叫 revenueOrders；
  //   两套口径都要认，否则总览的 aovCny 会永远是 null。
  const paidCount = summary.revenueOrders !== undefined && summary.revenueOrders !== null
    ? Number(summary.revenueOrders) : Number(summary.paidOrders);
  summary.aovCny = gmv.amount !== null && Number.isFinite(paidCount) && paidCount > 0
    ? gmv.amount / paidCount : null;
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
    for (const refund of row.returnSummary?.refunds || []) {
      refund.amountCny = refund.hasAmount ? convertToCny(refund.amount, refund.currency, rateMap, missing) : null;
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
  // ★ 订单详情里的运费（预估 / 实际 / 逆向）也要折人民币 ——
  //   页面把这三个字段摆出来时，口径要跟其它金额一致。
  for (const key of ['estimatedShippingFee', 'actualShippingFee', 'reverseShippingFee']) {
    detail[`${key}Cny`] = convertToCny(detail[key], currency, rateMap, missing);
  }
  for (const item of detail.items || []) {
    const keys = [
      'originalPrice', 'sellingPrice', 'discountedPrice', 'sellerDiscount',
      'shopeeDiscount', 'voucherSeller', 'voucherShopee', 'amsCommission', 'quantity',
      'sellerOrderProcessingFee', 'discountFromCoin', 'bcrsDeposit',
      'buyerPaidExtendedWarranty', 'installationFeePaidByBuyer',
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
    const money = describeTikTokOrderCurrency(row);
    const currency = money.currency || normalizeCurrencyCode(row.currency);
    row.currency = currency || null;
    row.countryCode = row.countryCode || money.countryCode;
    row.currencySource = row.currencySource || money.source;
    row.exchangeRate = currency === CNY ? 1 : (rateMap[currency] || null);
    for (const key of ['gmvOrderTotal', 'gmvSubtotal', 'gmvSettled', 'shippingFee', 'cancellations', 'refunds']) {
      row[`${key}Cny`] = convertToCny(row[key], currency, rateMap, missing);
    }
    // 商品单价 / 折扣与订单同币种；必须一起换算，不能只换订单总额。
    for (const item of row.items || []) {
      item.unitPriceCny = convertToCny(item.unitPrice, currency, rateMap, missing);
      item.discountAmountCny = convertToCny(item.discountAmount, currency, rateMap, missing);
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
  // 与 Shopee 全量 KPI 组共用字段：各币种营业额先逐笔折算，再合计。
  let revenueCny = 0;
  let convertedCurrencies = 0;
  for (const row of result.byCurrency || []) {
    const value = convertToCny(row.amount, row.currency, rateMap, missing);
    if (value === null) continue;
    revenueCny += value;
    convertedCurrencies += 1;
  }
  summary.gmvCny = convertedCurrencies ? revenueCny : null;
  summary.aovCny = summary.gmvCny !== null && Number(summary.paidOrders) > 0
    ? summary.gmvCny / Number(summary.paidOrders) : null;
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** 单笔 TikTok 订单详情：主订单、商品、买家费用、退货与结算统一按订单币种折算。 */
function attachTikTokOrderDetailCny(detail, rateMap) {
  if (!detail) return detail;
  const missing = new Set();
  attachTikTokOrdersCny({ rows: [detail] }, rateMap);
  const currency = detail.currency || detail.payment?.currency || '';
  const convert = value => convertToCny(value, currency, rateMap, missing);
  for (const fee of detail.payment?.fees || []) fee.valueCny = convert(fee.value);
  for (const item of detail.items || []) {
    for (const key of ['originalPrice', 'salePrice', 'sellerDiscount', 'platformDiscount',
      'buyerServiceFee', 'retailDeliveryFee', 'distanceShippingFee', 'giftRetailPrice']) {
      item[`${key}Cny`] = convert(item[key]);
    }
  }
  for (const refund of detail.returns || []) {
    const refundCurrency = refund.refund_amount?.currency || currency;
    const refundConvert = value => convertToCny(value, refundCurrency, rateMap, missing);
    refund.refundTotalCny = refundConvert(refund.refund_amount?.refund_total);
    refund.refundSubtotalCny = refundConvert(refund.refund_amount?.refund_subtotal);
    refund.refundShippingFeeCny = refundConvert(refund.refund_amount?.refund_shipping_fee);
    for (const line of refund.return_line_items || []) {
      line.refundTotalCny = refundConvert(line.refund_amount?.refund_total);
    }
  }
  for (const affiliate of detail.affiliateOrders || []) {
    const affiliateCurrency = affiliate.estimatedPaidCommission?.currency || currency;
    const affiliateConvert = value => convertToCny(value, affiliateCurrency, rateMap, missing);
    affiliate.estimatedCommissionBase.amountCny = affiliateConvert(affiliate.estimatedCommissionBase.amount);
    affiliate.estimatedPaidCommission.amountCny = affiliateConvert(affiliate.estimatedPaidCommission.amount);
    affiliate.estimatedPaidPartnerCommission.amountCny = affiliateConvert(affiliate.estimatedPaidPartnerCommission.amount);
  }
  const statement = detail.settlement;
  if (statement) {
    for (const key of ['revenue_amount', 'fee_and_tax_amount', 'shipping_cost_amount', 'settlement_amount']) {
      statement[`${key}Cny`] = convertToCny(statement[key], statement.currency || currency, rateMap, missing);
    }
    for (const line of statement.sku_transactions || []) {
      for (const key of ['revenue_amount', 'fee_tax_amount', 'shipping_cost_amount', 'settlement_amount']) {
        line[`${key}Cny`] = convertToCny(line[key], statement.currency || currency, rateMap, missing);
      }
    }
  }
  detail.fx = fxMeta(rateMap, missing);
  return detail;
}

/** TikTok 日粒度汇总行里的金额字段（经营数据 / 广告 / 诊断同源）。 */
const TIKTOK_DAILY_MONEY_FIELDS = Object.freeze([
  'spend', 'gmvOrderTotal', 'gmvSubtotal', 'gmvSettled', 'refunds',
  'commission', 'shipping', 'cancellations', 'baselineNaturalGmv', 'incrementalGmv',
]);

/** TikTok 店铺表现（直播 / 视频 / 漏斗）里的金额字段。 */
const TIKTOK_PERFORMANCE_MONEY_FIELDS = Object.freeze([
  'gmv', 'avgOrderValue', 'refunds', 'shippingFees',
  'liveGmv', 'liveIndirectGmv', 'liveAttributedGmv',
  'creatorLiveGmv', 'creatorLiveIndirectGmv', 'creatorLiveAttributedGmv',
  'sellerLiveGmv', 'sellerLiveIndirectGmv', 'sellerLiveAttributedGmv',
  'videoGmv', 'videoIndirectGmv', 'videoAttributedGmv',
  'creatorVideoGmv', 'creatorVideoIndirectGmv', 'creatorVideoAttributedGmv',
  'sellerVideoGmv', 'sellerVideoAttributedGmv',
  'searchGmv', 'shopTabGmv', 'otherTrafficGmv',
  'sellerProductCardGmv', 'affiliateProductCardGmv',
  'creatorGmv', 'creatorAttributedGmv',
]);

/** 给对象上存在的每个金额字段挂一个 <field>Cny；原币字段不动。 */
function attachFieldsCny(target, fields, currency, rateMap, missing) {
  if (!target || typeof target !== 'object') return;
  for (const field of fields) {
    if (!(field in target)) continue;
    target[`${field}Cny`] = convertToCny(target[field], currency, rateMap, missing);
  }
}

/** 从一组行里取第一个有效币种（3 位字母）。 */
function firstCurrency(rows = []) {
  for (const row of rows || []) {
    const code = row && row.currency ? String(row.currency).trim().toUpperCase() : '';
    if (/^[A-Z]{3}$/.test(code)) return code;
  }
  return '';
}

/**
 * TikTok 经营数据：按口径汇总与日粒度行都换算。
 * byBasis 每个口径各带自己的币种，绝不跨币种合计。
 */
function attachTikTokOverviewCny(result, rateMap) {
  const missing = new Set();
  for (const basis of Object.values(result.byBasis || {})) {
    attachFieldsCny(basis, TIKTOK_DAILY_MONEY_FIELDS, basis.currency, rateMap, missing);
  }
  for (const row of result.daily || []) {
    attachFieldsCny(row, TIKTOK_DAILY_MONEY_FIELDS, row.currency, rateMap, missing);
  }
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** TikTok 广告日明细（/tiktok/marketing/daily）：每行按自己的币种换算。 */
function attachTikTokDailyRowsCny(result, rateMap) {
  const missing = new Set();
  for (const row of result.rows || []) {
    attachFieldsCny(row, TIKTOK_DAILY_MONEY_FIELDS, row.currency, rateMap, missing);
  }
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** TikTok 商品成交排行（/products）：商品金额与折扣按订单币种换算。 */
function attachTikTokProductSummaryCny(result, rateMap) {
  const missing = new Set();
  const fallbackCurrency = result.currency || firstCurrency(result.products);
  for (const row of result.products || []) {
    attachFieldsCny(
      row,
      ['gmvOrderTotal', 'gmvSubtotal', 'gmvSettled', 'grossAmount', 'discounts', 'price'],
      row.currency || fallbackCurrency, rateMap, missing,
    );
  }
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** 经营数据页「最近订单」（/orders）：订单实付 / 货款小计 / 结算 / 运费。 */
function attachTikTokRecentOrdersCny(result, rateMap) {
  const missing = new Set();
  for (const row of result.orders || []) {
    attachFieldsCny(
      row,
      ['gmvOrderTotal', 'gmvSubtotal', 'gmvSettled', 'shippingFee', 'cancellations'],
      row.currency, rateMap, missing,
    );
  }
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** 广告明细里需要换算的金额字段（比值如 CTR/ROAS 不换算）。 */
const TIKTOK_ADS_DETAIL_PAID_MONEY_FIELDS = Object.freeze([
  'spend', 'cpc', 'cpm', 'costPerConversion', 'totalPurchaseValue',
]);
const TIKTOK_ADS_DETAIL_GMV_MONEY_FIELDS = Object.freeze(['spend', 'grossRevenue']);

/** 只接受 3 位币种代码，UNKNOWN / 空值不参与换算也不进缺失币种列表。 */
function normalizeCurrencyCode(currency) {
  const code = String(currency || '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : '';
}

/**
 * TikTok 广告全量明细（/ads-diagnosis 的 details）：账户、每日、计划、汇总的金额补 *Cny。
 * ★ 两套口径各自换算自己的币种，绝不相加。
 * @param {object} details buildAdsDetails 的输出
 * @param {object} rateMap
 * @param {Set<string>} missing
 */
function attachTikTokAdsDetailsCny(details, rateMap, missing) {
  if (!details || typeof details !== 'object') return details;
  const convertTotals = (totals, currency) => {
    if (!totals) return;
    const code = normalizeCurrencyCode(currency);
    attachFieldsCny(totals.paid, TIKTOK_ADS_DETAIL_PAID_MONEY_FIELDS, code, rateMap, missing);
    attachFieldsCny(totals.gmvMax, TIKTOK_ADS_DETAIL_GMV_MONEY_FIELDS, code, rateMap, missing);
  };
  const convertDaily = (daily, currency) => {
    for (const day of daily || []) {
      const code = normalizeCurrencyCode(day.currency || currency);
      attachFieldsCny(day.paid, TIKTOK_ADS_DETAIL_PAID_MONEY_FIELDS, code, rateMap, missing);
      attachFieldsCny(day.gmvMax, TIKTOK_ADS_DETAIL_GMV_MONEY_FIELDS, code, rateMap, missing);
    }
  };
  convertTotals(details.totals, details.currency);
  for (const advertiser of details.advertisers || []) {
    const currency = normalizeCurrencyCode(advertiser.currency || details.currency);
    convertTotals(advertiser.totals, currency);
    if ('balance' in advertiser) advertiser.balanceCny = convertToCny(advertiser.balance, currency, rateMap, missing);
    if ('budget' in advertiser) advertiser.budgetCny = convertToCny(advertiser.budget, currency, rateMap, missing);
    convertDaily(advertiser.daily, currency);
    for (const campaign of advertiser.campaigns || []) {
      const campaignCurrency = normalizeCurrencyCode(campaign.currency || currency);
      convertTotals(campaign.totals, campaignCurrency);
      if ('budget' in campaign) campaign.budgetCny = convertToCny(campaign.budget, campaignCurrency, rateMap, missing);
      convertDaily(campaign.daily, campaignCurrency);
    }
  }
  return details;
}

/** TikTok 广告诊断：指标里只有金额项换算，比值不动；全量明细一并换算。 */
function attachTikTokAdsDiagnosisCny(diagnosis, rateMap, currency = '') {
  const missing = new Set();
  const metrics = diagnosis.metrics || {};
  const code = String(currency || metrics.currency || '').trim().toUpperCase();
  if (code) metrics.currency = code;
  for (const field of ['attributedSpend', 'attributedGmv', 'paidSpend', 'netProceeds', 'settledRevenue']) {
    if (field in metrics) metrics[`${field}Cny`] = convertToCny(metrics[field], code, rateMap, missing);
  }
  if (diagnosis.details) attachTikTokAdsDetailsCny(diagnosis.details, rateMap, missing);
  diagnosis.fx = fxMeta(rateMap, missing);
  return diagnosis;
}

/** 店铺表现对象（直播 / 视频 / 漏斗与健康页共用）。 */
function attachPerformanceCny(performance, rateMap, missing) {
  if (!performance || typeof performance !== 'object') return;
  attachFieldsCny(performance, TIKTOK_PERFORMANCE_MONEY_FIELDS, performance.currency, rateMap, missing);
}

/** TikTok 店铺健康：附带经营表现（performance）换算。 */
function attachTikTokHealthCny(result, rateMap) {
  const missing = new Set();
  attachPerformanceCny(result.performance, rateMap, missing);
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** TikTok 直播与视频成交（/live）：按天行 + 区间汇总。 */
function attachTikTokLiveCny(result, rateMap) {
  const missing = new Set();
  for (const row of result.rows || []) {
    attachFieldsCny(row, TIKTOK_PERFORMANCE_MONEY_FIELDS, row.currency, rateMap, missing);
  }
  attachPerformanceCny(result.summary, rateMap, missing);
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** TikTok 达人概览（/creators）：达人行 + 汇总 + 店铺表现里的达人成交。 */
function attachTikTokCreatorsCny(result, rateMap) {
  const missing = new Set();
  const rows = result.rows || [];
  const performance = result.performance || null;
  const currency = firstCurrency(rows) || (performance && performance.currency) || '';
  for (const row of rows) {
    attachFieldsCny(row, ['gmv', 'videoGmv', 'liveGmv', 'gpm', 'liveGpm', 'videoGpm'], row.currency, rateMap, missing);
  }
  const summary = result.summary || {};
  if (!summary.currency && currency) summary.currency = currency;
  summary.gmvCny = convertToCny(summary.gmv, summary.currency || currency, rateMap, missing);
  attachPerformanceCny(performance, rateMap, missing);
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/** TikTok 商品档案（/products/catalog）：售价区间、每个 SKU 的单价与促销价。 */
function attachTikTokProductCatalogCny(result, rateMap) {
  const missing = new Set();
  for (const row of result.rows || []) {
    attachFieldsCny(row, ['priceMin', 'priceMax', 'price'], row.currency, rateMap, missing);
    // ★ 促销价也要挂人民币口径：DIRECT_DISCOUNT 等活动的促销价是折扣算出来的，
    //   漏掉这步时人民币/双显示模式会把它渲染成「— 未配置汇率」，看起来像促销价丢失。
    attachFieldsCny(row, ['promoPrice'], row.promoCurrency || row.currency, rateMap, missing);
    for (const sku of row.skus || []) {
      if ('price' in sku) {
        sku.priceCny = convertToCny(sku.price, sku.currency || row.currency, rateMap, missing);
      }
      // SKU 级活动促销价同理（promotionActivityDetail 的 products[].skus[]）。
      for (const promo of sku.promotions || []) {
        if (!('promoPrice' in promo)) continue;
        promo.promoPriceCny = convertToCny(
          promo.promoPrice,
          promo.promoCurrency || sku.currency || row.currency,
          rateMap,
          missing,
        );
      }
    }
  }
  result.fx = fxMeta(rateMap, missing);
  return result;
}

/**
 * 视频与直播（/shop-content）：视频、视频按天、直播场次、店铺直播日报的成交金额。
 *
 * ★ 每行的成交额是那家店自己的币种（shop_profiles.currency）——
 *   换算挂在 salesCny / confirmedSalesCny 上，原币字段不动。
 * ★ 视频与直播是两份数据，「视频合计」与「直播合计」各自结算，
 *   这里只做每行的换算，合计留给页面按同一把尺子加。
 * ★ 视频按天有 6 列金额（下单 / 确认 / 转化单 / 确认转化单 / 发现场 / 确认发现场销售额），
 *   每列都是一个独立口径的金额，必须各自换算 —— 漏一个，页面就把它显示成
 *   「未配置汇率」，即使系统设置里汇率已经配好。转化订单明细的订单金额与
 *   每条商品金额同理。
 */
function attachShopContentCny(result, rateMap) {
  const missing = new Set();
  for (const row of result.videos || []) {
    attachFieldsCny(row, ['sales', 'confirmedSales'], row.currency, rateMap, missing);
  }
  for (const row of result.videoDaily || []) {
    attachFieldsCny(row, [
      'sales', 'confirmedSales',
      'placedConversionSales', 'confirmedConversionSales',
      'placedDiscoverySales', 'confirmedDiscoverySales',
    ], row.currency, rateMap, missing);
  }
  for (const row of result.sessions || []) {
    attachFieldsCny(row, ['sales'], row.currency, rateMap, missing);
  }
  for (const row of result.shopLivestreamDaily || []) {
    attachFieldsCny(row, ['confirmedSales'], row.currency, rateMap, missing);
  }
  // 联盟营销：GMV、预估佣金，以及达人那两列金额（达人销售额、达人佣金）。
  for (const row of result.affiliateDaily || []) {
    attachFieldsCny(row, ['gmv', 'commission', 'affiliateSales', 'affiliateCommission'], row.currency, rateMap, missing);
  }
  // 联盟营销明细：每条内容的销售额；每个达人的销售额与预估佣金。
  for (const row of result.affiliateContent || []) {
    attachFieldsCny(row, ['sales'], row.currency, rateMap, missing);
  }
  for (const row of result.affiliatePartners || []) {
    attachFieldsCny(row, ['sales', 'commission'], row.currency, rateMap, missing);
  }
  // 联盟营销 · 订单级转化明细：订单级的品牌佣金 / 成交 / 退款 / 佣金 / 服务费，
  // 以及订单里每条商品各自的金额。
  for (const row of result.affiliateConversions || []) {
    attachFieldsCny(row, [
      'brandCommission', 'purchaseValue', 'refundAmount',
      'affiliateCommission', 'mcnCommission', 'serviceFee',
    ], row.currency, rateMap, missing);
    for (const item of row.items || []) {
      attachFieldsCny(item, [
        'price', 'purchaseValue', 'refundAmount', 'brandCommission',
        'commissionToAffiliate', 'commissionToMcn', 'serviceFee',
      ], row.currency, rateMap, missing);
    }
  }
  // 联盟营销 · AMS 扩展数据：活动关键指标、开放推广商品表现、定向活动表现。
  for (const row of result.affiliateCampaignMetrics || []) {
    attachFieldsCny(row, ['sales', 'commission'], row.currency, rateMap, missing);
  }
  for (const row of result.affiliateOpenCampaignPerformance || []) {
    attachFieldsCny(row, ['sales', 'commission'], row.currency, rateMap, missing);
  }
  for (const row of result.affiliateTargetedCampaignPerformance || []) {
    attachFieldsCny(row, ['sales', 'commission'], row.currency, rateMap, missing);
  }
  // AMS 结算账单：在线账单的总额 / 已扣 / 待扣 / AMS 信用抵扣。
  for (const row of result.affiliateValidationBills || []) {
    attachFieldsCny(row, [
      'totalAmount', 'deductedAmount', 'pendingAmount', 'amsCreditDeductedAmount',
    ], row.currency, rateMap, missing);
  }
  // AMS 结算对账明细：订单级与商品级金额。
  for (const row of result.affiliateValidationReport || []) {
    attachFieldsCny(row, [
      'orderBrandCommission', 'price', 'purchaseValue', 'refundAmount',
      'itemBrandCommission', 'commissionToAffiliate', 'commissionToMcn', 'sellerServiceFee',
    ], row.currency, rateMap, missing);
  }
  // AMS 剩余只读接口里的金额：定向活动预算 / 已花费、商品池展示价、优化建议商品展示价。
  for (const row of result.affiliateTargetedCampaigns || []) {
    attachFieldsCny(row, ['budget', 'budgetCost'], row.currency, rateMap, missing);
  }
  for (const row of result.affiliateOpenCampaignNotAddedProducts || []) {
    attachFieldsCny(row, ['displayPriceNum'], row.currency, rateMap, missing);
  }
  for (const row of result.affiliateTargetedCampaignAddableProducts || []) {
    attachFieldsCny(row, ['displayPriceNum'], row.currency, rateMap, missing);
  }
  for (const row of result.affiliateOptimizationSuggestions || []) {
    attachFieldsCny(row, ['displayPriceNum'], row.currency, rateMap, missing);
  }
  result.fx = fxMeta(rateMap, missing);
  return result;
}

module.exports = {
  CNY, buildRateMap, convertToCny, convertMoneyMap, fxMeta, firstCurrency,
  attachSummaryCny, attachStatsCny, attachRegionsCny,
  attachCardsCny, attachListCny, attachDetailCny, attachTikTokOrdersCny, attachTikTokOrderDetailCny,
  attachTikTokOverviewCny, attachTikTokDailyRowsCny, attachTikTokProductSummaryCny,
  attachTikTokRecentOrdersCny, attachTikTokAdsDiagnosisCny, attachTikTokAdsDetailsCny, attachTikTokHealthCny,
  attachTikTokLiveCny, attachTikTokCreatorsCny, attachTikTokProductCatalogCny,
  attachShopContentCny,
};
