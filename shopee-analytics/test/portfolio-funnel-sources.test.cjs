'use strict';

/**
 * 多店对比表与漏斗明细，也要说得出数是从哪来的。
 *
 * ★ 总览页已经标了，但这两处还没有 ——
 *   多店对比表把不同来源的数字并排放着：
 *   销售额与访客来自店铺报表，
 *   广告费与 ROAS 来自广告接口，
 *   退货来自 ERP。
 *   ★ 而店铺报表那几列，有些店是同步来的，有些是导进来的 ——
 *   拿导出导入的数字跟同步来的数字比大小，
 *   比的是两个长度不一样的窗口，
 *   差出来的那个差额会被读成增长。
 *
 * ★ 漏斗明细更明显 ——
 *   它的来源写着「来自后台的 Marketing 应用」，
 *   但那句话只说了是哪个报表，
 *   没说这个报表是同步来的还是导入的。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const { SOURCE_FETCH, SOURCE_LABELS, buildFunnelRows } = require('../src/shop-funnel');
const router = read('src/http-router.js');
const app = read('web/app.js');
const funnelUi = read('web/funnel-ui-v1.js');
const index = read('web/index.html');

// ── 每一组数都要有取数方式 ──
const { METRIC_GROUPS } = require('../src/shop-funnel');
for (const group of METRIC_GROUPS) {
  for (const definition of group.rows) {
    if (group.kind === 'change') continue;
    if (!SOURCE_LABELS[definition.key]) continue;
    assert(
      SOURCE_FETCH[definition.key],
      `${definition.key} must say how it was fetched`,
    );
  }
}

// ── 访客与流量是导入来的 ——
// 平台上没有取它们的接口，所以一直是导入的。
for (const key of ['visitor', 'productViews', 'productClicks', 'ctr', 'conversionRate']) {
  assert.equal(SOURCE_FETCH[key], 'import', `${key} comes from an export`);
}
// ── 而广告与退货是接口同步的 ——
for (const key of ['adsExpense', 'adsGmv', 'refundOrder', 'shopRating']) {
  assert.equal(SOURCE_FETCH[key], 'api', `${key} is fetched by the application`);
}

// ── 联盟营销现在是接口同步的 ──
//
// ★ 2026-12-05：后台的 Affiliate Marketing 应用授权之后实测，
//   AMS 模块的端点全部可用（答的是「参数不对」，不是「没权限」）。
//   以前写的是 'import'，那是**没授权**造成的，不是平台没有这个接口。
for (const key of [
  'affiliateGmv', 'affiliateOrders', 'affiliateCommission', 'affiliateRoas',
  'affiliateFreeSamples', 'affiliateContentViews', 'affiliateContentViewers',
  'affiliateProductClicks',
]) {
  assert.equal(SOURCE_FETCH[key], 'api', `${key} is fetched by the AMS application`);
  assert(
    /AMS 应用接口/.test(SOURCE_LABELS[key] || ''),
    `${key} must say it comes from the AMS application`,
  );
}

// ── 直播表现走的是 Brand Portal，不是 Livestream 应用 ──
//
// ★ 后台的 Livestream 应用管的是**自己的直播间**（开播、挂商品、实时点赞），
//   它没有「列出所有直播场次」的接口 ——
//   官方端点清单里只有 get_session_detail 与 get_session_metric，都是按场次查的。
//   所以店铺层面的直播表现取自 Brand Portal 的 get_shop_livestream_performance。
for (const key of ['liveSessions', 'liveHours', 'liveViews', 'liveViewers']) {
  assert(
    /Brand Portal/.test(SOURCE_LABELS[key] || ''),
    `${key} must say it comes from Brand Portal`,
  );
}

// ── 行要带上它 ──
const { rows } = buildFunnelRows([], {});
for (const row of rows) {
  if (row.kind === 'change') continue;
  if (!SOURCE_LABELS[row.key]) continue;
  assert(row.fetch, `${row.key} must carry how it was fetched`);
}

// ── 接口要按写入痕迹覆盖它 ──
// 不能写死 —— 同一份报表，这家店同步、那家店导入。
// ★ 来源是**表里写着**的 ——
//   不用再一家一家问「你是不是一次写完的」，
//   也不用拿正则去匹配文案的来源。
assert(
  router.includes('dataSource') && router.includes('SELLER_CENTRE_EXPORT'),
  'the endpoint must read the source recorded with the figures',
);
assert(
  router.includes("row.fetch = 'mixed'") && router.includes("row.fetch = 'import'"),
  'and it must say when the figures were imported',
);
assert(
  router.includes('shop.metricSources = sources'),
  'the multi-shop table must be told where each shop figures came from',
);
assert(
  router.includes('biImport: {'),
  'the funnel must be told when the figures were imported',
);

// ── 多店表要有一列 ──
assert(
  index.includes('<th>数从哪来</th>'),
  'the multi-shop table must have a column for it',
);
assert(
  app.includes('portfolioSourceCell'),
  'the multi-shop table must fill that column',
);
assert(
  app.includes('shop.metricSources'),
  'the cell must read what the endpoint said',
);

// ── 漏斗行要有标记 ──
assert(
  funnelUi.includes('function fetchTag'),
  'the funnel must be able to say it',
);
assert(
  funnelUi.includes('row.fetch'),
  'the funnel row must carry the tag',
);
assert(
  funnelUi.includes('renderSourceNote'),
  'the funnel must say when the figures were imported',
);
assert(
  index.includes('id="funnelSourceNote"'),
  'there must be a place for it',
);

console.log('Multi-shop and funnel say where the figures came from: ok');
