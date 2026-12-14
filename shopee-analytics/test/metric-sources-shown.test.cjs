'use strict';

/**
 * 一个数是从哪来的，页面上要说得出来。
 *
 * ★ 读者看着一个数，要能知道它是实时取的还是某天导进来的 ——
 *   不然「这周比上周涨了 20%」可能只是因为
 *   两边覆盖的天数不一样，或者其中一边是导进来的。
 *
 * ★ 而这件事以前看不出来 ——
 *   销售额可以从店铺报表来，也可以从订单金额来；
 *   访客与点击只有店铺报表里有；
 *   两者填在不同的表里，接口返回的时候被合成了一个数。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const {
  metricSources,
  sourceSummary,
  biIsImported,
} = require('../src/metric-sources');

// ── 有店铺报表时，五个数都来自它 ──
const withReport = metricSources({ shopBiAvailable: true, sales: 100 }, {});
assert.equal(withReport.sales, 'api');
assert.equal(withReport.orders, 'api');
assert.equal(withReport.productClicks, 'api');
assert.equal(withReport.clickToOrder, 'api');
assert.equal(withReport.aov, 'api');

// ── 没有店铺报表时，访客与点击就没有数 ──
// 它们只有店铺报表里有，API 拿不到 —— 不能拿别的顶替。
const withoutReport = metricSources({ shopBiAvailable: false }, {});
assert.equal(withoutReport.productClicks, 'none');
assert.equal(withoutReport.clickToOrder, 'none');
assert.equal(withoutReport.aov, 'none');

// ── 报表是导进来的，所有数都要说成导进来的 ──
const imported = metricSources({ shopBiAvailable: true, sales: 100 }, { biIsImported: true });
for (const key of ['sales', 'orders', 'productClicks', 'clickToOrder', 'aov']) {
  assert.equal(imported[key], 'import', `${key} must say it was imported`);
}
assert.equal(sourceSummary(imported).kind, 'import');

// ── 导入痕迹的判据 ──
// 一次导入把一批行在同一瞬间写进去，于是写入时刻挨得极近；
// 同步是每天一次，时刻各不相干。
assert.equal(
  biIsImported({ rowCount: 93, distinctWrites: 7, writeSpanSeconds: 0.006, latestWriteAt: '2026-11-04T02:42:34Z', lastDataDate: '2026-10-31' }),
  true,
  'a batch written in one moment is an import',
);
assert.equal(
  biIsImported({ rowCount: 30, distinctWrites: 30, writeSpanSeconds: 2592000, latestWriteAt: '2026-12-03T02:00:00Z', lastDataDate: '2026-12-02' }),
  false,
  'a row written each day is the application syncing',
);
// 数据停在很久以前、之后没再写 —— 也不是自己在同步。
assert.equal(
  biIsImported({ rowCount: 93, distinctWrites: 93, writeSpanSeconds: 8000000, latestWriteAt: '2026-11-04T02:42:34Z', lastDataDate: '2026-10-31' }),
  true,
  'data that stopped months ago is not syncing itself',
);

// ── 仓库要能查出这些事实 ──
const biRepository = read('src/shop-bi-repository.js');
assert(
  biRepository.includes('importFacts'),
  'the repository must be able to say when the rows were written',
);
assert(
  biRepository.includes('distinct_writes') && biRepository.includes('write_span_seconds'),
  'it must ask when the writes happened, not just how many rows there are',
);

// ── 接口要把来源带给页面 ──
const router = read('src/http-router.js');
assert(router.includes('metricSources('), 'the endpoint must work out the sources');
assert(router.includes('metricSourceSummary:'), 'the endpoint must summarise them');
assert(router.includes('biImportFacts:'), 'the endpoint must say when the data was imported');

// ── 页面要标出来 ──
const app = read('web/app.js');
assert(app.includes('metricSourceTag'), 'the page must have a way to say it');
assert(app.includes("src('sales')"), 'the turnover must say where it came from');
assert(app.includes("src('productClicks')"), 'the clicks must say where they came from');
assert(app.includes('storeSourceNote'), 'the page must say when the data was imported');
assert(app.includes('这些数是导进来的'), 'it must say it in words, not just a tag');

// ── 样式在，标签才看得见 ──
const styles = read('web/styles.css');
assert(styles.includes('.metric-source'), 'the tag must be styled');
assert(styles.includes('.metric-source.import'), 'the imported one must look different');
assert(styles.includes('.kpi-source'), 'the tag must have its place on the card');

console.log('Where each figure came from is on the page: ok');
