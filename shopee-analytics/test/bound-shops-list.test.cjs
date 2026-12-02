'use strict';

/**
 * Every shop on file is listed, with the way it is bound.
 *
 * The application table below it says, for each shop, which applications
 * it has authorized. It does not say which country the shop trades in,
 * what currency its figures are in, whether it can be read from the API
 * at all, or which of the two names on file is the one a reader knows it
 * by.
 *
 * The list above it says all of that, and clicking a row points the
 * application table at that shop — so the two tables talk to each other
 * instead of leaving the reader to match shop ids by eye.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const source = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');

const test = () => {
  // ── 有这张表 ──────────────────────────────────────────────────
  assert(source.includes('id="platformBoundShopsHead"'), 'the bound shops table has no head');
  assert(source.includes('id="platformBoundShopsBody"'), 'the bound shops table has no body');
  assert(source.includes('loadBoundShops'), 'the bound shops are never read');
  // 数据来自已经在用的那个接口
  assert(source.includes("request('/api/shopee-analytics/shop-scopes')"), 'the bound shops come from somewhere else');

  // ── 列 ────────────────────────────────────────────────────────
  for (const key of ['colShopId', 'colBrand', 'colCurrency', 'colTimezone', 'colSource', 'colOauth', 'colApiShop']) {
    assert(source.includes(key), `the list is missing the column ${key}`);
  }

  // ── 显示名用运营名 ────────────────────────────────────────────
  // 有几家店的 display_name 只是「Shop 1326456001」这样的占位，
  // 读者认识的是运营名。
  assert(source.includes('scope.operatorLabel || scope.displayName'), 'the operator label is not preferred');

  // ── 数据来源与授权要分得清 ────────────────────────────────────
  assert(source.includes("scope.dataSourceCapability === 'MANUAL_IMPORT'"), 'the source of the figures is not read');
  assert(source.includes('scope.oauthAuthorized'), 'the authorization is not read');

  // ── 两张表联动 ────────────────────────────────────────────────
  assert(source.includes('tr[data-bound-shop]'), 'the rows cannot be pointed at');
  assert(source.includes('highlightShop(shopId)'), 'clicking a row does not point the application table');

  // ── 读得到 ────────────────────────────────────────────────────
  assert(source.includes('loadBoundShops();'), 'the list is not read with the Shopee page');

  // ── 看得见 ────────────────────────────────────────────────────
  assert(styles.includes('.bound-tag.api'), 'the source tags look the same');
  assert(styles.includes('.bound-tag.manual'), 'the source tags look the same');
  assert(styles.includes('.is-picked'), 'the picked row looks like the rest');

  console.log('Bound shops list tests: ok');
};

test();
