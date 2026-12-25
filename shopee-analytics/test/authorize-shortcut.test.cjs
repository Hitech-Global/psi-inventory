'use strict';

/**
 * A shop that needs attention leads straight to where it is fixed.
 *
 * Seven of the shops read "needs handling" because their authorization
 * had lapsed — the tokens were from the beginning of November and had
 * never been refreshed. That was an accurate reading, but it left the
 * reader to hunt for the door: the window that authorizes a shop was
 * three places away from the table that says the shop needs authorizing.
 *
 * The table now offers the way, and the window points at the shop.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const app = read('web/app.js');
const window_ = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');

const test = () => {
  // ── 表里有那扇门 ──────────────────────────────────────────────
  assert(app.includes('data-authorize-shop'), 'the status table offers no way to authorize');
  assert(app.includes('去授权'), 'the way has no name a reader recognises');
  // Only the shops that need it get the button.
  // ★ 判断的依据是「授权建起来没有」，不是「有没有报错」——
  //   一个店可能一切正常却还没授权，而另一个报了错但授权是好的。
  assert(app.includes("shop.oauthAuthorized !== false"), 'the button does not follow the authorization');
  assert(app.includes("authorized ? '' :"), 'the button is not limited to the shops that need it');

  // ── 点了它去窗口，并且指到那一家 ──────────────────────────────
  assert(app.includes('window.ShopeePlatformConnections?.open'), 'the button does not open the window');
  assert(app.includes('Number(button.dataset.authorizeShop)'), 'the button does not say which shop');

  // ── 窗口接受一个店铺号 ───────────────────────────────────────
  assert(window_.includes('function open(shopId)'), 'the window does not take a shop');
  assert(window_.includes('highlightShop'), 'the window does not point at anything');
  assert(window_.includes("row.classList.toggle('is-highlighted'"), 'nothing is highlighted');
  // 带着店铺来，看的是 Shopee 那一页 —— TikTok 页上没有这家店的行。
  assert(window_.includes("showTab(shopId ? 'shopee'"), 'the wrong page is shown');

  // ── 表格的行要能被指认 ───────────────────────────────────────
  assert(window_.includes('class="auth-shop-row'), 'the rows are not a single row per shop');
  assert(window_.includes('data-shop-id="${esc(id)}"'), 'the rows cannot be told apart');

  // ── 指出来的那几行要看得见 ───────────────────────────────────
  assert(styles.includes('.apps-table tbody tr.is-highlighted'), 'the highlighted rows look like the rest');

  console.log('Authorize shortcut tests: ok');
};

test();
