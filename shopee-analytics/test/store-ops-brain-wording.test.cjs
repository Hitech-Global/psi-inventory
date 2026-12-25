'use strict';

/**
 * STORE_OPS_BRAIN 是什么，回调地址要怎么填。
 *
 * ★ 「STORE_OPS_BRAIN」是系统里的角色名 ——
 *   读者在页面上看到一串英文缩写，
 *   既不知道那是什么，也对不上自己在后台看到的东西。
 *   → 要给中文名（运营大脑），
 *     也要说清后台现在把它叫 Marketing（2026-12-03 改的名）。
 *
 * ★ 回调地址要给**完整的一串** ——
 *   读者要去 Shopee 开放平台的应用设置里填它，
 *   那个框要的是「域名 + 路径」。
 *   ★ 只给路径他填不进去，
 *     而「填不进去」看起来就像我们这边地址不对。
 *
 * ★ 说明不能跟旁边打架 ——
 *   旁边标着「平台上没有这个端点」，
 *   说明再说「它能给你访客」，就是自己跟自己矛盾。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const ui = read('web/platform-connections-ui-v1.js');
const router = read('src/http-router.js');
const backend = require('../src/backend-applications');

// ── 角色中文名 ──
assert(backend.ROLE_LABELS, 'the roles must have names a reader can act on');
// ★ 不再用旧名「运营大脑」——
//   后台 2026-12-03 已经改叫 Marketing 了，
//   页面再写旧名，读者会以为自己看错了。
assert.notStrictEqual(
  backend.ROLE_LABELS.STORE_OPS_BRAIN.includes('运营大脑'),
  true,
  'the old name must not be on the page',
);
assert.strictEqual(backend.ROLE_LABELS.STORE_OPS_BRAIN, '营销类应用');
assert(backend.ROLE_LABELS.ERP);
assert(backend.ROLE_LABELS.BRAND_PORTAL);
assert(backend.ROLE_LABELS.MARKETING);
assert(backend.ROLE_LABELS.ORDER_ANALYSIS);
// ★ 每个角色都要有 ——
for (const role of Object.keys(backend.ROLE_TO_BACKEND)) {
  assert(backend.ROLE_LABELS[role], `${role} must have a name`);
}

// ── 接口要带出来 ──
assert(router.includes('roleLabels: ROLE_LABELS'), 'the endpoint must hand the names on');
assert(ui.includes('named.roleLabels'), 'and the page must keep them');
assert(ui.includes('function roleLabelOf(connection)'), 'and use them');
// ★ 两个都要 ——
//   中文名说清它是什么，
//   系统角色名说清是哪一条（排查时日志与令牌表里都是它）。
assert(ui.includes('${label} · ${role}'), 'both the name and the role must be shown');
// ★ 悬停提示 ——
//   「STORE_OPS_BRAIN 是啥」那个问题，
//   答案挂在悬停上，不占地方。
assert(ui.includes('function roleTitleOf(connection)'), 'the role must explain itself on hover');
assert(ui.includes('title="${esc(roleTitleOf(row.connection))}"'), 'and the title must be there');
assert(ui.includes('Shopee 后台里没有它'), 'and it must say the console has no such name');

// ── 回调域名 ──
// ★ ★ 那个框叫「Redirect URL Domain」——
//   **要的是域名**，
//   填带路径的会答
//   「Invalid redirect url domain, please fill in a valid domain」。
//   ★ 这是一次真实的填错 ——
//     照着「域名 + 路径」去填，平台不认。
assert(ui.includes('function redirectDomain()'), 'the domain must be built');
// ★ 从**配置**里来，不是从「他正在访问的地址」来 ——
//   他可能通过 IP 或别名访问，
//   照着显示的填就跟后台登记的对不上了。
assert(ui.includes('callbackDomains'), 'the domain comes with the endpoint');
assert(router.includes('resolveAppRedirectUrl'), 'and it is worked out from the configuration');
assert(router.includes('callbackDomains: APPLICATION_CATALOGUE_CALLBACK_DOMAIN'), 'and handed on');
// ★ 页面上不能出现带路径的那一串 ——
assert(
  !ui.includes('redirectUrlFor'),
  'the address with the path must not be offered to the reader',
);
const rendered = ui.split('\n').filter(line => line.includes('redirectDomain()'));
assert(rendered.length > 0, 'the domain must be used');
// ★ 文案要说清：只填域名，路径不填
assert(ui.includes('callbackDomainTitle'), 'the domain must have a heading');
assert(ui.includes('Test Redirect URL Domain'), 'and say which boxes it goes in');
assert(ui.includes('Live Redirect URL Domain'), 'both of them');
assert(ui.includes('框里只有域名，路径不填'), 'and that the path is not part of it');
assert(ui.includes('Invalid redirect url domain'), 'and what happens if the path is in it');
// ★ 八个框都是同一个域名 ——
//   每行都写一遍是八份噪音。
assert(ui.includes('function renderCallbackDomain()'), 'it is written once');
assert(!ui.includes('id="platformAppsCallbackDomain"'), 'the callback domain block is removed from the page');

// ── 说明不能跟旁边打架 ──
const code = ui.split('\n').filter(line => !/^\s*(\/\/|\*)/.test(line)).join('\n');
assert(
  !/category: '店铺营业额·访客·转化率/.test(code),
  'it must not claim the application brings the visitors when it cannot',
);
assert(
  code.includes('原本是拿店铺流量'),
  'and it must say what it was, and that it is not available',
);

console.log('The role has a name, the callback address is whole, the wording agrees: ok');
