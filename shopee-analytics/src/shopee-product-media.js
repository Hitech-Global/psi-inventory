'use strict';

/**
 * 广告诊断页的商品图片与商品页链接。
 *
 * 图片来自 shopee_products.image_urls（商品主图列表，取第一张 http(s) 直链）；
 * 链接按店铺所在站点拼 Shopee 商品页：https://<站点域名>/product/<shop_id>/<item_id>。
 * 站点域名与联盟封面映射保持一致，另补 MX / CO / CL / PL。
 * 查不到站点时退回印尼站（与 affiliate-content-cover 同一约定）。
 */
const REGION_DOMAINS = Object.freeze({
  ID: 'shopee.co.id',
  MY: 'shopee.com.my',
  TH: 'shopee.co.th',
  SG: 'shopee.sg',
  PH: 'shopee.ph',
  VN: 'shopee.vn',
  TW: 'shopee.tw',
  BR: 'shopee.com.br',
  MX: 'shopee.com.mx',
  CO: 'shopee.com.co',
  CL: 'shopee.cl',
  PL: 'shopee.pl',
});

function normalizeRegion(region) {
  const key = String(region === null || region === undefined ? '' : region).trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(REGION_DOMAINS, key) ? key : 'ID';
}

/** 商品页地址；shopId / itemId 不是正整数时返回 null（不拼半截链接）。 */
function productPageUrl({ region, shopId, itemId } = {}) {
  const shop = Number(shopId);
  const item = Number(itemId);
  if (!Number.isSafeInteger(shop) || shop <= 0 || !Number.isSafeInteger(item) || item <= 0) return null;
  return `https://${REGION_DOMAINS[normalizeRegion(region)]}/product/${shop}/${item}`;
}

/** 取 image_urls 里第一张可用的 http(s) 图片；空数组 / 非法值返回 null。 */
function firstImageUrl(value) {
  let list = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return null;
  for (const entry of list) {
    const text = typeof entry === 'string' ? entry.trim() : '';
    if (/^https?:\/\//i.test(text)) return text;
  }
  return null;
}

/** 商品行统一补充的媒体字段：imageUrl + productUrl。 */
function productMediaFields({ region, shopId, itemId, imageUrls } = {}) {
  return {
    imageUrl: firstImageUrl(imageUrls),
    productUrl: productPageUrl({ region, shopId, itemId }),
  };
}

module.exports = {
  REGION_DOMAINS,
  normalizeRegion,
  productPageUrl,
  firstImageUrl,
  productMediaFields,
};
