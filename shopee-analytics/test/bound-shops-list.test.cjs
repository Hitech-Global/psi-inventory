'use strict';

/**
 * One table says everything about a shop and the applications on it.
 *
 * There were two tables: one said which shops were on file and how they
 * were bound, the other said which applications each shop had
 * authorized. The reader had to hold both in their head and match the
 * shop ids themselves.
 *
 * There is one table now. Each row is a shop and one of its
 * applications, and the row carries everything known about the shop —
 * platform, country, brand, name, id, currency, timezone, the name the
 * API knows it by — alongside the application, what it is for, whether
 * it is authorized, and the way to connect it.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const source = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');

const test = () => {
  // ── 十二列 ────────────────────────────────────────────────────
  const head = source.slice(source.indexOf('head.innerHTML = `<tr>'), source.indexOf('</tr>`;', source.indexOf('head.innerHTML = `<tr>')));
  for (const key of ['colPlatform', 'colCountry', 'colBrand', 'colShop', 'colShopId',
    'colCurrency', 'colTimezone', 'colApiShop', 'colApp', 'colScope', 'colState', 'colAction']) {
    assert(head.includes(key), `the table has no ${key} column`);
  }
  assert(head.split('scope="col"').length - 1 === 12, 'the table does not have twelve columns');

  // ── 每一行都带店铺的那些信息 ──────────────────────────────────
  // ★ 整段渲染都要看 —— 「连接」那个按钮是在上面拼出来的，
  //   不在 rows.push 里面。
  const row = source.slice(source.indexOf('function renderShopeeApps'));
  for (const piece of [
    'shop.brandName || shop.brandCode',
    'shop.operatorLabel || shop.displayName',
    'shop.shopId',
    'shop.currency',
    'shop.timezone',
    'shop.apiShopName',
  ]) {
    assert(row.includes(piece), `the row does not carry ${piece}`);
  }
  // 平台
  assert(row.includes("t('platformName')"), 'the row does not say which platform it is');

  // ── 应用的三样也在同一行 ──────────────────────────────────────
  assert(row.includes('app.nameEn') || row.includes('app.name'), 'the application is missing');
  assert(row.includes('app.category'), 'what the application is for is missing');
  assert(row.includes('data-connect-app='), 'the way to connect is missing');

  // ── 数据源 ────────────────────────────────────────────────────
  assert(source.includes("request('/api/shopee-analytics/shops')"), 'the table is not read from the shops');

  // ── 那张单独的表已经撤了 ──────────────────────────────────────
  assert(!source.includes('platformBoundShopsBody'), 'the separate bound-shops table is still there');
  assert(!source.includes('loadBoundShops'), 'the separate bound-shops table is still being read');

  // ── 十二列要放得下 ────────────────────────────────────────────
  assert(styles.includes('.apps-table-wrap{overflow:auto'), 'the table cannot be scrolled sideways');
  for (const cls of ['apps-platform', 'apps-brand', 'apps-shop-id', 'apps-currency', 'apps-timezone', 'apps-api-shop']) {
    assert(styles.includes(`.${cls}{`), `${cls} has no width`);
  }

  console.log('Bound shops list tests: ok');
};

test();
