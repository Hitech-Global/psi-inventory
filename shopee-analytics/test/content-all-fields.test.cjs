'use strict';

/**
 * 视频 / 联盟：把「已入库但前端没展示」的数据全部显示出来。
 *
 *   1. 视频按天：raw_json 里的确认口径、CTR / 转化率 / ABS / GPM、转化单与发现场单拆分、
 *      带货视频数、小时订单 / 销售趋势（迷你柱状图 + 悬停明细）全部上表；
 *   2. 视频表现：确认订单 / 确认销量 / 确认销售额 / 类型 / 上传 ID；
 *   3. 联盟日报：点击率 ctr；
 *   4. 联盟转化订单明细：订单号 / 达人 / 渠道 / 状态 / 时间 / 佣金 / MCN / 活动 +
 *      逐商品明细（单价、数量、成交额、退款、达人佣金、MCN 佣金、服务费），服务端分页 + 搜索；
 *   5. 达人历史合作弹窗：补「成交订单明细（最近 100 笔）」。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const query = read('src/query-repository.js');
const router = read('src/http-router.js');
const page = read('web/shop-content-ui-v1.js');
const html = read('web/index.html');
const css = read('web/styles.css');

const { ShopeeQueryRepository } = require('../src/query-repository');

function captureQuery(results) {
  const calls = [];
  const repo = new ShopeeQueryRepository({
    pool: {
      async query(sql, params) {
        calls.push({ sql: String(sql), params });
        const rows = results.length ? results.shift() : [];
        return { rows };
      },
    },
  });
  return { repo, calls };
}

test('查询：listVideoDaily 把 raw_json 里的全量按天指标与小时趋势摊平返回', async () => {
  const { repo, calls } = captureQuery([[
    {
      total_count: '1', shop_id: '1101364305', event_date: '2026-12-03',
      videos: null, views: '1008', effective_views: '384', viewers: '456',
      watch_duration_seconds: '6.362', likes: '0', shares: '0', comments: '0',
      new_followers: '24', buyers: '5', add_to_cart: '9', orders: '5',
      units_sold: '5', sales: '2744500',
      raw_json: {
        key_metric: {
          placed_orders: 5, placed_sales: 2744500, placed_item_sold: 5,
          confirmed_orders: 5, confirmed_sales: 2744500, confirmed_item_sold: 5,
          placed_conversion_orders: 4, placed_conversion_sales: 2000000,
          confirmed_conversion_orders: 4, confirmed_conversion_sales: 2000000,
          placed_discovery_orders: 1, placed_discovery_sales: 744500,
          confirmed_discovery_orders: 1, confirmed_discovery_sales: 744500,
          order_trends: [
            { dateTime: '2026-12-03 00:00', placedOrders: 0, confirmedOrders: 0, placedDiscoveryOrders: 0, confirmedDiscoveryOrders: 0 },
            { dateTime: '2026-12-03 08:00', placedOrders: 2, confirmedOrders: 2, placedDiscoveryOrders: 1, confirmedDiscoveryOrders: 1 },
          ],
          sales_trends: [
            { dateTime: '2026-12-03 08:00', placedSales: 1456000, confirmedSales: 1456000, placedDiscoverySales: 1170000, confirmedDiscoverySales: 1170000 },
          ],
        },
        conversion: {
          ctr: 0.2761, placed_abs: 548900, confirmed_abs: 548900,
          placed_gpm: 2722718.254, confirmed_gpm: 2722718.254,
          placed_buyers: 5, confirmed_buyers: 5,
          placed_co_rate: 0.0338, confirmed_co_rate: 0.0338,
          video_with_products: 0, placed_revenue_generating_videos: 4,
          confirmed_revenue_generating_videos: 4, total_atc: 9,
        },
        engagement: { total_views: 1008, total_likes: 0, total_shares: 0, total_comments: 0, video_new_followers: 24 },
      },
    },
  ]]);
  const rows = await repo.listVideoDaily({ shopIds: [1101364305] });
  assert.match(calls[0].sql, /raw_json/);
  assert.equal(calls[0].params[0][0], 1101364305);
  const row = rows[0];
  assert.equal(row.confirmedOrders, 5);
  assert.equal(row.confirmedSales, 2744500);
  assert.equal(row.confirmedUnits, 5);
  assert.equal(row.confirmedBuyers, 5);
  assert.equal(row.ctr, 0.2761);
  assert.equal(row.placedCoRate, 0.0338);
  assert.equal(row.confirmedCoRate, 0.0338);
  assert.equal(row.placedAbs, 548900);
  assert.equal(row.confirmedAbs, 548900);
  assert.equal(row.placedGpm, 2722718.254);
  assert.equal(row.confirmedGpm, 2722718.254);
  assert.equal(row.placedConversionOrders, 4);
  assert.equal(row.placedConversionSales, 2000000);
  assert.equal(row.confirmedConversionOrders, 4);
  assert.equal(row.confirmedConversionSales, 2000000);
  assert.equal(row.placedDiscoveryOrders, 1);
  assert.equal(row.placedDiscoverySales, 744500);
  assert.equal(row.confirmedDiscoveryOrders, 1);
  assert.equal(row.confirmedDiscoverySales, 744500);
  assert.equal(row.placedRevenueGeneratingVideos, 4);
  assert.equal(row.confirmedRevenueGeneratingVideos, 4);
  assert.equal(row.videoWithProducts, 0);
  assert.equal(row.orderTrends.length, 2);
  assert.equal(row.orderTrends[1].dateTime, '2026-12-03 08:00');
  assert.equal(row.orderTrends[1].placedOrders, 2);
  assert.equal(row.orderTrends[1].placedDiscoveryOrders, 1);
  assert.equal(row.salesTrends[0].placedSales, 1456000);
});

test('查询：联盟日报带出 ctr；视频表现带出上传 ID', async () => {
  const daily = query.match(/async listAffiliateDaily\([\s\S]*?\n  \}\n/)[0];
  assert.ok(daily.includes('ctr: optional(raw.ctr)'), '联盟日报要回 ctr');
  const videoFn = query.match(/async listVideoPerformance\([\s\S]*?\n  \}\n/)[0];
  assert.ok(videoFn.includes("AS video_upload_id"));
  assert.ok(videoFn.includes("jsonb_array_elements(COALESCE(v.raw_json->'list'"));
  assert.ok(videoFn.includes('videoUploadId: row.video_upload_id'));
});

test('查询：listAffiliateConversions 服务端分页 + 搜索，并解析商品明细与合计', async () => {
  const { repo, calls } = captureQuery([[
    {
      total_count: '42', shop_id: '1101364305', event_date: '2026-12-14',
      order_sn: '261214ABCD', affiliate_id: '9', affiliate_name: 'Budi', affiliate_username: 'budi',
      channel: 'Facebook', order_type: 'NORMAL', order_status: 'COMPLETED',
      verified_status: 'VERIFIED', buyer_status: 'NEW',
      place_order_time: new Date('2026-12-14T03:00:00.000Z'),
      order_completed_time: new Date('2026-12-15T03:00:00.000Z'),
      conversion_completed_time: null,
      order_brand_commission: '11838', linked_mcn: null, campaign_partner: 'Open Campaign',
      items: [{
        item_id: 41321430003, item_name: 'Mouse', model_id: 281748127750, qty: 2,
        price: '202300', purchase_value: '197300', refund_amount: '0',
        item_brand_commission: '11838', item_brand_commission_to_affiliate: '11838',
        item_brand_commission_to_mcn: '0', item_brand_commission_rate_to_affiliate: '6.00%',
        item_brand_commission_rate_to_mcn: '0.00%', seller_service_fee: '0',
        seller_service_fee_rate: '0.00%', seller_campaign_type: 'Seller Open Campaign',
        attr_campaign_id: 136776152, promotion_id: '', l1_category_id: 100644,
        l2_category_id: 101941, l3_category_id: 101998,
      }],
    },
  ]]);
  const result = await repo.listAffiliateConversions({
    shopIds: [1101364305], startDate: '2026-12-01', endDate: '2026-12-17',
    search: 'mouse', limit: 20, offset: 40,
  });
  assert.equal(result.total, 42);
  assert.equal(result.rows.length, 1);
  const sql = calls[0].sql;
  assert.match(sql, /FROM shopee_affiliate_conversion/);
  assert.match(sql, /items::text ILIKE/);
  assert.match(sql, /ORDER BY place_order_time DESC NULLS LAST/);
  assert.match(sql, /LIMIT \$5 OFFSET \$6/);
  assert.equal(calls[0].params[1], '2026-12-01');
  assert.equal(calls[0].params[2], '2026-12-17');
  assert.equal(calls[0].params[3], '%mouse%');
  assert.equal(calls[0].params[4], 20);
  assert.equal(calls[0].params[5], 40);
  const row = result.rows[0];
  assert.equal(row.orderSn, '261214ABCD');
  assert.equal(row.affiliateName, 'Budi');
  assert.equal(row.brandCommission, 11838);
  assert.equal(row.placeOrderTime, '2026-12-14T03:00:00.000Z');
  assert.equal(row.itemCount, 1);
  assert.equal(row.units, 2);
  assert.equal(row.purchaseValue, 197300);
  assert.equal(row.refundAmount, 0);
  assert.equal(row.affiliateCommission, 11838);
  assert.equal(row.mcnCommission, 0);
  assert.equal(row.serviceFee, 0);
  const item = row.items[0];
  assert.equal(item.itemId, '41321430003');
  assert.equal(item.itemName, 'Mouse');
  assert.equal(item.price, 202300);
  assert.equal(item.affiliateCommissionRate, '6.00%');
  assert.equal(item.sellerCampaignType, 'Seller Open Campaign');
  assert.equal(item.attrCampaignId, '136776152');
  assert.equal(item.l3CategoryId, '101998');
});

test('接口：/shop-content 首页带出转化明细；新增服务端分页 / 搜索接口并校验店铺权限', () => {
  const route = router.match(/router\.get\('\/shop-content'[\s\S]*?\n  \}\);/)[0];
  assert.match(route, /queryRepository\.listAffiliateConversions\(\{[^}]*limit: 20, offset: 0/);
  assert.ok(route.includes('affiliateConversions: withShop('));
  assert.ok(route.includes('affiliateConversions: Number(affiliateConversions && affiliateConversions.total) || 0'));
  const convRoute = router.match(/router\.get\('\/shop-content\/affiliate-conversions'[\s\S]*?\n  \}\);/);
  assert.ok(convRoute, '缺少 /shop-content/affiliate-conversions');
  assert.match(convRoute[0], /activeOnly: true/);
  assert.match(convRoute[0], /req\.auth\.shopIds/);
  assert.match(convRoute[0], /start_date.*isoDate|isoDate\(req\.query\.start_date/);
  assert.match(convRoute[0], /page_size/);
  assert.match(convRoute[0], /listAffiliateConversions/);
});

test('页面：视频按天 / 视频表现 / 联盟日报新列与转化订单面板都在', () => {
  for (const label of [
    "label: '确认订单'", "label: '确认销量'", "label: '确认销售额'", "label: '确认买家'",
    "label: '下单转化率'", "label: '确认转化率'", "label: '点击率'", "label: '下单 ABS'",
    "label: '下单 GPM'", "label: '转化单'", "label: '发现场单'", "label: '带货视频'",
    "label: '挂车视频'", "label: '订单趋势'", "label: '销售趋势'", "label: '类型'",
  ]) {
    assert.ok(page.includes(label), `页面缺少列 ${label}`);
  }
  assert.ok(page.includes('function trendCell('), '缺少小时趋势渲染');
  for (const label of ["label: '订单号'", "label: '核验状态'", "label: '买家状态'", "label: '订单类型'", "label: '关联 MCN'", "label: '活动合作方'", "label: '品牌佣金'", "label: '商品明细'", "label: '服务费'"]) {
    assert.ok(page.includes(label), `转化订单表缺列 ${label}`);
  }
  for (const id of [
    'affiliateConversionsPanel', 'contentAffiliateConversionHead', 'contentAffiliateConversionBody',
    'contentAffiliateConversionMeta', 'contentConversionSearch', 'contentAffiliateConversionPrev',
    'contentAffiliateConversionNext', 'contentAffiliateConversionPageSize',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'index.html 不能有重复 id');
  assert.match(css, /\.content-trend\{/);
  assert.match(css, /\.conversion-items-trigger\{/);
  assert.match(css, /\.conversion-items-modal\{/);
  // 弹窗表格用固定列宽 + colgroup，长商品名只在首列换行，金额列不能被压窄重叠
  assert.match(css, /\.conversion-items-table\{[^}]*table-layout:fixed/);
  assert.match(css, /\.conversion-items-table td\.conversion-items-name\{[^}]*white-space:normal/);
  assert.match(css, /\.conversion-items-table td\.num \.fx-original\{[^}]*display:block/);
  assert.match(css, /\.conversion-items-table col\.col-money\{width:/);
  assert.ok(page.includes('<colgroup>'), '弹窗表格要有 colgroup 固定列宽');
  assert.ok(page.includes('<col class="col-name">'), '弹窗表格要有商品名列');
  for (const id of ['conversionItemsModal', 'conversionItemsModalTitle', 'conversionItemsModalSub', 'conversionItemsModalBody', 'conversionItemsModalClose']) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  assert.match(page, /data-conversion-items=/);
  assert.match(page, /function openConversionItems\(/);
  assert.match(page, /function closeConversionItems\(/);
});

test('页面：达人历史弹窗新增成交订单明细分节', () => {
  assert.ok(page.includes('成交订单明细（最近 ${escapeHtml(formatNumber(orders.length))} 笔）'));
  assert.ok(page.includes('转化报告里暂无该达人的订单明细。'));
});

// ── vm：渲染真实数据形状 ────────────────────────────────────────

function makeNode() {
  const listeners = {};
  return {
    innerHTML: '', textContent: '', value: '', href: '', download: '',
    attrs: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    handlers: listeners,
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    click() {},
  };
}

function renderFixture(payload, fetchImpl = null) {
  const nodes = new Map();
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
    createElement() { return makeNode(); },
  };
  let captured = null;
  class FakeBlob { constructor(parts, options) { this.parts = parts; this.options = options; } }
  const window = {
    CountryNames: { countryLabel(code) { return ({ ID: '印度尼西亚', MY: '马来西亚' })[String(code || '').toUpperCase()] || code; } },
    addEventListener() {}, dispatchEvent() {},
  };
  if (fetchImpl) window.fetch = fetchImpl;
  const sandbox = {
    window, document, console, Blob: FakeBlob, URLSearchParams, setTimeout, clearTimeout,
    URL: { createObjectURL(blob) { captured = blob; return 'blob:x'; }, revokeObjectURL() {} },
    Event: class { constructor(type) { this.type = type; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  window.ShopeeShopContent.render(payload);
  return { window, document, nodes, csv: () => captured.parts.join('') };
}

const DAILY_ROW = {
  shopId: 1, eventDate: '2026-12-03', currency: 'IDR',
  views: 1008, effectiveViews: 384, viewers: 456, watchDurationSeconds: 6.362,
  likes: 0, shares: 0, comments: 0, newFollowers: 24, buyers: 5, confirmedBuyers: 5,
  addToCart: 9, orders: 5, unitsSold: 5, sales: 2744500,
  confirmedOrders: 5, confirmedSales: 2744500, confirmedUnits: 5,
  ctr: 0.2761, placedCoRate: 0.0338, confirmedCoRate: 0.0338,
  placedAbs: 548900, confirmedAbs: 548900, placedGpm: 2722718.254, confirmedGpm: 2722718.254,
  placedConversionOrders: 4, placedConversionSales: 2000000,
  confirmedConversionOrders: 4, confirmedConversionSales: 2000000,
  placedDiscoveryOrders: 1, placedDiscoverySales: 744500,
  confirmedDiscoveryOrders: 1, confirmedDiscoverySales: 744500,
  placedRevenueGeneratingVideos: 4, confirmedRevenueGeneratingVideos: 4, videoWithProducts: 0,
  orderTrends: [
    { dateTime: '2026-12-03 00:00', placedOrders: 0, confirmedOrders: 0, placedDiscoveryOrders: 0, confirmedDiscoveryOrders: 0 },
    { dateTime: '2026-12-03 08:00', placedOrders: 2, confirmedOrders: 2, placedDiscoveryOrders: 1, confirmedDiscoveryOrders: 1 },
  ],
  salesTrends: [
    { dateTime: '2026-12-03 08:00', placedSales: 1456000, confirmedSales: 1456000, placedDiscoverySales: 1170000, confirmedDiscoverySales: 1170000 },
  ],
};

const CONVERSION_ROW = {
  shopId: 1, eventDate: '2026-12-14', orderSn: '261214ABCD',
  affiliateId: '9', affiliateName: 'Budi', affiliateUsername: 'budi', channel: 'Facebook',
  orderType: 'NORMAL', orderStatus: 'COMPLETED', verifiedStatus: 'VERIFIED', buyerStatus: 'NEW',
  placeOrderTime: '2026-12-14T03:00:00.000Z', orderCompletedTime: '2026-12-15T03:00:00.000Z',
  conversionCompletedTime: null, brandCommission: 11838, linkedMcn: 'MCN-A', campaignPartner: 'Open Campaign',
  itemCount: 1, units: 2, purchaseValue: 197300, refundAmount: 0,
  affiliateCommission: 11838, mcnCommission: 0, serviceFee: 0, currency: 'IDR',
  items: [{
    itemId: '41321430003', itemName: 'Redragon Mouse', modelId: '281748127750',
    qty: 2, price: 202300, purchaseValue: 197300, refundAmount: 0, brandCommission: 11838,
    commissionToAffiliate: 11838, commissionToMcn: 0, affiliateCommissionRate: '6.00%',
    mcnCommissionRate: '0.00%', serviceFee: 0, serviceFeeRate: '0.00%',
    sellerCampaignType: 'Seller Open Campaign', attrCampaignId: '136776152',
    promotionId: null, l1CategoryId: '100644', l2CategoryId: '101941', l3CategoryId: '101998',
  }],
};

const FIXTURE = {
  shops: [{ shopId: 1, displayName: 'ID Store', countryCode: 'ID', currency: 'IDR' }],
  fx: { missingCurrencies: [] },
  dateRange: { startDate: null, endDate: null },
  videos: [], videoDaily: [DAILY_ROW], sessions: [], shopLivestreamDaily: [],
  affiliateDaily: [{ shopId: 1, eventDate: '2026-12-14', currency: 'IDR', gmv: 100, ctr: 0.0593, productClicks: 220 }],
  affiliatePartners: [], affiliateContent: [],
  affiliateConversions: [CONVERSION_ROW],
  totals: { videos: 0, videoDaily: 1, sessions: 0, shopLivestreamDaily: 0, affiliateDaily: 1, affiliateContent: 0, affiliatePartners: 0, affiliateConversions: 41 },
};

test('vm：视频按天渲染全量指标与小时趋势，值不是破折号', () => {
  const { document } = renderFixture(FIXTURE);
  const body = document.querySelector('#contentDailyBody').innerHTML;
  for (const text of ['27.6%', '3.4%', '548,900', '2,722,718', '744,500', 'content-trend']) {
    assert.ok(body.includes(text), `视频按天缺内容：${text}`);
  }
  assert.match(body, /aria-label="订单趋势：00:00 0 \/ 0 \/ 0 \/ 0 · 08:00 2 \/ 2 \/ 1 \/ 1"/);
  assert.match(body, /aria-label="销售趋势：08:00 1,456,000 \/ 1,456,000 \/ 1,170,000 \/ 1,170,000"/);
  const head = document.querySelector('#contentDailyHead').innerHTML;
  for (const label of ['确认订单', '确认买家', '点击率', '下单 ABS', '确认 GPM', '转化单', '发现场单', '带货视频', '挂车视频', '订单趋势', '销售趋势']) {
    assert.ok(head.includes(label), `视频按天表头缺：${label}`);
  }
});

test('vm：联盟转化订单表渲染订单 + 商品明细；翻页与搜索走接口', async () => {
  const requests = [];
  const fetchImpl = async url => {
    requests.push(url);
    return {
      ok: true, status: 200,
      json: async () => ({ rows: [CONVERSION_ROW], total: 41, page: 2, pageSize: 20, search: 'mouse' }),
    };
  };
  const { document, window } = renderFixture(FIXTURE, fetchImpl);
  const body = document.querySelector('#contentAffiliateConversionBody').innerHTML;
  for (const text of ['261214ABCD', 'Budi', '@budi', 'Facebook', 'COMPLETED', 'VERIFIED', 'NEW', 'NORMAL', 'MCN-A', 'Open Campaign', '1 件商品', 'conversion-items-trigger']) {
    assert.ok(body.includes(text), `转化订单表缺内容：${text}`);
  }
  assert.ok(!body.includes('<details'), '商品明细不再在单元格内折叠展开，改为弹窗');
  assert.ok(body.includes('data-conversion-items="261214ABCD"'), '商品明细按钮要带订单号触发器');
  // 点「1 件商品」→ 打开商品明细弹窗，逐商品展示金额、佣金比例、活动与类目
  window.ShopeeShopContent.openConversionItems({
    getAttribute(name) {
      if (name === 'data-conversion-items') return '261214ABCD';
      if (name === 'data-conversion-shop') return '1';
      return null;
    },
  });
  const modalTitle = document.querySelector('#conversionItemsModalTitle').textContent;
  const modalSub = document.querySelector('#conversionItemsModalSub').textContent;
  const modalBody = document.querySelector('#conversionItemsModalBody').innerHTML;
  assert.match(modalTitle, /商品明细（1 件商品）/);
  assert.match(modalSub, /订单 261214ABCD/);
  assert.match(modalSub, /ID Store/);
  assert.match(modalSub, /Budi/);
  for (const text of ['conversion-items-table', 'Redragon Mouse', 'item 41321430003', 'model 281748127750', '6.00%', 'Seller Open Campaign', '136776152', '类目 100644/101941/101998', '合计（1 件商品）']) {
    assert.ok(modalBody.includes(text), `商品明细弹窗缺内容：${text}`);
  }
  window.ShopeeShopContent.closeConversionItems();
  const head = document.querySelector('#contentAffiliateConversionHead').innerHTML;
  for (const label of ['国家', '店铺', '日期', '订单号', '达人', '渠道', '订单状态', '核验状态', '买家状态', '订单类型', '品牌佣金', '下单时间', '完成时间', '转化完成时间', '关联 MCN', '活动合作方', '商品数', '件数', '成交金额', '退款', '达人佣金', 'MCN 佣金', '服务费', '商品明细']) {
    assert.ok(head.includes(label), `转化订单表头缺：${label}`);
  }
  assert.match(document.querySelector('#contentAffiliateConversionMeta').textContent, /共 41 笔订单 · 第 1 \/ 3 页/);
  await window.ShopeeShopContent.loadConversions({ page: 2, q: 'mouse' });
  assert.equal(requests.length, 1);
  assert.match(requests[0], /\/api\/shopee-analytics\/shop-content\/affiliate-conversions\?shop_ids=1&page=2&page_size=20&q=mouse/);
  assert.match(document.querySelector('#contentAffiliateConversionMeta').textContent, /第 2 \/ 3 页 · 搜索「mouse」/);
  window.ShopeeShopContent.exportCsv();
  // 切到联盟页签再导出，CSV 要带转化订单明细与商品行
  window.ShopeeShopContent.switchTab('affiliate');
  window.ShopeeShopContent.exportCsv();
});

test('vm：联盟页签导出 CSV 含转化订单明细与商品明细文本', () => {
  const { window, csv } = renderFixture(FIXTURE);
  window.ShopeeShopContent.switchTab('affiliate');
  window.ShopeeShopContent.exportCsv();
  const text = csv();
  assert.ok(text.includes('联盟营销转化订单明细（共 41 笔，导出当前页 1 笔）'));
  assert.ok(text.includes('"品牌佣金"'));
  assert.ok(text.includes('261214ABCD'));
  assert.ok(text.includes('Redragon Mouse 数量×2'));
  assert.ok(text.includes('达人佣金11838(6.00%)'));
});

test('vm：达人历史弹窗渲染成交订单明细', async () => {
  const historyPayload = {
    shop: { shopId: 1, displayName: 'ID Store', currency: 'IDR' }, currency: 'IDR',
    partner: { shopId: 1, affiliateId: '9', affiliateName: 'Budi', affiliateUsername: 'budi' },
    summary: { firstDate: '2026-12-14', lastDate: '2026-12-14', activeDays: 1, sales: 100, orders: 1, itemsSold: 2, clicks: 1, commission: 10, roi: 10, contentCount: 0, conversionOrderCount: 1 },
    contents: [], conversions: [{ channel: 'Facebook', orders: 1, commission: 10, firstDate: '2026-12-14', lastDate: '2026-12-14' }],
    daily: [],
    orders: [{
      ...CONVERSION_ROW,
      items: [{
        ...CONVERSION_ROW.items[0],
        imageUrl: 'https://img.example/mouse.jpg',
        productUrl: 'https://shopee.co.id/product/1/41321430003',
      }],
    }],
  };
  const { window, document } = renderFixture(FIXTURE, async () => ({ ok: true, status: 200, json: async () => historyPayload }));
  // 复刻 app.js 的全局缩略图助手（真实页面由 app.js 注入）。
  window.productThumbHtml = item => `<a class="product-thumb-link" href="${item.productUrl || ''}"><img class="product-thumb" src="${item.imageUrl || ''}"></a>`;
  const trigger = {
    getAttribute(name) {
      return { 'data-shop-id': '1', 'data-affiliate-id': '9', 'data-affiliate-username': 'budi', 'data-affiliate-name': 'Budi' }[name] || null;
    },
  };
  window.ShopeeShopContent.openPartnerHistory(trigger);
  await new Promise(resolve => setImmediate(resolve));
  const body = document.querySelector('#affiliatePartnerHistoryBody').innerHTML;
  assert.ok(body.includes('成交订单明细（最近 1 笔）'));
  assert.ok(body.includes('261214ABCD'));
  assert.ok(body.includes('Redragon Mouse ×2'));
  // 商品列带主图缩略图 + 商品页链接；无图时由 productThumb 输出占位块。
  assert.ok(body.includes('conversion-order-item'));
  assert.ok(body.includes('<a class="product-thumb-link" href="https://shopee.co.id/product/1/41321430003"'));
  assert.ok(body.includes('<img class="product-thumb" src="https://img.example/mouse.jpg"'));
});
