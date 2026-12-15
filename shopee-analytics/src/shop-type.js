'use strict';

/**
 * 店铺类型：本土店 / 跨境店-3PF。
 *
 * ★ 数据来源只有一个：Shopee 平台返回的 shop_info 原始字段
 *   （存在 shopee_shops.raw_json 里，由同步任务写入）。
 *   - is_cb = true  → 跨境店（CB 计划，货走跨境三方仓 = 3PF）
 *   - is_cb = false → 本土店
 *
 * ★ 拿不到原始字段就返回「类型未同步」，**不猜** ——
 *   店名里带 "3PF" 不等于平台这么定义；系统不能拿名字反推事实。
 *
 * 平台的 `shop_fulfillment_flag`（"Pure - 3PF Shop" / "LFF Hybrid Shop" /
 * "PFF - FBS Shop" / "Others"）与 `is_sip` 一并带出去，
 * 界面上作为补充信息留着，供核对。
 */

const TYPE_CODES = {
  LOCAL: 'local',
  CROSS_BORDER: 'cross_border',
  UNKNOWN: 'unknown',
};

const TYPE_LABELS = {
  [TYPE_CODES.LOCAL]: '本土店',
  [TYPE_CODES.CROSS_BORDER]: '跨境店-3PF',
  [TYPE_CODES.UNKNOWN]: '类型未同步',
};

function toBoolean(value) {
  if (value === true) return true;
  if (value === false) return false;
  const text = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
  if (text === 'true' || text === '1') return true;
  if (text === 'false' || text === '0') return false;
  return null;
}

/**
 * 由平台的原始字段算出一个店铺类型。
 *
 * @param {object} source
 * @param {string|boolean|null} source.isCb  平台的 is_cb（跨境标记）
 * @param {string|boolean|null} source.isSip 平台的 is_sip
 * @param {string|null} source.fulfillmentFlag 平台的 shop_fulfillment_flag
 * @returns {{code:string,label:string,platformFulfillment:string|null,platformIsSip:boolean|null,reason:string|null}}
 */
function buildShopType(source) {
  const raw = source || {};
  const isCb = toBoolean(raw.isCb);
  const isSip = toBoolean(raw.isSip);
  const fulfillment = raw.fulfillmentFlag === null || raw.fulfillmentFlag === undefined
    ? null
    : String(raw.fulfillmentFlag);

  if (isCb === null) {
    return {
      code: TYPE_CODES.UNKNOWN,
      label: TYPE_LABELS[TYPE_CODES.UNKNOWN],
      platformFulfillment: fulfillment,
      platformIsSip: isSip,
      // ★ 说清楚为什么读不到 —— 读者要知道是「还没同步」，
      //   而不是「这家店的类型是未知的」这种半吊子说法。
      reason: '平台还没返回这家店的类型字段（店铺档案里没有 shop_info 原始数据）',
    };
  }

  const code = isCb ? TYPE_CODES.CROSS_BORDER : TYPE_CODES.LOCAL;
  return {
    code,
    label: TYPE_LABELS[code],
    platformFulfillment: fulfillment,
    platformIsSip: isSip,
    reason: null,
  };
}

/**
 * TikTok 的店铺类型：本土店 / 跨境店。
 *
 * 依据只有授权时平台返回的 seller_type（LOCAL / CROSS_BORDER），
 * 读不到就如实标「类型未同步」，不猜。
 *
 * @param {string|null} sellerType
 * @returns {{code:string,label:string,reason:string|null}}
 */
function buildTikTokShopType(sellerType) {
  const text = String(sellerType === null || sellerType === undefined ? '' : sellerType).trim().toUpperCase();
  if (text === 'LOCAL') {
    return { code: TYPE_CODES.LOCAL, label: TYPE_LABELS[TYPE_CODES.LOCAL], reason: null };
  }
  if (text === 'CROSS_BORDER') {
    return { code: TYPE_CODES.CROSS_BORDER, label: '跨境店', reason: null };
  }
  return {
    code: TYPE_CODES.UNKNOWN,
    label: TYPE_LABELS[TYPE_CODES.UNKNOWN],
    reason: '平台还没返回这家店的卖家类型（seller_type）',
  };
}

module.exports = {
  TYPE_CODES,
  TYPE_LABELS,
  buildShopType,
  buildTikTokShopType,
};
