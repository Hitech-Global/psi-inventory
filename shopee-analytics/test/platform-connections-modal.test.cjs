'use strict';

/**
 * The window over the application holds the shop connections too.
 *
 * They used to live on a page of their own that the reader was sent
 * away to. That broke the thing the window is for: connect something
 * and carry on working. So the window carries them, read with the same
 * rendering the page uses, so that the two cannot drift apart.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const source = read('web/platform-connections-ui-v1.js');
const index = read('web/index.html');
const app = read('web/app.js');

const test = () => {
  // ── 窗口里有店铺连接这一段 ────────────────────────────────────
  assert(source.includes('id="platformShopConnBody"'), 'the window has no place for the shop connections');
  assert(source.includes('function loadShopeeShopConnections()'), 'the shop connections are never read');
  assert(source.includes("request('/api/shopee-analytics/shop-connections')"), 'the shop connections are not read');
  // Read with the same rendering the page uses.
  assert(source.includes('window.ShopeeShopConnections?.renderBody'), 'the shop connections are read with a different rendering');

  // ── Shopee 那页读它，TikTok 那页不读 ──────────────────────────
  assert(source.includes('loadShopeeShopConnections();'), 'the Shopee page does not read the shop connections');

  // ── 共享的渲染脚本要在窗口脚本之前加载 ────────────────────────
  assert(index.includes('/shop-connections-ui-v1.js'), 'the shared rendering is not loaded');
  assert(
    index.indexOf('/shop-connections-ui-v1.js') < index.indexOf('/platform-connections-ui-v1.js'),
    'the shared rendering must be loaded before the window that uses it',
  );

  // ── 入口打开窗口，而不是跳走 ──────────────────────────────────
  assert(app.includes('window.ShopeePlatformConnections?.open'), 'the entry does not open the window');
  // And there is still a way through if the window is not there.
  assert(app.includes("location.href = '/connections.html'"), 'there is no way through when the window is not there');

  console.log('Platform connections modal tests: ok');
};

test();
