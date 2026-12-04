'use strict';

/**
 * 把卖家中心导出的访客数据读进来。
 *
 * ★ 为什么要有这条通道 ——
 *   平台的开放接口**取不到**访客数据。
 *   实测过两个应用类别（2026-12-03）：
 *   后台的 Marketing 类答「这个应用类别没有这个接口的权限」，
 *   ERP System 类答 404（这个接口的适用范围是巴西，
 *   我们的店在印尼与马来西亚）。
 *   而那个本该给店铺营业额与访客的端点，平台上压根不存在。
 *   → 访客数据只存在于卖家中心的导出里，那就从那里读。
 *
 * ★ 解析已经有人做好了 ——
 *   `src/import/seller-centre.js` 能读卖家中心的报表，
 *   而且是按卖家中心的写法读的：
 *   印尼的写法是点当千分位、逗号当小数点，
 *   广告报表反过来，各有各的规矩。
 *   这里不重写一遍，只把它读出来的东西用起来。
 *
 * ★ 覆盖要先说 ——
 *   导入是**覆盖**那几天的，不是加上去。
 *   而覆盖掉的是上一次导进来的数 ——
 *   读者得先知道自己盖掉了什么，
 *   所以导入前要把「哪几天会变」摆出来，让他确认。
 */

const { parseShopOrderSheets, shopFromFileName } = require('./import/seller-centre');

/**
 * 报表里能读出访客相关数的那张表。
 *
 * ★ 三个表各说一件事 ——
 *   已下单、已确认、已付款。
 *   访客数在这三张表里是一样的（那是店的事，不跟订单状态走），
 *   销售额不是 —— 所以销售额取已付款的那张，
 *   访客数取任意一张（取有访客的那张）。
 */
const ORDER_STATUS_FOR_SALES = 'PAID';

/**
 * 读一份报表，看它说了什么。
 *
 * @param {Buffer} buffer 文件内容
 * @param {string} fileName 文件名（用来认是哪家店）
 * @returns {{days: object[], username: string|null, sheets: string[]}}
 */
function readTrafficReport(buffer, fileName) {
  const XLSX = require('xlsx');
  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  } catch (error) {
    const failure = new Error('这份文件读不出来 —— 要是卖家中心导出的报表，试试重新导出');
    failure.code = 'REPORT_NOT_READABLE';
    throw failure;
  }
  const sheets = parseShopOrderSheets(workbook);
  const identified = shopFromFileName(fileName);

  // ★ 一份读不出东西的文件要说清楚，而不是安静地返回「零天」 ——
  //   xlsx 读一段文字不会报错，它读出一个空的工作簿。
  //   于是读者传错了文件（存成网页的、传了 PDF、传了别的报表），
  //   页面只会说「这份报表没有数据」——
  //   而他说的是「我导出来就是这样的」。
  //   所以工作簿里一张表都没有，就当它读不出来。
  if (!workbook.SheetNames || !workbook.SheetNames.length) {
    const failure = new Error('这份文件读不出来 —— 要是卖家中心导出的报表，试试重新导出');
    failure.code = 'REPORT_NOT_READABLE';
    throw failure;
  }

  // ★ 工作簿有表，但一张都不是订单表 ——
  //   那是别的报表（广告的、商品的），不是访客报表。
  //   说清楚「这份里没有访客数据」，比说「零天」有用得多。
  if (!sheets.length) {
    const failure = new Error(
      `这份文件里没有访客数据 —— 里面的表是「${workbook.SheetNames.join('、')}」，`
      + '访客数据在卖家中心的店铺数据（Shop Statistics）报表里',
    );
    failure.code = 'REPORT_HAS_NO_TRAFFIC_SHEET';
    throw failure;
  }

  // ★ 三张表按天各写一行 ——
  //   表里一行对应一个订单状态（已下单 / 已确认 / 已付款），
  //   而库里也是这么存的：一行是「某天、某个状态」。
  //   访客数三张表里是一样的 —— 那是店的事，不跟订单状态走 ——
  //   所以每行都带上它。
  const byDate = new Map();
  for (const sheet of sheets) {
    for (const day of sheet.days || []) {
      const key = `${day.eventDate}|${sheet.orderStatus}`;
      const existing = byDate.get(key) || { eventDate: day.eventDate, orderStatus: sheet.orderStatus };
      existing.visitors = day.visitors;
      existing.productClicks = day.productClicks;
      existing.orders = day.orders;
      existing.sales = day.sales;
      existing.salesPerOrder = day.salesPerOrder;
      existing.orderConversionRate = day.orderConversionRate;
      existing.cancelledOrders = day.cancelledOrders;
      existing.cancelledSales = day.cancelledSales;
      existing.returnedOrders = day.returnedOrders;
      existing.returnedSales = day.returnedSales;
      existing.buyers = day.buyers;
      existing.newBuyers = day.newBuyers;
      existing.existingBuyers = day.existingBuyers;
      existing.potentialBuyers = day.potentialBuyers;
      existing.repeatPurchaseRate = day.repeatPurchaseRate;
      byDate.set(key, existing);
    }
  }

  const days = [...byDate.values()].sort((a, b) => {
    const byDateOrder = a.eventDate.localeCompare(b.eventDate);
    if (byDateOrder) return byDateOrder;
    return String(a.orderStatus).localeCompare(String(b.orderStatus));
  });
  return {
    days,
    username: identified.username,
    report: identified.report,
    sheets: sheets.map(sheet => ({
      orderStatus: sheet.orderStatus,
      dayCount: (sheet.days || []).length,
      skipped: sheet.skipped || null,
    })),
  };
}

/**
 * 这些天里，哪几天已经有数了。
 *
 * ★ 导入是**覆盖**那几天的 ——
 *   读者要知道自己盖掉了什么，
 *   所以先问一遍，再让他确认。
 */
async function existingCoverage({ db, shopId, dates }) {
  if (!dates.length) return { existing: [], newDates: [] };
  const result = await db.query(
    `SELECT DISTINCT event_date FROM shopee_shop_bi_daily
     WHERE shop_id=$1 AND event_date = ANY($2::date[])`,
    [shopId, dates],
  );
  const existing = result.rows.map(row => String(row.event_date).slice(0, 10)).sort();
  const existingSet = new Set(existing);
  return {
    existing,
    newDates: dates.filter(date => !existingSet.has(date)),
  };
}

/**
 * 把这些天写进去。
 *
 * ★ 只写报表里真的有数的那些字段 ——
 *   报表没给的不填，留着空，
 *   别拿零去盖住原来的数。
 */
async function writeTrafficReport({ db, shopId, days, orderStatus = ORDER_STATUS_FOR_SALES }) {
  const written = [];
  for (const day of days) {
    if (!day.eventDate) continue;
    await db.query(
      `INSERT INTO shopee_shop_bi_daily
       (shop_id, event_date, order_status, sales, orders, units_sold,
        product_clicks, unique_visitors, order_conversion_rate,
        sales_per_order, cancelled_orders, cancelled_sales,
        returned_orders, returned_sales, buyers, new_buyers,
        existing_buyers, potential_buyers, repeat_purchase_rate,
        data_source, raw_json, synced_at)
       VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'SELLER_CENTRE_EXPORT',$19::jsonb,now())
       ON CONFLICT (shop_id, event_date, order_status) DO UPDATE SET
        sales=COALESCE(EXCLUDED.sales, shopee_shop_bi_daily.sales),
        orders=COALESCE(EXCLUDED.orders, shopee_shop_bi_daily.orders),
        product_clicks=COALESCE(EXCLUDED.product_clicks, shopee_shop_bi_daily.product_clicks),
        unique_visitors=COALESCE(EXCLUDED.unique_visitors, shopee_shop_bi_daily.unique_visitors),
        order_conversion_rate=COALESCE(EXCLUDED.order_conversion_rate, shopee_shop_bi_daily.order_conversion_rate),
        sales_per_order=COALESCE(EXCLUDED.sales_per_order, shopee_shop_bi_daily.sales_per_order),
        cancelled_orders=COALESCE(EXCLUDED.cancelled_orders, shopee_shop_bi_daily.cancelled_orders),
        cancelled_sales=COALESCE(EXCLUDED.cancelled_sales, shopee_shop_bi_daily.cancelled_sales),
        returned_orders=COALESCE(EXCLUDED.returned_orders, shopee_shop_bi_daily.returned_orders),
        returned_sales=COALESCE(EXCLUDED.returned_sales, shopee_shop_bi_daily.returned_sales),
        buyers=COALESCE(EXCLUDED.buyers, shopee_shop_bi_daily.buyers),
        new_buyers=COALESCE(EXCLUDED.new_buyers, shopee_shop_bi_daily.new_buyers),
        existing_buyers=COALESCE(EXCLUDED.existing_buyers, shopee_shop_bi_daily.existing_buyers),
        potential_buyers=COALESCE(EXCLUDED.potential_buyers, shopee_shop_bi_daily.potential_buyers),
        repeat_purchase_rate=COALESCE(EXCLUDED.repeat_purchase_rate, shopee_shop_bi_daily.repeat_purchase_rate),
        raw_json=EXCLUDED.raw_json,
        synced_at=now()`,
      [
        shopId,
        day.eventDate,
        // ★ 每行用它自己那个状态 ——
        //   表里一行是「某天、某个状态」，
        //   库里也是这么存的。
        day.orderStatus || orderStatus,
        day.sales ?? null,
        day.orders ?? null,
        day.productClicks ?? null,
        day.visitors ?? null,
        day.orderConversionRate ?? null,
        day.salesPerOrder ?? null,
        day.cancelledOrders ?? null,
        day.cancelledSales ?? null,
        day.returnedOrders ?? null,
        day.returnedSales ?? null,
        day.buyers ?? null,
        day.newBuyers ?? null,
        day.existingBuyers ?? null,
        day.potentialBuyers ?? null,
        day.repeatPurchaseRate ?? null,
        JSON.stringify(day),
      ],
    );
    written.push(day.eventDate);
  }
  return written;
}

/**
 * 预览：这份报表会带来什么，会盖掉什么。
 */
async function previewTrafficReport({ db, shopId, buffer, fileName }) {
  const parsed = readTrafficReport(buffer, fileName);
  // ★ 天数按**日子**算，不是按行 ——
  //   一天有三种状态，三行，但那是一天。
  const dates = [...new Set(parsed.days.map(day => day.eventDate).filter(Boolean))].sort();
  const coverage = await existingCoverage({ db, shopId, dates });

  // ★ 这份报表里有多少天带访客数 —— 没有访客数的报表是导错了。
  //   也按日子算。
  const daysWith = field => [...new Set(parsed.days
    .filter(day => day[field] !== null && day[field] !== undefined)
    .map(day => day.eventDate))].length;
  const withVisitors = daysWith('visitors');
  const withClicks = daysWith('productClicks');

  return {
    shopId,
    fileName: fileName || null,
    // ★ 文件名里认出的店铺 —— 它常常就是那家店，
    //   但不一定，所以只是提示，不是结论。
    username: parsed.username,
    report: parsed.report,
    sheets: parsed.sheets,
    dayCount: dates.length,
    firstDate: dates.length ? dates[0] : null,
    lastDate: dates.length ? dates[dates.length - 1] : null,
    daysWithVisitors: withVisitors,
    daysWithClicks: withClicks,
    // ★ 盖掉已有的那几天 —— 导入是覆盖的。
    willOverwrite: coverage.existing,
    willAdd: coverage.newDates,
    // ★ 访客数一个都没有 → 这不是访客报表，导错了。
    looksLikeTraffic: withVisitors > 0 || withClicks > 0,
    // ★ 样例取一个日子的一份 ——
    //   三个状态各有各的销售额，
    //   给读者看已付款的那份（真正收到的钱）。
    sample: parsed.days
      .filter(day => (day.orderStatus || ORDER_STATUS_FOR_SALES) === ORDER_STATUS_FOR_SALES)
      .slice(0, 5),
    days: parsed.days,
  };
}


/**
 * 记一笔：这次导入做了什么。
 *
 * ★ 为什么要有这张表 ——
 *   `shopee_shop_bi_daily.synced_at` 说得出「这行最后一次是什么时候写的」，
 *   但说不出**它是从哪个文件来的**，
 *   也说不出**这家店是按文件名认的，还是人手动选的**。
 *   ★ 而数一旦看着不对，第一个要问的就是
 *   「是哪一次导入把它放进去的」——
 *   这就是这张表答的。
 *
 * ★ 记的是读出来的数，不是文件本身 ——
 *   文件不进库。
 */
async function recordImport({ db, entry }) {
  const result = await db.query(
    `INSERT INTO shopee_traffic_import_history
     (shop_id, filename, source_shop_name, recognised_by_filename,
      recognition_confidence, period_start, period_end, day_count,
      overwritten_days, added_days, imported_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING id, created_at`,
    [
      entry.shopId,
      String(entry.filename || 'shop-stats.xlsx'),
      entry.sourceShopName || null,
      Boolean(entry.recognisedByFilename),
      entry.recognitionConfidence ?? null,
      entry.firstDate || null,
      entry.lastDate || null,
      Number(entry.dayCount || 0),
      Number(entry.overwrittenDays || 0),
      Number(entry.addedDays || 0),
      entry.importedBy || null,
    ],
  );
  const row = result.rows[0] || null;
  return row ? { id: row.id, createdAt: row.created_at } : null;
}

/**
 * 导入历史 —— 谁在什么时候导了什么。
 *
 * @param {object} options
 * @param {number|null} options.shopId 只看某一家（不给就是全部）
 * @param {number} options.limit 最多几条
 */
async function readImportHistory({ db, shopId = null, limit = 40 }) {
  const capped = Math.max(1, Math.min(Number(limit) || 40, 200));
  const result = await db.query(
    `SELECT h.id, h.shop_id, h.filename, h.source_shop_name,
            h.recognised_by_filename, h.recognition_confidence,
            h.period_start, h.period_end, h.day_count,
            h.overwritten_days, h.added_days, h.imported_by, h.created_at,
            p.display_name, p.country_code, p.brand_name
     FROM shopee_traffic_import_history h
     LEFT JOIN shopee_shop_profiles p ON p.shop_id = h.shop_id
     WHERE ($1::bigint IS NULL OR h.shop_id = $1)
     ORDER BY h.created_at DESC, h.id DESC
     LIMIT $2`,
    [shopId, capped],
  );
  return result.rows.map(row => ({
    id: Number(row.id),
    shopId: Number(row.shop_id),
    shopName: row.display_name || String(row.shop_id),
    countryCode: row.country_code || null,
    brandName: row.brand_name || null,
    filename: row.filename,
    sourceShopName: row.source_shop_name || null,
    recognisedByFilename: Boolean(row.recognised_by_filename),
    recognitionConfidence: row.recognition_confidence === null
      ? null
      : Number(row.recognition_confidence),
    firstDate: row.period_start ? String(row.period_start).slice(0, 10) : null,
    lastDate: row.period_end ? String(row.period_end).slice(0, 10) : null,
    dayCount: Number(row.day_count || 0),
    overwrittenDays: Number(row.overwritten_days || 0),
    addedDays: Number(row.added_days || 0),
    importedBy: row.imported_by || null,
    // ★ 时间要给成 ISO 字符串 ——
    //   pg 把 timestamptz 变成 Date 对象，
    //   直接传出去会变成「Fri Dec 04 2026 11:41:54 GMT+0800」，
    //   页面切一下就只剩日期，时间没了。
    createdAt: row.created_at instanceof Date
      ? row.created_at.toISOString()
      : String(row.created_at || ''),
  }));
}

module.exports = {
  ORDER_STATUS_FOR_SALES,
  recordImport,
  readImportHistory,
  readTrafficReport,
  existingCoverage,
  writeTrafficReport,
  previewTrafficReport,
};
