'use strict';

/**
 * The currency a shop's money is in.
 *
 * ★ 每家店成交额的币种就是它所在市场的币种（shop_profiles.currency）。
 *   但「按店铺授权 / 手动登记」进来的店只填了国家，没有填币种 ——
 *   库里 9 家店 currency 是空的，于是 /shop-content 把币种当空值、
 *   折人民币一律算不出来，页面却按国家推出了币种（IDR / MYR …），
 *   明明汇率配好了仍显示「未配置汇率」。
 *
 * ★ 处理方式与时区一致（见 shop-timezone.js）：
 *   · 档案里填了币种，就用档案的，不动它；
 *   · 没填的，按国家推断 —— 一个市场只有一种本币，不是猜；
 *   · 推断值不写回 shopee_shop_profiles，只影响读出来的结果；
 *   · 推断不出来的（国家也不认识）返回 null，绝不拿相近币种顶。
 */

const COUNTRY_CURRENCIES = Object.freeze({
  BR: 'BRL',
  ID: 'IDR',
  MX: 'MXN',
  MY: 'MYR',
  PH: 'PHP',
  SG: 'SGD',
  TH: 'THB',
  TW: 'TWD',
  VN: 'VND',
});

function countryCodeOf(shop) {
  return String(shop?.countryCode ?? shop?.country_code ?? '').trim().toUpperCase() || null;
}

/**
 * Resolve the currency *and where it came from*.
 *
 * source is one of:
 *   'profile'      — really stored in shopee_shop_profiles.currency
 *   'country_code' — inferred from the market's country code, not stored
 *   'unresolved'   — neither is available
 */
function describeShopCurrency(shop) {
  if (!shop) return { currency: null, source: 'unresolved', countryCode: null };
  const countryCode = countryCodeOf(shop);
  const explicit = String(shop.currency ?? shop.currencyCode ?? shop.currency_code ?? '').trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(explicit)) return { currency: explicit, source: 'profile', countryCode };
  const inferred = COUNTRY_CURRENCIES[countryCode] || null;
  if (inferred) return { currency: inferred, source: 'country_code', countryCode };
  return { currency: null, source: 'unresolved', countryCode };
}

/** The currency to count a shop's money in, or null when it cannot be known. */
function resolveShopCurrency(shop) {
  return describeShopCurrency(shop).currency;
}

module.exports = {
  COUNTRY_CURRENCIES,
  describeShopCurrency,
  resolveShopCurrency,
};
