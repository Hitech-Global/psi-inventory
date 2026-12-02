'use strict';

/**
 * The status table is a list of the shops, in the form the reader needs.
 *
 * The table used to carry the figures of the sync — when it last ran,
 * how many errors, how many warnings. Those are useful but they are not
 * what the reader came for: which shops are on file, where they trade,
 * how their data comes to us, whether they are authorized, and which key
 * to press to bring in figures by hand.
 *
 * Six columns say all of that, and the last one is the way in.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const html = read('web/index.html');
const app = read('web/app.js');
const importer = read('web/ad-group-import-async.js');

const test = () => {
  // ── 表头 ──────────────────────────────────────────────────────
  const head = html.slice(html.indexOf('id="statusPortfolioRows"') - 900, html.indexOf('id="statusPortfolioRows"'));
  for (const label of ['国家', '品牌', '店铺名称', '类型', '授权状态', '操作']) {
    assert(head.includes(`<th>${label}</th>`), `the table has no ${label} column`);
  }
  assert(!head.includes('<th>最后同步</th>'), 'the table still leads with the sync times');

  // ── 行 ────────────────────────────────────────────────────────
  assert(app.includes('shop.dataSourceCapability'), 'the type of the shop is not read');
  assert(app.includes('shop.oauthAuthorized'), 'the authorization is not read');
  assert(app.includes('shop.operatorLabel || shop.displayName'), 'the name a reader knows the shop by is not used');

  // ── 操作 ──────────────────────────────────────────────────────
  assert(app.includes('data-import-shop='), 'there is no way to import from the row');
  assert(app.includes('数据导入'), 'the way in has no name');

  // ── 点了它，导的是那一家 ──────────────────────────────────────
  assert(app.includes('window.ShopeeAdGroupImport?.openForShop'), 'the row does not open the import window');
  assert(importer.includes('async function openForShop(shopId, shopName)'), 'the import window cannot be aimed at a shop');
  assert(importer.includes("select.value = wanted"), 'the shop is not preselected');

  console.log('Status shop columns tests: ok');
};

test();
