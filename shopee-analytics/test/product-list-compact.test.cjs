'use strict';

/**
 * 商品列表紧凑化（列宽均衡 / 行高压缩）：
 *   · 空列收窄（国家/图片/库存/评价/更新时间），宽列留给商品名与指标，总宽 2200 → 1700px；
 *   · 单元格 padding 6px、字号/行距收一档，指标分行更密；
 *   · 类目只显示名称（ID 放 title，两行截断仍垂直居中），价格区间币种只写一次；
 *   · 更新时间只显示日期（完整时间放 title），评价一行不折行。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const ui = read('web/product-management-ui-v1.js');
const styles = read('web/styles.css');

function loadRenderers() {
  const start = ui.indexOf('  function escapeHtml(value) {');
  const end = ui.indexOf('  const STATUS_TEXT');
  assert.ok(start > 0 && end > start, '定位到列表单元格渲染函数区段');
  const src = ui.slice(start, end);
  return new Function(`${src}; return { escapeHtml, stockCell, updatedCell, categoryCell, priceRange, priceCell, ratingCell, performanceCell, adsCell, trafficCell }`)();
}
const R = loadRenderers();

test('列宽重排：14 列逐列收紧、总宽 1700px、冻结列偏移跟随国家列宽', () => {
  const widths = [92, 112, 46, 236, 44, 74, 112, 134, 86, 228, 132, 210, 98, 86];
  assert.equal(widths.reduce((a, b) => a + b, 0), 1690, '列宽合计 1690px');
  widths.forEach((w, i) => {
    const n = i + 1;
    const re = new RegExp(`th:nth-child\\(${n}\\)[\\s\\S]{0,140}?width:${w}px`);
    assert.match(styles, re, `第 ${n} 列宽度应为 ${w}px`);
  });
  assert.match(styles, /#productsHead\)\{table-layout:fixed;min-width:1700px\}/, '表格总宽收紧到 1700px');
  assert.match(styles, /td:nth-child\(2\)\{position:sticky;left:92px/, '店铺冻结列偏移随国家列 92px');
  assert.match(styles, /content-thumb-cell\{width:46px;padding:4px\}/, '缩略图列 46px');
  assert.match(styles, /content-thumb\{[\s\S]{0,80}width:38px;height:38px/, '缩略图 38px');
});

test('行距与指标字号压缩：padding 6px、单行指标 9.5/10.5px、组间距 1px', () => {
  assert.match(styles, /#productsHead\) th,\n#view-products \.content-table:has\(#productsHead\) td\{padding:6px 6px\}/, '单元格上下左右 padding 6px');
  assert.match(styles, /td:nth-child\(n\+10\):nth-child\(-n\+13\)\{padding:6px\}/, '指标列不再额外 10px padding');
  assert.match(styles, /\.perf-k\{font-size:9\.5px/, '指标标签 9.5px');
  assert.match(styles, /\.perf-v\{font-size:10\.5px/, '指标数值 10.5px');
  assert.match(styles, /\.perf-cell\{[\s\S]{0,160}gap:1px;/, '指标组间距 1px');
  assert.match(styles, /\.perf-row \+ \.perf-row\{padding-top:1px;/, '组间分隔更薄');
  assert.match(styles, /\.perf-tag\{[\s\S]{0,180}height:15px;[\s\S]{0,120}font-size:9px/, '周期标签 15px 高');
});

test('类目与价格：类目名称内层两行截断（td 仍垂直居中），价格区间只写一次币种', () => {
  const cat = R.categoryCell({ categoryId: 100017, categoryName: 'Earphones, Headphones & Headsets' });
  assert.match(cat, /<td class="category-cell" title="类目 Earphones, Headphones &amp; Headsets（ID 100017）"><span class="category-name">/, '名称进 .category-name，ID 放 title');
  assert.doesNotMatch(cat, /<small class="content-sub">100017<\/small>/, '类目 ID 不再单独占一行');
  assert.match(styles, /\.category-name\{[\s\S]{0,120}-webkit-line-clamp:2/, '类目两行截断在 span 上');
  assert.doesNotMatch(styles, /td:nth-child\(7\)\{[^}]*display:-webkit-box/, 'td 不能用 box 布局破坏垂直居中');

  assert.equal(R.priceRange({ priceMin: 44289, priceMax: 89000, currency: 'IDR' }), '44,289~89,000 IDR');
  assert.equal(R.priceRange({ priceMin: 34289.5, priceMax: 89000, currency: 'IDR' }), '34,289.5~89,000 IDR');
  assert.equal(R.priceRange({ priceMin: 34289, priceMax: 34289, currency: 'IDR' }), '34,289 IDR');
});

test('更新时间/库存/评价：日期只显示 YYYY-MM-DD、缺货文案更短、评价一行不折行', () => {
  const updated = R.updatedCell({ updateTime: 1788000000, syncedAt: new Date().toISOString() });
  assert.match(updated, /^<td class="num updated-cell" title="更新 \d{4}-\d{2}-\d{2} \d{2}:\d{2}">\d{4}-\d{2}-\d{2}<\/td>$/, '只显示日期，完整时间在 title');
  const stale = R.updatedCell({ updateTime: 1788000000, syncedAt: '2026-10-01T00:00:00Z' });
  assert.match(stale, /数据陈旧/, '超过 7 天仍标记数据陈旧');

  const stock = R.stockCell({ stockTotal: 21, outOfStockSkuCount: 17 });
  assert.match(stock, /17 规格缺货/, '缺货文案去掉「个」更短');
  assert.doesNotMatch(stock, /个规格缺货/);

  const rated = R.ratingCell({ ratings: { ratingStar: 4.93, ratingCount: 693, source: 'shopee_official', site: 'TH' } });
  assert.match(rated, /perf-cell rating-cell/, '评价单元格带 rating-cell');
  assert.match(styles, /\.rating-cell \.perf-row\.is-main\{flex-wrap:nowrap/, '评价行不折行');
});

test('指标单元格更紧凑：AMS 分三行、广告尾部直接 GMV/日期同一行', () => {
  const perf = {
    orderUnits: 2, officialViews: 142, trafficDate: null, conversionRate: null, addToCart: null,
    amsSales: null, orders: null, amsClicks: null, roi: null, estCommission: null, totalBuyers: null, newBuyers: null,
  };
  const perfHtml = R.performanceCell({
    performance: perf,
    amsPeriod: { periodType: 'Last30d', windowDays: 30, dateRange: '20261124-20261223', sales: 88578, orders: 2, clicks: 16, roi: 26.7, commission: 3321.68, totalBuyers: 2, newBuyers: 2 },
  }, 'IDR');
  assert.match(perfHtml, /perf-row is-ams/, 'AMS 第一行带 is-ams');
  assert.match(perfHtml, /<span class="perf-k">买家<\/span><span class="perf-v">2（新 2）<\/span>/, '买家单独一行');
  assert.match(perfHtml, /<span class="perf-k">佣金<\/span><span class="perf-v">3,321\.68 IDR<\/span>/, '佣金仍完整展示');

  const ads = R.adsCell({ ads: { impressions: 256, clicks: 20, ctr: 0.078, expense: 1678, broadGmv: 0, broadOrders: 0, broadUnits: 0, cr: 0, roas: 0, directGmv: 0, directRoi: 0, latestDate: '2026-12-23' } }, 'IDR');
  assert.match(ads, /<span class="perf-row is-sub"><span class="perf-stat"[\s\S]*?直接 GMV[\s\S]*?<span class="perf-foot-inline"[^>]*>12-23<\/span><\/span>(?:<\/span>)*<\/td>$/, '直接 GMV 与日期同一行收尾');
});
