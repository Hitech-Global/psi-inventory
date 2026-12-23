'use strict';

/**
 * 商品列表指标列（经营指标 / 流量访问 / 广告 / 评价）补全信息 + 显示优化：
 *   · 指标改成「标签 + 数值」小项分组行（.perf-row / .perf-stat），缺数据不再铺一串「—」；
 *   · 整列没数据时用一句弱提示（卖家中心流量未导入 / 近7天无广告数据 / 联盟近7天无数据 / 暂无评价）；
 *   · 卖家中心导出过旧（≥30 天）打 is-stale 标记，避免把旧数当现状；
 *   · AMS 联盟行优先用多周期快照（row.amsPeriod），没有时退回单日快照。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const ui = read('web/product-management-ui-v1.js');
const styles = read('web/styles.css');

// 从 UI 源码里截出纯渲染函数（escapeHtml → priceCell，含 formatNumber/formatPrice），在沙箱里直接调用验证输出。
function loadRenderers() {
  const start = ui.indexOf('  function escapeHtml(value) {');
  const end = ui.indexOf('  const STATUS_TEXT');
  assert.ok(start > 0 && end > start, '定位到列表单元格渲染函数区段');
  const src = ui.slice(start, end);
  return new Function(`${src}; return { escapeHtml, performanceCell, trafficCell, adsCell, ratingCell };`)();
}
const R = loadRenderers();

const basePerf = (over = {}) => ({
  orderUnits: 0, orderCount: 0, orderWindowStart: '2026-12-17', orderWindowEnd: '2026-12-23',
  pageViews: null, officialViews: null, visitors: null, conversionRate: null, addToCart: null,
  amsSales: null, orders: null, amsClicks: null, roi: null, estCommission: null,
  totalBuyers: null, newBuyers: null, date: null, amsDate: null, trafficDate: null,
  impressions: null, trafficClicks: null, ctr: null, uniqueImpressions: null, uniqueClicks: null,
  searchClicks: null, bounceVisitors: null, bounceRate: null, addToCartVisitors: null,
  addToCartRate: null, trafficUnitsConfirmed: null, trafficSalesConfirmed: null,
  ...over,
});

test('经营指标：结构化「标签+数值」小项，AMS 多周期优先，无数据只留一句弱提示', () => {
  const full = R.performanceCell({
    performance: basePerf({ orderUnits: 12, officialViews: 2450 }),
    amsPeriod: { periodType: 'Last7d', windowDays: 7, dateRange: '20261217-20261223',
      sales: 2479, orders: 9, clicks: 120, commission: 118.4, roi: 3.6, totalBuyers: 8, newBuyers: 3 },
  }, 'THB');
  assert.match(full, /class="perf-stat"/, '小项用标签+数值结构');
  assert.match(full, /<span class="perf-k">销量<\/span><span class="perf-v">12<\/span>/, '销量来自订单口径');
  assert.match(full, /<span class="perf-k">浏览<\/span><span class="perf-v">2,450<\/span>/, '浏览取官方累计');
  assert.match(full, /perf-tag[^>]*>联盟近7天</, 'AMS 多周期带周期标签');
  assert.match(full, /<span class="perf-k">销售<\/span><span class="perf-v">2,479 THB<\/span>/, '联盟销售额带币种');
  assert.match(full, /<span class="perf-k">ROI<\/span><span class="perf-v">3\.60<\/span>/, 'ROI 两位小数');
  assert.match(full, /买家 8（新 3）|8（新 3）/, '买家含新买家');

  const empty = R.performanceCell({ performance: basePerf(), amsPeriod: null }, 'THB');
  assert.match(empty, /销量<\/span><span class="perf-v">0<\/span>/, '订单口径没单就是真实 0');
  assert.match(empty, /perf-note[^>]*>联盟近7天无数据</, '无联盟记录只留弱提示，不铺一串 —');
  assert.doesNotMatch(empty, /perf-k">盟</, '不再用单字标签拼长串');
});

test('经营指标：AM S 周期缺失时退回单日快照并标注日期', () => {
  const html = R.performanceCell({
    performance: basePerf({ orderUnits: 1, amsSales: 199, orders: 2, amsClicks: 30, roi: 4.5, amsDate: '2026-12-20' }),
    amsPeriod: null,
  }, 'MYR');
  assert.match(html, /联盟 12-20</, '退回单日快照时带日期标签');
  assert.match(html, /199 MYR/, '单日联盟销售额');
});

test('流量/访问：未导入只显示一句提示；有数时按组折行 + 日期，旧导出打较旧标记', () => {
  const none = R.trafficCell(basePerf(), 'THB');
  assert.match(none, /perf-note[^>]*>卖家中心流量未导入</, '未导入不铺 5 行 —');
  assert.doesNotMatch(none, /perf-k/, '无数据不渲染小项');

  const traffic = basePerf({
    trafficDate: '2026-12-22', impressions: 11200, trafficClicks: 86, ctr: 0.0077,
    visitors: 64, addToCart: 9, addToCartRate: 0.14, bounceVisitors: 38, bounceRate: 0.59,
    trafficUnitsConfirmed: 11, trafficSalesConfirmed: 2849,
  });
  const html = R.trafficCell(traffic, 'THB');
  assert.match(html, /曝光<\/span><span class="perf-v">11,200</, '曝光量');
  assert.match(html, /CTR<\/span><span class="perf-v">0\.8%</, 'CTR 百分比一位小数');
  assert.match(html, /确认额<\/span><span class="perf-v">2,849 THB</, '确认销售额带币种');
  assert.match(html, /perf-foot[^>]*>卖家中心 12-22</, '标注数据日期');
  assert.doesNotMatch(html, /is-stale/, '新数据不标较旧');

  const stale = R.trafficCell(basePerf({ trafficDate: '2026-10-01', impressions: 10 }), 'THB');
  assert.match(stale, /perf-foot is-stale[^>]*>卖家中心 10-01 · 较旧</, '超过 30 天标较旧');
});

test('广告与评价：无数据一句提示；评价 0 条显示暂无评价，有评分显示 ★ 与条数', () => {
  const noAds = R.adsCell({ ads: null }, 'THB');
  assert.match(noAds, /perf-note[^>]*>近7天无广告数据</);

  const ads = R.adsCell({ ads: { impressions: 18200, clicks: 210, ctr: 0.0115, expense: 168.5,
    broadGmv: 3240, broadOrders: 13, broadUnits: 13, cr: 0.062, roas: 19.23,
    directGmv: 1980, directRoi: 11.75, latestDate: '2026-12-23' } }, 'THB');
  assert.match(ads, /花费<\/span><span class="perf-v">168\.5 THB</);
  assert.match(ads, /ROAS<\/span><span class="perf-v">19\.23</);
  assert.match(ads, /perf-foot-inline[^>]*>12-23</, '日期以紧凑行内标签挂在最后一行');

  assert.match(R.ratingCell({ ratings: null }), /暂无评价数据/);
  const zero = R.ratingCell({ ratings: { ratingStar: null, ratingCount: 0, source: 'shopee_official' } });
  assert.match(zero, /暂无评价</);
  assert.match(zero, /0 条 · 官方/);

  const rated = R.ratingCell({ ratings: { ratingStar: 4.93, ratingCount: 128, source: 'shopee_official', site: 'TH' } });
  assert.match(rated, /★ 4\.9/);
  assert.match(rated, /128 条/);
  assert.match(rated, /官方 · TH/);
});

test('样式与导出：新结构有对应 CSS，CSV 导出补上 AMS 多周期列', () => {
  for (const sel of ['.perf-stat{', '.perf-row{', '.perf-tag{', '.perf-note{', '.perf-foot{', '.perf-foot.is-stale{']) {
    assert.ok(styles.includes(sel), `样式包含 ${sel}`);
  }
  assert.match(styles, /#view-products \.content-table-wrap\{max-height:720px/, '列表容器加高，内容增多时仍能多看几行');
  assert.match(ui, /'联盟多周期', '联盟周期区间', '联盟周期销售额'/, 'CSV 导出补 AMS 多周期列');
  assert.match(ui, /amsPeriod\.periodType === 'Last7d' \? '近7天'/, '导出周期转中文标签');
});
