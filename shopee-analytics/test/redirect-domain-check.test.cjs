'use strict';

/**
 * 回调域名对不上，要在他点「连接」之前就说出来。
 *
 * ★ 后台给每个应用**各自**登记了一个 Redirect URL Domain，
 *   而我们发给平台的回调地址只有一个 ——
 *   有的应用认，有的不认。
 *
 * ★ 不认的时候，平台是在**登录页上**回一句英文的 JSON：
 *   「The domain of redirect is not consistent with the Redirect URL Domain
 *   declared in console.」
 *   读者刚点的明明是「连接」，看到的是一屏英文，
 *   不知道该去后台改哪个应用、改成什么。
 *
 * ★ 而这件事可以在点之前问出来 ——
 *   平台在跳转到登录页之前就会答，
 *   一致才跳，不一致就留在原地。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const service = read('src/app-oauth-service.js');
const router = read('src/http-router.js');
const ui = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');

// ── 发起授权之前要问一句 ──
assert(
  service.includes('async checkRedirectDomain('),
  'the service must be able to ask the platform',
);
assert(
  service.includes('const domainCheck = await this.checkRedirectDomain(appRole);'),
  'the check must run before the reader is sent anywhere',
);
assert(
  service.includes("APP_REDIRECT_DOMAIN_MISMATCH"),
  'the mismatch must have a name of its own',
);
// ★ 问不出来不算拒绝 —— 别因为网络问题把人拦住。
assert(
  service.includes('问不出来不是拒绝'),
  'a network problem must not stop the reader',
);

// ── 接口要能查所有应用 ──
assert(
  router.includes("router.get('/app/redirect-domains'"),
  'there must be an endpoint that checks them all',
);

// ── 页面上要摆出来 ──
assert(
  ui.includes('async function checkRedirectDomains'),
  'the panel must be able to show it',
);
assert(
  ui.includes('platformRedirectNote'),
  'there must be a place for it',
);
assert(
  ui.includes('BACKEND_REDIRECT_DOMAINS'),
  'the domain each application declared must be on file',
);
assert(
  ui.includes('Redirect URL Domain'),
  'the panel must name the field to change',
);
// ★ 查不出来不能把整张表拖垮。
assert(
  ui.includes("typeof checkRedirectDomains === 'function'"),
  'the check must not be able to take the table down with it',
);

assert(styles.includes('#platformRedirectNote'), 'the note must be styled');

// ── 每个应用登记的域名，页面上记的那份要跟后台一致 ──
// ★ Ads 原来登记的是 auth.hitechanalysis.top ——
//   那是旧架构时代的回调地址，那套服务已经停用
//   （/oauth/shopee/callback 答 OAUTH_DISABLED）。
//   2026-12-03 改成 analytics，与它的业务地址和其余应用一致。
// ★ 页面上这份表要是跟后台不一致，
//   就会把读者指到错的域名上去。
const domains = ui.match(/const BACKEND_REDIRECT_DOMAINS = \{([\s\S]*?)\n\};/);
assert(domains, 'the domains each application declared must be on file');
assert(
  !/ADS:\s*'auth\.hitechanalysis\.top'/.test(domains[1]),
  'the advertising application declared analytics after all — '
    + 'auth was the callback of the service that has been switched off',
);
assert(
  /ADS:\s*'analytics\.hitechanalysis\.top'/.test(domains[1]),
  'the advertising application must point at analytics',
);

console.log('The redirect domain is checked before the reader is sent: ok');

