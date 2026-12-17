'use strict';

/**
 * The page that says what ERP can give us.
 *
 * ERP is where the shop's own figures come from — the turnover, the
 * visitors, the conversion, the rating, the fulfilment quality, the
 * penalties. They were spread over several tables and nobody could
 * see what was there and what was missing.
 *
 * The page puts two things side by side: what Shopee will give, and
 * what we actually have. Keeping them apart is the point — the gap
 * between them says whether what is missing is an authorization or a
 * synchronization.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const html = read('web/index.html');
const app = read('web/app.js');
const router = read('src/http-router.js');
const bi = read('src/shop-bi-repository.js');
const returns = read('src/return-repository.js');

const test = () => {
  // ── 侧栏有这一项 ────────────────────────────────────────────
  assert(html.includes('data-view="erp"'), 'the page has no entry in the menu');
  assert(html.includes('>ERP 数据<'), 'the entry has no name');

  // ── 页面在 ──────────────────────────────────────────────────
  assert(html.includes('id="view-erp"'), 'the page itself is missing');
  assert(html.includes('id="erpCapabilityRows"'), 'the list of abilities is missing');
  assert(html.includes('id="erpShopRows"'), 'the table of shops is missing');
  assert(html.includes('id="erpEventRows"'), 'the table of events is missing');

  // ── 读的是那个接口 ──────────────────────────────────────────
  assert(app.includes('/api/shopee-analytics/erp-capability'), 'the page does not read its own data');
  assert(app.includes("state.view === 'erp'"), 'the page is never loaded');

  // ── 接口在 ──────────────────────────────────────────────────
  assert(router.includes("router.get('/erp-capability'"), 'the endpoint is missing');
  // 每一项能力都要说得出是 Shopee 的哪个接口。
  assert(router.includes('/api/v2/business_insights/get_marketing_overview'), 'the shop figures endpoint is missing');
  assert(router.includes('/api/v2/account_health/get_shop_performance'), 'the health endpoint is missing');
  assert(router.includes('/api/v2/returns/get_return_list'), 'the returns endpoint is missing');

  // ── 读得到那些表 ────────────────────────────────────────────
  assert(bi.includes('async listLatest'), 'the shop figures cannot be read');
  assert(bi.includes('async coverage'), 'the coverage of the shop figures cannot be read');
  assert(returns.includes('async summarise'), 'the returns cannot be summarised');

  console.log('ERP capability page tests: ok');
};

test();
