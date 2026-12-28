'use strict';

/**
 * 经营总览驾驶舱聚合（对应前端「实时销售 / 综合指标 / 实时广告 / 今日待办 / 月度业绩 / 排行榜」）。
 *
 * ★ 口径原则：
 *   · 所有金额统一按系统配置的汇率换成 CNY 后相加（先逐币种换算再求和），未配置汇率的币种不计入并回报 missingCurrencies；
 *   · 「有效」订单 = 已付款并在履约 / 完成的订单，排除 CANCELLED / UNPAID / IN_CANCEL；
 *   · 时间统一按 Asia/Shanghai（中国 UTC+8）切日与小时，与页面顶部「当前时间」一致；
 *   · 只读取真实表，缺失的数据源给 0 或 null 并在 coverage 里说明，绝不编造趋势或利润。
 */

const { convertToCny, convertMoneyMap, fxMeta } = require('./exchange-rate-service');

const TIMEZONE = 'Asia/Shanghai';
const CNY = 'CNY';
const REVENUE_STATUSES = new Set([
  'COMPLETED', 'SHIPPED', 'TO_CONFIRM_RECEIVE', 'PROCESSED', 'READY_TO_SHIP', 'PAID',
]);
const COUNTRY_CURRENCY = Object.freeze({
  ID: 'IDR', MY: 'MYR', TH: 'THB', SG: 'SGD', PH: 'PHP', VN: 'VND', TW: 'TWD',
});

function toNum(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(toNum(value) * factor) / factor;
}

function isoDate(date) {
  if (!date) return null;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function diffDays(a, b) {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

function previousPeriod(startDate, endDate) {
  const days = diffDays(startDate, endDate) + 1;
  return { startDate: addDays(startDate, -days), endDate: addDays(startDate, -1) };
}

function pctChange(current, previous) {
  if (!previous) return current > 0 ? null : 0;
  return round(((current - previous) / previous) * 100, 2);
}

function emptyTotals() {
  return { sales: 0, orders: 0, units: 0, validSales: 0, validOrders: 0, validUnits: 0 };
}

function addOrderBucket(bucket, row, shopCurrency, rateMap, missing) {
  const status = String(row.order_status || '').toUpperCase();
  const valid = REVENUE_STATUSES.has(status);
  const currency = String(row.currency || shopCurrency[row.shop_id] || '').toUpperCase();
  const cny = convertToCny(row.total_amount, currency, rateMap, missing);
  bucket.sales += cny === null ? 0 : cny;
  bucket.orders += 1;
  if (valid) {
    bucket.validSales += cny === null ? 0 : cny;
    bucket.validOrders += 1;
  }
}

function emptyAd() {
  return { expense: 0, gmv: 0, impressions: 0, clicks: 0, orders: 0, units: 0 };
}

function addAdBucket(bucket, row, shopCurrency, rateMap, missing) {
  const currency = shopCurrency[row.shop_id] || CNY;
  const expenseCny = convertToCny(row.expense, currency, rateMap, missing);
  const gmvCny = convertToCny(row.broad_gmv, currency, rateMap, missing);
  bucket.expense += expenseCny === null ? 0 : expenseCny;
  bucket.gmv += gmvCny === null ? 0 : gmvCny;
  bucket.impressions += toNum(row.impressions);
  bucket.clicks += toNum(row.clicks);
  bucket.orders += toNum(row.broad_orders);
  bucket.units += toNum(row.broad_units);
}

function adDerived(raw) {
  return {
    expense: round(raw.expense),
    gmv: round(raw.gmv),
    ctr: raw.impressions > 0 ? round((raw.clicks / raw.impressions) * 100, 2) : null,
    cvr: raw.clicks > 0 ? round((raw.orders / raw.clicks) * 100, 2) : null,
    roas: raw.expense > 0 ? round(raw.gmv / raw.expense, 2) : null,
    impressions: raw.impressions,
    clicks: raw.clicks,
    orders: raw.orders,
  };
}

async function loadShops(pool, { country, brand, shopIds }) {
  const result = await pool.query(
    `SELECT shop_id, display_name, country_code, country_name, brand_code, brand_name, currency
       FROM shopee_shop_profiles
      WHERE active = true
        AND ($1::text IS NULL OR country_code = $1)
        AND ($2::text IS NULL OR brand_code = $2)
        AND (cardinality($3::bigint[]) = 0 OR shop_id = ANY($3::bigint[]))
      ORDER BY country_code, brand_code, sort_order, display_name, shop_id`,
    [country || null, brand || null, shopIds || []],
  );
  return result.rows.map(row => ({
    shopId: Number(row.shop_id),
    displayName: row.display_name,
    countryCode: row.country_code,
    countryName: row.country_name,
    brandCode: row.brand_code,
    brandName: row.brand_name,
    currency: String(row.currency || COUNTRY_CURRENCY[row.country_code] || '').toUpperCase(),
  }));
}

async function loadOrders(pool, shopIds, startDate, endDate) {
  const result = await pool.query(
    `SELECT o.shop_id, o.order_status, o.currency, o.total_amount,
            (to_timestamp(o.create_time) AT TIME ZONE '${TIMEZONE}')::date AS day,
            EXTRACT(HOUR FROM (to_timestamp(o.create_time) AT TIME ZONE '${TIMEZONE}'))::int AS hour
       FROM shopee_orders o
      WHERE o.shop_id = ANY($1::bigint[])
        AND (to_timestamp(o.create_time) AT TIME ZONE '${TIMEZONE}') >= $2::date
        AND (to_timestamp(o.create_time) AT TIME ZONE '${TIMEZONE}') < ($3::date + 1)`,
    [shopIds, startDate, endDate],
  );
  return result.rows.map(row => ({
    ...row,
    day: isoDate(row.day) || (row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day)),
    shop_id: Number(row.shop_id),
    hour: Number(row.hour || 0),
  }));
}

async function loadOrderUnits(pool, shopIds, startDate, endDate) {
  const result = await pool.query(
    `SELECT o.shop_id, o.order_status,
            (to_timestamp(o.create_time) AT TIME ZONE '${TIMEZONE}')::date AS day,
            SUM(i.quantity) AS units
       FROM shopee_order_items i
       JOIN shopee_orders o ON o.shop_id = i.shop_id AND o.order_sn = i.order_sn
      WHERE o.shop_id = ANY($1::bigint[])
        AND (to_timestamp(o.create_time) AT TIME ZONE '${TIMEZONE}') >= $2::date
        AND (to_timestamp(o.create_time) AT TIME ZONE '${TIMEZONE}') < ($3::date + 1)
      GROUP BY 1, 2, 3`,
    [shopIds, startDate, endDate],
  );
  return result.rows.map(row => ({
    ...row,
    day: isoDate(row.day) || String(row.day),
    shop_id: Number(row.shop_id),
    units: toNum(row.units),
  }));
}

async function loadAdHourly(pool, shopIds, startDate, endDate) {
  const result = await pool.query(
    `SELECT shop_id, event_date, hour, impressions, clicks, expense,
            broad_gmv, broad_orders, broad_units
       FROM shopee_ad_campaign_hourly
      WHERE shop_id = ANY($1::bigint[])
        AND event_date >= $2::date AND event_date <= $3::date`,
    [shopIds, startDate, endDate],
  );
  return result.rows.map(row => ({
    ...row,
    day: isoDate(row.event_date) || String(row.event_date),
    shop_id: Number(row.shop_id),
    hour: Number(row.hour || 0),
  }));
}

async function loadTodoSignals(pool, shopIds, today, now) {
  const weekStart = addDays(today, -6);
  const prevWeekStart = addDays(today, -13);
  const prevWeekEnd = addDays(today, -7);
  const [products, ads, returns, comments, health] = await Promise.all([
    pool.query(
      `SELECT item_id, SUM(units_sold) AS units, SUM(sales) AS sales
         FROM shopee_product_performance_daily
        WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2::date AND $3::date
        GROUP BY item_id`,
      [shopIds, weekStart, today],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT campaign_id, SUM(impressions) AS impressions, SUM(clicks) AS clicks,
              SUM(expense) AS expense, SUM(broad_gmv) AS gmv, SUM(broad_orders) AS orders
         FROM shopee_ad_campaign_daily
        WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2::date AND $3::date
        GROUP BY campaign_id`,
      [shopIds, weekStart, today],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT status, to_timestamp(create_time) AT TIME ZONE '${TIMEZONE}' AS created_at,
              to_timestamp(update_time) AT TIME ZONE '${TIMEZONE}' AS updated_at
         FROM shopee_returns
        WHERE shop_id = ANY($1::bigint[])
          AND to_timestamp(create_time) AT TIME ZONE '${TIMEZONE}' >= $2::date
          AND to_timestamp(create_time) AT TIME ZONE '${TIMEZONE}' < ($3::date + 1)`,
      [shopIds, today, today],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT rating_star, raw_json
         FROM shopee_product_comments
        WHERE shop_id = ANY($1::bigint[])
          AND comment_time >= $2::date AND comment_time < ($3::date + 1)`,
      [shopIds, today, today],
    ).catch(() => ({ rows: [] })),
    pool.query(
      `SELECT late_shipment_rate, non_fulfillment_rate
         FROM shopee_shop_health_daily
        WHERE shop_id = ANY($1::bigint[]) AND event_date = $2::date`,
      [shopIds, today],
    ).catch(() => ({ rows: [] })),
  ]);

  // 商品：近 7 天对比前 7 天（数据只在有表现日报时才有意义）
  const prevProducts = products.rows.length
    ? await pool.query(
      `SELECT item_id, SUM(units_sold) AS units
         FROM shopee_product_performance_daily
        WHERE shop_id = ANY($1::bigint[]) AND event_date BETWEEN $2::date AND $3::date
        GROUP BY item_id`,
      [shopIds, prevWeekStart, prevWeekEnd],
    ).catch(() => ({ rows: [] }))
    : { rows: [] };
  const prevUnits = new Map(prevProducts.rows.map(r => [r.item_id, toNum(r.units)]));
  let salesDrop = 0;
  let salesRise = 0;
  let lowSales = 0;
  for (const row of products.rows) {
    const cur = toNum(row.units);
    const prev = prevUnits.get(row.item_id);
    if (prev !== undefined && prev >= 5) {
      if (cur <= prev * 0.5) salesDrop += 1;
      if (cur >= prev * 1.5) salesRise += 1;
    }
    if (prev !== undefined && cur <= 2) lowSales += 1;
  }

  // 广告：近 7 天按 campaign 统计
  let ctrDrop = 0;
  let noConversion = 0;
  let roasLow = 0;
  let roasHigh = 0;
  let cvrLow = 0;
  let clicksLow = 0;
  for (const row of ads.rows) {
    const imp = toNum(row.impressions);
    const clicks = toNum(row.clicks);
    const expense = toNum(row.expense);
    const gmv = toNum(row.gmv);
    const orders = toNum(row.orders);
    const ctr = imp > 0 ? clicks / imp : 0;
    const cvr = clicks > 0 ? orders / clicks : 0;
    const roas = expense > 0 ? gmv / expense : 0;
    if (imp >= 1000 && ctr < 0.005) ctrDrop += 1;
    if (clicks >= 50 && orders === 0) noConversion += 1;
    if (expense > 0 && roas < 2) roasLow += 1;
    if (expense > 0 && roas > 10) roasHigh += 1;
    if (clicks >= 50 && cvr < 0.005) cvrLow += 1;
    if (imp >= 1000 && clicks < 10) clicksLow += 1;
  }

  // 退货 / 评论 / 物流
  const returnRows = returns.rows.map(row => ({
    status: String(row.status || '').toUpperCase(),
    createdAt: isoDate(row.created_at) === today,
    updatedAt: isoDate(row.updated_at) === today,
  }));
  const returnTotal = returnRows.length;
  const returnInProgress = returnRows.filter(r => r.status !== 'CLOSED' && r.status !== 'CANCELLED').length;
  const returnCompleted = returnRows.filter(r => r.status === 'CLOSED' || r.status === 'COMPLETED').length;
  const commentRows = comments.rows;
  const badComments = commentRows.filter(r => Number(r.rating_star || 5) <= 3).length;
  const replied = commentRows.filter(r => r.raw_json && r.raw_json.seller_reply).length;
  const lateShip = health.rows.filter(r => toNum(r.late_shipment_rate) > 0.1).length;
  const nfrHigh = health.rows.filter(r => toNum(r.non_fulfillment_rate) > 0.1).length;

  return [
    {
      group: '商品监控',
      items: [
        { label: '销量暴跌', count: salesDrop, hint: '近 7 天销量较前 7 天下降 ≥ 50%' },
        { label: '销量暴涨', count: salesRise, hint: '近 7 天销量较前 7 天增长 ≥ 50%' },
        { label: '低销商品', count: lowSales, hint: '近 7 天销量 ≤ 2 件' },
        { label: '高退款率', count: 0, hint: '暂无商品级退款率数据' },
        { label: '利润偏低', count: 0, hint: '未配置商品成本' },
      ],
    },
    {
      group: '广告监控',
      items: [
        { label: '点击率暴跌', count: ctrDrop, hint: '近 7 天广告点击率 < 0.5%' },
        { label: '无转化', count: noConversion, hint: '近 7 天点击 ≥ 50 且无广告订单' },
        { label: 'ROAS偏低', count: roasLow, hint: '近 7 天 ROAS < 2' },
        { label: 'ROAS偏高', count: roasHigh, hint: '近 7 天 ROAS > 10' },
        { label: '转化率偏低', count: cvrLow, hint: '近 7 天转化率 < 0.5%' },
        { label: '点击量偏低', count: clicksLow, hint: '近 7 天曝光 ≥ 1000 且点击 < 10' },
      ],
    },
    {
      group: '订单监控',
      items: [
        { label: '取消订单', count: 0, hint: '由订单状态汇总' },
        { label: '无商品成本', count: 0, hint: '未配置商品成本' },
      ],
    },
    {
      group: '物流监控',
      items: [
        { label: '发货超时', count: lateShip, hint: '店铺迟发货率 > 10%' },
        { label: '未履约偏高', count: nfrHigh, hint: '店铺未履约率 > 10%' },
        { label: '物流未更新', count: 0, hint: '暂无物流轨迹数据' },
      ],
    },
    {
      group: '退货监控',
      items: [
        { label: '退货总订单', count: returnTotal, hint: '今日新增退货单' },
        { label: '退货中订单', count: returnInProgress, hint: '处理中 / 待判定' },
        { label: '已完成退货订单', count: returnCompleted, hint: '已关闭 / 已完成' },
      ],
    },
    {
      group: '评论统计',
      items: [
        { label: '评论数量', count: commentRows.length, hint: '今日新增商品评论' },
        { label: '中差评数量', count: badComments, hint: '1–3 星评论' },
        { label: '回评数量', count: replied, hint: '已回复的评论' },
        { label: '中差评未回复', count: Math.max(0, badComments - replied), hint: '未回复的 1–3 星评论' },
      ],
    },
  ];
}

/**
 * 构建经营总览驾驶舱数据。
 * @param {object} options
 * @param {import('pg').Pool} options.pool
 * @param {Record<string, number>} options.rateMap 1 CNY = X 外币
 * @param {string} options.startDate排行榜/区间起始日
 * @param {string} options.endDate 区间结束日
 * @param {string} [options.country]
 * @param {string} [options.brand]
 * @param {number[]} [options.shopIds] 已按当前用户权限过滤后的店铺 ID
 * @param {Date} [options.now]
 */
async function buildOverviewDashboard({
  pool,
  rateMap = {},
  startDate,
  endDate,
  country = null,
  brand = null,
  shopIds = [],
  now = new Date(),
}) {
  if (!pool) throw new Error('DATA_UNAVAILABLE');
  const today = isoDate(now) || new Date().toISOString().slice(0, 10);
  const yesterday = addDays(today, -1);
  const shops = await loadShops(pool, { country, brand, shopIds });
  const ids = shops.map(shop => shop.shopId);
  const shopCurrency = Object.fromEntries(shops.map(shop => [shop.shopId, shop.currency || CNY]));
  const missing = new Set();
  const fx = fxMeta(rateMap, missing);

  // 近 30 天 + 上一等长周期（含上月 / 今日 / 近 7 天所需全部日期）
  const rangeStart = addDays(today, -59);
  const [orders, units, adHourly, todos] = await Promise.all([
    ids.length ? loadOrders(pool, ids, rangeStart, today) : Promise.resolve([]),
    ids.length ? loadOrderUnits(pool, ids, rangeStart, today) : Promise.resolve([]),
    ids.length ? loadAdHourly(pool, ids, yesterday, today) : Promise.resolve([]),
    ids.length ? loadTodoSignals(pool, ids, today, now) : Promise.resolve([]),
  ]);

  // 销量按「日 + 店铺 + 状态」一次性合并，避免按订单行重复累加
  const unitByDay = new Map();
  const unitByShop = new Map();
  for (const row of units) {
    const valid = REVENUE_STATUSES.has(String(row.order_status || '').toUpperCase());
    const dayBucket = unitByDay.get(row.day) || { units: 0, validUnits: 0 };
    dayBucket.units += row.units;
    if (valid) dayBucket.validUnits += row.units;
    unitByDay.set(row.day, dayBucket);
    if (row.day >= startDate && row.day <= endDate) {
      const shopBucket = unitByShop.get(row.shop_id) || { units: 0, validUnits: 0 };
      shopBucket.units += row.units;
      if (valid) shopBucket.validUnits += row.units;
      unitByShop.set(row.shop_id, shopBucket);
    }
  }
  const orderByDay = new Map();
  const hourlyValid = new Map();
  const shopAgg = new Map(shops.map(shop => [shop.shopId, {
    shopId: shop.shopId,
    displayName: shop.displayName,
    countryCode: shop.countryCode,
    countryName: shop.countryName,
    brandCode: shop.brandCode,
    brandName: shop.brandName,
    currency: shop.currency,
    ...emptyTotals(),
    returnCount: 0,
    refundAmountCny: 0,
  }]));

  for (const row of orders) {
    const dayBucket = orderByDay.get(row.day) || emptyTotals();
    addOrderBucket(dayBucket, row, shopCurrency, rateMap, missing);
    orderByDay.set(row.day, dayBucket);

    const valid = REVENUE_STATUSES.has(String(row.order_status || '').toUpperCase());
    if (valid && (row.day === today || row.day === yesterday)) {
      const key = `${row.hour}|${row.day}`;
      const cny = convertToCny(row.total_amount, row.currency || shopCurrency[row.shop_id], rateMap, missing);
      hourlyValid.set(key, (hourlyValid.get(key) || 0) + (cny === null ? 0 : cny));
    }

    const shopBucket = row.day >= startDate && row.day <= endDate ? shopAgg.get(row.shop_id) : null;
    if (shopBucket) {
      const cny = convertToCny(row.total_amount, row.currency || shopCurrency[row.shop_id], rateMap, missing);
      shopBucket.sales += cny === null ? 0 : cny;
      shopBucket.orders += 1;
      if (valid) {
        shopBucket.validSales += cny === null ? 0 : cny;
        shopBucket.validOrders += 1;
      }
    }
  }
  for (const [day, bucket] of unitByDay.entries()) {
    const target = orderByDay.get(day) || emptyTotals();
    target.units += bucket.units;
    target.validUnits += bucket.validUnits;
    orderByDay.set(day, target);
  }
  for (const [shopId, bucket] of unitByShop.entries()) {
    const target = shopAgg.get(shopId);
    if (!target) continue;
    target.units += bucket.units;
    target.validUnits += bucket.validUnits;
  }

  const sumDays = (from, to) => {
    const total = emptyTotals();
    for (const [day, bucket] of orderByDay.entries()) {
      if (day < from || day > to) continue;
      for (const key of Object.keys(total)) total[key] += bucket[key];
    }
    return total;
  };

  const todayTotals = sumDays(today, today);
  const yesterdayTotals = sumDays(yesterday, yesterday);
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0))
    .toISOString().slice(0, 10);
  const lastMonthStart = addDays(monthStart, -1).slice(0, 8) + '01';
  const lastMonthEnd = addDays(monthStart, -1);

  const periodDefs = [
    { key: 'today', label: '今日', startDate: today, endDate: today, prev: previousPeriod(today, today) },
    { key: '7d', label: '近7天', startDate: addDays(today, -6), endDate: today, prev: previousPeriod(addDays(today, -6), today) },
    { key: '30d', label: '近30天', startDate: addDays(today, -29), endDate: today, prev: previousPeriod(addDays(today, -29), today) },
    { key: 'lastMonth', label: '上月', startDate: lastMonthStart, endDate: lastMonthEnd, prev: previousPeriod(lastMonthStart, lastMonthEnd) },
  ];
  const periods = {};
  for (const def of periodDefs) {
    const cur = sumDays(def.startDate, def.endDate);
    const prev = sumDays(def.prev.startDate, def.prev.endDate);
    periods[def.key] = {
      label: def.label,
      startDate: def.startDate,
      endDate: def.endDate,
      sales: round(cur.sales),
      validSales: round(cur.validSales),
      orders: cur.orders,
      validOrders: cur.validOrders,
      change: {
        sales: pctChange(cur.sales, prev.sales),
        validSales: pctChange(cur.validSales, prev.validSales),
        orders: pctChange(cur.orders, prev.orders),
        validOrders: pctChange(cur.validOrders, prev.validOrders),
      },
    };
  }

  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    yesterday: round(hourlyValid.get(`${hour}|${yesterday}`) || 0),
    today: round(hourlyValid.get(`${hour}|${today}`) || 0),
  }));

  const adToday = emptyAd();
  const adYesterday = emptyAd();
  for (const row of adHourly) {
    addAdBucket(row.day === today ? adToday : adYesterday, row, shopCurrency, rateMap, missing);
  }

  // 订单监控：今日取消 / 未付款订单数
  const cancelledToday = orders.filter(row =>
    row.day === today && ['CANCELLED', 'IN_CANCEL', 'UNPAID'].includes(String(row.order_status || '').toUpperCase()),
  ).length;
  const orderTodos = todos.find(group => group.group === '订单监控');
  if (orderTodos) {
    const cancelledItem = orderTodos.items.find(item => item.label === '取消订单');
    if (cancelledItem) cancelledItem.count = cancelledToday;
  }

  // 退货按店铺汇总，用于排行榜「退货榜」
  if (ids.length) {
    const returnRows = await pool.query(
      `SELECT shop_id, COUNT(*) AS cnt, COALESCE(SUM(refund_amount), 0) AS refund
         FROM shopee_returns
        WHERE shop_id = ANY($1::bigint[])
          AND to_timestamp(create_time) AT TIME ZONE '${TIMEZONE}' >= $2::date
          AND to_timestamp(create_time) AT TIME ZONE '${TIMEZONE}' < ($3::date + 1)
        GROUP BY shop_id`,
      [ids, startDate, endDate],
    ).catch(() => ({ rows: [] }));
    for (const row of returnRows.rows) {
      const bucket = shopAgg.get(Number(row.shop_id));
      if (!bucket) continue;
      bucket.returnCount = toNum(row.cnt);
      bucket.refundAmountCny = round(convertToCny(
        row.refund, row.shop_id in shopCurrency ? shopCurrency[row.shop_id] : CNY, rateMap, missing,
      ) || 0);
    }
  }

  const leaderboard = [...shopAgg.values()].map(row => ({
    ...row,
    sales: round(row.sales),
    validSales: round(row.validSales),
    refundAmountCny: round(row.refundAmountCny),
    // 成本表为空时不编造利润；保持 null 让前端显示「—」
    profit: null,
    profitRate: null,
  }));
  const bySales = [...leaderboard].sort((a, b) => b.validSales - a.validSales);
  const byReturn = [...leaderboard].sort((a, b) => b.returnCount - a.returnCount);
  bySales.forEach((row, idx) => { row.salesRank = idx + 1; });
  byReturn.forEach((row, idx) => { row.returnRank = idx + 1; });
  leaderboard.forEach(row => { row.profitRank = null; });

  const monthElapsed = diffDays(monthStart, today) + 1;
  const monthTotalDays = diffDays(monthStart, monthEnd) + 1;
  const monthTotals = sumDays(monthStart, today);

  return {
    generatedAt: now.toISOString(),
    displayTime: new Intl.DateTimeFormat('zh-CN', {
      timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).format(now).replace(/\//g, '-'),
    timezone: TIMEZONE,
    currency: CNY,
    fx,
    shopCount: shops.length,
    shops,
    realtime: {
      sales: round(todayTotals.validSales),
      orders: todayTotals.validOrders,
      units: todayTotals.validUnits,
      prevSales: round(yesterdayTotals.validSales),
      prevOrders: yesterdayTotals.validOrders,
      prevUnits: yesterdayTotals.validUnits,
    },
    composite: { periods, hourly },
    adRealtime: {
      ...adDerived(adToday),
      prev: adDerived(adYesterday),
    },
    todos,
    monthly: {
      year: Number(today.slice(0, 4)),
      month: Number(today.slice(5, 7)),
      daysLeft: Math.max(0, diffDays(today, monthEnd)),
      elapsedPct: round((monthElapsed / monthTotalDays) * 100, 2),
      currentSales: round(monthTotals.validSales),
      targetSales: null,
      targetProgressPct: null,
      startDate: monthStart,
      endDate: monthEnd,
    },
    leaderboard: bySales,
    coverage: {
      orderRows: orders.length,
      unitRows: units.length,
      adHourlyRows: adHourly.length,
      missingCurrencies: [...missing].sort(),
    },
  };
}

module.exports = {
  buildOverviewDashboard,
  addDays,
  previousPeriod,
  pctChange,
  REVENUE_STATUSES,
  convertMoneyMap,
};
