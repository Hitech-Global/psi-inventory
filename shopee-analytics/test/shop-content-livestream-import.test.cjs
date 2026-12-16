'use strict';

/**
 * 直播报表导入：解析、预览、写入、历史、接口与页面。
 *
 * ★ 普通店拿不到店铺级直播日报（Brand Portal 只对官方店 / Mall 开放），
 *   只能从卖家中心导出报表再导入。
 * ★ 报表列名会变（中文 / 英文 / 印尼文），所以按同义词认列；
 *   这里把几种常见写法都钉住。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const XLSX = require('xlsx');

const importer = require('../src/shop-livestream-import');
const { createShopeeAnalyticsRouter } = require('../src/http-router');
const { normalizeShopName } = require('../src/shop-name-identification');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const page = read('web/shop-content-ui-v1.js');
const html = read('web/index.html');
const ui = read('web/shop-livestream-import-ui.js');
const routerSource = read('src/http-router.js');
const serverSource = read('src/standalone-server.js');
const appSource = read('web/app.js');
const schema = read('schema-livestream-import-history.sql');
const applySchema = read('scripts/apply-schema.cjs');
const queryRepo = read('src/query-repository.js');

function workbookBuffer(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// ── 解析 ────────────────────────────────────────────────────────

test('解析：中文表头（上面还有标题行）+ 同一天多行合并', () => {
  const buffer = workbookBuffer({
    '直播数据': [
      ['店铺直播报表', null, null, null, null, null, null],
      ['日期', '直播场次', '直播时长（分钟）', '观看次数', '观看人数', '订单数', '销售额'],
      ['2026-12-10', 2, 90, '1,234', 800, 12, '2,500,000'],
      ['2026-12-11', 1, 45, 300, 200, 3, '700.500,25'],
    ],
  });
  const parsed = importer.readLivestreamReport(buffer);
  assert.equal(parsed.sheet, '直播数据');
  assert.equal(parsed.days.length, 2);
  const first = parsed.days[0];
  assert.equal(first.eventDate, '2026-12-10');
  assert.equal(first.liveSessions, 2);
  assert.equal(first.liveHours, 1.5); // 90 分钟 → 1.5 小时
  assert.equal(first.liveViews, 1234);
  assert.equal(first.liveViewers, 800);
  assert.equal(first.confirmedOrders, 12);
  assert.equal(first.confirmedSales, 2500000);
  const second = parsed.days[1];
  assert.equal(second.liveViews, 300);
  assert.equal(second.confirmedSales, 700500.25, '印尼写法（点千分位、逗号小数）要读对');
});

test('解析：英文表头 + 按场次列行（开播时间），同一天几场自动加总', () => {
  const buffer = workbookBuffer({
    Livestream: [
      ['Start Time', 'Live Duration (Minutes)', 'Views', 'Viewers', 'Orders', 'Sales'],
      ['2026-12-10 10:00', 60, 500, 400, 5, 1000],
      ['2026-12-10 20:00', 30, 300, 200, 2, 400],
      [46380, 120, 900, 700, 6, 1500], // Excel 序列号 → 2026-12-31? 见下（只验证日期解析格式）
    ],
  });
  const parsed = importer.readLivestreamReport(buffer);
  const dec10 = parsed.days.find(day => day.eventDate === '2026-12-10');
  assert.ok(dec10, '两场都在 2026-12-10');
  assert.equal(dec10.liveSessions, 2, '没有场次列时一行算一场');
  assert.equal(dec10.liveHours, 1.5);
  assert.equal(dec10.liveViews, 800);
  assert.equal(dec10.confirmedOrders, 7);
  assert.equal(dec10.confirmedSales, 1400);
  const serialDay = parsed.days.find(day => day.eventDate !== '2026-12-10');
  assert.ok(serialDay && /^\d{4}-\d{2}-\d{2}$/.test(serialDay.eventDate), 'Excel 序列号日期也要认');
});

test('解析：表头没写时长单位时按量级判断（超过 24 当作分钟）', () => {
  const buffer = workbookBuffer({
    Sheet1: [
      ['日期', '直播时长', '观看次数'],
      ['2026-12-10', 90, 100],
    ],
  });
  const parsed = importer.readLivestreamReport(buffer);
  assert.equal(parsed.durationUnit, 'minutes');
  assert.equal(parsed.days[0].liveHours, 1.5);

  const shortBuffer = workbookBuffer({
    Sheet1: [
      ['日期', '直播时长', '观看次数'],
      ['2026-12-10', 2.5, 100],
    ],
  });
  const short = importer.readLivestreamReport(shortBuffer);
  assert.equal(short.durationUnit, 'hours');
  assert.equal(short.days[0].liveHours, 2.5);
});

test('解析：数字与日期格式', () => {
  assert.equal(importer.parseNumber('1,234.56'), 1234.56);
  assert.equal(importer.parseNumber('1.234,56'), 1234.56);
  assert.equal(importer.parseNumber('1,234'), 1234);
  assert.equal(importer.parseNumber('1.234'), 1234);
  assert.equal(importer.parseNumber('12.5'), 12.5);
  assert.equal(importer.parseNumber('RP 2.500.000'), 2500000);
  assert.equal(importer.parseNumber('-'), null);
  assert.equal(importer.parseNumber(''), null);
  assert.equal(importer.parseDate('2026-12-14'), '2026-12-14');
  assert.equal(importer.parseDate('2026/12/14 00:00:00'), '2026-12-14');
  assert.equal(importer.parseDate('14/12/2026'), '2026-12-14');
  assert.equal(importer.parseDate('2026年12月14日'), '2026-12-14');
  assert.equal(importer.parseDate(46370), '2026-12-14');
  assert.equal(importer.parseDate('合计'), null);
});

test('解析：不是直播报表的文件说清原因', () => {
  assert.throws(
    () => importer.readLivestreamReport(Buffer.from('not a spreadsheet')),
    error => ['REPORT_NOT_READABLE', 'REPORT_HAS_NO_LIVESTREAM_SHEET'].includes(error.code),
  );
  const other = workbookBuffer({ Orders: [['Order SN', 'Amount'], ['A1', 100]] });
  assert.throws(
    () => importer.readLivestreamReport(other),
    error => error.code === 'REPORT_HAS_NO_LIVESTREAM_SHEET' && /没有直播数据/.test(error.message),
  );
  const headerOnly = workbookBuffer({ Live: [['日期', '直播场次'], ['', '']] });
  assert.throws(
    () => importer.readLivestreamReport(headerOnly),
    error => error.code === 'REPORT_HAS_NO_LIVESTREAM_ROWS',
  );
});

// ── 预览与写入 ──────────────────────────────────────────────────

function fakeDb() {
  const writes = [];
  const history = [];
  return {
    writes,
    history,
    async query(text, params) {
      if (text.includes('FROM shopee_shop_livestream_daily')) {
        // 预览覆盖：假设 2026-12-10 已经有数
        return { rows: [{ event_date: '2026-12-10' }] };
      }
      if (text.includes('INSERT INTO shopee_shop_livestream_daily')) {
        writes.push({ text, params });
        return { rows: [] };
      }
      if (text.includes('INSERT INTO shopee_livestream_import_history')) {
        history.push(params);
        return { rows: [{ id: '1', created_at: '2026-12-16T00:00:00.000Z' }] };
      }
      if (text.includes('FROM shopee_livestream_import_history')) {
        return { rows: [] };
      }
      throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
    },
  };
}

test('预览：覆盖与新增分开说，写入带来源标记且不拿空盖原值', async () => {
  const db = fakeDb();
  const buffer = workbookBuffer({
    Live: [
      ['日期', '直播场次', '直播时长（小时）', '观看次数', '订单数', '销售额'],
      ['2026-12-10', 2, 3, 100, 5, 900],
      ['2026-12-11', 1, 1.5, 50, 2, 300],
    ],
  });
  const preview = await importer.previewLivestreamReport({ db, shopId: 123, buffer, fileName: 'live.xlsx' });
  assert.equal(preview.dayCount, 2);
  assert.deepEqual(preview.willOverwrite, ['2026-12-10']);
  assert.deepEqual(preview.willAdd, ['2026-12-11']);
  assert.equal(preview.looksLikeLivestream, true);
  assert.equal(preview.firstDate, '2026-12-10');
  assert.equal(preview.lastDate, '2026-12-11');
  assert.ok(preview.columns.some(column => column.header === '直播场次'));
  assert.equal(preview.days[0].liveViews, 100);

  const written = await importer.writeLivestreamReport({
    db, shopId: 123, days: preview.days, fileName: 'live.xlsx', importedBy: 'alice',
  });
  assert.deepEqual(written, ['2026-12-10', '2026-12-11']);
  assert.equal(db.writes.length, 2);
  const sql = db.writes[0].text;
  assert.match(sql, /ON CONFLICT \(shop_id, event_date\) DO UPDATE SET/);
  assert.match(sql, /live_sessions=COALESCE\(EXCLUDED\.live_sessions, shopee_shop_livestream_daily\.live_sessions\)/);
  const raw = JSON.parse(db.writes[0].params[8]);
  assert.equal(raw.data_source, 'SELLER_CENTRE_EXPORT');
  assert.equal(raw.filename, 'live.xlsx');
  assert.equal(raw.imported_by, 'alice');
  assert.equal(db.writes[0].params[0], 123);
  assert.equal(db.writes[0].params[4], 100);
});

test('历史：写入与读回字段齐全', async () => {
  const db = fakeDb();
  const note = await importer.recordImport({
    db,
    entry: {
      shopId: 1101364305, filename: 'live.xlsx', recognisedByFilename: true, recognitionConfidence: 0.9,
      firstDate: '2026-12-10', lastDate: '2026-12-11', dayCount: 2, overwrittenDays: 1, addedDays: 1,
      importedBy: 'alice',
    },
  });
  assert.equal(note.id, '1');
  assert.equal(db.history.length, 1);
  assert.equal(db.history[0][0], 1101364305);
  assert.equal(db.history[0][6], 2);
  assert.equal(db.history[0][7], 1);
  assert.equal(db.history[0][8], 1);
  const rows = await importer.readImportHistory({ db, limit: 10 });
  assert.deepEqual(rows, []);
});

// ── 页面与服务装配 ──────────────────────────────────────────────

test('静态：接口、页面入口、弹窗、历史表、脚本、服务白名单都齐', () => {
  assert.match(routerSource, /router\.post\('\/shop-livestream\/import'/);
  assert.match(routerSource, /router\.get\('\/shop-livestream\/imports'/);
  assert.match(routerSource, /previewLivestreamReport\(/);
  assert.match(routerSource, /writeLivestreamReport\(/);
  assert.match(routerSource, /REPORT_HAS_NO_LIVESTREAM/);
  assert.match(routerSource, /REPORT_NOT_READABLE/);
  assert.match(routerSource, /assertShopAccess\(req, targetShopId\)/);

  for (const id of [
    'shopLivestreamImportModal', 'shopLivestreamFile', 'shopLivestreamTargetShop',
    'shopLivestreamPreview', 'shopLivestreamResult', 'shopLivestreamPreviewBtn', 'shopLivestreamImportBtn',
    'closeShopLivestreamImportBtn', 'openShopLivestreamImportBtn', 'livestreamImportHistoryRows',
    'refreshLivestreamImportHistoryBtn',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'index.html 不能有重复 id');
  assert.ok(html.includes('shop-livestream-import-ui.js'), '页面要加载导入脚本');
  assert.ok(serverSource.includes("'/shop-livestream-import-ui.js'"), '服务端要放行这个脚本');
  assert.ok(appSource.includes('openShopLivestreamImportBtn'), '按钮要接上弹窗');
  assert.ok(ui.includes('/api/shopee-analytics/shop-livestream/import?'));
  assert.ok(ui.includes("confirm: true") || ui.includes('confirm: true'), '确认才写入');
  assert.ok(ui.includes('target_shop_id'), '要落到选定的店');
  assert.ok(ui.includes('willOverwrite') && ui.includes('会盖掉'), '预览要说清覆盖');
  assert.ok(ui.includes('shopee:shops-loaded'), '店铺列表加载后要填下拉');

  assert.match(schema, /CREATE TABLE IF NOT EXISTS shopee_livestream_import_history/);
  assert.ok(applySchema.includes('schema-livestream-import-history.sql'));

  // 直播日报表加来源列，查询里能区分导入与平台同步
  assert.match(queryRepo, /raw\.data_source === 'SELLER_CENTRE_EXPORT'/);
  const liveFn = page.match(/function renderShopLiveTable\(data\) \{[\s\S]*?\n  \}\n/)[0];
  assert.ok(liveFn.includes("{ label: '来源' }"), '直播日报要有来源列');
  assert.ok(liveFn.includes('sourceLabel(row.dataSource)'));
  assert.ok(page.includes("'店铺', '日期', '来源', '直播场次'"), 'CSV 也要带来源');
});

// ── HTTP：从页面到库 ────────────────────────────────────────────

const SHOPS = [
  {
    shopId: 1101364305,
    displayName: 'REDRAGON Indonesia Official Store',
    importSourceShopName: 'REDRAGON Indonesia Official Store',
    operatorLabel: null,
    countryCode: 'ID',
    brandName: 'Redragon',
  },
  {
    shopId: 1760289140,
    displayName: 'Redragon Malaysia Local',
    importSourceShopName: 'Redragon Malaysia Store',
    operatorLabel: null,
    countryCode: 'MY',
    brandName: 'Redragon',
  },
];

async function startApp() {
  const writes = [];
  const history = [];
  const pool = {
    async query(text, params) {
      if (text.includes('FROM shopee_shop_livestream_daily')) {
        return { rows: [{ event_date: '2026-12-10' }] };
      }
      if (text.includes('INSERT INTO shopee_shop_livestream_daily')) {
        writes.push({ shopId: params[0], date: params[1], views: params[4] });
        return { rows: [] };
      }
      if (text.includes('INSERT INTO shopee_livestream_import_history')) {
        history.push(params);
        return { rows: [{ id: String(history.length), created_at: '2026-12-16T00:00:00.000Z' }] };
      }
      if (text.includes('FROM shopee_livestream_import_history')) {
        return {
          rows: history.map(entry => ({
            id: String(entry[0] || 1),
            shop_id: entry[0],
            filename: entry[1],
            recognised_by_filename: entry[2],
            recognition_confidence: entry[3],
            period_start: entry[4],
            period_end: entry[5],
            day_count: entry[6],
            overwritten_days: entry[7],
            added_days: entry[8],
            imported_by: entry[9],
            created_at: '2026-12-16T00:00:00.000Z',
            display_name: 'REDRAGON Indonesia Official Store',
            country_code: 'ID',
            brand_name: 'Redragon',
          })),
        };
      }
      throw new Error(`unexpected statement: ${text.slice(0, 60)}`);
    },
  };
  const queryRepository = {
    pool,
    async listShops() {
      return SHOPS.map(shop => ({ ...shop }));
    },
  };
  const app = express();
  app.use('/api', createShopeeAnalyticsRouter({
    repository: {},
    strategyRepository: {},
    queryRepository,
    adPromotionRepository: {},
    shopScopeRepository: {},
  }));
  app.use((error, req, res, next) => {
    res.status(error.status || 500).json({ error: error.code || 'INTERNAL_ERROR', message: error.message });
  });
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  return {
    base: `http://127.0.0.1:${server.address().port}/api`,
    writes,
    history,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

function liveReport() {
  return workbookBuffer({
    '直播数据': [
      ['日期', '直播场次', '直播时长（分钟）', '观看次数', '观看人数', '订单数', '销售额'],
      ['2026-12-10', 2, 90, 500, 400, 5, 1000],
      ['2026-12-11', 1, 30, 200, 150, 2, 400],
    ],
  });
}

test('HTTP：预览不写、确认才写、历史记下、手动选店与负例', async () => {
  const runtime = await startApp();
  try {
    const fileName = `${normalizeShopName(SHOPS[0].importSourceShopName)}.livestream.20261210-20261211.xlsx`;

    const previewRes = await fetch(`${runtime.base}/shop-livestream/import?filename=${encodeURIComponent(fileName)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: liveReport(),
    });
    const preview = await previewRes.json();
    assert.equal(previewRes.status, 200, JSON.stringify(preview));
    assert.equal(preview.targetShopId, 1101364305);
    assert.equal(preview.persisted, false);
    assert.equal(preview.dayCount, 2);
    assert.deepEqual(preview.willOverwrite, ['2026-12-10']);
    assert.deepEqual(preview.willAdd, ['2026-12-11']);
    assert.equal(preview.recognition.byFileName, true);
    assert.equal(runtime.writes.length, 0, '预览不能写');

    const importRes = await fetch(`${runtime.base}/shop-livestream/import?filename=${encodeURIComponent(fileName)}&confirm=YES`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: liveReport(),
    });
    const imported = await importRes.json();
    assert.equal(importRes.status, 200, JSON.stringify(imported));
    assert.equal(imported.persisted, true);
    assert.equal(imported.writtenDays, 2);
    assert.equal(runtime.writes.length, 2);
    assert.deepEqual(runtime.writes[0], { shopId: 1101364305, date: '2026-12-10', views: 500 });
    assert.equal(runtime.history.length, 1);

    const historyRes = await fetch(`${runtime.base}/shop-livestream/imports?limit=10`);
    const history = await historyRes.json();
    assert.equal(historyRes.status, 200);
    assert.equal(history.entries.length, 1);
    assert.equal(history.entries[0].filename, fileName);
    assert.equal(history.entries[0].dayCount, 2);

    // 手动选店：就用它
    const forcedRes = await fetch(`${runtime.base}/shop-livestream/import?target_shop_id=1760289140`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: liveReport(),
    });
    const forced = await forcedRes.json();
    assert.equal(forcedRes.status, 200);
    assert.equal(forced.targetShopId, 1760289140);
    assert.equal(forced.recognition.byFileName, false);

    // 认不出：不猜
    const unknownRes = await fetch(`${runtime.base}/shop-livestream/import?filename=someothershop.livestream.xlsx`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: liveReport(),
    });
    const unknown = await unknownRes.json();
    assert.equal(unknownRes.status, 422);
    assert.equal(unknown.error, 'SHOP_NOT_RECOGNISED');

    // 不是直播报表：说清原因
    const wrongRes = await fetch(`${runtime.base}/shop-livestream/import?target_shop_id=1101364305`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from('not a spreadsheet at all'),
    });
    const wrong = await wrongRes.json();
    assert.equal(wrongRes.status, 422);
    assert.ok(['REPORT_NOT_READABLE', 'REPORT_HAS_NO_LIVESTREAM_SHEET', 'REPORT_HAS_NO_LIVESTREAM'].includes(wrong.error));

    // 只有日期没有指标 → 拒绝
    const noMetric = workbookBuffer({ Live: [['日期', '备注'], ['2026-12-10', 'x']] });
    const noMetricRes = await fetch(`${runtime.base}/shop-livestream/import?target_shop_id=1101364305`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: noMetric,
    });
    const noMetricBody = await noMetricRes.json();
    assert.equal(noMetricRes.status, 422);
    assert.equal(noMetricBody.error, 'REPORT_HAS_NO_LIVESTREAM_SHEET');

    // 没有文件 → 400
    const emptyRes = await fetch(`${runtime.base}/shop-livestream/import?target_shop_id=1101364305`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.alloc(0),
    });
    assert.equal(emptyRes.status, 400);
  } finally {
    await runtime.close();
  }
});
