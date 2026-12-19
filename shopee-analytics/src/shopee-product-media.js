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

/**
 * 批量查商品图：把 [{ shopId, itemId }] 收敛成 `shopId:itemId` → 媒体字段的 Map。
 *
 * 图片只有 shopee_products.image_urls 这一处有（商品档案同步下来的主图列表），
 * 各业务表（联盟、优惠券、折扣、流量、事件）都只存 item_id；
 * 所以这里按店铺分组一次查完，给所有「商品列」共用。
 * 查询失败不抛出 —— 图片是渐进增强，不能拖垮主数据接口。
 */
async function loadProductMediaMap(pool, refs = []) {
  const byShop = new Map();
  for (const ref of Array.isArray(refs) ? refs : []) {
    const shopId = Number(ref && ref.shopId);
    const itemId = Number(ref && ref.itemId);
    if (!Number.isSafeInteger(shopId) || shopId <= 0 || !Number.isSafeInteger(itemId) || itemId <= 0) continue;
    if (!byShop.has(shopId)) byShop.set(shopId, new Set());
    byShop.get(shopId).add(itemId);
  }
  const map = new Map();
  if (!byShop.size || !pool || typeof pool.query !== 'function') return map;
  for (const [shopId, itemSet] of byShop) {
    let rows = [];
    try {
      const result = await pool.query(
        `SELECT p.item_id, p.item_name, p.image_urls, s.region AS shop_region
           FROM shopee_products p
           LEFT JOIN shopee_shops s ON s.shop_id = p.shop_id
          WHERE p.shop_id = $1 AND p.item_id = ANY($2::bigint[])`,
        [shopId, Array.from(itemSet)],
      );
      rows = (result && result.rows) || [];
    } catch {
      rows = [];
    }
    for (const row of rows) {
      const itemId = Number(row.item_id);
      if (!Number.isSafeInteger(itemId) || itemId <= 0) continue;
      map.set(`${shopId}:${itemId}`, {
        ...productMediaFields({ region: row.shop_region, shopId, itemId, imageUrls: row.image_urls }),
        itemName: row.item_name || null,
      });
    }

    // ★ 下架商品不在 shopee_products（每日只同步 NORMAL），其主图存在
    //   shopee_affiliate_item_media。这里回退补上，避免联盟各表的商品列只剩占位块。
    const missingIds = Array.from(itemSet).filter(itemId => {
      const media = map.get(`${shopId}:${itemId}`);
      return !media || !media.imageUrl;
    });
    if (missingIds.length) {
      let extra = [];
      try {
        const extraResult = await pool.query(
          `SELECT item_id, image_url, product_url, item_name
             FROM shopee_affiliate_item_media
            WHERE shop_id = $1 AND item_id = ANY($2::bigint[])`,
          [shopId, missingIds],
        );
        extra = (extraResult && extraResult.rows) || [];
      } catch {
        extra = []; // 表尚未建立 / 查询失败：图片是渐进增强，不拖垮主数据。
      }
      for (const row of extra) {
        const itemId = Number(row.item_id);
        if (!Number.isSafeInteger(itemId) || itemId <= 0 || !row.image_url) continue;
        const existing = map.get(`${shopId}:${itemId}`) || {};
        map.set(`${shopId}:${itemId}`, {
          imageUrl: /^https?:\/\//i.test(row.image_url) ? row.image_url : null,
          productUrl: existing.productUrl
            || (/^https?:\/\//i.test(row.product_url || '') ? row.product_url : null),
          itemName: existing.itemName || row.item_name || null,
        });
      }
    }
  }
  return map;
}

/**
 * 给一批带 shopId + itemId 的行补 imageUrl / productUrl（缺才补，不覆盖已有值）。
 * options.shopId 用于行里没有 shopId 的场景（如按券查商品，店铺在 URL 上）。
 * options.fillName=true 时 itemName 为空也会用商品档案名补上。
 */
async function attachProductMedia(pool, rows, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return list;
  const fixedShopId = options.shopId !== undefined && options.shopId !== null ? Number(options.shopId) : null;
  const itemKey = options.itemKey || 'itemId';
  const shopOf = row => {
    if (!row || typeof row !== 'object') return null;
    if (row.shopId !== undefined && row.shopId !== null && Number.isFinite(Number(row.shopId))) return Number(row.shopId);
    return fixedShopId;
  };
  const itemOf = row => (row && typeof row === 'object' && row[itemKey] !== undefined && row[itemKey] !== null
    ? Number(row[itemKey]) : null);
  const refs = [];
  for (const row of list) {
    const shopId = shopOf(row);
    const itemId = itemOf(row);
    if (Number.isSafeInteger(shopId) && shopId > 0 && Number.isSafeInteger(itemId) && itemId > 0) {
      refs.push({ shopId, itemId });
    }
  }
  if (!refs.length) return list;
  const map = await loadProductMediaMap(pool, refs);
  if (!map.size) return list;
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const shopId = shopOf(row);
    const itemId = itemOf(row);
    if (!Number.isSafeInteger(shopId) || shopId <= 0 || !Number.isSafeInteger(itemId) || itemId <= 0) continue;
    const media = map.get(`${shopId}:${itemId}`);
    if (!media) continue;
    if (!row.imageUrl && media.imageUrl) row.imageUrl = media.imageUrl;
    if (!row.productUrl && media.productUrl) row.productUrl = media.productUrl;
    if (options.fillName && !row.itemName && media.itemName) row.itemName = media.itemName;
  }
  return list;
}

module.exports = {
  REGION_DOMAINS,
  normalizeRegion,
  productPageUrl,
  firstImageUrl,
  productMediaFields,
  loadProductMediaMap,
  attachProductMedia,
};
