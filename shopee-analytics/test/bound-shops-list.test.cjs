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
  // ── 五列 ──────────────────────────────────────────────────────
  //
  // ★ 以前是十二列：平台、国家、品牌、店铺、店号、币种、时区、
  //   API 店铺、应用、说明、状态、连接。
  //   ★ 店铺那一套在每个应用行里都写一遍 —— 一家店八个应用，
  //   八份一模一样的字，把表格撑到 880px 的窗口装不下，
  //   读者只能横着拖（所以窗口里得放一个「放大」按钮）。
  //   → 现在店铺那一套收进一个合并单元格，表格缩到五列。
  const head = source.slice(source.indexOf('head.innerHTML = `<tr>'), source.indexOf('</tr>`;', source.indexOf('head.innerHTML = `<tr>')));
  for (const key of ['colShop', 'colApp', 'colScope', 'colState', 'colAction']) {
    assert(head.includes(key), `the table has no ${key} column`);
  }
  assert(head.split('scope="col"').length - 1 === 5, 'the table does not have five columns');
  // ★ 店铺的信息只出现一次 —— 标题行横跨整行（colspan=5）。
  //   ★ 曾经是 rowspan 跨行，而跨行的合并单元格会让表头去吸收宽度，
  //     整张表被撑到窗口外面；改成跨列的标题行没有这个问题。
  assert(source.includes('class="apps-shop-cell" colspan="5"'),
    'the shop information is repeated on every application row again');
  // ★ 不再有那几列，就不必再给它们留宽度 ——
  //   宽度留着，表格照样撑宽。
  assert(styles.includes('.apps-table td.apps-app{width:auto'),
    'the application column is still pinned to a fixed width');

  // ── 每种连接去它自己的那条路 ──────────────────────────────────
  // ★ 视频与直播、短视频在别处是由另一套服务管的（状态是那边读的），
  //   授权却指向了另一套 —— 读者点下去，进的不是那条路。
  const urlFn = source.slice(source.indexOf('function connectUrl('));
  assert(urlFn.includes("kind === 'erp'") && urlFn.includes('erp/oauth/start'), 'ERP goes to the wrong place');
  assert(urlFn.includes("kind === 'portal'") && urlFn.includes('brand-portal/oauth/start'), 'Brand portal goes to the wrong place');
  assert(urlFn.includes("connection.role === 'VIDEO'") && urlFn.includes('shop/oauth/start'),
    'video and livestream must go through their own route');
  assert(urlFn.includes('app/oauth/start'), 'the application roles have no route');

  // ── 「partner id 待确认」这个标记要说得清怎么办 ─────────────────
  assert(source.includes('neverAuthorizedNote'), 'there is no explanation of what to do about it');
  assert(source.includes('platformAppsNote'), 'the explanation is never shown');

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
  // ★ 平台现在由**页签**说 ——
  //   这张表在 Shopee 那一个页签里，另一个页签是 TikTok Shop。
  //   以前每一行都写一遍「Shopee」，八行八份一样的字。
  assert(source.includes('platformPanelShopee') && source.includes('platformTabShopee'),
    'the table is not inside a platform tab — which platform it is would be ambiguous');

  // ── 应用的三样也在同一行 ──────────────────────────────────────
  assert(row.includes('row.connection.nameEn') || row.includes('connection.name'), 'the connection is missing');
  assert(row.includes('row.connection.category'), 'what the connection is for is missing');
  // ★ 七种连接都在这张表里 —— 以前 ERP 与 Brand Portal 画在另一张卡片上。
  assert(source.includes('SHOPEE_CONNECTIONS = ['), 'the list of connections is gone');
  for (const role of ['ERP', 'BRAND_PORTAL', 'MARKETING', 'VIDEO', 'ONLINE', 'STORE_OPS_BRAIN', 'ORDER_ANALYSIS', 'ADS']) {
    assert(source.includes(`role: '${role}'`), `the ${role} connection is not in the list`);
  }
  // ★ 广告这个应用以前没有入口 —— 令牌是别的路子灌进来的，
  //   过期了没人能重新连上。而订单和广告读的是同一个 partner，
  //   广告的令牌一过期，订单也跟着停了。
  assert(source.includes("role: 'ADS'"), 'the ads application has no way in');
  // ★ 连接是真正的链接 —— 可以右键另开一个窗口，不必离开这一页。
  assert(row.includes('apps-connect'), 'the way to connect is missing');
  assert(row.includes('connectUrl(connection, shop.shopId)'), 'the way to connect does not say where');
  assert(source.includes('function connectUrl('), 'there is no way to work out where to send the reader');

  // ── 数据源 ────────────────────────────────────────────────────
  assert(/request\('\/api\/shopee-analytics\/shops(?:\?[^']*)?'\)/.test(source), 'the table is not read from the shops');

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
