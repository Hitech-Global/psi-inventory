'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { parseIdFilter, selectProductionApiShops } = require('../scripts/sync-all-shops.cjs');

assert.strictEqual(parseIdFilter('').size, 0);
assert.deepStrictEqual(Array.from(parseIdFilter('1770037299, ,0,-1,bad')), [1770037299]);

const selection = selectProductionApiShops([
  { shopId: 1, oauthAuthorized: true, erpAuthorized: false, timezone: 'Asia/Kuala_Lumpur' },
  { shopId: 2, oauthAuthorized: false, erpAuthorized: false, timezone: 'Asia/Jakarta' },
  { shopId: 3, oauthAuthorized: true, erpAuthorized: false, timezone: null },
  // ★ 只接了 ERP 的店也要进来 ——
  //   以前这道门只看广告授权，于是七家里接了 ERP 的五家整天不进门，
  //   页面却写着「缺少 ERP 连接」。
  { shopId: 4, oauthAuthorized: false, erpAuthorized: true, timezone: 'Asia/Bangkok' },
]);

assert.deepStrictEqual(selection.shops.map(row => row.shopId), [1, 4]);
assert.deepStrictEqual(selection.skippedShops, [
  { shopId: 2, reason: 'NO_API_TOKEN' },
  { shopId: 3, reason: 'NO_TIMEZONE' },
]);

// The gate must not be keyed on one application alone: a shop that has
// authorized ERP has something for us to fetch even without the ads token.
const gate = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sync-all-shops.cjs'), 'utf8');
assert(gate.includes('!shop.oauthAuthorized && !shop.erpAuthorized'),
  'the gate must accept either application, not the ads one alone');
assert(!gate.includes("reason: 'NO_ADS_TOKEN'"),
  'skipping must not be reported as a missing ads token — that was the false claim');

const syncAll = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sync-all-shops.cjs'), 'utf8');
assert(syncAll.includes('if (!pilot) {\n        try {\n          summary.historyRepair'), 'Production hourly and daily cycles must both run resumable history repair');
assert(!syncAll.includes("if (mode === 'daily' && !pilot)"), 'history repair must not wait for daily mode');
console.log('production Shopee sync shop selection tests: ok');
