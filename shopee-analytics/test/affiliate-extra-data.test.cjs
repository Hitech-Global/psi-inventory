'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const {
  fetchAmsUpdateTime,
  fetchAmsCampaignKeyMetrics,
  fetchAmsOpenCampaignPerformance,
  fetchAmsTargetedCampaignPerformance,
  fetchAmsOpenCampaignAddedProducts,
  fetchAmsValidationList,
  validationReportMonthWindow,
  fetchAmsValidationReportRange,
  flattenAmsValidationOrders,
  fetchAmsProductPerformanceDay,
} = require('../src/sync-ams');
const { ShopeeAffiliateCampaignRepository } = require('../src/affiliate-campaign-repository');
const { attachShopContentCny, buildRateMap } = require('../src/exchange-rate-service');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

const rateMap = buildRateMap([{ currency: 'IDR', ratePerCny: 2700 }]);

test('AMS 平台更新时间：必须传 marker_type=AmsMarker', async () => {
  const calls = [];
  const client = {
    async shopRequest(args) {
      calls.push(args);
      return { response: { last_report_date: '2026-12-17' } };
    },
  };
  const result = await fetchAmsUpdateTime({ client, shopId: 1, accessToken: 't' });
  assert.equal(result.lastReportDate, '2026-12-17');
  assert.equal(calls[0].path, '/api/v2/ams/get_performance_data_update_time');
  assert.equal(calls[0].query.marker_type, 'AmsMarker');
});

test('AMS 活动关键指标：解析开放与定向两组字段，未出数按 notReadyYet 返回', async () => {
  const client = {
    async shopRequest() {
      return {
        response: {
          open_campaign_key_metrics: { affiliates: 3, items_sold: 4, sales: '1000', est_commission: '50' },
          targeted_campaign_key_metrics: { affiliates: 1, items_sold: 2, sales: '500', est_commission: '25' },
          fetched_date_range: { start_date: '20261214', end_date: '20261214' },
        },
      };
    },
  };
  const result = await fetchAmsCampaignKeyMetrics({ client, shopId: 1, accessToken: 't', date: '2026-12-14' });
  assert.equal(result.notReadyYet, false);
  assert.deepEqual(result.value.open, { affiliates: 3, itemsSold: 4, sales: 1000, commission: 50 });
  assert.deepEqual(result.value.targeted, { affiliates: 1, itemsSold: 2, sales: 500, commission: 25 });
  assert.ok(result.value.fetchedDateRange);

  const notReady = await fetchAmsCampaignKeyMetrics({
    client: { async shopRequest() { throw new Error('cannot be later than latest data date'); } },
    shopId: 1, accessToken: 't', date: '2026-12-19',
  });
  assert.equal(notReady.notReadyYet, true);
});

test('AMS 开放推广商品表现 / 定向活动表现：翻页取全并映射字段', async () => {
  const openQueries = [];
  const openClient = {
    async shopRequest({ query }) {
      openQueries.push(query);
      return {
        response: {
          list: [{ item_id: 11, item_name: 'Mug', affiliates: 2, item_sold: 5, sales: '300', est_commission: '15' }],
          total_count: 1, has_more: false,
        },
      };
    },
  };
  const open = await fetchAmsOpenCampaignPerformance({ client: openClient, shopId: 1, accessToken: 't', date: '2026-12-14' });
  assert.equal(open.rows[0].itemId, 11);
  assert.equal(open.rows[0].itemSold, 5);
  assert.equal(open.rows[0].commission, 15);
  assert.equal(openQueries[0].period_type, 'Day');

  const targetedClient = {
    async shopRequest() {
      return {
        response: {
          list: [{ campaign_id: 22, campaign_name: 'Push', affiliates: 4, item_sold: 7, sales: '700', est_commission: '35' }],
          total_count: 1, has_more: false,
        },
      };
    },
  };
  const targeted = await fetchAmsTargetedCampaignPerformance({ client: targetedClient, shopId: 1, accessToken: 't', date: '2026-12-14' });
  assert.equal(targeted.rows[0].campaignId, 22);
  assert.equal(targeted.rows[0].campaignName, 'Push');
  assert.equal(targeted.rows[0].sales, 700);
});

test('AMS 已加入开放推广商品：用 cursor 翻页，不用 page_no=2', async () => {
  const queries = [];
  const client = {
    async shopRequest({ query }) {
      queries.push(query);
      if (!query.cursor) {
        return {
          response: {
            item_list: [{
              item_id: 11, item_name: 'Mug', campaign_id: 22, campaign_status: 'Ongoing',
              commission_rate: 5, max_commission_rate_current_day: 8,
              period_start_time: 1700000000, period_end_time: 32503651199,
              pending_terminated_time: 0, commission_protection_list: [],
            }],
            has_more: true, cursor: 'next-1', total_count: 2,
          },
        };
      }
      return {
        response: {
          item_list: [{ item_id: 12, item_name: 'Plate', campaign_id: 22, campaign_status: 'Ongoing', commission_rate: 4 }],
          has_more: false, total_count: 2,
        },
      };
    },
  };
  const result = await fetchAmsOpenCampaignAddedProducts({ client, shopId: 1, accessToken: 't', pageSize: 1 });
  assert.equal(result.rows.length, 2);
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[0], { page_no: 1, page_size: 1 });
  assert.deepEqual(queries[1], { cursor: 'next-1', page_size: 1 });
  assert.equal(result.rows[0].commissionRate, 5);
  assert.equal(result.rows[0].periodEndTime, 32503651199);
  assert.equal(result.totalCount, 2);
});

test('AMS 结算账单与对账明细：账单月查询窗口 + 订单商品行摊平', async () => {
  assert.deepEqual(validationReportMonthWindow(202611), { startDate: '2026-09-01', endDate: '2026-10-31' });
  assert.deepEqual(validationReportMonthWindow(202601), { startDate: '2025-11-01', endDate: '2025-12-31' });

  const billClient = {
    async shopRequest() {
      return {
        response: {
          validation_list: [{
            validation_id: '1520133690002612', validation_month: 202612,
            payment_method: 1, campaign_source: 'Seller',
            online_bill: {
              total_amount: '1200', deducted_amount: '800', pending_amount: '400',
              bill_status: 1, ams_credit_deducted_amount: '0',
            },
            offline_bills: [],
          }],
        },
      };
    },
  };
  const bills = await fetchAmsValidationList({ client: billClient, shopId: 1, accessToken: 't' });
  assert.equal(bills.rows[0].validationId, '1520133690002612');
  assert.equal(bills.rows[0].totalAmount, 1200);
  assert.equal(bills.rows[0].pendingAmount, 400);

  const reportQueries = [];
  const reportClient = {
    async shopRequest({ query }) {
      reportQueries.push(query);
      return {
        response: {
          list: [{
            order_sn: 'ORDER1', order_status: 'COMPLETED', verified_status: 'VERIFIED',
            place_order_time: '2026-10-12 03:04:05', affiliate_id: 9,
            affiliate_name: 'Budi', affiliate_username: 'budi', channel: 'Facebook',
            order_type: 'NORMAL', buyer_status: 'NEW', order_brand_commission: '100',
            items: [{
              item_id: 41321430003, item_name: 'Mouse', model_id: 281748127750,
              l1_category_id: 100644, l2_category_id: 101941, l3_category_id: 101998,
              promotion_id: '', price: '50', qty: 2, seller_campaign_type: 'Seller Open Campaign',
              attr_campaign_id: 136776152, purchase_value: '90', refund_amount: '0',
              item_brand_commission: '80', item_brand_commission_rate_to_affiliate: '6.00%',
              item_brand_commission_to_affiliate: '70', item_brand_commission_rate_to_mcn: '1.00%',
              item_brand_commission_to_mcn: '10', seller_service_fee_rate: '2.00%', seller_service_fee: '2',
            }],
          }],
          total_count: 1, has_more: false,
        },
      };
    },
  };
  const report = await fetchAmsValidationReportRange({
    client: reportClient, shopId: 1, accessToken: 't',
    validationId: '1520133690002612', validationMonth: 202612,
    startTime: 100, endTime: 200,
  });
  assert.equal(report.orders.length, 1);
  assert.equal(reportQueries[0].validation_id, '1520133690002612');
  assert.equal(reportQueries[0].validation_month, 202612);
  assert.equal(reportQueries[0].campaign_source, 'Seller');
  assert.equal(reportQueries[0].place_order_time_start, 100);
  assert.equal(reportQueries[0].page_size, 100);

  const lines = flattenAmsValidationOrders(report.orders);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].lineNo, 1);
  assert.equal(lines[0].orderSn, 'ORDER1');
  assert.equal(lines[0].item.itemId, 41321430003);
  assert.equal(lines[0].item.commissionRateToAffiliate, '6.00%');
  assert.equal(lines[0].item.commissionToAffiliate, 70);
  assert.equal(lines[0].item.attrCampaignId, 136776152);
  const noItem = flattenAmsValidationOrders([{ order_sn: 'ORDER2', items: [] }]);
  assert.equal(noItem[0].item, null);
});

test('AMS 商品表现：逐页取全并带预估佣金 / 买家数 / 新买家', async () => {
  const queries = [];
  const client = {
    async shopRequest({ query }) {
      queries.push(query);
      return {
        response: {
          list: [{
            item_id: 11, item_name: 'Mug', sales: '300', items_sold: 5, orders: 4,
            clicks: 10, est_commission: '15', roi: '20', total_buyers: 4, new_buyers: 2,
          }],
          has_more: false,
        },
      };
    },
  };
  const result = await fetchAmsProductPerformanceDay({ client, shopId: 1, accessToken: 't', date: '2026-12-14' });
  assert.equal(result.notReadyYet, false);
  assert.equal(result.rows[0].commission, 15);
  assert.equal(result.rows[0].totalBuyers, 4);
  assert.equal(result.rows[0].newBuyers, 2);
  assert.equal(queries[0].page_size, 20);
});

test('联盟扩展仓储：活动表现整天替换、开放商品整店替换、对账状态不回退', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: [] };
    },
  };
  const repo = new ShopeeAffiliateCampaignRepository({ pool });

  await repo.upsertCampaignKeyMetrics({
    shopId: 1, eventDate: '2026-12-14',
    open: { affiliates: 3, itemsSold: 4, sales: 100, commission: 5 },
    targeted: { affiliates: 1, itemsSold: 2, sales: 50, commission: 2 },
    raw: { fetchedDateRange: { start_date: '20261214' } },
  });
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /ON CONFLICT \(shop_id, event_date, campaign_type\)/);
  assert.equal(calls[0].params[2], 'open');

  calls.length = 0;
  const openWritten = await repo.replaceOpenPerformance({
    shopId: 1, eventDate: '2026-12-14',
    rows: [{ itemId: 11, itemName: 'Mug', affiliates: 2, itemSold: 5, sales: 300, commission: 15 }],
  });
  assert.equal(openWritten, 1);
  assert.match(calls[0].sql, /^DELETE FROM shopee_affiliate_open_campaign_performance_daily/);
  assert.match(calls[1].sql, /INSERT INTO shopee_affiliate_open_campaign_performance_daily/);

  calls.length = 0;
  const targetedWritten = await repo.replaceTargetedPerformance({
    shopId: 1, eventDate: '2026-12-14',
    rows: [{ campaignId: 22, campaignName: 'Push', affiliates: 2, itemSold: 5, sales: 300, commission: 15 }],
  });
  assert.equal(targetedWritten, 1);
  assert.match(calls[0].sql, /^DELETE FROM shopee_affiliate_targeted_campaign_performance_daily/);

  calls.length = 0;
  const productsWritten = await repo.replaceOpenCampaignProducts({
    shopId: 1,
    rows: [{
      itemId: 11, itemName: 'Mug', campaignId: 22, campaignStatus: 'Ongoing',
      commissionRate: 5, maxCommissionRateCurrentDay: 8,
      periodStartTime: 1700000000, periodEndTime: 32503651199,
      pendingTerminatedTime: 0, commissionProtectionList: [],
    }],
  });
  assert.equal(productsWritten, 1);
  assert.match(calls[0].sql, /^DELETE FROM shopee_affiliate_open_campaign_product/);
  assert.match(calls[1].sql, /INSERT INTO shopee_affiliate_open_campaign_product/);
  assert.match(calls[1].params[7], /^2023-11-14T/);
  assert.equal(calls[1].params[9], null);

  calls.length = 0;
  await repo.upsertValidationBills({
    shopId: 1,
    bills: [{ validationId: 'b1', validationMonth: 202611, campaignSource: 'Seller', totalAmount: 100, offlineBills: [] }],
  });
  assert.match(calls[0].sql, /ON CONFLICT \(shop_id, validation_id\) DO UPDATE SET/);
  assert.doesNotMatch(calls[0].sql, /report_status = EXCLUDED/);

  calls.length = 0;
  await repo.markValidationReport({ shopId: 1, validationId: 'b1', status: 'synced', rowCount: 8, error: null });
  assert.match(calls[0].sql, /report_status = \$3/);
  assert.equal(calls[0].params[2], 'synced');

  calls.length = 0;
  const written = await repo.replaceValidationReport({
    shopId: 1, validationId: 'b1', validationMonth: 202611,
    lines: [{
      orderSn: 'ORDER1', lineNo: 1, orderStatus: 'COMPLETED', verifiedStatus: 'VERIFIED',
      affiliateId: 9, affiliateName: 'Budi', orderBrandCommission: 100,
      item: {
        itemId: 41321430003, itemName: 'Mouse', price: 50, qty: 2, purchaseValue: 90,
        commissionRateToAffiliate: '6.00%', commissionToAffiliate: 70,
      },
    }],
  });
  assert.equal(written, 1);
  assert.match(calls[0].sql, /^DELETE FROM shopee_affiliate_validation_report_item/);
  assert.match(calls[1].sql, /ON CONFLICT \(shop_id, validation_id, order_sn, line_no\)/);
  assert.equal(calls[1].params.length, 40);
  const placeholders = [...calls[1].sql.matchAll(/\$(\d+)/g)].map(m => Number(m[1]));
  assert.equal(Math.max(...placeholders), 40);
  assert.equal(calls[1].params[4], 1);
  assert.equal(calls[1].params[33], '6.00%');
});

test('联盟扩展仓储读取：COUNT(*) OVER() 挂 total，对账明细搜索参数动态追加', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/shopee_affiliate_validation_report_item/.test(sql)) {
        return {
          rows: [{
            total_count: '3', shop_id: 1, validation_id: 'b1', validation_month: 202611,
            order_sn: 'ORDER1', line_no: 1, item_id: 11, price: '50',
          }],
        };
      }
      return { rows: [{ total_count: '2', shop_id: 1, event_date: '2026-12-14', campaign_type: 'open', affiliates: '3' }] };
    },
  };
  const repo = new ShopeeAffiliateCampaignRepository({ pool });
  const metrics = await repo.listCampaignKeyMetrics({ shopIds: [1], startDate: '2026-12-01', endDate: '2026-12-14', limit: 10 });
  assert.equal(metrics.total, 2);
  assert.equal(metrics[0].campaignType, 'open');
  assert.equal(metrics[0].affiliates, 3);

  const report = await repo.listValidationReport({ shopIds: [1], shopId: 1, validationId: 'b1', search: 'Mouse', limit: 50, offset: 0 });
  assert.equal(report.total, 3);
  assert.equal(report.rows[0].itemId, 11);
  const last = calls[calls.length - 1];
  assert.match(last.sql, /r\.shop_id = \$2/);
  assert.match(last.sql, /r\.validation_id = \$3/);
  assert.match(last.sql, /ILIKE \$4/);
  assert.equal(last.params[1], 1);
  assert.equal(last.params[2], 'b1');
  assert.equal(last.params[3], '%Mouse%');
});

test('汇率：新增联盟扩展金额字段全部折人民币', () => {
  const out = attachShopContentCny({
    affiliateCampaignMetrics: [{ currency: 'IDR', sales: 270000, commission: 27000 }],
    affiliateOpenCampaignPerformance: [{ currency: 'IDR', sales: 270000, commission: 27000 }],
    affiliateTargetedCampaignPerformance: [{ currency: 'IDR', sales: 270000, commission: 27000 }],
    affiliateValidationBills: [{
      currency: 'IDR', totalAmount: 270000, deductedAmount: 135000,
      pendingAmount: 135000, amsCreditDeductedAmount: 2700,
    }],
    affiliateValidationReport: [{
      currency: 'IDR', orderBrandCommission: 27000, price: 2700, purchaseValue: 54000,
      refundAmount: 2700, itemBrandCommission: 13500, commissionToAffiliate: 10800,
      commissionToMcn: 2700, sellerServiceFee: 540,
    }],
  }, rateMap);
  assert.equal(out.affiliateCampaignMetrics[0].salesCny, 100);
  assert.equal(out.affiliateCampaignMetrics[0].commissionCny, 10);
  assert.equal(out.affiliateOpenCampaignPerformance[0].salesCny, 100);
  assert.equal(out.affiliateTargetedCampaignPerformance[0].commissionCny, 10);
  assert.equal(out.affiliateValidationBills[0].totalAmountCny, 100);
  assert.equal(out.affiliateValidationBills[0].deductedAmountCny, 50);
  assert.equal(out.affiliateValidationBills[0].pendingAmountCny, 50);
  assert.equal(out.affiliateValidationBills[0].amsCreditDeductedAmountCny, 1);
  assert.equal(out.affiliateValidationReport[0].orderBrandCommissionCny, 10);
  assert.equal(out.affiliateValidationReport[0].priceCny, 1);
  assert.equal(out.affiliateValidationReport[0].purchaseValueCny, 20);
  assert.equal(out.affiliateValidationReport[0].refundAmountCny, 1);
  assert.equal(out.affiliateValidationReport[0].itemBrandCommissionCny, 5);
  assert.equal(out.affiliateValidationReport[0].commissionToAffiliateCny, 4);
  assert.equal(out.affiliateValidationReport[0].commissionToMcnCny, 1);
  assert.equal(out.affiliateValidationReport[0].sellerServiceFeeCny, 0.2);
  assert.deepEqual(out.fx.missingCurrencies, []);
});

test('schema / 同步入口 / 接口 / 页面：扩展数据链路已接上', () => {
  const schema = read('schema-affiliate-extra.sql');
  const apply = read('scripts/apply-schema.cjs');
  for (const table of [
    'shopee_affiliate_campaign_key_metrics_daily',
    'shopee_affiliate_open_campaign_performance_daily',
    'shopee_affiliate_targeted_campaign_performance_daily',
    'shopee_affiliate_open_campaign_product',
    'shopee_affiliate_validation_bill',
    'shopee_affiliate_validation_report_item',
    'shopee_affiliate_update_time',
  ]) {
    assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  }
  assert.ok(apply.includes("'schema-affiliate-extra.sql'"));
  const runner = read('src/shop-sync-runner.js');
  for (const step of ['product-performance', 'ams-update-time', 'affiliate-campaigns', 'affiliate-campaign-products', 'affiliate-validation']) {
    assert.ok(runner.includes(`'${step}'`), `每日同步缺步骤 ${step}`);
  }
  const router = read('src/http-router.js');
  for (const field of [
    'affiliateUpdateTimes', 'affiliateCampaignMetrics', 'affiliateOpenCampaignPerformance',
    'affiliateTargetedCampaignPerformance', 'affiliateOpenCampaignProducts', 'affiliateValidationBills',
  ]) {
    assert.ok(router.includes(`${field}: withShop(`), `路由响应缺 ${field}`);
  }
  assert.match(router, /router\.get\('\/shop-content\/affiliate-validation-report'/);
  assert.match(router, /attachShopContentCny\(\{ affiliateValidationReport: rows \}/);
  const caps = read('src/backend-applications.js');
  for (const path of [
    '/api/v2/ams/get_product_performance',
    '/api/v2/ams/get_open_campaign_performance',
    '/api/v2/ams/get_targeted_campaign_performance',
    '/api/v2/ams/get_open_campaign_added_product',
    '/api/v2/ams/get_validation_list',
    '/api/v2/ams/get_validation_report',
    '/api/v2/ams/get_performance_data_update_time',
  ]) {
    assert.ok(caps.includes(path), `能力清单缺 ${path}`);
  }
});

test('前端：联盟扩展表 / 结算对账面板与商品预估佣金字段都在页面上', () => {
  const html = read('web/index.html');
  for (const id of [
    'contentAffiliateCampaignHead', 'contentAffiliateCampaignBody',
    'contentAffiliateOpenPerfHead', 'contentAffiliateOpenPerfBody',
    'contentAffiliateTargetedPerfHead', 'contentAffiliateTargetedPerfBody',
    'contentAffiliateCampaignProductHead', 'contentAffiliateCampaignProductBody',
    'contentAffiliateBillHead', 'contentAffiliateBillBody',
    'validationReportModal', 'validationReportModalTitle', 'validationReportModalClose',
    'contentAffiliateValidationHead', 'contentAffiliateValidationBody',
    'contentValidationSearch',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺 #${id}`);
  }
  // 结算对账明细改为点账单行「查看明细」弹窗查看：独立的结算对账面板已删除。
  assert.ok(!html.includes('id="affiliateValidationPanel"'), 'index.html 不应再有独立结算对账面板');
  assert.ok(!html.includes('id="contentValidationReset"'), 'index.html 不应再有查看全部账单按钮');
  const page = read('web/shop-content-ui-v1.js');
  for (const heading of ['活动关键指标', '开放推广商品表现', '定向活动表现', '已加入开放推广商品', '月度结算账单']) {
    assert.ok(html.includes(`<h2>${heading}</h2>`), `index.html 缺面板 ${heading}`);
  }
  assert.ok(html.includes('<h2 id="validationReportModalTitle">结算对账明细</h2>'), 'index.html 缺对账明细弹窗标题');
  assert.match(page, /function openValidationReport\(/);
  assert.match(page, /function closeValidationReport\(/);
  assert.match(page, /validationReportModal/);
  assert.match(page, /data-validation-report-close/);
  for (const label of [
    "label: '活动类型'", "label: '商品 ID'", "label: '活动 ID'", "label: '活动名称'",
    "label: '佣金率'", "label: '当日最高佣金率'", "label: '佣金保护名单'",
    "label: '账单总额'", "label: '已扣金额'", "label: '待扣金额'",
    "label: '达人佣金'", "label: 'MCN 佣金'", "label: '服务费'", "label: '订单品牌佣金'",
    "label: '达人佣金率'", "label: '服务费率'",
  ]) {
    assert.ok(page.includes(label), `联盟页面缺列 ${label}`);
  }
  assert.match(page, /function loadValidationReport\(/);
  assert.match(page, /\/api\/shopee-analytics\/shop-content\/affiliate-validation-report\?/);
  assert.match(page, /affiliateUpdateTimes/);
  assert.match(page, /平台最新可出数日期/);

  const productPage = read('web/product-management-ui-v1.js');
  assert.match(productPage, /联盟预估佣金/);
  assert.match(productPage, /联盟买家数/);
  assert.match(productPage, /联盟新买家/);
  assert.match(productPage, /perf\.estCommission/);
  assert.match(productPage, /perf\.totalBuyers/);
  assert.match(productPage, /perf\.newBuyers/);
});

test('前端 vm：联盟扩展表、结算账单与对账明细能渲染真实数据形状', async () => {
  const page = read('web/shop-content-ui-v1.js');
  const nodes = new Map();
  const makeNode = () => {
    const classes = new Set();
    return {
      innerHTML: '', textContent: '', value: '', disabled: false,
      classList: {
        add(name) { classes.add(name); },
        remove(name) { classes.delete(name); },
        toggle(name, force) {
          if (force === undefined) { if (classes.has(name)) classes.delete(name); else classes.add(name); }
          else if (force) classes.add(name); else classes.delete(name);
        },
        contains(name) { return classes.has(name); },
      },
      addEventListener() {}, setAttribute() {}, click() {},
    };
  };
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
    createElement() { return makeNode(); },
  };
  const requests = [];
  const reportRow = {
    shopId: 1, currency: 'IDR', validationId: 'bill-1', validationMonth: 202611,
    orderSn: 'ORDER-1', lineNo: 1, verifiedStatus: 'VERIFIED', orderStatus: 'COMPLETED',
    buyerStatus: 'NEW', orderType: 'NORMAL', placeOrderTime: '2026-10-12 03:04:05',
    orderCompletedTime: '2026-10-13 03:04:05', conversionCompletedTime: null,
    affiliateId: '9', affiliateName: 'Budi', affiliateUsername: 'budi', channel: 'Facebook',
    linkedMcn: 'MCN-A', campaignPartner: '', sellerCampaignType: 'Seller Open Campaign',
    attrCampaignId: 136776152, itemId: 41321430003, itemName: 'Redragon Mouse',
    modelId: 281748127750, l1CategoryId: 100644, l2CategoryId: 101941, l3CategoryId: 101998,
    promotionId: null, qty: 2, price: 50000, purchaseValue: 100000, refundAmount: 0,
    orderBrandCommission: 12000, itemBrandCommission: 12000,
    commissionRateToAffiliate: '6.00%', commissionToAffiliate: 10000,
    commissionRateToMcn: '1.00%', commissionToMcn: 2000,
    sellerServiceFeeRate: '2.00%', sellerServiceFee: 2000,
  };
  const window = {
    addEventListener() {}, dispatchEvent() {},
    fetch: async url => {
      requests.push(String(url));
      return {
        ok: true, status: 200,
        json: async () => ({ rows: [reportRow], total: 1, page: 1, pageSize: 50 }),
      };
    },
  };
  const payload = {
    shops: [{ shopId: 1, displayName: 'ID Store', countryCode: 'ID', currency: 'IDR' }],
    fx: { missingCurrencies: [] }, dateRange: { startDate: null, endDate: null },
    affiliateDaily: [], affiliatePartners: [], affiliateContent: [], affiliateConversions: [],
    affiliateUpdateTimes: [{ shopId: 1, lastReportDate: '2026-12-17' }],
    affiliateCampaignMetrics: [{
      shopId: 1, eventDate: '2026-12-14', campaignType: 'open', currency: 'IDR',
      affiliates: 3, itemsSold: 4, sales: 270000, salesCny: 100, commission: 27000, commissionCny: 10,
    }],
    affiliateOpenCampaignPerformance: [{
      shopId: 1, eventDate: '2026-12-14', currency: 'IDR', itemId: 11, itemName: 'Mug',
      affiliates: 2, itemSold: 5, sales: 270000, salesCny: 100, commission: 27000, commissionCny: 10,
    }],
    affiliateTargetedCampaignPerformance: [{
      shopId: 1, eventDate: '2026-12-14', currency: 'IDR', campaignId: 22, campaignName: 'Push',
      affiliates: 4, itemSold: 7, sales: 270000, salesCny: 100, commission: 27000, commissionCny: 10,
    }],
    affiliateOpenCampaignProducts: [{
      shopId: 1, currency: 'IDR', itemId: 11, itemName: 'Mug', campaignId: 22,
      campaignStatus: 'Ongoing', commissionRate: 5, maxCommissionRateCurrentDay: 8,
      periodStartTime: '2023-11-14T22:13:20.000Z', periodEndTime: '2999-12-31T00:00:00.000Z',
      pendingTerminatedTime: null, commissionProtectionList: [],
    }],
    affiliateValidationBills: [{
      shopId: 1, currency: 'IDR', validationId: 'bill-1', validationMonth: 202611,
      campaignSource: 'Seller', paymentMethod: 1, totalAmount: 270000, totalAmountCny: 100,
      deductedAmount: 135000, deductedAmountCny: 50, pendingAmount: 135000, pendingAmountCny: 50,
      amsCreditDeductedAmount: 0, amsCreditDeductedAmountCny: 0, billStatus: 1,
      offlineBills: [], reportStatus: 'synced', reportRows: 2, reportError: null,
    }],
    totals: {
      affiliateCampaignMetrics: 1, affiliateOpenCampaignPerformance: 1,
      affiliateTargetedCampaignPerformance: 1, affiliateOpenCampaignProducts: 1,
      affiliateValidationBills: 1,
    },
  };
  const sandbox = {
    window, document, console, URLSearchParams, setTimeout, clearTimeout,
    Blob: class { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL() { return 'blob:x'; }, revokeObjectURL() {} },
  };
  document.querySelector('#validationReportModal').classList.add('hidden');
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  window.ShopeeShopContent.render(payload);
  window.ShopeeShopContent.switchTab('affiliate');
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));

  // 对账明细不再随页签自动加载，只在点「查看明细」弹窗时按账单拉取。
  assert.equal(requests.some(url => url.includes('/shop-content/affiliate-validation-report?')), false, '切页签不应自动拉取对账明细');
  const modal = document.querySelector('#validationReportModal');
  assert.equal(modal.classList.contains('hidden'), true, '弹窗默认隐藏');
  assert.match(document.querySelector('#contentAffiliateCampaignBody').innerHTML, /开放推广/);
  assert.match(document.querySelector('#contentAffiliateOpenPerfBody').innerHTML, /Mug/);
  assert.match(document.querySelector('#contentAffiliateTargetedPerfBody').innerHTML, /Push/);
  const products = document.querySelector('#contentAffiliateCampaignProductBody').innerHTML;
  assert.match(products, /长期有效/);
  assert.match(products, /5%/);
  const bills = document.querySelector('#contentAffiliateBillBody').innerHTML;
  assert.match(bills, /2026-11/);
  assert.match(bills, /已同步 2 行/);
  assert.match(bills, /查看明细/);
  assert.match(bills, /data-validation-report/);
  assert.match(bills, /data-validation-id="bill-1"/);
  assert.match(bills, /data-validation-shop="1"/);

  // 点「查看明细」：打开弹窗并按该账单拉取逐单明细。
  const trigger = {
    getAttribute(name) {
      if (name === 'data-validation-id') return 'bill-1';
      if (name === 'data-validation-shop') return '1';
      return null;
    },
  };
  window.ShopeeShopContent.openValidationReport(trigger);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(modal.classList.contains('hidden'), false, '点查看明细应打开弹窗');
  const reportUrl = requests.find(url => url.includes('/shop-content/affiliate-validation-report?'));
  assert.ok(reportUrl, '打开弹窗要拉取对账明细');
  assert.match(reportUrl, /validation_id=bill-1/);
  assert.match(reportUrl, /shop_id=1/);
  assert.match(document.querySelector('#validationReportModalTitle').textContent, /2026-11/);
  assert.match(document.querySelector('#validationReportModalSub').textContent, /账单 bill-1/);
  const reportBody = document.querySelector('#contentAffiliateValidationBody').innerHTML;
  for (const text of ['ORDER-1', 'Budi', 'Redragon Mouse', '6.00%', 'Facebook', 'Seller Open Campaign']) {
    assert.ok(reportBody.includes(text), `对账明细弹窗缺 ${text}`);
  }
  assert.match(document.querySelector('#contentAffiliateValidationMeta').textContent, /共 1 行/);
  assert.match(document.querySelector('#contentNotice').innerHTML, /2026-12-17/);

  // 关闭弹窗。
  window.ShopeeShopContent.closeValidationReport();
  assert.equal(modal.classList.contains('hidden'), true, '关闭后弹窗应隐藏');
});
