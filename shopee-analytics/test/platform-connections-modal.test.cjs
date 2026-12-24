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
  // ── 店铺连接就在这张表里 ──────────────────────────────────────
  // ★ 以前它们画在窗口里的另一张卡片上，与下面那张表说的是同一批店 ——
  //   读者得自己在心里把两处对上。现在合成一张表，只有一种说法。
  assert(!source.includes('id="platformShopConnBody"'), 'the old separate panel is still there');
  assert(source.includes("request('/api/shopee-analytics/shop-connections')"), 'the shop connections are not read');
  // 状态读进来了，并进同一张表。
  assert(source.includes('renderShopeeApps(statuses, shops, connections)'), 'the connections are not in the table');

  // ── 共享的渲染脚本仍静态加载；窗口脚本改为按需加载 ────────────
  assert(index.includes('/shop-connections-ui-v1.js'), 'the shared rendering is not loaded');
  assert(app.includes('/platform-connections-ui-v1.js'), 'the window must be lazy-loaded by app.js');

  // ── 入口打开窗口，而不是跳走 ──────────────────────────────────
  assert(app.includes('window.ShopeePlatformConnections?.open'), 'the entry does not open the window');
  // And there is still a way through if the window is not there.
  assert(app.includes("location.href = '/connections.html?legacy=1'"), 'there is no way through when the window is not there');

  console.log('Platform connections modal tests: ok');
};

test();
