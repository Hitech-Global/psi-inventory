'use strict';

const { countryName } = require('./country-names');
const { buildTikTokShopType } = require('./shop-type');
const { describeTikTokOrderCurrency } = require('./tiktok-order-currency');

/**
 * TikTok Shop 数据查询。
 *
 * 为什么单独一个 repository：落库层（tiktok-data-repository.js）只管写入，
 * 查询要处理另一类问题 —— 口径怎么呈现、缺失怎么说明。
 *
 * ★ 口径纪律（本文件最重要的约束）
 *   三个 GMV 口径互不推导，所以**不能**把它们加总成一个"总 GMV"：
 *     gmv_order_total  订单实付   —— 来自订单的实付总额
 *     gmv_subtotal     货款小计   —— 来自订单的货款小计，不含运费
 *     gmv_settled      结算收入   —— 只来自 finance 端点
 *   前两个同源（都来自订单的 payment 字段），第三个是独立来源。
 *   把它们相加会得出一个没有任何业务含义的数字 —— 页面宁可少给一个数，
 *   也不能给一个"看起来合理"的错数。
 *
 *   所以这里按口径**分行**返回：同一行里的每个金额列都是同一个口径下的数，
 *   页面按 attribution_basis 分组展示，绝不横向相加。
 *
 * ★ 缺失与零的区别
 *   「没有数据」和「数据是 0」是两件事，页面上必须能分开看。
 *   某天没有订单，是那天真的没订单，还是那天没同步过来？
 *   后者说明数据是缺的，不能被当成 0 来算转化率。所以 null 一律保持 null。
 */

/**
 * 平台无关模型里的口径常量（与 src/platform-model.js 保持一致）。
 * 这里不 require 整个 platform-model —— 查询层只需要这几个字符串，
 * 且它们同时被数据库 CHECK 约束兜着，写错了插入就会失败。
 */
const ATTRIBUTION_BASES = Object.freeze({
  ORDER_LEVEL: 'order_level',
  PLATFORM_ATTRIBUTED: 'platform_attributed',
  PAID_ONLY: 'paid_only',
  DERIVED_INCREMENTAL: 'derived_incremental',
  DERIVED_NET: 'derived_net',
  UNKNOWN: 'unknown',
});

/** 结算口径的来源：只有 finance 端点能给出结算收入。 */
const SETTLEMENT_SOURCE = 'finance_statement';

/**
 * 口径的中文说明。
 *
 * 页面必须把口径写在数字旁边 —— 读者看到"订单实付 12,000"时，
 * 应当知道这是订单口径，不是平台归因口径，更不是结算收入。
 * 否则同一天的两行不同口径的数会被当成同一个指标的两条记录。
 */
const BASIS_LABELS = Object.freeze({
  order_level: '订单实付口径',
  platform_attributed: '平台归因口径',
  paid_only: '纯付费口径',
  derived_incremental: '增量口径',
  derived_net: '净额口径',
  unknown: '口径未知',
});

/** 来源的中文说明。 */
const SOURCE_LABELS = Object.freeze({
  shop_order: '订单数据',
  shop_analytics: '店铺分析',
  gmv_max_report: 'GMV Max 报表',
  integrated_report: '整合报表',
  finance_statement: '结算账单',
});

/** 币种缺失时的占位。与落库层的 UNKNOWN_CURRENCY 一致。 */
const UNKNOWN_CURRENCY = 'UNKNOWN';

/**
 * 区域分组对应的时区。
 *
 * TikTok 的店铺档案里没有独立的 timezone 字段（Shopee 那边有），
 * 只有 region_group —— ROW（东南亚）或 US。所以按区域取时区。
 * ROW 覆盖多个时区，用 UTC+8（新加坡/马来西亚/菲律宾/西加里曼丹的多数区域）。
 */
const REGION_TIME_ZONES = Object.freeze({
  ROW: 'Asia/Singapore',
  US: 'America/Los_Angeles',
});

/**
 * 取某个区域分组的时区。未知区域回退到 ROW。
 *
 * @param {string} regionGroup
 * @returns {string}
 */
function regionTimeZone(regionGroup) {
  const key = String(regionGroup || 'ROW').trim().toUpperCase();
  return REGION_TIME_ZONES[key] || REGION_TIME_ZONES.ROW;
}

/**
 * 把 pg 返回的 NUMERIC 字符串转成 number。
 *
 * PostgreSQL 的 NUMERIC 通过 pg 驱动返回的是字符串（为了不丢精度）。
 * 直接参与 JS 运算会得到字符串拼接的结果，所以必须显式转换。
 * 空值保持 null —— 「没有」不能变成 0。
 *
 * @param {*} value
 * @returns {number|null}
 */
function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 把 pg 返回的 DATE 转成 'YYYY-MM-DD'。
 *
 * pg 默认把 DATE 当 Date 对象返回，但时区会让它偏移一天 ——
 * 订单日期是业务日期，不能因为服务器时区不同而错位。
 * 所以按本地日期取值，而不是 toISOString()（那是 UTC）。
 *
 * @param {*} value
 * @returns {string|null}
 */
function toDateString(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

function toIsoFromUnixSeconds(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}

function toIsoFromUnixMillis(value) {
  const millis = Number(value);
  if (!Number.isFinite(millis) || millis <= 0) return null;
  return new Date(millis).toISOString();
}

function objectValue(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function arrayValue(value) {
  return Array.isArray(value) ? value : [];
}

function textValue(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  return text || null;
}

/** 订单存档里的费用字段只做展示归一化，不推导、不合计。 */
const ORDER_PAYMENT_FIELDS = Object.freeze({
  original_total_product_price: '商品原价合计',
  sub_total: '商品小计',
  total_amount: '订单实付',
  seller_discount: '卖家折扣',
  platform_discount: '平台折扣',
  shipping_fee: '买家实付运费',
  original_shipping_fee: '原始运费',
  shipping_fee_seller_discount: '运费卖家折扣',
  shipping_fee_platform_discount: '运费平台折扣',
  shipping_fee_cofunded_discount: '运费共筹折扣',
  handling_fee: '处理费',
  payment_discount_service_fee: '支付折扣服务费',
  buyer_service_fee: '买家服务费',
  item_insurance_fee: '商品保险费',
  retail_delivery_fee: '零售配送费',
  distance_fee: '距离附加费',
  distance_shipping_fee: '距离运费',
  shipping_insurance_fee: '运输保险费',
  shipping_fee_tax: '运费税',
  product_tax: '商品税',
  tax: '税费',
});

function normalizeOrderPayment(raw) {
  const payment = objectValue(objectValue(raw).payment);
  const currency = textValue(payment.currency || objectValue(raw).currency);
  const fees = Object.entries(ORDER_PAYMENT_FIELDS).map(([key, label]) => ({
    key, label, value: toNumber(payment[key]), currency,
  })).filter(row => row.value !== null);
  return { currency, fees };
}

function normalizeRecipient(raw) {
  const address = objectValue(objectValue(raw).recipient_address);
  const districts = arrayValue(address.district_info).map(item => ({
    level: textValue(item && item.address_level),
    name: textValue(item && item.address_name),
    isoCode: textValue(item && item.iso_code),
  })).filter(item => item.name || item.isoCode);
  return {
    name: textValue(address.name) || [textValue(address.first_name), textValue(address.last_name)].filter(Boolean).join(' ') || null,
    phone: textValue(address.phone_number),
    addressLine1: textValue(address.address_line1),
    addressLine2: textValue(address.address_line2),
    addressLine3: textValue(address.address_line3),
    addressLine4: textValue(address.address_line4),
    fullAddress: textValue(address.full_address),
    postalCode: textValue(address.postal_code),
    regionCode: textValue(address.region_code),
    districts,
  };
}

function normalizeOrderLogistics(raw) {
  const source = objectValue(raw);
  return {
    fulfillmentType: textValue(source.fulfillment_type),
    deliveryType: textValue(source.delivery_type),
    shippingProvider: textValue(source.shipping_provider),
    shippingProviderId: textValue(source.shipping_provider_id),
    trackingNumber: textValue(source.tracking_number),
    shippingDueTime: toIsoFromUnixSeconds(source.shipping_due_time),
    deliveryTime: toIsoFromUnixSeconds(source.delivery_time),
    deliverySlaTime: toIsoFromUnixSeconds(source.delivery_sla_time),
    rtsTime: toIsoFromUnixSeconds(source.rts_time),
    packages: arrayValue(source.packages).map(item => objectValue(item)),
  };
}

function normalizeTracking(raw) {
  const source = objectValue(raw);
  return arrayValue(source.tracking).map(item => objectValue(item)).map(item => ({
    description: textValue(item.description),
    actionCode: toNumber(item.action_code),
    occurredAt: toIsoFromUnixMillis(item.update_time_millis),
  })).filter(item => item.description || item.occurredAt || item.actionCode !== null)
    .sort((a, b) => String(a.occurredAt || '').localeCompare(String(b.occurredAt || '')));
}

function normalizeMoneyObject(value) {
  const money = objectValue(value);
  return {
    amount: toNumber(money.amount),
    currency: textValue(money.currency),
  };
}

function normalizeAffiliateOrder(raw) {
  const source = objectValue(raw);
  const rate = value => {
    const number = Number(value);
    return Number.isFinite(number) ? number / 100 : null;
  };
  return {
    orderId: textValue(source.id || source.order_id),
    productId: textValue(source.product_id),
    skuName: textValue(source.sku_name),
    sellerSku: textValue(source.seller_sku),
    contentType: textValue(source.content_type),
    contentId: textValue(source.content_id),
    settlementStatus: textValue(source.settlement_status),
    commissionRate: rate(source.commission_rate),
    partnerCommissionRate: rate(source.partner_commission_rate),
    shopAdsCommissionRate: rate(source.shop_ads_commission_rate),
    estimatedCommissionBase: normalizeMoneyObject(source.estimated_commission_base),
    estimatedPaidCommission: normalizeMoneyObject(source.estimated_paid_commission),
    estimatedPaidPartnerCommission: normalizeMoneyObject(source.estimated_paid_partner_commission),
    deliveryTime: toIsoFromUnixSeconds(source.delivery_time),
  };
}

/**
 * 把日期区间参数规整成 [startDate, endDate]。
 *
 * 允许的格式是 'YYYY-MM-DD'。空值会让区间变成"全部"，
 * 但全部可能拖垮数据库 —— 所以给一个默认上限。
 *
 * @param {object} options
 * @returns {{startDate: string, endDate: string}}
 */
function resolveDateRange({ startDate, endDate, today = new Date(), maxDays = 93 } = {}) {
  const end = /^\d{4}-\d{2}-\d{2}$/.test(String(endDate || '').trim())
    ? String(endDate).trim()
    : toDateString(today);
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(startDate || '').trim())
    ? String(startDate).trim()
    : null;
  if (!start) {
    // 没给开始日期就回退 30 天 —— 足以看出趋势，又不至于把整张表扫一遍。
    const base = new Date(`${end}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() - 29);
    return { startDate: base.toISOString().slice(0, 10), endDate: end };
  }
  const span = (new Date(`${end}T00:00:00Z`) - new Date(`${start}T00:00:00Z`)) / 86400000;
  if (span > maxDays) {
    const base = new Date(`${end}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() - (maxDays - 1));
    return { startDate: base.toISOString().slice(0, 10), endDate: end };
  }
  return { startDate: start, endDate: end };
}

/**
 * 把 tiktok_products 的一行（含 raw_json）整理成「商品基础信息」。
 *
 * 为什么不直接用归一化列：
 *   商品接口返回的价格 / 币种 / 分类 / 库存都在 raw_json 的 skus[] 里，
 *   归一化列 price / currency / category_id 目前是空的。页面要的是能看的
 *   商品档案，所以从 raw_json 里把每 SKU 的价格与库存汇总出来，
 *   同时保留归一化列作为兜底 —— 未来同步修正后结果不变。
 */
function mapCatalogRow(row) {
  const raw = row.rawJson && typeof row.rawJson === 'object' ? row.rawJson : {};
  // ★ 商品详情字段（来自 productDetail，LEFT JOIN 合并进本行的 detailJson）。
  //   与 productSearch 的 raw_json 分开存：productSearch 只有 15 个基础字段，
  //   品牌/类目名称/包装/属性等要靠 productDetail 补齐。
  const detail = row.detailJson && typeof row.detailJson === 'object' ? row.detailJson : {};
  const rawSkus = Array.isArray(raw.skus) ? raw.skus : [];
  const fallbackCurrency = row.currency && row.currency !== 'UNKNOWN' ? String(row.currency) : null;

  const toIsoFromUnix = (value) => {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    return new Date(seconds * 1000).toISOString();
  };

  // ★ SKU 级促销信息：来自 promotionActivityDetail 的 products[].skus[] 聚合（skuPromosJson）。
  //   结构：[{ sku_id, promo_price, promo_currency, discount, activity_type, activity_status, begin_time, end_time, title }]
  const skuPromos = Array.isArray(row.skuPromosJson) ? row.skuPromosJson : [];
  const skuPromoMap = new Map();
  for (const promoEntry of skuPromos) {
    if (!promoEntry || promoEntry.sku_id == null) continue;
    const skuId = String(promoEntry.sku_id);
    if (!skuPromoMap.has(skuId)) skuPromoMap.set(skuId, []);
    skuPromoMap.get(skuId).push(promoEntry);
  }

  const skus = rawSkus.map((sku) => {
    const priceObj = sku && typeof sku.price === 'object' ? sku.price : {};
    const priceValue = priceObj.tax_exclusive_price !== undefined
      ? priceObj.tax_exclusive_price
      : (priceObj.tax_inclusive_price !== undefined ? priceObj.tax_inclusive_price : (priceObj.price !== undefined ? priceObj.price : null));
    const price = priceValue === null || priceValue === undefined || priceValue === '' ? null : Number(priceValue);
    const inventories = Array.isArray(sku && sku.inventory) ? sku.inventory : [];
    const stockParts = inventories
      .map(item => (item && item.quantity !== undefined && item.quantity !== null ? Number(item.quantity) : null))
      .filter(value => Number.isFinite(value));
    const skuId = sku && sku.id ? String(sku.id) : null;
    // 该 SKU 参加的活动（可能多个），归一化为 { promoPrice, promoCurrency, discount, activityType, activityStatus, activityBegin, activityEnd, title }
    // ★ DIRECT_DISCOUNT（直接折扣）活动没有固定促销价 activity_price.amount，而是 discount 百分比，
    //   促销价 = 原价 × (1 - discount/100)。这里在映射阶段就把它算成 promoPrice，前端无需再算。
    const promotions = (skuPromoMap.get(skuId) || []).map((entry) => {
      const promoPriceRaw = entry.promo_price;
      const fixedPromoPrice = (promoPriceRaw === null || promoPriceRaw === undefined || promoPriceRaw === '')
        ? null
        : (Number.isFinite(Number(promoPriceRaw)) ? Number(promoPriceRaw) : null);
      const discountValue = (entry.discount === null || entry.discount === undefined || entry.discount === '')
        ? null
        : (Number.isFinite(Number(entry.discount)) ? Number(entry.discount) : null);
      // 折扣促销价：原价 × (1 - discount/100)，仅在「无固定促销价 + 有折扣 + 原价有效」时启用。
      const computedPromoPrice = (fixedPromoPrice === null && discountValue !== null && discountValue >= 0 && discountValue <= 100 && Number.isFinite(price))
        ? Number((price * (1 - discountValue / 100)).toFixed(2))
        : null;
      const promoPrice = fixedPromoPrice !== null ? fixedPromoPrice : computedPromoPrice;
      return {
        promoPrice,
        promoCurrency: entry.promo_currency ? String(entry.promo_currency) : null,
        discount: discountValue,
        activityType: entry.activity_type ? String(entry.activity_type) : null,
        activityStatus: entry.activity_status ? String(entry.activity_status) : null,
        activityBegin: entry.begin_time ? toIsoFromUnix(entry.begin_time) : null,
        activityEnd: entry.end_time ? toIsoFromUnix(entry.end_time) : null,
        title: entry.title ? String(entry.title) : null,
      };
    });
    // ★ 规格销售属性：productDetail.skus[].sales_attributes = [{ id, name, value_id, value_name, sku_img }]。
    //   虾皮详情「规格与价格」表的「规格」列用的就是它（如「รุ่น: M612-RGBPRO」）。
    const salesAttributes = (Array.isArray(sku && sku.sales_attributes) ? sku.sales_attributes : [])
      .map((attr) => {
        if (!attr || typeof attr !== 'object') return null;
        const img = attr.sku_img && typeof attr.sku_img === 'object' ? attr.sku_img : {};
        const imgUrl = (Array.isArray(img.urls) ? img.urls : []).find(u => typeof u === 'string' && /^https?:\/\//i.test(u.trim()));
        const thumbUrl = (Array.isArray(img.thumb_urls) ? img.thumb_urls : []).find(u => typeof u === 'string' && /^https?:\/\//i.test(u.trim()));
        return {
          name: attr.name ? String(attr.name) : null,
          valueName: attr.value_name ? String(attr.value_name) : null,
          valueId: attr.value_id ? String(attr.value_id) : null,
          imageUrl: imgUrl ? imgUrl.trim() : null,
          thumbUrl: thumbUrl ? thumbUrl.trim() : null,
        };
      })
      .filter(attr => attr && (attr.name || attr.valueName));
    const skuImg = (() => {
      const img = sku && sku.sku_img && typeof sku.sku_img === 'object' ? sku.sku_img : null;
      if (!img) return null;
      const url = (Array.isArray(img.urls) ? img.urls : []).find(u => typeof u === 'string' && /^https?:\/\//i.test(u.trim()));
      return url ? url.trim() : null;
    })();
    const skuWeight = (() => {
      const w = sku && sku.sku_weight;
      if (!w || typeof w !== 'object') return null;
      const value = Number(w.value);
      return Number.isFinite(value) ? { value, unit: w.unit ? String(w.unit) : null } : null;
    })();
    const skuDimensions = (() => {
      const d = sku && sku.sku_dimensions;
      if (!d || typeof d !== 'object') return null;
      const nums = ['width', 'height', 'length'].map(k => Number(d[k]));
      if (nums.some(n => !Number.isFinite(n))) return null;
      return { width: nums[0], height: nums[1], length: nums[2], unit: d.unit ? String(d.unit) : null };
    })();
    return {
      skuId,
      sellerSku: sku && sku.seller_sku ? String(sku.seller_sku) : null,
      price: Number.isFinite(price) ? price : null,
      salePrice: priceObj.sale_price !== undefined && priceObj.sale_price !== null && priceObj.sale_price !== ''
        ? Number(priceObj.sale_price) : null,
      taxExclusivePrice: priceObj.tax_exclusive_price !== undefined && priceObj.tax_exclusive_price !== null && priceObj.tax_exclusive_price !== ''
        ? Number(priceObj.tax_exclusive_price) : null,
      currency: priceObj.currency ? String(priceObj.currency) : fallbackCurrency,
      stock: stockParts.length ? stockParts.reduce((sum, value) => sum + value, 0) : null,
      status: sku && sku.status_info && sku.status_info.status ? String(sku.status_info.status) : null,
      salesAttributes,
      skuImg,
      skuWeight,
      skuDimensions,
      globalListingPolicy: sku && sku.global_listing_policy && typeof sku.global_listing_policy === 'object'
        ? { priceSync: sku.global_listing_policy.price_sync === true, inventoryType: sku.global_listing_policy.inventory_type ? String(sku.global_listing_policy.inventory_type) : null }
        : null,
      promotions,
    };
  });

  const prices = skus.map(sku => sku.price).filter(value => Number.isFinite(value));
  const stocks = skus.map(sku => sku.stock).filter(value => Number.isFinite(value));
  const firstCurrency = skus.map(sku => sku.currency).find(Boolean) || fallbackCurrency;

  // ★ 商品主图：来自 productDetail 的 main_images（productSearch 不返回图片）。
  //   结构：[{ uri, urls: [https...], thumb_urls: [...] }]，取第一张 urls[0]。
  //   优先读 detail（productDetail 落库记录），回退 raw（tiktok_products 里 syncProducts 合并的 main_images）。
  const firstImageUrl = (() => {
    const extract = (images) => {
      for (const image of (Array.isArray(images) ? images : [])) {
        const urls = image && Array.isArray(image.urls) ? image.urls : [];
        const url = urls.find(u => typeof u === 'string' && /^https?:\/\//i.test(u.trim()));
        if (url) return url.trim();
      }
      return null;
    };
    return extract(detail.main_images) || extract(raw.main_images);
  })();

  // ★ 完整图集：productDetail.main_images = [{ uri, urls:[https...], thumb_urls:[https...], width, height }]。
  //   虾皮详情弹窗的「1/N 轮播 + 缩略图网格」需要全部图片，不只是第一张。
  const mainImages = (() => {
    const list = Array.isArray(detail.main_images) && detail.main_images.length
      ? detail.main_images
      : (Array.isArray(raw.main_images) ? raw.main_images : []);
    return list.map((image) => {
      if (!image || typeof image !== 'object') return null;
      const pick = (key) => (Array.isArray(image[key]) ? image[key] : [])
        .find(u => typeof u === 'string' && /^https?:\/\//i.test(u.trim()));
      const url = pick('urls');
      const thumb = pick('thumb_urls');
      if (!url && !thumb) return null;
      return {
        url: url ? url.trim() : null,
        thumbUrl: thumb ? thumb.trim() : (url ? url.trim() : null),
        uri: image.uri ? String(image.uri) : null,
        width: Number.isFinite(Number(image.width)) ? Number(image.width) : null,
        height: Number.isFinite(Number(image.height)) ? Number(image.height) : null,
      };
    }).filter(Boolean);
  })();

  // ★ 商品视频：productDetail.video = { id, url, cover_url, width, height, format, size }。
  const video = (() => {
    const v = detail.video && typeof detail.video === 'object' ? detail.video : null;
    if (!v) return null;
    const url = typeof v.url === 'string' && /^https?:\/\//i.test(v.url.trim()) ? v.url.trim() : null;
    const cover = typeof v.cover_url === 'string' && /^https?:\/\//i.test(v.cover_url.trim()) ? v.cover_url.trim() : null;
    if (!url && !cover) return null;
    return {
      url,
      coverUrl: cover,
      format: v.format ? String(v.format) : null,
      width: Number.isFinite(Number(v.width)) ? Number(v.width) : null,
      height: Number.isFinite(Number(v.height)) ? Number(v.height) : null,
      size: Number.isFinite(Number(v.size)) ? Number(v.size) : null,
    };
  })();

  // ★ 商品描述：productDetail.description 是 HTML 片段（含 <img src="..."> 描述图）。
  //   虾皮详情「规格与内容」Tab 展示描述文字 + 描述图。这里同时抽出图片 URL 与纯文本。
  const description = (() => {
    const html = typeof detail.description === 'string' ? detail.description : '';
    if (!html.trim()) return { html: '', text: '', images: [] };
    const images = [];
    const imgRe = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
    let match;
    while ((match = imgRe.exec(html)) !== null) {
      const src = match[1].trim();
      if (/^https?:\/\//i.test(src)) images.push(src);
    }
    const text = html
      .replace(/<img\b[^>]*>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return { html, text, images };
  })();

  // ★ 品牌：productDetail.brand 是 { id, name }。
  const brandName = (() => {
    const brand = detail.brand && typeof detail.brand === 'object' ? detail.brand : null;
    if (brand && typeof brand.name === 'string' && brand.name.trim()) return brand.name.trim();
    return null;
  })();

  // ★ 类目链：productDetail.category_chains 是 [{ id, parent_id, is_leaf, local_name }]。
  //   取叶子节点（is_leaf=true）的 local_name 作为主类目名；无叶子则取最后一项。
  const categoryChains = Array.isArray(detail.category_chains) ? detail.category_chains : [];
  const categoryName = (() => {
    const leaf = categoryChains.find(c => c && c.is_leaf === true);
    const fallback = categoryChains[categoryChains.length - 1];
    const target = leaf || fallback;
    if (target && typeof target.local_name === 'string' && target.local_name.trim()) return target.local_name.trim();
    return null;
  })();

  // ★ 包装重量 / 尺寸：{ unit, value } 与 { unit, width, height, length }。
  const packageWeight = (() => {
    const w = detail.package_weight;
    if (!w || typeof w !== 'object') return null;
    const value = Number(w.value);
    if (!Number.isFinite(value)) return null;
    return { value, unit: w.unit ? String(w.unit) : null };
  })();
  const packageDimensions = (() => {
    const d = detail.package_dimensions;
    if (!d || typeof d !== 'object') return null;
    const width = Number(d.width);
    const height = Number(d.height);
    const length = Number(d.length);
    if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(length)) return null;
    return { width, height, length, unit: d.unit ? String(d.unit) : null };
  })();

  // ★ 商品属性：productDetail.product_attributes 是 [{ id, name, values: [{ id, name }] }]。
  const attributes = (Array.isArray(detail.product_attributes) ? detail.product_attributes : [])
    .map((attr) => {
      if (!attr || typeof attr !== 'object') return null;
      const values = Array.isArray(attr.values)
        ? attr.values.map(v => (v && typeof v.name === 'string' ? v.name : null)).filter(Boolean)
        : [];
      return { name: attr.name ? String(attr.name) : null, values };
    })
    .filter(attr => attr && attr.name);

  // ★ SKU 表现（来自 shopSkuPerformance，LEFT JOIN 已按 product_id 聚合进 skuPerfJson）。
  //   店铺口径 GMV（自然+付费+达人都含）。
  const skuPerf = row.skuPerfJson && typeof row.skuPerfJson === 'object' ? row.skuPerfJson : {};
  const gmvAmount = (() => {
    const gmv = skuPerf.gmv;
    if (!gmv) return null;
    if (typeof gmv === 'number') return Number.isFinite(gmv) ? gmv : null;
    if (typeof gmv === 'object') {
      const amount = Number(gmv.amount);
      return Number.isFinite(amount) ? amount : null;
    }
    const amount = Number(gmv);
    return Number.isFinite(amount) ? amount : null;
  })();
  const gmvCurrency = (() => {
    // perf_json 里 currency 是平级字段（jsonb_build_object 生成）；兼容 gmv 为对象时挂在 gmv.currency 的形态。
    if (skuPerf.currency) return String(skuPerf.currency);
    const gmv = skuPerf.gmv;
    if (gmv && typeof gmv === 'object' && gmv.currency) return String(gmv.currency);
    return null;
  })();
  const unitsSold = Number(skuPerf.units_sold);
  const skuOrders = Number(skuPerf.sku_orders);

  // ★ 订单明细口径的商品经营表现（来自 tiktok_order_items 聚合，LEFT JOIN 进 orderPerfJson）。
  //   与 shopSkuPerformance 的店铺口径互补：这里能给出订单数、折扣、近7天与最后下单日期。
  const orderPerf = row.orderPerfJson && typeof row.orderPerfJson === 'object' ? row.orderPerfJson : {};
  const numOrNull = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  const orderPerfData = {
    units: numOrNull(orderPerf.units),
    orders: numOrNull(orderPerf.orders),
    revenue: numOrNull(orderPerf.revenue),
    discount: numOrNull(orderPerf.discount),
    currency: orderPerf.currency ? String(orderPerf.currency) : null,
    last7Units: numOrNull(orderPerf.last7_units),
    last7Revenue: numOrNull(orderPerf.last7_revenue),
    last7Orders: numOrNull(orderPerf.last7_orders),
    lastOrderDate: orderPerf.last_order_date ? String(orderPerf.last_order_date) : null,
  };

  // ★ 促销信息（来自 promotionActivityDetail 展开 + promotionActivities 关联，LEFT JOIN 聚合进 promoJson）。
  //   促销价取活动详情 products[] 里的 activity_price（对象 { amount/currency } 或 { value/currency }）。
  const promo = row.promoJson && typeof row.promoJson === 'object' ? row.promoJson : {};
  const fixedPromoPrice = (() => {
    const ap = promo.promo_price;
    if (ap === null || ap === undefined || ap === '') return null;
    const n = Number(ap);
    return Number.isFinite(n) ? n : null;
  })();
  const promoCurrency = promo.promo_currency ? String(promo.promo_currency) : null;
  const promoDiscount = (() => {
    const d = promo.discount;
    if (d === null || d === undefined || d === '') return null;
    const n = Number(d);
    return Number.isFinite(n) ? n : null;
  })();
  // ★ DIRECT_DISCOUNT 商品级促销：无固定促销价，用商品最低原价 × (1 - discount/100) 计算。
  const basePrice = prices.length ? Math.min(...prices) : null;
  const promoPrice = fixedPromoPrice !== null
    ? fixedPromoPrice
    : (promoDiscount !== null && promoDiscount >= 0 && promoDiscount <= 100 && Number.isFinite(basePrice)
        ? Number((basePrice * (1 - promoDiscount / 100)).toFixed(2))
        : null);
  const activityBegin = toIsoFromUnix(promo.begin_time);
  const activityEnd = toIsoFromUnix(promo.end_time);
  const activityType = promo.activity_type ? String(promo.activity_type) : null;
  const activityStatus = promo.activity_status ? String(promo.activity_status) : null;

  return {
    shopId: row.shopId != null ? String(row.shopId) : null,
    productId: String(row.productId),
    title: String(raw.title || row.productName || `商品 ${row.productId}`),
    imageUrl: firstImageUrl,
    mainImages,
    video,
    description,
    sizeCharts: Array.isArray(detail.size_charts) ? detail.size_charts.length : 0,
    isCodAllowed: detail.is_cod_allowed === true,
    isPreOwned: detail.is_pre_owned === true,
    shippingInsuranceRequirement: detail.shipping_insurance_requirement ? String(detail.shipping_insurance_requirement) : null,
    subscribeInfo: detail.subscribe_info && typeof detail.subscribe_info === 'object'
      ? {
          subscribeStatus: detail.subscribe_info.subscribe_status ? String(detail.subscribe_info.subscribe_status) : null,
          supportSubscribe: detail.subscribe_info.support_subscribe === true,
        }
      : null,
    categoryChainsFull: categoryChains.map((c) => c && typeof c === 'object'
      ? { id: c.id != null ? String(c.id) : null, isLeaf: c.is_leaf === true, localName: c.local_name ? String(c.local_name) : null }
      : null).filter(Boolean),
    orderPerf: orderPerfData,
    status: String(raw.status || row.status || 'UNKNOWN').toUpperCase(),
    auditStatus: raw.audit && raw.audit.status ? String(raw.audit.status) : null,
    preApprovedReasons: raw.audit && Array.isArray(raw.audit.pre_approved_reasons)
      ? raw.audit.pre_approved_reasons.map(String)
      : [],
    categoryId: raw.category_id || (raw.category && raw.category.id) || row.categoryId || null,
    brand: brandName,
    categoryName,
    categoryChains: categoryChains.map(c => (c && c.local_name ? String(c.local_name) : null)).filter(Boolean),
    packageWeight,
    packageDimensions,
    attributes,
    priceMin: prices.length ? Math.min(...prices) : null,
    priceMax: prices.length ? Math.max(...prices) : null,
    currency: firstCurrency || null,
    skuCount: Number.isFinite(Number(row.skuCount)) ? Number(row.skuCount) : skus.length,
    stockTotal: stocks.length ? stocks.reduce((sum, value) => sum + value, 0) : null,
    skus,
    hasDraft: raw.has_draft === true,
    isNotForSale: raw.is_not_for_sale === true,
    sellingFormat: raw.selling_format ? String(raw.selling_format) : null,
    salesRegions: Array.isArray(raw.sales_regions) ? raw.sales_regions.map(String) : [],
    productTags: Array.isArray(raw.product_tags) ? raw.product_tags.map(String) : [],
    gmvAmount: gmvAmount !== null ? gmvAmount : null,
    gmvCurrency,
    unitsSold: Number.isFinite(unitsSold) ? unitsSold : null,
    skuOrders: Number.isFinite(skuOrders) ? skuOrders : null,
    promoPrice,
    promoCurrency,
    promoDiscount,
    activityType,
    activityStatus,
    activityBegin,
    activityEnd,
    createdAt: toIsoFromUnix(raw.create_time),
    updatedAt: toIsoFromUnix(raw.update_time),
    syncedAt: row.syncedAt ? new Date(row.syncedAt).toISOString() : null,
  };
}

/**
 * TikTok 数据查询。
 */
class TikTokQueryRepository {
  /**
   * @param {object} options
   * @param {object} options.pool PostgreSQL 连接池
   */
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    this.pool = pool;
  }

  /**
   * 已连接的 TikTok 店铺。
   *
   * 来源是 tiktok_shop_tokens —— 那是唯一能证明「这家店授权过」的地方。
   * 没有授权记录却出现在列表里的店铺，用户会以为是自己授权失败了，
   * 所以未授权的店不列出，而是由页面单独说明"尚未接入任何 TikTok 店铺"。
   *
   * @param {object} [options]
   * @returns {Promise<Array<object>>}
   */
  async listShops({ regionGroup = null } = {}) {
    const params = [];
    let where = '';
    if (regionGroup) {
      params.push(regionGroup);
      where = 'WHERE region_group = $1';
    }
    const result = await this.pool.query(
      `SELECT region_group AS "regionGroup",
              shop_id AS "shopId",
              MAX(region) AS "region",
              MAX(seller_type) AS "sellerType",
              MAX(updated_at) AS "connectedAt",
              MAX(expires_at) AS "expiresAt",
              COUNT(*)::int AS "tokenCount"
         FROM tiktok_shop_tokens
         ${where}
        GROUP BY region_group, shop_id
        ORDER BY region_group, shop_id`,
      params,
    );
    return result.rows.map((row) => ({
      regionGroup: row.regionGroup,
      // TikTok 的 shop_id 是字符串，不能转成数字 —— 超出 JS 安全整数范围会丢精度。
      shopId: String(row.shopId),
      // ★ 国家与店铺类型 —— 下拉框里要跟 Shopee 的店一样标出「哪个国家 / 本土店还是跨境店」。
      //   国家取授权时平台返回的 region（ID / MY / TH …），
      //   类型取 seller_type（LOCAL / CROSS_BORDER），读不到就标「类型未同步」。
      region: row.region || null,
      countryCode: row.region || null,
      countryName: countryName(row.region || null, null),
      sellerType: row.sellerType || null,
      shopType: buildTikTokShopType(row.sellerType),
      connectedAt: row.connectedAt ? new Date(row.connectedAt).toISOString() : null,
      expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
      tokenCount: row.tokenCount,
    }));
  }

  /**
   * 日粒度汇总 —— 按口径分行。
   *
   * ★ 每一行只属于一个口径。attribution_basis 与 source 在主键里，
   * 所以同一天的"订单口径"和"平台归因口径"天然是两行，不会互相覆盖。
   *
   * @param {object} options
   * @returns {Promise<Array<object>>}
   */
  async listDailySummary({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    // ★ 「全部店铺」：shopId 为空时聚合该 regionGroup 下所有店铺。
    //   用固定占位符 + ($2::text IS NULL OR shop_id = $2)，避免条件拼接导致参数序号错位。
    const result = await this.pool.query(
      `SELECT event_date AS "eventDate",
              attribution_basis AS "attributionBasis",
              source,
              channel,
              currency,
              orders,
              units,
              spend,
              impressions,
              clicks,
              gmv_order_total AS "gmvOrderTotal",
              gmv_subtotal AS "gmvSubtotal",
              gmv_settled AS "gmvSettled",
              refunds,
              commission,
              shipping,
              cancellations,
              baseline_natural_gmv AS "baselineNaturalGmv",
              incremental_gmv AS "incrementalGmv"
         FROM tiktok_shop_daily
        WHERE region_group = $1
          AND ($2::text IS NULL OR shop_id = $2)
          AND event_date BETWEEN $3::date AND $4::date
        ORDER BY event_date, attribution_basis, source, currency`,
      [regionGroup, shopId ? String(shopId) : null, startDate, endDate],
    );
    return result.rows.map((row) => ({
      eventDate: toDateString(row.eventDate),
      attributionBasis: row.attributionBasis,
      attributionLabel: BASIS_LABELS[row.attributionBasis] || BASIS_LABELS.unknown,
      source: row.source,
      sourceLabel: SOURCE_LABELS[row.source] || row.source,
      channel: row.channel,
      currency: row.currency,
      orders: toNumber(row.orders),
      units: toNumber(row.units),
      spend: toNumber(row.spend),
      impressions: toNumber(row.impressions),
      clicks: toNumber(row.clicks),
      // ★ 三个口径分别返回，绝不在这里相加。
      gmvOrderTotal: toNumber(row.gmvOrderTotal),
      gmvSubtotal: toNumber(row.gmvSubtotal),
      gmvSettled: toNumber(row.gmvSettled),
      refunds: toNumber(row.refunds),
      commission: toNumber(row.commission),
      shipping: toNumber(row.shipping),
      cancellations: toNumber(row.cancellations),
      baselineNaturalGmv: toNumber(row.baselineNaturalGmv),
      incrementalGmv: toNumber(row.incrementalGmv),
    }));
  }

  /**
   * 店铺概览 —— 把日粒度按口径分别汇总。
   *
   * ★ 每个口径各自汇总，返回的是一个「按口径分的对象」，
   * 而不是「一个加总后的数字」。调用方要展示哪个口径就取哪个，
   * 不会因为多写了一行 SQL 就把口径混起来。
   *
   * @param {object} options
   * @returns {Promise<object>}
   */
  async getShopOverview({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    // ★ 「全部店铺」：shopId 为空时聚合该 regionGroup 下所有店铺。
    const result = await this.pool.query(
      `SELECT attribution_basis AS "attributionBasis",
              source,
              currency,
              COUNT(*)::int AS "dayCount",
              SUM(orders) AS orders,
              SUM(units) AS units,
              SUM(spend) AS spend,
              SUM(impressions) AS impressions,
              SUM(clicks) AS clicks,
              SUM(gmv_order_total) AS "gmvOrderTotal",
              SUM(gmv_subtotal) AS "gmvSubtotal",
              SUM(gmv_settled) AS "gmvSettled",
              SUM(refunds) AS refunds,
              SUM(commission) AS commission,
              SUM(shipping) AS shipping,
              SUM(cancellations) AS cancellations,
              SUM(incremental_gmv) AS "incrementalGmv",
              MIN(event_date) AS "firstDate",
              MAX(event_date) AS "lastDate"
         FROM tiktok_shop_daily
        WHERE region_group = $1
          AND ($2::text IS NULL OR shop_id = $2)
          AND event_date BETWEEN $3::date AND $4::date
        GROUP BY attribution_basis, source, currency
        ORDER BY attribution_basis, source, currency`,
      [regionGroup, shopId ? String(shopId) : null, startDate, endDate],
    );

    const byBasis = {};
    for (const row of result.rows) {
      const basis = row.attributionBasis;
      if (!byBasis[basis]) {
        byBasis[basis] = {
          attributionBasis: basis,
          attributionLabel: BASIS_LABELS[basis] || BASIS_LABELS.unknown,
          source: row.source,
          sourceLabel: SOURCE_LABELS[row.source] || row.source,
          currency: row.currency,
          dayCount: row.dayCount,
          orders: toNumber(row.orders),
          units: toNumber(row.units),
          spend: toNumber(row.spend),
          impressions: toNumber(row.impressions),
          clicks: toNumber(row.clicks),
          // ★ 三个口径各自独立汇总 —— 绝不加总成一个"总 GMV"。
          gmvOrderTotal: toNumber(row.gmvOrderTotal),
          gmvSubtotal: toNumber(row.gmvSubtotal),
          gmvSettled: toNumber(row.gmvSettled),
          refunds: toNumber(row.refunds),
          commission: toNumber(row.commission),
          shipping: toNumber(row.shipping),
          cancellations: toNumber(row.cancellations),
          incrementalGmv: toNumber(row.incrementalGmv),
          firstDate: toDateString(row.firstDate),
          lastDate: toDateString(row.lastDate),
        };
      }
    }
    return { shopId: shopId ? String(shopId) : null, regionGroup, startDate, endDate, byBasis };
  }

  /**
   * 商品销售概览。
   *
   * ★ 商品维度的金额只从订单侧来（gmv_order_total / gmv_subtotal），
   *   结算口径在商品级不存在 —— 所以这里不返回 gmvSettled。
   *
   * @param {object} options
   * @returns {Promise<Array<object>>}
   */
  async listProductSummary({ regionGroup, shopId, startDate, endDate, limit = 100 } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    const result = await this.pool.query(
      `SELECT items.product_id AS "productId",
              MAX(items.product_name) AS "productName",
              MAX(orders.currency) AS currency,
              COUNT(DISTINCT items.order_id)::int AS "orderCount",
              SUM(items.quantity) AS units,
              SUM(items.quantity * items.unit_price) AS "grossAmount",
              SUM(items.discount_amount) AS discounts
         FROM tiktok_order_items items
         JOIN tiktok_orders orders
           ON orders.region_group = items.region_group
          AND orders.shop_id = items.shop_id
          AND orders.order_id = items.order_id
        WHERE items.region_group = $1
          AND ($2::text IS NULL OR items.shop_id = $2)
          AND orders.order_date BETWEEN $3::date AND $4::date
        GROUP BY items.product_id
        ORDER BY units DESC NULLS LAST, "orderCount" DESC
        LIMIT $5`,
      [regionGroup, shopId ? String(shopId) : null, startDate, endDate, limit],
    );
    return result.rows.map((row) => ({
      productId: row.productId,
      productName: row.productName || `商品 ${row.productId}`,
      // 订单币种：商品成交金额换算人民币时需要知道原币（同一店铺通常只有一种）。
      currency: row.currency && row.currency !== 'UNKNOWN' ? String(row.currency) : null,
      orderCount: row.orderCount,
      units: toNumber(row.units),
      grossAmount: toNumber(row.grossAmount),
      discounts: toNumber(row.discounts),
    }));
  }

  /**
   * 商品基础信息（商品库当前快照）。
   *
   * 数据来自 tiktok_products —— 由 productSearch / productDetail 落库，按商品存一行。
   * 不依赖日期区间：它是当前状态，不是某天的成交。
   *
   * 筛选与分页在内存里做：一家店的商品量级（目前 147 个）远小于分页上限，
   * 一次读全再筛，汇总（总数 / 在售 / 草稿 / SKU 数 / 库存合计）才能跟筛选项
   * 用**同一份行**算出来，不会出现「卡片说 147、列表只剩 20」。
   *
   * @param {object} options
   * @returns {Promise<{rows: Array<object>, total: number, summary: object}>}
   */
  async listProductCatalog({
    regionGroup,
    shopId,
    status = '',
    query = '',
    limit = 200,
    offset = 0,
  } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    // ★ 「全部店铺」：shopId 为空时查该 regionGroup 下**所有**店铺的商品，
    //   结果按店铺分组返回（每行带 shopId），供前端跨店列表与汇总。
    const shopFilter = shopId ? 'AND p.shop_id = $2' : '';
    const params = shopId ? [regionGroup, String(shopId)] : [regionGroup];
    const result = await this.pool.query(
      `SELECT p.shop_id AS "shopId",
              p.product_id AS "productId",
              p.product_name AS "productName",
              p.status,
              p.price,
              p.currency,
              p.sku_count AS "skuCount",
              p.raw_json AS "rawJson",
              p.synced_at AS "syncedAt",
              pd.raw_json AS "detailJson",
              sp.perf_json AS "skuPerfJson",
              promo.promo_json AS "promoJson",
              sku_promo.sku_promos AS "skuPromosJson",
              op.order_perf_json AS "orderPerfJson"
         FROM tiktok_products p
         LEFT JOIN tiktok_openapi_details pd
           ON pd.region_group = $1
          AND pd.shop_id = p.shop_id
          AND pd.dataset = 'productDetail'
          AND pd.record_key = p.product_id::text
         LEFT JOIN (
           SELECT shop_id,
                  raw_json->>'product_id' AS product_id,
                  jsonb_build_object(
                    'gmv', to_jsonb(SUM(COALESCE((raw_json->'gmv'->>'amount')::numeric, 0))),
                    'currency', MIN(raw_json->'gmv'->>'currency'),
                    'units_sold', SUM(COALESCE((raw_json->>'units_sold')::numeric, 0)),
                    'sku_orders', SUM(COALESCE((raw_json->>'sku_orders')::numeric, 0))
                  ) AS perf_json
             FROM tiktok_openapi_details
            WHERE region_group = $1
              AND dataset = 'shopSkuPerformance'
              AND raw_json ? 'product_id'
            GROUP BY shop_id, raw_json->>'product_id'
         ) sp
           ON sp.shop_id = p.shop_id
          AND sp.product_id = p.product_id::text
         LEFT JOIN (
           -- ★ 促销信息：展开 promotionActivityDetail 的 products[]，关联 promotionActivities 拿活动起止时间。
           --   促销价优先取商品级 activity_price，回退到首个 SKU 的 activity_price。
           SELECT d.shop_id,
                  COALESCE(prd->>'product_id', prd->>'id') AS product_id,
                  jsonb_build_object(
                    'promo_price', MIN(COALESCE(
                      NULLIF(prd->'activity_price'->>'amount', ''),
                      NULLIF(prd->'activity_price'->>'value', ''),
                      NULLIF(prd->'skus'->0->'activity_price'->>'amount', ''),
                      NULLIF(prd->'skus'->0->'activity_price'->>'value', '')
                    )),
                    'promo_currency', MIN(COALESCE(
                      NULLIF(prd->'activity_price'->>'currency', ''),
                      NULLIF(prd->'skus'->0->'activity_price'->>'currency', '')
                    )),
                    'discount', MIN(COALESCE(
                      NULLIF(prd->>'discount', ''),
                      NULLIF(prd->'skus'->0->>'discount', '')
                    )),
                    'activity_type', MIN(pa.raw_json->>'activity_type'),
                    'activity_status', MIN(pa.raw_json->>'status'),
                    'begin_time', MIN(pa.raw_json->>'begin_time'),
                    'end_time', MIN(pa.raw_json->>'end_time'),
                    'title', MIN(pa.raw_json->>'title')
                  ) AS promo_json
             FROM tiktok_openapi_details d
             JOIN LATERAL jsonb_array_elements(d.raw_json->'products') prd ON true
             LEFT JOIN tiktok_openapi_details pa
               ON pa.region_group = d.region_group
              AND pa.shop_id = d.shop_id
              AND pa.dataset = 'promotionActivities'
              AND pa.record_key = d.record_key
            WHERE d.region_group = $1
              AND d.dataset = 'promotionActivityDetail'
              AND d.raw_json->'products' IS NOT NULL
              AND jsonb_typeof(d.raw_json->'products') = 'array'
            GROUP BY d.shop_id, COALESCE(prd->>'product_id', prd->>'id')
         ) promo
           ON promo.shop_id = p.shop_id
          AND promo.product_id = p.product_id::text
         LEFT JOIN (
           -- ★ SKU 级促销信息：展开 promotionActivityDetail 的 products[].skus[]，
           --   按 sku_id 聚合每个 SKU 的活动促销价 / 活动起止时间（关联 promotionActivities）。
           --   一个 SKU 可能参加多个活动，聚合为数组供前端弹窗逐条展示。
           SELECT d.shop_id,
                  COALESCE(prd->>'product_id', prd->>'id') AS product_id,
                  COALESCE(
                    jsonb_agg(
                      jsonb_build_object(
                        'sku_id', sku->>'id',
                        'promo_price', COALESCE(
                          NULLIF(sku->'activity_price'->>'amount', ''),
                          NULLIF(sku->'activity_price'->>'value', '')
                        ),
                        'promo_currency', NULLIF(sku->'activity_price'->>'currency', ''),
                        'discount', COALESCE(
                          NULLIF(sku->>'discount', ''),
                          NULLIF(prd->>'discount', '')
                        ),
                        'activity_type', pa.raw_json->>'activity_type',
                        'activity_status', pa.raw_json->>'status',
                        'begin_time', pa.raw_json->>'begin_time',
                        'end_time', pa.raw_json->>'end_time',
                        'title', pa.raw_json->>'title'
                      ) ORDER BY (pa.raw_json->>'status')
                    ) FILTER (WHERE sku->'id' IS NOT NULL),
                    '[]'::jsonb
                  ) AS sku_promos
             FROM tiktok_openapi_details d
             JOIN LATERAL jsonb_array_elements(d.raw_json->'products') prd ON true
             LEFT JOIN LATERAL jsonb_array_elements(
               CASE WHEN jsonb_typeof(prd->'skus') = 'array' THEN prd->'skus' ELSE '[]'::jsonb END
             ) sku ON true
             LEFT JOIN tiktok_openapi_details pa
               ON pa.region_group = d.region_group
              AND pa.shop_id = d.shop_id
              AND pa.dataset = 'promotionActivities'
              AND pa.record_key = d.record_key
            WHERE d.region_group = $1
              AND d.dataset = 'promotionActivityDetail'
              AND d.raw_json->'products' IS NOT NULL
              AND jsonb_typeof(d.raw_json->'products') = 'array'
            GROUP BY d.shop_id, COALESCE(prd->>'product_id', prd->>'id')
         ) sku_promo
           ON sku_promo.shop_id = p.shop_id
          AND sku_promo.product_id = p.product_id::text
         LEFT JOIN (
           -- ★ 商品级经营表现：从订单明细 tiktok_order_items 按商品聚合（关联订单表拿日期/币种）。
           --   对齐虾皮详情弹窗「经营表现」Tab：累计销量/销售额/订单数/折扣 + 近7天口径。
           SELECT oi.shop_id,
                  oi.product_id AS product_id,
                  jsonb_build_object(
                    -- quantity 列目前全为 NULL，按「一条 order item = 一件」计；
                    -- 单件成交价优先取 raw_json.sale_price，回退 unit_price。
                    'units', COUNT(*),
                    'orders', COUNT(DISTINCT oi.order_id),
                    'revenue', SUM(COALESCE(
                      CASE WHEN oi.raw_json->>'sale_price' ~ '^[0-9]+(\.[0-9]+)?$' THEN (oi.raw_json->>'sale_price')::numeric END,
                      oi.unit_price, 0)),
                    'discount', SUM(
                      COALESCE(CASE WHEN oi.raw_json->>'seller_discount' ~ '^[0-9]+(\.[0-9]+)?$' THEN (oi.raw_json->>'seller_discount')::numeric END, 0)
                      + COALESCE(CASE WHEN oi.raw_json->>'platform_discount' ~ '^[0-9]+(\.[0-9]+)?$' THEN (oi.raw_json->>'platform_discount')::numeric END, 0)
                      + COALESCE(oi.discount_amount, 0)),
                    'currency', MIN(COALESCE(oi.raw_json->>'currency', o.currency)),
                    'last7_units', COUNT(*) FILTER (WHERE o.order_date >= (CURRENT_DATE - INTERVAL '7 days')),
                    'last7_revenue', SUM(COALESCE(
                      CASE WHEN oi.raw_json->>'sale_price' ~ '^[0-9]+(\.[0-9]+)?$' THEN (oi.raw_json->>'sale_price')::numeric END,
                      oi.unit_price, 0)) FILTER (WHERE o.order_date >= (CURRENT_DATE - INTERVAL '7 days')),
                    'last7_orders', COUNT(DISTINCT oi.order_id) FILTER (WHERE o.order_date >= (CURRENT_DATE - INTERVAL '7 days')),
                    'last_order_date', MAX(o.order_date)::text
                  ) AS order_perf_json
             FROM tiktok_order_items oi
             LEFT JOIN tiktok_orders o
               ON o.region_group = oi.region_group
              AND o.shop_id = oi.shop_id
              AND o.order_id = oi.order_id
            WHERE oi.region_group = $1
              AND oi.product_id IS NOT NULL AND oi.product_id <> ''
            GROUP BY oi.shop_id, oi.product_id
         ) op
           ON op.shop_id = p.shop_id
          AND op.product_id = p.product_id::text
        WHERE p.region_group = $1
          ${shopFilter}
        ORDER BY p.shop_id ASC,
                 CASE WHEN p.raw_json->>'update_time' ~ '^[0-9]+$'
                      THEN (p.raw_json->>'update_time')::bigint ELSE 0 END DESC,
                 p.product_name ASC`,
      params,
    );

    const all = result.rows.map(row => mapCatalogRow(row));
    const wanted = String(status || '').trim().toUpperCase();
    const needle = String(query || '').trim().toLowerCase();
    const filtered = all.filter((row) => {
      if (wanted && row.status !== wanted) return false;
      if (!needle) return true;
      if (row.title.toLowerCase().includes(needle)) return true;
      if (row.productId.toLowerCase().includes(needle)) return true;
      return row.skus.some(sku => String(sku.sellerSku || '').toLowerCase().includes(needle)
        || String(sku.skuId || '').toLowerCase().includes(needle));
    });

    const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 500);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    const rows = filtered.slice(safeOffset, safeOffset + safeLimit);

    const countByStatus = (value) => all.filter(row => row.status === value).length;
    const summary = {
      total: all.length,
      matched: filtered.length,
      active: countByStatus('ACTIVATE'),
      draft: countByStatus('DRAFT'),
      deleted: countByStatus('DELETED'),
      skuTotal: all.reduce((sum, row) => sum + (Number.isFinite(Number(row.skuCount)) ? Number(row.skuCount) : 0), 0),
      stockTotal: all.some(row => row.stockTotal !== null)
        ? all.reduce((sum, row) => sum + (row.stockTotal || 0), 0)
        : null,
      priced: all.filter(row => row.priceMin !== null).length,
      lastSyncedAt: all.map(row => row.syncedAt).filter(Boolean).sort().pop() || null,
    };

    return { rows, total: filtered.length, summary };
  }

  /**
   * 最近订单。
   *
   * @param {object} options
   * @returns {Promise<Array<object>>}
   */
  async listRecentOrders({ regionGroup, shopId, startDate, endDate, limit = 50 } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    const result = await this.pool.query(
      `SELECT order_id AS "orderId",
              order_status AS "orderStatus",
              attribution_basis AS "attributionBasis",
              channel,
              currency,
              order_date AS "orderDate",
              units,
              gmv_order_total AS "gmvOrderTotal",
              gmv_subtotal AS "gmvSubtotal",
              gmv_settled AS "gmvSettled",
              shipping_fee AS "shippingFee"
         FROM tiktok_orders
        WHERE region_group = $1
          AND ($2::text IS NULL OR shop_id = $2)
          AND order_date BETWEEN $3::date AND $4::date
        ORDER BY order_date DESC, order_id DESC
        LIMIT $5`,
      [regionGroup, shopId ? String(shopId) : null, startDate, endDate, limit],
    );
    return result.rows.map((row) => ({
      orderId: row.orderId,
      orderStatus: row.orderStatus,
      attributionBasis: row.attributionBasis,
      attributionLabel: BASIS_LABELS[row.attributionBasis] || BASIS_LABELS.unknown,
      channel: row.channel,
      currency: row.currency,
      orderDate: toDateString(row.orderDate),
      units: toNumber(row.units),
      gmvOrderTotal: toNumber(row.gmvOrderTotal),
      gmvSubtotal: toNumber(row.gmvSubtotal),
      // 订单级恒为 null（数据库 CHECK 约束保证），这里仍原样返回以示口径纪律。
      gmvSettled: toNumber(row.gmvSettled),
      shippingFee: toNumber(row.shippingFee),
    }));
  }

  /**
   * 订单列表（分页 + 筛选 + 汇总）。
   *
   * ★ 为什么单独一个方法，而不复用 listRecentOrders：
   *   那个是「经营数据」页用的最近 N 笔快照，没有筛选、没有分页、没有汇总。
   *   订单页要的是区间内的完整列表 —— 数量、金额、分页都要对得上。
   *   两个口径各自保留，避免动到经营数据页的现有行为。
   *
   * ★ 汇总口径：与列表用**完全相同**的筛选条件，
   *   否则会出现「统计卡说 100 单、列表只列出 20 单」这种自相矛盾。
   *
   * @param {object} options
   * @returns {Promise<{rows: Array, total: number, page: number, pageSize: number, summary: object}>}
   */
  /**
   * 单笔订单的完整详情。列表保持轻量，买家信息、费用拆分、退货与结算只在
   * 用户主动打开详情且通过店铺权限校验后返回。
   */
  async getOrderDetail({ regionGroup, orderId, shopId = null } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    const id = String(orderId || '').trim();
    if (!id) throw new Error('orderId is required');
    const shopParam = shopId ? String(shopId) : null;
    const result = await this.pool.query(
      `SELECT order_id AS "orderId", shop_id AS "shopId",
              order_status AS "orderStatus", attribution_basis AS "attributionBasis",
              channel, currency, order_date AS "orderDate", units,
              gmv_order_total AS "gmvOrderTotal", gmv_subtotal AS "gmvSubtotal",
              gmv_settled AS "gmvSettled", shipping_fee AS "shippingFee", cancellations,
              raw_json AS "rawJson", synced_at AS "syncedAt",
              (SELECT upper(t.region) FROM tiktok_shop_tokens t
                WHERE t.region_group = tiktok_orders.region_group
                  AND t.shop_id = tiktok_orders.shop_id LIMIT 1) AS "shopCountryCode"
         FROM tiktok_orders
        WHERE region_group = $1 AND order_id = $2
          AND ($3::text IS NULL OR shop_id = $3)
        ORDER BY synced_at DESC NULLS LAST LIMIT 1`,
      [regionGroup, id, shopParam],
    );
    const source = result.rows[0];
    if (!source) return null;
    const raw = objectValue(source.rawJson);
    const money = describeTikTokOrderCurrency({
      currency: source.currency,
      rawJson: raw,
      shopCountryCode: source.shopCountryCode,
      countryCode: null,
    });
    const row = {
      orderId: source.orderId,
      shopId: source.shopId,
      orderStatus: source.orderStatus,
      attributionBasis: source.attributionBasis,
      attributionLabel: BASIS_LABELS[source.attributionBasis] || BASIS_LABELS.unknown,
      channel: source.channel,
      currency: money.currency,
      countryCode: money.countryCode,
      currencySource: money.source,
      orderDate: toDateString(source.orderDate),
      createdAt: toIsoFromUnixSeconds(raw.create_time),
      updatedAt: toIsoFromUnixSeconds(raw.update_time),
      paidTime: toIsoFromUnixSeconds(raw.paid_time),
      paymentMethodName: textValue(raw.payment_method_name),
      isCod: typeof raw.is_cod === 'boolean' ? raw.is_cod : null,
      buyerUserId: textValue(raw.user_id),
      buyerEmail: textValue(raw.buyer_email),
      buyerMessage: textValue(raw.buyer_message),
      cancellationInitiator: textValue(raw.cancellation_initiator),
      cancelReason: textValue(raw.cancel_reason),
      cancelTime: toIsoFromUnixSeconds(raw.cancel_time),
      orderType: textValue(raw.order_type),
      commercePlatform: textValue(raw.commerce_platform),
      warehouseId: textValue(raw.warehouse_id),
      units: toNumber(source.units),
      gmvOrderTotal: toNumber(source.gmvOrderTotal),
      gmvSubtotal: toNumber(source.gmvSubtotal),
      gmvSettled: toNumber(source.gmvSettled),
      shippingFee: toNumber(source.shippingFee),
      cancellations: toNumber(source.cancellations),
      syncedAt: source.syncedAt ? toDateString(source.syncedAt) : null,
      recipient: normalizeRecipient(raw),
      payment: normalizeOrderPayment(raw),
      logistics: normalizeOrderLogistics(raw),
      items: [],
      returns: [],
      settlement: null,
      tracking: [],
      affiliateOrders: [],
      productDetails: [],
    };

    const [itemsResult, returnsResult, settlementResult, trackingResult, affiliateResult] = await Promise.all([
      this.pool.query(
        `SELECT product_id AS "productId", sku_id AS "skuId", product_name AS "productName",
                sku_name AS "skuName", raw_json AS "rawJson", quantity,
                unit_price AS "unitPrice", discount_amount AS "discountAmount"
           FROM tiktok_order_items
          WHERE region_group = $1 AND order_id = $2
            AND ($3::text IS NULL OR shop_id = $3)
          ORDER BY line_item_id`,
        [regionGroup, id, shopParam],
      ),
      this.pool.query(
        `SELECT raw_json FROM tiktok_openapi_details
          WHERE region_group = $1 AND shop_id = $2 AND dataset = 'returnSearch'
            AND (raw_json->>'order_id' = $3 OR record_key = $3)
          ORDER BY synced_at DESC`,
        [regionGroup, String(row.shopId), id],
      ),
      this.pool.query(
        `SELECT raw_json FROM tiktok_openapi_details
          WHERE region_group = $1 AND shop_id = $2 AND dataset = 'statementTransactions'
            AND (raw_json->>'order_id' = $3 OR record_key = $3)
          ORDER BY synced_at DESC LIMIT 1`,
        [regionGroup, String(row.shopId), id],
      ),
      this.pool.query(
        `SELECT raw_json FROM tiktok_openapi_details
          WHERE region_group = $1 AND shop_id = $2 AND dataset = 'orderTracking'
            AND (raw_json->>'order_id' = $3 OR record_key = $3)
          ORDER BY synced_at DESC LIMIT 1`,
        [regionGroup, String(row.shopId), id],
      ),
      this.pool.query(
        `SELECT raw_json FROM tiktok_openapi_details
          WHERE region_group = $1 AND shop_id = $2 AND dataset = 'affiliateOrders'
            AND (raw_json->>'order_id' = $3 OR raw_json->>'id' = $3 OR record_key = $3)
          ORDER BY synced_at DESC`,
        [regionGroup, String(row.shopId), id],
      ),
    ]);

    row.items = itemsResult.rows.map(item => {
      const itemRaw = objectValue(item.rawJson);
      return {
        productId: item.productId,
        skuId: item.skuId,
        sellerSku: textValue(itemRaw.seller_sku),
        productName: item.productName,
        skuName: item.skuName,
        skuType: textValue(itemRaw.sku_type),
        imageUrl: textValue(itemRaw.sku_image),
        packageId: textValue(itemRaw.package_id),
        packageStatus: textValue(itemRaw.package_status),
        shippingProviderName: textValue(itemRaw.shipping_provider_name),
        trackingNumber: textValue(itemRaw.tracking_number),
        quantity: toNumber(item.quantity),
        unitPrice: toNumber(item.unitPrice),
        originalPrice: toNumber(itemRaw.original_price),
        salePrice: toNumber(itemRaw.sale_price),
        sellerDiscount: toNumber(itemRaw.seller_discount),
        platformDiscount: toNumber(itemRaw.platform_discount),
        buyerServiceFee: toNumber(itemRaw.buyer_service_fee),
        retailDeliveryFee: toNumber(itemRaw.retail_delivery_fee),
        distanceShippingFee: toNumber(itemRaw.distance_shipping_fee),
        giftRetailPrice: toNumber(itemRaw.gift_retail_price),
        isGift: typeof itemRaw.is_gift === 'boolean' ? itemRaw.is_gift : null,
        discountAmount: toNumber(item.discountAmount),
        cancelReason: textValue(itemRaw.cancel_reason),
      };
    });
    row.itemCount = row.items.length;
    row.skuCount = new Set(row.items.map(item => item.skuId || item.sellerSku || item.skuName).filter(Boolean)).size;
    row.returns = returnsResult.rows.map(item => objectValue(item.raw_json));
    row.settlement = settlementResult.rows[0] ? objectValue(settlementResult.rows[0].raw_json) : null;
    row.tracking = trackingResult.rows[0] ? normalizeTracking(trackingResult.rows[0].raw_json) : [];
    row.affiliateOrders = affiliateResult.rows.map(item => normalizeAffiliateOrder(item.raw_json))
      .filter(item => item.orderId === id);
    const productIds = [...new Set(row.items.map(item => String(item.productId || '')).filter(Boolean))];
    const productsResult = productIds.length ? await this.pool.query(
      `SELECT raw_json FROM tiktok_openapi_details
        WHERE region_group = $1 AND shop_id = $2 AND dataset = 'productDetail'
          AND raw_json->>'id' = ANY($3::text[])`,
      [regionGroup, String(row.shopId), productIds],
    ) : { rows: [] };
    row.productDetails = productsResult.rows.map(item => objectValue(item.raw_json))
      .filter(item => productIds.includes(String(item.id || '')))
      .map(item => ({
        id: textValue(item.id), title: textValue(item.title),
        brand: textValue(typeof item.brand === 'object' ? item.brand?.name : item.brand),
        status: textValue(item.status), productStatus: textValue(item.product_status),
        categories: arrayValue(item.category_chains),
        packageWeight: item.package_weight || null,
        packageDimensions: item.package_dimensions || null,
        skus: arrayValue(item.skus),
        raw: item,
      }));
    return row;
  }

  /**
   * TikTok 订单统计 —— 输出与 Shopee /orders/stats 相同的趋势数据模型。
   * 只读取已同步订单；TikTok 当前订单存档没有退货退款字段，退款指标返回 null。
   */
  async listOrderStats({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    if (!startDate || !endDate) throw new Error('startDate / endDate are required');
    const result = await this.pool.query(
      `SELECT order_date AS date,
              currency,
              count(*)::int AS orders,
              COUNT(*) FILTER (WHERE order_status <> 'CANCELLED')::int AS revenue_orders,
              COUNT(*) FILTER (WHERE order_status = 'CANCELLED')::int AS cancel_orders,
              COALESCE(SUM(units), 0) AS units,
              COALESCE(SUM(units) FILTER (WHERE order_status <> 'CANCELLED'), 0) AS revenue_units,
              COALESCE(SUM(gmv_order_total) FILTER (WHERE order_status <> 'CANCELLED'), 0) AS gmv
         FROM tiktok_orders
        WHERE region_group = $1
          AND ($2::text IS NULL OR shop_id = $2)
          AND order_date BETWEEN $3::date AND $4::date
        GROUP BY order_date, currency
        ORDER BY order_date ASC, currency ASC`,
      [regionGroup, shopId ? String(shopId) : null, startDate, endDate],
    );

    const dayMap = new Map();
    for (const row of result.rows) {
      const date = toDateString(row.date);
      if (!date) continue;
      const day = dayMap.get(date) || {
        date, orders: 0, revenueOrders: 0, cancelOrders: 0, refundOrders: null,
        units: 0, revenueUnits: 0, gmvByCurrency: {}, aovByCurrency: {},
        cancelRate: 0, refundRate: null,
      };
      const orders = Number(row.orders) || 0;
      const revenueOrders = Number(row.revenue_orders) || 0;
      const cancelOrders = Number(row.cancel_orders) || 0;
      const currency = row.currency || 'UNKNOWN';
      const gmv = toNumber(row.gmv) || 0;
      day.orders += orders;
      day.revenueOrders += revenueOrders;
      day.cancelOrders += cancelOrders;
      day.units += Number(row.units) || 0;
      day.revenueUnits += Number(row.revenue_units) || 0;
      day.gmvByCurrency[currency] = (day.gmvByCurrency[currency] || 0) + gmv;
      dayMap.set(date, day);
    }

    const byDay = [...dayMap.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    for (const day of byDay) {
      for (const [currency, amount] of Object.entries(day.gmvByCurrency)) {
        day.aovByCurrency[currency] = day.revenueOrders ? Number((amount / day.revenueOrders).toFixed(2)) : null;
      }
      day.cancelRate = day.orders ? Number(((day.cancelOrders / day.orders) * 100).toFixed(2)) : 0;
    }

    const summary = {
      orders: 0, revenueOrders: 0, cancelOrders: 0, refundOrders: null,
      units: 0, revenueUnits: 0, gmvByCurrency: {}, aovByCurrency: {},
      cancelRate: 0, refundRate: null,
    };
    for (const day of byDay) {
      summary.orders += day.orders;
      summary.revenueOrders += day.revenueOrders;
      summary.cancelOrders += day.cancelOrders;
      summary.units += day.units;
      summary.revenueUnits += day.revenueUnits;
      for (const [currency, amount] of Object.entries(day.gmvByCurrency)) {
        summary.gmvByCurrency[currency] = (summary.gmvByCurrency[currency] || 0) + amount;
      }
    }
    for (const [currency, amount] of Object.entries(summary.gmvByCurrency)) {
      summary.aovByCurrency[currency] = summary.revenueOrders ? Number((amount / summary.revenueOrders).toFixed(2)) : null;
    }
    summary.cancelRate = summary.orders ? Number(((summary.cancelOrders / summary.orders) * 100).toFixed(2)) : 0;
    return { byDay, summary };
  }

  async listOrders({
    regionGroup,
    shopId,
    startDate,
    endDate,
    page = 1,
    pageSize = 50,
    status = '',
    q = '',
  } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    // ★ 「全部店铺」：shopId 为空时聚合该 regionGroup 下所有店铺。shopId 参数固定占 $2。
    const shopParam = shopId ? String(shopId) : null;
    const params = [regionGroup, shopParam, startDate, endDate];
    const baseWhere = [
      'region_group = $1',
      '($2::text IS NULL OR shop_id = $2)',
      'order_date BETWEEN $3::date AND $4::date',
    ];

    // 模糊搜索：订单号、商品名、商品 ID 三处都找。
    // ★ 商品名在另一张表里，所以用 EXISTS 而不是 JOIN ——
    //   JOIN 会让一张订单的商品行把订单本身放大好几倍，计数就错了。
    const search = String(q || '').trim();
    if (search) {
      params.push(`%${search}%`);
      const index = params.length;
      baseWhere.push(`(
        order_id ILIKE $${index}
        OR EXISTS (
          SELECT 1 FROM tiktok_order_items oi
           WHERE oi.region_group = $1
             AND ($2::text IS NULL OR oi.shop_id = $2)
             AND oi.order_id = tiktok_orders.order_id
             AND (oi.product_name ILIKE $${index} OR oi.product_id::text ILIKE $${index})
        )
      )`);
    }

    // ★ 状态筛选只影响「订单明细」和分页总数；KPI / 按状态 / 按天保持全区间口径，
    //   和 Shopee 订单页一致：点一个状态不会让按状态表的其它行消失。
    const listWhere = [...baseWhere];
    const listParams = [...params];
    const statusFilter = String(status || '').trim();
    if (statusFilter) {
      listParams.push(statusFilter);
      listWhere.push(`order_status = $${listParams.length}`);
    }

    const baseWhereSql = baseWhere.join(' AND ');
    const listWhereSql = listWhere.join(' AND ');

    // ── 1. 全区间汇总（不受状态筛选影响）─────────────────────────────
    const summaryResult = await this.pool.query(
      `SELECT count(*)::int AS orders,
              COALESCE(SUM(units), 0) AS units,
              COALESCE(SUM(gmv_order_total), 0) AS gmv_order_total,
              COALESCE(SUM(gmv_order_total) FILTER (WHERE order_status <> 'CANCELLED'), 0) AS revenue,
              COUNT(*) FILTER (WHERE order_status <> 'CANCELLED')::int AS paid_orders,
              COUNT(*) FILTER (WHERE order_status = 'CANCELLED')::int AS cancelled_orders,
              COUNT(*) FILTER (WHERE gmv_order_total IS NULL)::int AS orders_without_amount,
              MAX(currency) AS currency
         FROM tiktok_orders
        WHERE ${baseWhereSql}`,
      params,
    );

    // ── 2. 按状态 × 币种（全区间）──────────────────────────────────
    // ★ 金额按币种分开，跨币种相加没有意义 —— 和 Shopee 订单页同一口径。
    const statusResult = await this.pool.query(
      `SELECT order_status AS status,
              currency,
              count(*)::int AS orders,
              COALESCE(SUM(gmv_order_total), 0) AS amount
         FROM tiktok_orders
        WHERE ${baseWhereSql}
        GROUP BY order_status, currency
        ORDER BY orders DESC, currency ASC`,
      params,
    );

    // ── 3. 按天 × 币种（全区间）───────────────────────────────────
    // ★ gmv 只算真的收到了钱的（排除已取消），和 Shopee 的「营业额」一致。
    const dayResult = await this.pool.query(
      `SELECT order_date AS date,
              currency,
              count(*)::int AS orders,
              COUNT(*) FILTER (WHERE order_status <> 'CANCELLED')::int AS paid_orders,
              COUNT(*) FILTER (WHERE order_status = 'CANCELLED')::int AS cancelled_orders,
              COALESCE(SUM(gmv_order_total) FILTER (WHERE order_status <> 'CANCELLED'), 0) AS gmv
         FROM tiktok_orders
        WHERE ${baseWhereSql}
        GROUP BY order_date, currency
        ORDER BY order_date ASC, currency ASC`,
      params,
    );

    // ── 4. 明细：总数与分页列表（受状态筛选影响）────────────────────
    const limit = Math.max(1, Math.min(Number(pageSize) || 50, 100));
    const currentPage = Math.max(1, Number(page) || 1);
    const offset = (currentPage - 1) * limit;

    const totalResult = await this.pool.query(
      `SELECT count(*)::int AS total FROM tiktok_orders WHERE ${listWhereSql}`,
      listParams,
    );
    const total = Number(totalResult.rows[0]?.total || 0);

    const pagedParams = [...listParams, limit, offset];
    const listResult = await this.pool.query(
      `SELECT order_id AS "orderId",
              shop_id AS "shopId",
              order_status AS "orderStatus",
              attribution_basis AS "attributionBasis",
              channel,
              currency,
              order_date AS "orderDate",
              raw_json->>'create_time' AS "createTime",
              raw_json->>'update_time' AS "updateTime",
              units,
              gmv_order_total AS "gmvOrderTotal",
              gmv_subtotal AS "gmvSubtotal",
              gmv_settled AS "gmvSettled",
              shipping_fee AS "shippingFee",
              cancellations,
              raw_json->'recipient_address' AS "recipientAddress",
              (SELECT upper(t.region) FROM tiktok_shop_tokens t
                WHERE t.region_group = tiktok_orders.region_group
                  AND t.shop_id = tiktok_orders.shop_id
                LIMIT 1) AS "shopCountryCode",
              synced_at AS "syncedAt"
         FROM tiktok_orders
        WHERE ${listWhereSql}
        ORDER BY order_date DESC, order_id DESC
        LIMIT $${pagedParams.length - 1} OFFSET $${pagedParams.length}`,
      pagedParams,
    );

    const rows = listResult.rows.map((row) => {
      const money = describeTikTokOrderCurrency({
        currency: row.currency,
        rawJson: { recipient_address: row.recipientAddress },
        shopCountryCode: row.shopCountryCode,
      });
      return {
        orderId: row.orderId,
        shopId: row.shopId,
        orderStatus: row.orderStatus,
        attributionBasis: row.attributionBasis,
        attributionLabel: BASIS_LABELS[row.attributionBasis] || BASIS_LABELS.unknown,
        channel: row.channel,
        currency: money.currency,
        countryCode: money.countryCode,
        currencySource: money.source,
        orderDate: toDateString(row.orderDate),
        createdAt: toIsoFromUnixSeconds(row.createTime),
        updatedAt: toIsoFromUnixSeconds(row.updateTime),
        units: toNumber(row.units),
        gmvOrderTotal: toNumber(row.gmvOrderTotal),
        gmvSubtotal: toNumber(row.gmvSubtotal),
        gmvSettled: toNumber(row.gmvSettled),
        shippingFee: toNumber(row.shippingFee),
        cancellations: toNumber(row.cancellations),
        syncedAt: row.syncedAt ? toDateString(row.syncedAt) : null,
        items: [],
      };
    });

    // 商品行一次取回来：按订单号批量查，避免逐单查（N+1）。
    const orderIds = rows.map((row) => row.orderId);
    if (orderIds.length) {
      const itemParams = [regionGroup, shopParam, orderIds];
      const itemsResult = await this.pool.query(
        `SELECT order_id AS "orderId",
                product_id AS "productId",
                sku_id AS "skuId",
                product_name AS "productName",
                sku_name AS "skuName",
                NULLIF(trim(raw_json->>'sku_image'), '') AS "imageUrl",
                quantity,
                unit_price AS "unitPrice",
                discount_amount AS "discountAmount"
           FROM tiktok_order_items
          WHERE region_group = $1
            AND ($2::text IS NULL OR shop_id = $2)
            AND order_id = ANY($3::text[])
          ORDER BY line_item_id`,
        itemParams,
      );
      const byOrder = new Map();
      for (const item of itemsResult.rows) {
        if (!byOrder.has(item.orderId)) byOrder.set(item.orderId, []);
        byOrder.get(item.orderId).push({
          productId: item.productId,
          skuId: item.skuId,
          productName: item.productName,
          skuName: item.skuName,
          imageUrl: item.imageUrl || null,
          quantity: toNumber(item.quantity),
          unitPrice: toNumber(item.unitPrice),
          discountAmount: toNumber(item.discountAmount),
        });
      }
      for (const row of rows) {
        row.items = byOrder.get(row.orderId) || [];
      }
    }
    for (const row of rows) {
      row.itemCount = row.items.length;
      row.skuCount = new Set(row.items.map(item => item.skuId || item.skuName).filter(Boolean)).size;
    }

    // ── 5. 组装汇总 ───────────────────────────────────────────────
    const byStatus = statusResult.rows
      .filter((row) => row && row.status)
      .map((row) => ({
        status: row.status,
        currency: row.currency || 'UNKNOWN',
        orders: Number(row.orders) || 0,
        amount: toNumber(row.amount) || 0,
      }));

    const byDay = dayResult.rows
      .filter((row) => row && row.date)
      .map((row) => ({
        date: toDateString(row.date),
        currency: row.currency || 'UNKNOWN',
        orders: Number(row.orders) || 0,
        paidOrders: Number(row.paid_orders) || 0,
        cancelledOrders: Number(row.cancelled_orders) || 0,
        gmv: toNumber(row.gmv) || 0,
      }));

    // ★ 币种汇总从 byStatus 推出来 —— 一次查询够用：
    //   营业额只算非取消的状态，取消的那一行金额不进营业额。
    const currencyMap = new Map();
    for (const row of byStatus) {
      const bucket = currencyMap.get(row.currency) || {
        currency: row.currency, amount: 0, orders: 0, paidOrders: 0,
      };
      bucket.orders += row.orders;
      if (row.status !== 'CANCELLED') {
        bucket.amount += row.amount;
        bucket.paidOrders += row.orders;
      }
      currencyMap.set(row.currency, bucket);
    }
    const byCurrency = [...currencyMap.values()].map((row) => ({
      currency: row.currency,
      amount: Number(row.amount.toFixed(2)),
      orders: row.orders,
      paidOrders: row.paidOrders,
      averageOrderValue: row.paidOrders
        ? Number((row.amount / row.paidOrders).toFixed(2))
        : null,
    }));

    const summaryRow = summaryResult.rows[0] || {};
    const ordersCount = Number(summaryRow.orders ?? total) || 0;
    const paidOrders = Number(summaryRow.paid_orders) || 0;
    const cancelledOrders = Number(summaryRow.cancelled_orders) || 0;
    const summaryGmv = toNumber(summaryRow.gmv_order_total) || 0;
    const revenue = toNumber(summaryRow.revenue) || 0;

    return {
      rows,
      total,
      page: currentPage,
      pageSize: limit,
      q: search,
      status: statusFilter,
      summary: {
        orders: ordersCount,
        paidOrders,
        cancelledOrders,
        cancelRate: ordersCount
          ? Number(((cancelledOrders / ordersCount) * 100).toFixed(2))
          : 0,
        units: toNumber(summaryRow.units) || 0,
        gmvOrderTotal: summaryGmv,
        revenue,
        ordersWithAmount: ordersCount - (Number(summaryRow.orders_without_amount) || 0),
        ordersWithoutAmount: Number(summaryRow.orders_without_amount) || 0,
        // ★ 客单价口径只有这一处：营业额 ÷ 已付款订单数。
        //   没有已付款订单时是 null（页面显示破折号），不是 0。
        averageOrderValue: paidOrders > 0
          ? Number((revenue / paidOrders).toFixed(2))
          : null,
        currency: summaryRow.currency || null,
      },
      byCurrency,
      byStatus,
      byDay,
    };
  }

  /**
   * 这一家店出现过的订单状态 —— 给筛选下拉用。
   *
   * 状态取值来自平台，不写死在代码里：平台加一个状态，
   * 这里不跟着改，筛选下拉就不会漏掉它。
   *
   * @param {object} options
   * @returns {Promise<Array<string>>}
   */
  async listOrderStatuses({ regionGroup, shopId } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    const result = await this.pool.query(
      `SELECT DISTINCT order_status
         FROM tiktok_orders
        WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)
          AND order_status IS NOT NULL
        ORDER BY order_status`,
      [regionGroup, shopId ? String(shopId) : null],
    );
    return result.rows.map((row) => String(row.order_status));
  }

  /**
   * 数据覆盖情况 —— 让页面能说清「哪些数据还没有」。
   *
   * 一个店铺授权了但从没同步过，和同步过但某天缺数据，是两回事。
   * 页面必须能分开说，否则用户会以为"没数据 = 没生意"。
   *
   * ★ 覆盖天数不能只数 tiktok_shop_daily 的日期：
   *   零订单的日子本来就不会有日汇总行（rebuildOrderDaily 只聚合有订单的日期），
   *   按行数算会把这类「确实没单」的日子误判成缺口。
   *   口径改为：区间内每一天，只要满足下面任一条就算已覆盖 ——
   *     1) 有日汇总行（报表里有数）；
   *     2) 日期在订单同步水位 completedThrough 之前、且在首单日之后，且当天没有订单（已同步、确实零单）；
   *   某天有订单却没有日汇总行（例如同步窗口边界漏建）不算覆盖，会进 missingDates 暴露出来。
   *
   * @param {object} options
   * @returns {Promise<object>}
   */
  async getDataCoverage({ regionGroup, shopId, startDate, endDate } = {}) {
    if (!regionGroup) throw new Error('regionGroup is required');
    const result = await this.pool.query(
      `WITH cal AS (
         SELECT generate_series($3::date, $4::date, interval '1 day')::date AS day
       ),
       daily AS (
         SELECT DISTINCT event_date AS day FROM tiktok_shop_daily
          WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)
            AND event_date BETWEEN $3::date AND $4::date
       ),
       order_days AS (
         SELECT DISTINCT order_date AS day FROM tiktok_orders
          WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)
            AND order_date BETWEEN $3::date AND $4::date
       ),
       watermark AS (
         SELECT MAX(CASE WHEN (cursor_json->>'completedThrough') ~ '^\\d{4}-\\d{2}-\\d{2}$'
                         THEN (cursor_json->>'completedThrough')::date END) AS through
           FROM tiktok_sync_state
          WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)
            AND endpoint_key = 'orderSearch'
       ),
       first_order AS (
         SELECT MIN(order_date) AS first_day FROM tiktok_orders
          WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)
       ),
       flags AS (
         SELECT cal.day,
                (cal.day IN (SELECT day FROM daily)
                 OR (cal.day NOT IN (SELECT day FROM order_days)
                     AND cal.day <= (SELECT through FROM watermark)
                     AND cal.day >= COALESCE((SELECT first_day FROM first_order), cal.day))) AS covered
           FROM cal
       )
       SELECT (SELECT COUNT(*)::int FROM tiktok_orders
                WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)
                  AND order_date BETWEEN $3::date AND $4::date) AS "orderCount",
              (SELECT COUNT(*)::int FROM tiktok_products
                WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)) AS "productCount",
              (SELECT COUNT(*)::int FROM flags WHERE covered) AS "coveredDayCount",
              (SELECT COUNT(*)::int FROM flags WHERE NOT covered) AS "missingDayCount",
              COALESCE((SELECT array_agg(to_char(day, 'YYYY-MM-DD') ORDER BY day) FROM flags WHERE NOT covered), ARRAY[]::text[]) AS "missingDates",
              (SELECT through FROM watermark) AS "syncedThrough",
              (SELECT COUNT(*)::int FROM tiktok_sync_state
                WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)) AS "syncStateCount",
              (SELECT MIN(order_date) FROM tiktok_orders
                WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)) AS "firstOrderDate",
              (SELECT MAX(order_date) FROM tiktok_orders
                WHERE region_group = $1 AND ($2::text IS NULL OR shop_id = $2)) AS "lastOrderDate"`,
      [regionGroup, shopId ? String(shopId) : null, startDate, endDate],
    );
    const row = result.rows[0] || {};
    const missingDates = Array.isArray(row.missingDates) ? row.missingDates.map(String) : [];
    return {
      orderCount: row.orderCount ?? 0,
      productCount: row.productCount ?? 0,
      coveredDayCount: row.coveredDayCount ?? 0,
      missingDayCount: row.missingDayCount ?? missingDates.length,
      missingDates,
      syncedThrough: toDateString(row.syncedThrough),
      syncStateCount: row.syncStateCount ?? 0,
      firstOrderDate: toDateString(row.firstOrderDate),
      lastOrderDate: toDateString(row.lastOrderDate),
      startDate,
      endDate,
    };
  }
}

module.exports = {
  ATTRIBUTION_BASES,
  BASIS_LABELS,
  REGION_TIME_ZONES,
  SETTLEMENT_SOURCE,
  SOURCE_LABELS,
  TikTokQueryRepository,
  UNKNOWN_CURRENCY,
  regionTimeZone,
  resolveDateRange,
  toDateString,
  toNumber,
};
