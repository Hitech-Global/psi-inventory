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

  // ★ 把三张表按天合起来 ——
  //   访客数三张表里都有，取第一张有的；
  //   销售额要已付款的那张，因为只有那张是真正收到的钱。
  const byDate = new Map();
  for (const sheet of sheets) {
    for (const day of sheet.days || []) {
      const key = day.eventDate;
      if (!key) continue;
      const existing = byDate.get(key) || { eventDate: key };
      // 访客与点击：谁有算谁的（三张表里一样，取一份就够）
      if (existing.visitors === null || existing.visitors === undefined) {
        if (day.visitors !== null && day.visitors !== undefined) existing.visitors = day.visitors;
      }
      if (existing.productClicks === null || existing.productClicks === undefined) {
        if (day.productClicks !== null && day.productClicks !== undefined) {
          existing.productClicks = day.productClicks;
        }
      }
      if (existing.orders === null || existing.orders === undefined) {
        if (day.orders !== null && day.orders !== undefined) existing.orders = day.orders;
      }
      // 转化率与客单价：跟销售额同一张表才对得上
      if (sheet.orderStatus === ORDER_STATUS_FOR_SALES) {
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
      }
      byDate.set(key, existing);
    }
  }

  const days = [...byDate.values()].sort((a, b) => a.eventDate.localeCompare(b.eventDate));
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
async function existingCoverage({ pool, shopId, dates }) {
  if (!dates.length) return { existing: [], newDates: [] };
  const result = await pool.query(
    `SELECT event_date FROM shopee_shop_bi_daily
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
async function writeTrafficReport({ pool, shopId, days, orderStatus = ORDER_STATUS_FOR_SALES }) {
  const written = [];
  for (const day of days) {
    if (!day.eventDate) continue;
    await pool.query(
      `INSERT INTO shopee_shop_bi_daily
       (shop_id, event_date, order_status, sales, orders, units_sold,
        product_clicks, unique_visitors, order_conversion_rate,
        sales_per_order, cancelled_orders, cancelled_sales,
        returned_orders, returned_sales, buyers, new_buyers,
        existing_buyers, potential_buyers, repeat_purchase_rate,
        raw_json, synced_at)
       VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,now())
       ON CONFLICT (shop_id, event_date) DO UPDATE SET
        order_status=EXCLUDED.order_status,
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
        orderStatus,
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
async function previewTrafficReport({ pool, shopId, buffer, fileName }) {
  const parsed = readTrafficReport(buffer, fileName);
  const dates = parsed.days.map(day => day.eventDate).filter(Boolean);
  const coverage = await existingCoverage({ pool, shopId, dates });

  // 这份报表里有多少天带访客数 —— 没有访客数的报表是导错了。
  const withVisitors = parsed.days.filter(day =>
    day.visitors !== null && day.visitors !== undefined).length;
  const withClicks = parsed.days.filter(day =>
    day.productClicks !== null && day.productClicks !== undefined).length;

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
    sample: parsed.days.slice(0, 5),
    days: parsed.days,
  };
}

module.exports = {
  ORDER_STATUS_FOR_SALES,
  readTrafficReport,
  existingCoverage,
  writeTrafficReport,
  previewTrafficReport,
};
