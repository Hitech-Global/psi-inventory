'use strict';

/**
 * 访客数据的导入通道。
 *
 * ★ 平台的开放接口取不到访客数据 ——
 *   实测过两个应用类别（2026-12-03）：
 *   后台的 Marketing 类答「这个应用类别没有这个接口的权限」，
 *   ERP System 类答 404（适用范围是巴西，我们的店在印尼与马来西亚）。
 *   而那个本该给店铺营业额与访客的端点，平台上压根不存在。
 *   → 访客数据只存在于卖家中心的导出里，那就从那里读。
 *
 * ★ 导入是**覆盖**那几天的 ——
 *   盖掉的是上一次导进来的数，
 *   所以导入前要把「哪几天会变」摆出来，让他确认。
 */

const assert = require('assert');
const path = require('path');

const { buildTrafficReport } = require('./helpers/traffic-report-builder.cjs');
const {
  readTrafficReport,
  existingCoverage,
  writeTrafficReport,
  previewTrafficReport,
} = require('../src/shop-traffic-import');

// ── 一份真的报表，读得出访客 ──
const DATES = ['2026-11-01', '2026-11-02', '2026-11-03'];
const buffer = buildTrafficReport({ dates: DATES, sheetName: 'Paid Order', seed: 2000 });
const parsed = readTrafficReport(buffer, 'netacofficialstore.shop-stats.20261101-20261103.xlsx');

assert.equal(parsed.days.length, 3, 'three days must come out');
assert.equal(parsed.days[0].eventDate, '2026-11-01', 'the first day');
assert.equal(parsed.days[2].eventDate, '2026-11-03', 'the last day');

// ★ 访客数必须读出来 —— 而且是印尼写法的那个意思。
const first = parsed.days[0];
assert.equal(first.visitors, 2000, 'the visitors must be read');
assert.equal(first.productClicks, 6011, 'the clicks must be read');
assert.equal(first.orders, 60, 'the orders must be read');
assert(first.sales > 0, 'the sales must be read');
assert(
  first.orderConversionRate !== null && first.orderConversionRate > 0,
  'the conversion rate must be read',
);

// ★ 期间合计那一行不能被当成一天 ——
//   它是同一天的数加起来的，算进去就翻倍了。
assert(
  !parsed.days.some(day => day.eventDate === 'Total'),
  'the period total must not be counted as a day',
);

// ★ 文件名认出的店名，只是提示 —— 是不是那家店还得人来定。
assert.equal(parsed.username, 'netacofficialstore', 'the shop is read from the file name');

// ★ 一行是「某天、某个状态」 ——
//   库里就是这么存的（主键含 order_status），
//   而一天有三个状态，三行。
//   ★ 之前写成一天一行，写进去时平台答
//   「没有哪个唯一约束配得上这个 ON CONFLICT」。
const statuses = [...new Set(parsed.days.map(day => day.orderStatus))];
assert.equal(statuses.length, 1, 'one sheet means one status');
assert.equal(parsed.days[0].orderStatus, 'PAID', 'and it is named');
assert.equal(parsed.days.length, 3, 'three days in that status');

// ── 覆盖要先说 ──
// ★ 导入是覆盖那几天的 ——
//   读者得知道自己盖掉了什么。
(async () => {
  const written = [];
  const pool = {
    async query(text, params) {
      if (text.includes('FROM shopee_shop_bi_daily') && text.includes('SELECT')) {
        const dates = params[1] || [];
        const existing = dates.filter(date => written.includes(date));
        return { rows: existing.map(date => ({ event_date: date })) };
      }
      if (text.includes('INSERT INTO shopee_shop_bi_daily')) {
        written.push(String(params[1]));
        return { rows: [] };
      }
      throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
    },
  };

  // ★ 冲突目标是三列 ——
  //   少了 order_status，平台会答
  //   「没有哪个唯一约束配得上这个 ON CONFLICT」。
  const insertText = [];
  const recorded = [];
  const recordingPool = {
    async query(text, params) {
      if (text.includes('INSERT INTO shopee_shop_bi_daily')) {
        insertText.push(text);
        recorded.push(String(params[1]));
        return { rows: [] };
      }
      if (text.includes('FROM shopee_shop_bi_daily') && text.includes('SELECT')) {
        const dates = params[1] || [];
        return { rows: dates.filter(d => recorded.includes(d)).map(d => ({ event_date: d })) };
      }
      throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
    },
  };
  await writeTrafficReport({
    db: recordingPool, shopId: 1326456001,
    days: [{ eventDate: '2026-11-01', orderStatus: 'PAID', visitors: 10 }],
  });
  assert(insertText.length === 1, 'the insert must happen');
  assert(
    insertText[0].includes('ON CONFLICT (shop_id, event_date, order_status)'),
    'the conflict target must be the three columns the key is made of',
  );

  const first2 = await previewTrafficReport({
    db: pool, shopId: 1326456001, buffer, fileName: 'x.shop-stats.20261101-20261103.xlsx',
  });
  assert.equal(first2.dayCount, 3, 'the preview must count the days');
  assert.equal(first2.firstDate, '2026-11-01', 'the preview must say where it starts');
  assert.equal(first2.lastDate, '2026-11-03', 'the preview must say where it ends');
  assert.equal(first2.willOverwrite.length, 0, 'nothing is there yet');
  assert.equal(first2.willAdd.length, 3, 'all three are new');
  assert.equal(first2.looksLikeTraffic, true, 'it has visitors, so it is a traffic report');

  // ★ 再导一次 —— 这次三天都在了，要说清楚会盖掉什么。
  await writeTrafficReport({ db: pool, shopId: 1326456001, days: first2.days });
  const second = await previewTrafficReport({
    db: pool, shopId: 1326456001, buffer, fileName: 'x.shop-stats.20261101-20261103.xlsx',
  });
  assert.equal(second.willOverwrite.length, 3, 'it must say it will overwrite the three days');
  assert.equal(second.willAdd.length, 0, 'nothing new');

  // ★ 报表里没给访客的 → 不是访客报表，要说得出「不像」。
  //   造一份 Visitors 列为空的。
  const XLSX = require('xlsx');
  const noVisitors = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    noVisitors,
    XLSX.utils.json_to_sheet([
      { Date: '01-11-2026', 'Sales (IDR)': '1.000', Orders: '2', Visitors: '' },
    ]),
    'Paid Order',
  );
  const parsedEmpty = readTrafficReport(
    XLSX.write(noVisitors, { type: 'buffer', bookType: 'xlsx' }),
    'x.shop-stats.20261104.xlsx',
  );
  assert.equal(parsedEmpty.days.length, 1, 'the day is read');
  assert(
    parsedEmpty.days[0].visitors === null || parsedEmpty.days[0].visitors === undefined,
    'a report with no visitors has no visitors',
  );
  // ★ 而预览要说得出「这份不像访客报表」。
  const previewEmpty = await previewTrafficReport({
    db: pool, shopId: 1326456001,
    buffer: XLSX.write(noVisitors, { type: 'buffer', bookType: 'xlsx' }),
    fileName: 'x.shop-stats.20261104.xlsx',
  });
  assert.equal(previewEmpty.looksLikeTraffic, false,
    'a report with no visitors and no clicks is not a traffic report');

  // ★ 读不出来的文件要说清楚，而不是安静地返回「零天」。
  //   一段文字、PDF 的开头，xlsx 都读得进去 ——
  //   它读出一个空表，名字叫 Sheet1。
  //   所以「读不出来」有两种：一种连表都开不了，
  //   一种开出来了但里面没有访客。
  let failure = null;
  try {
    readTrafficReport(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x01]), 'x.xlsx');
  } catch (error) {
    failure = error;
  }
  assert(failure, 'a file that cannot be opened must fail');
  assert.equal(failure.code, 'REPORT_NOT_READABLE', 'and say so');
  assert(
    /重新导出/.test(failure.message),
    'and tell the reader what to do about it',
  );

  // ★ 工作簿有表，但一张都不是订单表 ——
  //   那是别的报表。要说「这份里没有访客数据」，
  //   而不是「零天」—— 读者会说「我导出来就是这样的」。
  const XLSX2 = require('xlsx');
  const wrongBook = XLSX2.utils.book_new();
  XLSX2.utils.book_append_sheet(
    wrongBook,
    XLSX2.utils.json_to_sheet([{ 'Some Column': '1' }]),
    'Keyword Report',
  );
  let wrongFailure = null;
  try {
    readTrafficReport(XLSX2.write(wrongBook, { type: 'buffer', bookType: 'xlsx' }), 'x.xlsx');
  } catch (error) {
    wrongFailure = error;
  }
  assert(wrongFailure, 'a report without any order sheet must fail');
  assert.equal(wrongFailure.code, 'REPORT_HAS_NO_TRAFFIC_SHEET', 'and say so');
  assert(
    /店铺数据/.test(wrongFailure.message),
    'and point at the report that does carry the visitors',
  );

  // ★ 一段文字也是这一种 —— xlsx 读得进去，读出一张空表。
  let textFailure = null;
  try {
    readTrafficReport(Buffer.from('not a spreadsheet at all'), 'x.txt');
  } catch (error) {
    textFailure = error;
  }
  assert(textFailure, 'a page saved as text is not a report');
  assert.equal(textFailure.code, 'REPORT_HAS_NO_TRAFFIC_SHEET', 'and it says so');

  console.log('The visitors come in from the seller centre export: ok');
})().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
