'use strict';

/**
 * 订单地区分布 —— 把两个平台的订单按「国家 / 省份」聚合。
 *
 * ★ 口径先说清楚，免得读者把两家的数当成一件事：
 *   · Shopee 订单的 raw_json.region 只有**国家码**（ID / MY / TH / SG），
 *     没有省 / 市 —— 所以 Shopee 只出现在「国家」这一层。
 *   · TikTok 订单的 recipient_address.district_info 有 L0(国家) / L1(省)，
 *     所以「省份」这一层只有 TikTok 的数据。
 *   · 两个平台的订单数、销量可以相加（都是「笔 / 件」）；
 *     **销售额按币种分开** —— IDR 加 MYR 什么都不是。
 *   · 没拿到收货地区的 TikTok 订单（取消 / 未付款单平台会清空地址），用店铺 region 兜底；
 *     店铺也没国家才计入 unknown，页面会说明回填与未标注各有多少。
 *
 * ★ 本模块只做「读 + 聚合」，不写库，也不猜任何字段。
 */

/** Shopee：算营业额的状态（沿用 /orders/summary 的口径）。 */
const SHOPEE_REVENUE_STATUSES = new Set([
  'COMPLETED', 'SHIPPED', 'TO_CONFIRM_RECEIVE',
  'PROCESSED', 'READY_TO_SHIP', 'PAID',
]);
const SHOPEE_CANCELLED_STATUSES = new Set(['CANCELLED', 'IN_CANCEL']);

/** TikTok：已付款并在履约 / 完成的状态算营业额；UNPAID / CANCELLED 不算。 */
const TIKTOK_REVENUE_STATUSES = new Set([
  'COMPLETED', 'DELIVERED', 'IN_TRANSIT',
  'AWAITING_SHIPMENT', 'AWAITING_COLLECTION',
]);
const TIKTOK_CANCELLED_STATUSES = new Set(['CANCELLED']);

const COUNTRY_NAMES = {
  ID: '印度尼西亚', MY: '马来西亚', TH: '泰国', SG: '新加坡',
  PH: '菲律宾', VN: '越南', BR: '巴西', MX: '墨西哥', RU: '俄罗斯',
};

function countryName(code) {
  if (!code) return '未标注地区';
  return COUNTRY_NAMES[code] || code;
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 把「|币种」为单位的金额累加到 bucket。 */
function addMoney(bucket, currency, amount) {
  const code = currency || 'UNKNOWN';
  const value = toNumber(amount);
  if (value === null) return;
  bucket[code] = Number.isFinite(bucket[code]) ? bucket[code] + value : value;
}

/** 新的一组计数。 */
function blankBucket() {
  return {
    orders: 0, units: 0, revenueOrders: 0,
    cancelledOrders: 0, moneyByCurrency: {},
  };
}

/** 把一组计数落到 Map 里（按 key 累加）。 */
function accumulate(map, key, patch) {
  const bucket = map.get(key) || blankBucket();
  bucket.orders += patch.orders || 0;
  bucket.units += patch.units || 0;
  bucket.revenueOrders += patch.revenueOrders || 0;
  bucket.cancelledOrders += patch.cancelledOrders || 0;
  for (const [currency, amount] of Object.entries(patch.moneyByCurrency || {})) {
    addMoney(bucket.moneyByCurrency, currency, amount);
  }
  map.set(key, bucket);
}

/** Shopee 订单的销量：item_list 里每一行的 model_quantity_purchased。 */
function shopeeUnits(raw) {
  const items = raw && Array.isArray(raw.item_list) ? raw.item_list : [];
  let units = 0;
  for (const item of items) {
    const qty = toNumber(item && item.model_quantity_purchased);
    if (qty !== null && qty > 0) units += qty;
  }
  return units;
}

/** TikTok 的 L0(国家) / L1(省)，从 district_info 里按 address_level 取。 */
function tiktokDistrict(raw) {
  const address = raw && raw.recipient_address;
  const list = address && Array.isArray(address.district_info) ? address.district_info : [];
  let country = null;
  let province = null;
  for (const entry of list) {
    if (!entry) continue;
    if (entry.address_level === 'L0' && !country) {
      country = entry.iso_code || entry.address_name || null;
    }
    if (entry.address_level === 'L1' && !province) {
      province = entry.address_name || null;
    }
  }
  return { country, province };
}

/**
 * 聚合两个平台的订单。
 *
 * @param {object} options
 * @param {Array<object>} options.shopeeRows Shopee 订单（create_time / order_status / currency / total_amount / raw_json）
 * @param {Array<object>} options.tiktokRows TikTok 订单（order_date / order_status / currency / gmv_order_total / units / raw_json）
 * @returns {object} { countries, provinces, coverage }
 */
function aggregateOrderRegions({ shopeeRows = [], tiktokRows = [], tiktokShops = [] } = {}) {
  const countries = new Map();   // key: 国家码
  const provinces = new Map();   // key: `国家|省份`
  // ★ 店铺国家兜底：取消 / 未付款的 TikTok 订单，平台会把 recipient_address 整个清空
  //   （region_code、district_info 全为空），但授权店铺本身带 region（ID / MY / TH…）。
  //   这类单按店铺国家归回对应市场，不再错误地落进「未标注地区」。
  const shopRegions = new Map(
    tiktokShops
      .filter(shop => shop && /^[A-Z]{2}$/.test(String(shop.region || shop.countryCode || '').trim().toUpperCase()))
      .map(shop => [
        `${String(shop.regionGroup || 'ROW')}|${String(shop.shopId)}`,
        String(shop.region || shop.countryCode).trim().toUpperCase(),
      ]),
  );
  const coverage = {
    shopeeOrders: 0, tiktokOrders: 0,
    shopeeWithoutRegion: 0, tiktokWithoutDistrict: 0,
    tiktokFilledByShopRegion: 0, tiktokWithoutCountry: 0,
  };

  // ---- Shopee：只有国家级 ----
  for (const row of shopeeRows) {
    coverage.shopeeOrders += 1;
    const raw = row.raw_json || {};
    const code = String(raw.region || '').trim().toUpperCase() || null;
    const status = String(row.order_status || '').toUpperCase();
    const isRevenue = SHOPEE_REVENUE_STATUSES.has(status);
    const isCancelled = SHOPEE_CANCELLED_STATUSES.has(status);
    const money = {};
    if (isRevenue) addMoney(money, row.currency, row.total_amount);

    const patch = {
      orders: 1,
      units: shopeeUnits(raw),
      revenueOrders: isRevenue ? 1 : 0,
      cancelledOrders: isCancelled ? 1 : 0,
      moneyByCurrency: money,
    };
    accumulate(countries, code || 'UNKNOWN', patch);
    if (!code) coverage.shopeeWithoutRegion += 1;
  }

  // ---- TikTok：国家级 + 省级 ----
  for (const row of tiktokRows) {
    coverage.tiktokOrders += 1;
    const { country: addressCountry, province } = tiktokDistrict(row.raw_json);
    // 优先用订单里的收货国家；平台没给（取消 / 未付款单常见）时用店铺国家兜底。
    const shopRegion = shopRegions.get(`${String(row.region_group || 'ROW')}|${String(row.shop_id)}`)
      || String(row.shopRegion || '').trim().toUpperCase();
    const country = addressCountry || (/^[A-Z]{2}$/.test(shopRegion) ? shopRegion : null);
    if (!addressCountry && country) coverage.tiktokFilledByShopRegion += 1;
    if (!country) coverage.tiktokWithoutCountry += 1;
    const status = String(row.order_status || '').toUpperCase();
    const isRevenue = TIKTOK_REVENUE_STATUSES.has(status);
    const isCancelled = TIKTOK_CANCELLED_STATUSES.has(status);
    const money = {};
    if (isRevenue) addMoney(money, row.currency, row.gmv_order_total);
    const units = toNumber(row.units) || 0;

    const patch = {
      orders: 1,
      units,
      revenueOrders: isRevenue ? 1 : 0,
      cancelledOrders: isCancelled ? 1 : 0,
      moneyByCurrency: money,
    };
    accumulate(countries, country || 'UNKNOWN', patch);
    if (province) {
      accumulate(provinces, `${country || 'UNKNOWN'}|${province}`, patch);
    } else {
      coverage.tiktokWithoutDistrict += 1;
    }
  }

  const materialize = (map, keyOf, labelOf) => [...map.entries()].map(([key, bucket]) => {
    const [countryCode] = keyOf(key);
    const cancelRate = bucket.orders
      ? Number(((bucket.cancelledOrders / bucket.orders) * 100).toFixed(2))
      : null;
    return {
      key,
      countryCode: countryCode === 'UNKNOWN' ? null : countryCode,
      label: labelOf(key),
      orders: bucket.orders,
      units: bucket.units,
      revenueOrders: bucket.revenueOrders,
      cancelledOrders: bucket.cancelledOrders,
      cancelRate,
      moneyByCurrency: bucket.moneyByCurrency,
    };
  }).sort((a, b) => b.orders - a.orders || a.label.localeCompare(b.label, 'zh-CN'));

  return {
    countries: materialize(
      countries,
      key => [key],
      key => countryName(key === 'UNKNOWN' ? null : key),
    ),
    provinces: materialize(
      provinces,
      key => key.split('|'),
      key => {
        const [code, province] = key.split('|');
        return `${countryName(code === 'UNKNOWN' ? null : code)} · ${province}`;
      },
    ),
    coverage,
  };
}

/**
 * 从库里读指定区间的订单并聚合。
 *
 * ★ Shopee 按 create_time（下单时间）过滤，与订单统计页一致；
 *   TikTok 按 order_date（平台给的下单日）过滤。
 * ★ 只取聚合需要的列 —— raw_json 很大，但地区与销量在里面，必须取。
 */
async function loadOrderRegions({ pool, shopIds = [], tiktokShops = [], startDate, endDate, timezone = 'UTC' }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  if (!startDate || !endDate) throw new Error('startDate / endDate are required');

  let shopeeRows = [];
  if (shopIds.length) {
    const result = await pool.query(
      `SELECT order_status, currency, total_amount, raw_json
         FROM shopee_orders
        WHERE shop_id = ANY($1::bigint[])
          AND (to_timestamp(create_time) AT TIME ZONE $2)::date BETWEEN $3::date AND $4::date`,
      [shopIds.map(Number), timezone || 'UTC', startDate, endDate],
    );
    shopeeRows = result.rows;
  }

  let tiktokRows = [];
  if (tiktokShops.length) {
    // shop_id 在 tiktok 里是字符串，且可能跨 region_group —— 用 (region_group, shop_id) 元组匹配。
    const tuples = tiktokShops.map(row => [String(row.regionGroup || 'ROW'), String(row.shopId)]);
    const groups = [...new Set(tuples.map(t => t[0]))];
    const ids = [...new Set(tuples.map(t => t[1]))];
    const result = await pool.query(
      `SELECT region_group, shop_id, order_status, currency, gmv_order_total, units, raw_json
         FROM tiktok_orders
        WHERE region_group = ANY($1::text[])
          AND shop_id = ANY($2::text[])
          AND order_date BETWEEN $3::date AND $4::date`,
      [groups, ids, startDate, endDate],
    );
    tiktokRows = result.rows;
  }

  return aggregateOrderRegions({ shopeeRows, tiktokRows, tiktokShops });
}

module.exports = {
  aggregateOrderRegions,
  loadOrderRegions,
  countryName,
  SHOPEE_REVENUE_STATUSES,
  TIKTOK_REVENUE_STATUSES,
};
