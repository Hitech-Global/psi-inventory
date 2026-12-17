'use strict';

/**
 * 访客数据的导入通道 —— 从页面到数据库。
 *
 * ★ 平台的开放接口取不到访客 ——
 *   实测过两个应用类别（2026-12-03）：
 *   后台的 Marketing 类答「这个应用类别没有这个接口的权限」，
 *   ERP System 类答 404（适用范围是巴西，我们的店在 ID 与 MY）。
 *   而那个本该给店铺营业额与访客的端点，平台上压根不存在。
 *   → 访客数据只存在于卖家中心的导出里，那就从那里读。
 *
 * ★ 导入是**覆盖**那几天的 ——
 *   盖掉的是上一次导进来的数，
 *   所以预览要把「哪几天会变、哪几天是新的」摆出来。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const router = read('src/http-router.js');
const server = read('src/standalone-server.js');
const index = read('web/index.html');
const app = read('web/app.js');
const ui = read('web/shop-traffic-import-ui.js');
const importer = read('src/shop-traffic-import.js');

// ── 接口 ──
assert(
  router.includes("router.post('/shop-traffic/import'"),
  'there must be an endpoint that takes the report',
);
assert(
  router.includes('previewTrafficReport('),
  'it must preview before it writes',
);
assert(
  router.includes('writeTrafficReport('),
  'and write when told to',
);
assert(
  router.includes('REPORT_HAS_NO_TRAFFIC'),
  'a report without the visitors must be refused, and say why',
);
assert(
  router.includes('REPORT_NOT_READABLE'),
  'a file that cannot be opened must be refused, and say why',
);
// ★ 覆盖与新增要分开说 ——
//   预览把它们算出来，路由整个返回出去。
assert(
  importer.includes('willOverwrite:') && importer.includes('willAdd:'),
  'the preview must say what will be overwritten and what is new',
);
assert(
  router.includes('...preview'),
  'the endpoint must hand the whole preview on',
);
// ★ 越权写入别的店要挡住。
assert(
  router.includes('assertShopAccess(req, targetShopId)'),
  'the shop must be one the reader may write to',
);

// ── 页面 ──
assert(index.includes('shopTrafficImportModal'), 'there must be a place for it');
assert(index.includes('openShopTrafficImportBtn'), 'there must be a way in');
assert(index.includes('shop-traffic-import-ui.js'), 'the script must be loaded');
assert(
  server.includes("'/shop-traffic-import-ui.js'"),
  'the server must serve it',
);
assert(
  app.includes('openShopTrafficImportBtn'),
  'the button must be wired',
);

// ── 前端要说清覆盖 ──
assert(ui.includes('willOverwrite'), 'the preview must show what will be overwritten');
assert(ui.includes('会盖掉'), 'and say it in words');
assert(
  ui.includes('confirm') && ui.includes('target_shop_id'),
  'the import must be scoped to the shop the reader chose',
);
// ★ 换店之后要重读 ——
//   之前读的那些是给另一家店的数
//   （或者是按别的店名认出来的）。
//   ★ 早先的版本是「作废」，
//   现在是「都导到这一家」，
//   所以重读一遍才对。
assert(
  ui.includes("targetSelect.addEventListener('change'") && ui.includes('runPreview()'),
  'changing the shop must read the reports again',
);

// ── 解析器要说清「读不出来」而不是安静地返回零天 ──
assert(importer.includes('REPORT_NOT_READABLE'), 'a file that cannot be opened must fail');
assert(
  importer.includes('REPORT_HAS_NO_TRAFFIC_SHEET'),
  'a file with no traffic sheet must fail',
);
assert(
  importer.includes('COALESCE(EXCLUDED'),
  'a field the report does not carry must not overwrite what is there',
);

console.log('The visitor report comes in from the seller centre: ok');
