'use strict';

/**
 * 访客数据的导入历史，与导完就刷新。
 *
 * ★ 数一旦看着不对，第一个要问的是
 *   「是哪一次导入把它放进去的」——
 *   所以每次导入都要留一笔，
 *   而且要记下**这家店是按文件名认的还是人手动选的**：
 *   认错了的那种，他回头查时得看得出来。
 *
 * ★ 导完之后页面的数要自己变 ——
 *   不然他导完了还得手动刷新才知道有没有进去。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const router = read('src/http-router.js');
const importer = read('src/shop-traffic-import.js');
const ui = read('web/shop-traffic-import-ui.js');
const index = read('web/index.html');
const app = read('web/app.js');
const schema = read('schema-traffic-import-history.sql');
const applySchema = read('scripts/apply-schema.cjs');

// ── 表 ──
assert(
  schema.includes('CREATE TABLE IF NOT EXISTS shopee_traffic_import_history'),
  'there must be a table for what was imported',
);
assert(
  schema.includes('recognised_by_filename'),
  'it must say whether the shop was recognised from the name or picked',
);
assert(
  schema.includes('overwritten_days') && schema.includes('added_days'),
  'it must keep what the reader was told before they confirmed',
);
assert(
  schema.includes('filename') && schema.includes('imported_by'),
  'it must say which file and who',
);
// ★ 文件本身不进库。
assert(
  !/BYTEA|file_bytes|file_content/i.test(schema),
  'the file itself is not stored',
);
assert(
  applySchema.includes('schema-traffic-import-history.sql'),
  'the schema must be applied',
);

// ── 记 ──
assert(importer.includes('async function recordImport'), 'there must be a way to record');
assert(importer.includes('async function readImportHistory'), 'and a way to read it back');
assert(
  router.includes('recordImport('),
  'the import must record what it did',
);
assert(
  router.includes('recognisedByFilename: Boolean(identified)'),
  'and it must record how the shop was decided',
);
// ★ 记历史失败**不能**让导入失败 ——
//   数已经写进去了，为一个记不下来的记录把它说成失败，
//   他会以为没导，再导一遍 —— 那就盖了两次。
assert(
  router.includes('traffic import history could not be written'),
  'a history that cannot be written must not fail the import',
);

// ── 读 ──
assert(
  router.includes("router.get('/shop-traffic/imports'"),
  'there must be a way to read the history',
);
assert(
  router.includes('assertShopAccess(req, shopId)'),
  'and only for shops the reader may see',
);

// ── 页面上看得见 ──
assert(index.includes('trafficImportHistoryRows'), 'the history must be on the page');
assert(index.includes('访客数据导入历史'), 'and it must say what it is');
assert(ui.includes('function loadImportHistory'), 'the page must read it');
assert(ui.includes('按文件名认的'), 'and it must say how the shop was decided');
assert(ui.includes('手动选的'), 'both ways must be told apart');

// ── 导完就刷新 ──
// ★ 不然他导完了还得手动刷新才知道有没有进去。
assert(
  ui.includes('await window.loadCurrentView()'),
  'the numbers on the page must change by themselves',
);
assert(
  ui.includes('await loadImportHistory()'),
  'and the history must show the import that just happened',
);
assert(
  app.includes("shopee:view-changed"),
  'and reading the page must read it again',
);

// ── 时间要给成 ISO ──
// ★ pg 把 timestamptz 变成 Date 对象，
//   直接传出去会变成「Fri Dec 04 2026 11:41:54 GMT+0800」，
//   页面切一下就只剩日期 —— 时间没了。
assert(
  importer.includes('row.created_at instanceof Date') && importer.includes('toISOString()'),
  'the time must be given as an ISO string',
);
assert(
  ui.includes('toLocaleString'),
  'and shown in the reader own time',
);

console.log('The import leaves a trail, and the page catches up: ok');
