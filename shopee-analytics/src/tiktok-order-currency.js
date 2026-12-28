'use strict';

const { COUNTRY_CURRENCIES } = require('./shop-currency');

function normalizeCode(value) {
  const code = String(value || '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : '';
}

function normalizeCountry(value) {
  const code = String(value || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : '';
}

/** 与地区分布保持同一取数口径：先订单收货国家，再授权店铺国家。 */
function tiktokOrderCountry(raw, shopCountryCode) {
  const address = raw && raw.recipient_address;
  const districts = address && Array.isArray(address.district_info) ? address.district_info : [];
  for (const entry of districts) {
    if (entry && entry.address_level === 'L0') {
      const code = normalizeCountry(entry.iso_code || entry.address_name);
      if (code) return code;
    }
  }
  return normalizeCountry(address && address.region_code) || normalizeCountry(shopCountryCode);
}

/**
 * 订单币种必须与订单所属市场一致。
 * 平台明确给出币种时以平台为准；缺失 / UNKNOWN 时按「收货国家 → 店铺国家」映射本币。
 * 映射不到就保持 null，绝不拿其它市场的汇率顶替。
 */
function describeTikTokOrderCurrency(row = {}) {
  const explicit = normalizeCode(row.currency);
  const countryCode = tiktokOrderCountry(row.rawJson || row.raw_json, row.shopCountryCode || row.shop_country_code)
    || normalizeCountry(row.countryCode || row.country_code);
  if (explicit) {
    return { currency: explicit, countryCode, source: 'platform', rate: null };
  }
  const currency = COUNTRY_CURRENCIES[countryCode] || null;
  return { currency, countryCode, source: currency ? 'order_country' : 'unresolved', rate: null };
}

module.exports = { describeTikTokOrderCurrency, tiktokOrderCountry, normalizeCode };
