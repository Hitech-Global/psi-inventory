'use strict';

/**
 * 造一份卖家中心的访客报表，用来试那条导入通道。
 *
 * ★ 格式照着卖家中心的写法 ——
 *   印尼的写法是点当千分位、逗号当小数点：
 *   2.282 是两千二百八十二，不是二点二八二。
 *   解析器认的是这个，所以这里也要这么写 ——
 *   拿一个「正确的英文数字」去试，
 *   试出来的只是一份假报表，不试到真的那种写法。
 *
 *   用的表头与卖家中心一致：
 *   Date / Sales (IDR) / Orders / Sales per Order / Product Clicks /
 *   Visitors / Order Conversion Rate / Cancelled Orders / Cancelled Sales /
 *   Returned/Refunded Orders / Returned/Refunded Sales /
 *   # of buyers / # of new buyers / # of existing buyers / # of potential buyers /
 *   Repeat Purchase Rate
 */

const XLSX = require('xlsx');

const HEADERS = [
  'Date',
  'Sales (IDR)',
  'Orders',
  'Sales per Order',
  'Product Clicks',
  'Visitors',
  'Order Conversion Rate',
  'Cancelled Orders',
  'Cancelled Sales',
  'Returned/Refunded Orders',
  'Returned/Refunded Sales',
  '# of buyers',
  '# of new buyers',
  '# of existing buyers',
  '# of potential buyers',
  'Repeat Purchase Rate',
];

/**
 * 印尼的写法：点当千分位，逗号当小数点。
 */
function indonesian(value) {
  if (value === null || value === undefined) return '';
  const fixed = Number(value).toFixed(2);
  const [whole, decimals] = fixed.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return decimals ? `${grouped},${decimals}` : grouped;
}

/**
 * 印尼的日期写法：日-月-年。
 *
 * ★ 卖家中心写的是「31-10-2026」这样的 ——
 *   日在前，而且没有哪个月有三十一天，
 *   所以不会认错。
 */
function indonesianDate(isoDate) {
  const [year, month, day] = isoDate.split('-');
  return `${day}-${month}-${year}`;
}

/**
 * 期间合计那一行的日期写的是区间 —— 「01-11-2026 - 30-11-2026」。
 *
 * ★ 区间不是一天，认成一天就把整个月算成一天了。
 */
function indonesianRange(firstIso, lastIso) {
  const [year, month, first] = firstIso.split('-');
  const [, , last] = lastIso.split('-');
  return `${first}-${month}-${year} - ${last}-${month}-${year}`;
}

/**
 * 造一份报表。
 *
 * @param {object} options
 * @param {string[]} options.dates        哪些天
 * @param {string} options.sheetName      表名（Placed / Confirmed / Paid Order）
 * @param {number} options.seed           数字从哪里起算（同一份报表要有同样的数）
 */
function buildTrafficReport({ dates = [], sheetName = 'Paid Order', seed = 1000 } = {}) {
  const rows = [];
  // ★ 第一行是期间合计 ——
  //   解析器会把它排除掉（它是同一天加起来的，算进去就翻倍了）。
  const total = {
    Date: dates.length
      ? indonesianRange(dates[0], dates[dates.length - 1])
      : 'Total',
    'Sales (IDR)': 0, Orders: 0, 'Sales per Order': 0,
    'Product Clicks': 0, Visitors: 0,
    'Order Conversion Rate': 0, 'Cancelled Orders': 0, 'Cancelled Sales': 0,
    'Returned/Refunded Orders': 0, 'Returned/Refunded Sales': 0,
    '# of buyers': 0, '# of new buyers': 0, '# of existing buyers': 0,
    '# of potential buyers': 0, 'Repeat Purchase Rate': 0,
  };
  for (const date of dates) {
    const visitors = seed + dates.indexOf(date) * 37;
    const clicks = visitors * 3 + 11;
    const orders = Math.round(visitors * 0.03);
    const sales = orders * 250000;
    const row = {
      Date: indonesianDate(date),
      'Sales (IDR)': indonesian(sales),
      Orders: String(orders),
      'Sales per Order': indonesian(orders ? sales / orders : 0),
      'Product Clicks': String(clicks),
      Visitors: String(visitors),
      'Order Conversion Rate': `${indonesian(visitors ? orders / visitors : 0)}%`,
      'Cancelled Orders': '0',
      'Cancelled Sales': '0',
      'Returned/Refunded Orders': '0',
      'Returned/Refunded Sales': '0',
      '# of buyers': String(Math.round(orders * 0.9)),
      '# of new buyers': String(Math.round(orders * 0.6)),
      '# of existing buyers': String(Math.round(orders * 0.3)),
      '# of potential buyers': String(Math.round(visitors * 0.08)),
      'Repeat Purchase Rate': `${indonesian(0.05 + dates.indexOf(date) * 0.001)}%`,
    };
    rows.push(row);
    for (const key of Object.keys(total)) {
      if (key === 'Date') continue;
      const value = Number(String(row[key]).replace(/[.,%]/g, '')) || 0;
      total[key] += value;
    }
  }

  const sheet = XLSX.utils.json_to_sheet([total, ...rows], { header: HEADERS });
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = { buildTrafficReport, HEADERS, indonesian, indonesianDate, indonesianRange };
