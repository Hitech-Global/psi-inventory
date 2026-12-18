'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { buildSettingChanges, buildAdDecisionBoard } = require('../src/optimization-router');

const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

(async () => {
  // 1) 设置变更回溯：统计相邻快照真实变化，而不是快照条数；支持店铺与日期范围。
  {
    const calls = [];
    const pool = {
      async query(sql, params) {
        calls.push({ sql, params });
        return {
          rows: [{
            shop_id: 1326456001, campaign_id: 288759450,
            changes: 1, snapshots: 958,
            last_change: '2026-12-16T03:00:00.000Z',
            first_change: '2026-12-15T03:00:00.000Z',
            last_changed_fields: 'campaignBudget,targetRoas',
          }],
        };
      },
    };
    const result = await buildSettingChanges({
      pool, startDate: '2026-12-16', endDate: '2026-12-17', shopIds: [1326456001],
    });
    const sql = calls[0].sql;
    assert(sql.includes('LAG('), 'must diff adjacent snapshots with LAG');
    assert(sql.includes('IS DISTINCT FROM'), 'must compare field values');
    assert(sql.includes('HAVING count(*) FILTER (WHERE changed) > 0'), 'must only keep campaigns with real changes');
    assert(sql.includes('observed_at >= $1::date'), 'must bound window by start_date');
    assert(sql.includes('shop_id = ANY($3::bigint[])'), 'must scope to selected shop');
    assert.deepStrictEqual(calls[0].params, ['2026-12-16', '2026-12-17', [1326456001]]);
    assert.strictEqual(result.windowStart, '2026-12-16');
    assert.strictEqual(result.windowEnd, '2026-12-17');
    assert.strictEqual(result.windowDays, 2);
    assert.strictEqual(result.campaigns.length, 1);
    assert.strictEqual(result.campaigns[0].changes, 1);
    assert.strictEqual(result.campaigns[0].snapshots, 958);
    assert.deepStrictEqual(result.campaigns[0].lastChangedFields, ['campaignBudget', 'targetRoas']);
  }

  // 2) 未传日期时仍按 days 滚动窗口。
  {
    const calls = [];
    const pool = {
      async query(sql, params) {
        calls.push({ sql, params });
        return { rows: [] };
      },
    };
    const result = await buildSettingChanges({ pool, days: 14 });
    assert(calls[0].sql.includes('now() - $1::int * interval'), 'default rolling window');
    assert.deepStrictEqual(calls[0].params, [14]);
    assert.strictEqual(result.windowDays, 14);
    assert.strictEqual(result.windowStart, null);
  }

  // 3) 决策台支持 start_date/end_date 与 shop_ids。
  {
    const calls = [];
    const pool = {
      async query(sql, params) {
        calls.push({ sql, params });
        if (/shopee_shop_profiles/.test(sql)) {
          return { rows: [{ shop_id: 1, country_code: 'ID', currency: 'IDR' }] };
        }
        if (/shopee_ad_item_daily/.test(sql)) {
          return {
            rows: [
              { shop_id: 1, item_id: 101, impressions: 100, clicks: 5, expense: 200, orders: 0, gmv: 0 },
              { shop_id: 1, item_id: 102, impressions: 300, clicks: 20, expense: 100, orders: 4, gmv: 600 },
            ],
          };
        }
        return { rows: [] };
      },
    };
    const result = await buildAdDecisionBoard({
      pool, startDate: '2026-12-16', endDate: '2026-12-17', shopIds: [1],
    });
    const boardCall = calls.find(call => /shopee_ad_item_daily/.test(call.sql));
    assert(boardCall.sql.includes('event_date BETWEEN $1::date AND $2::date'));
    assert(boardCall.sql.includes('shop_id = ANY($3::bigint[])'));
    assert.deepStrictEqual(boardCall.params, ['2026-12-16', '2026-12-17', [1]]);
    assert.strictEqual(result.windowDays, 2);
    assert.strictEqual(result.windowStart, '2026-12-16');
    assert.strictEqual(result.windowEnd, '2026-12-17');
    assert.strictEqual(result.waste.length, 1);
    assert.strictEqual(result.scale.length, 1);
    assert.strictEqual(result.scale[0].roas, 6);
  }

  // 4) 路由透传 start_date / end_date / shop_ids。
  const router = read('src/optimization-router.js');
  assert(router.includes('startDate: req.query.start_date, endDate: req.query.end_date'));
  assert(router.includes('shopIds: parseShopIds(req)'));

  // 5) 前端：诊断列计算、分页、CSV、趋势图、结构化归因。
  const ui = read('web/product-card-ui-v2.js');
  [
    'adDiagnosisCell', '有花费无订单', '低于 Target',
    'ad-list-pager', 'data-ad-page-size', 'ad-page-hidden', 'updatePagerUi',
    'exportTableCsv', 'data-export-csv', 'exportCsvFor',
    'dailyTrendChart', 'hourlyExpenseChart', 'hourly-peak-row', 'peakHourOf',
    'renderAttributionEvidence', 'attribution-bar', 'attribution-notes',
  ].forEach(token => assert(ui.includes(token), `Product Card UI missing ${token}`));
  assert(!ui.includes("metricCol('averageRank')"), 'averageRank placeholder column should be removed');

  // 6) 优化面板：决策台折叠摘要、跟随筛选、移到 Product Card 之后。
  const optUi = read('web/optimization-ui.js');
  ['decisionFilterContext', 'start_date', 'end_date', 'shop_ids', 'opt-decision-details', 'opt-decision-summary', 'view.appendChild(host)']
    .forEach(token => assert(optUi.includes(token), `optimization UI missing ${token}`));
  const css = read('web/styles.css');
  ['opt-decision-details', 'attribution-bar', 'position:sticky'].forEach(token =>
    assert(read('web/product-card-ui-v2.js').includes(token) || css.includes(token), `missing style ${token}`));

  console.log('ad diagnosis ui tests passed');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
