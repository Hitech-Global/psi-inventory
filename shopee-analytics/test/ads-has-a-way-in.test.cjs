'use strict';

/**
 * The ads application can be connected like the others.
 *
 * It used to have no way in: the token arrived by another road and
 * nobody could renew it. Then it expired — and because the order
 * figures and the advertising figures are read through the same
 * partner, the orders stopped as well.
 *
 * The application list now includes it, so the window offers a way to
 * connect it, and the role list on the server includes it, so the
 * authorization goes through the same road as the rest.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const service = read('src/app-oauth-service.js');
const ui = read('web/platform-connections-ui-v1.js');

const test = () => {
  // ── 服务端：这个角色在名单里 ──────────────────────────────────
  const roles = service.match(/SUPPORTED_ROLES = Object\.freeze\(\[([^\]]*)\]\)/);
  assert(roles, 'the list of roles is gone');
  assert(roles[1].includes("'ADS'"), 'the ads application cannot be authorized');

  // ── 前端：它在窗口里有一行 ──────────────────────────────────
  assert(ui.includes("role: 'ADS'"), 'the ads application has no row in the window');
  assert(ui.includes('广告投放'), 'the row has no name a reader recognises');
  // 它走应用授权那条路 —— 没有专门的路由，但那条路是通的。
  const url = ui.slice(ui.indexOf('function connectUrl('));
  assert(url.includes('app/oauth/start'), 'the ads application has no way in');

  // ── 回调地址要有着落 ────────────────────────────────────────
  // 每个角色都要一个 SHOPEE_<ROLE>_REDIRECT_URL。
  assert(service.includes('${prefix}_REDIRECT_URL'), 'the redirect address is not read per role');

  // ── ★ 读者得知道要去后台登记什么 ──────────────────────────────
  //   Shopee 只把授权结果送回「登记过的那个地址」——
  //   没登记就点「连接」，只会走到一句
  //   「回调地址的域名与后台声明的不一致」。
  assert(ui.includes('registerRedirect'), 'the window does not say what to register');
  assert(ui.includes('function redirectPathFor('), 'the window does not know which address each one needs');
  // 每种连接登记的地址不一样 —— 告诉读者哪一个，是有用的。
  for (const path of [
    '/api/shopee-analytics/erp/oauth/callback',
    '/api/shopee-analytics/brand-portal/oauth/callback',
    '/api/shopee-analytics/shop-oauth/callback',
    '/api/shopee-analytics/app/oauth/callback',
  ]) {
    assert(ui.includes(path), `the callback address ${path} is not spelled out`);
  }

  console.log('Ads has a way in tests: ok');
};

test();
