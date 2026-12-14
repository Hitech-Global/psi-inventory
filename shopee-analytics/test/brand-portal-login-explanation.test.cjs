'use strict';

/**
 * Brand Portal 的授权为什么过不去 —— 页面必须说得清是哪一种。
 *
 * ★ 2026-12-06 实测推翻了旧结论 ——
 *   页面原来写「授权页要填卖家中心同一套账号密码（账号名:main）」，
 *   而实际跟完授权页的整条跳转链、看了平台账号系统的 JS bundle 之后，
 *   结论是：
 *     auth_type=seller    → login_types=[1,4,2]（邮箱·手机·用户名都行）
 *     auth_type=user      → login_types=[1]
 *     auth_type=principal → login_types=[6]
 *   而 bundle 里写得很直白：
 *     type:6 → value:"sla_account_type_brand_portal"
 *     isOnlySupportBrandPortal = isAccountTypeBrandPortal && 1 === loginTypesArr.length
 *   ⇒ 那一页是**专用的 Brand Portal 登录页**，
 *     卖家中心的邮箱登录在这里登不进去 —— 不是密码错。
 *
 * ★ 生产上的证据也一致：
 *   ERP / ADS / MARKETING / ORDER_ANALYSIS 的授权 state
 *   都有 consumed_at（回调回来了），
 *   而 BRAND_PORTAL 的 7 次全部 consumed_at 为空 ——
 *   一次都没走到回调，卡在登录页。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const ui = read('web/shop-connections-ui-v1.js');
const service = read('src/brand-portal-oauth-service.js');
const router = read('src/http-router.js');

// ── 页面不能再教人用错账号 ──
assert.ok(ui.includes('login_types=[6]'),
  'the hint must say that this page takes a different kind of account');
assert.ok(ui.includes('Brand Portal Account'),
  'and it must name the account type the page expects');
assert.ok(!ui.includes('卖家中心同一套账号'),
  'the old claim — that the seller centre credentials work here — is false and must go');
assert.ok(!ui.includes('账号名:main'),
  'and so is the claim that a main account is written that way');

// ── 平台那几种提示要分得清 ──
//
// ★ 这几种含义完全不同，读者该知道的也不同：
//   All linked principals are inactive → 品牌主体没激活（Shopee 侧状态）
//   Internal user login is not supported → 内部账号，不能在这儿登
//   Your role is xxx, don't have permission → 这个账号没有授权角色
for (const needle of [
  'All linked principals are inactive',
  'Internal user login is not supported',
  'have permission to authorize this app',
]) {
  assert.ok(ui.includes(needle), `the hint must name the platform's message: ${needle}`);
}
assert.ok(ui.includes('我们已保护您的帐户'),
  'the hint must name the notice that asks for a password reset first');

// ── 后端要把「上一次尝试的结果」报出来 ──
//
// ★ 「授权没成」有两种完全不同的成因：
//   · 回调回来了但失败 → failure_code 有值
//   · 压根没回到回调   → consumed_at 是空
// ★ 后一种几乎总是**登录页上就卡住了** ——
//   所以要区分成三种结局，读者才知道该换账号而不是反复点。
assert.ok(service.includes('lastAttempt'),
  'the service must report what the last attempt came to');
for (const outcome of ['not_returned', 'failed', 'connected']) {
  assert.ok(service.includes(`'${outcome}'`),
    `the attempt must have the outcome ${outcome}`);
}
assert.ok(service.includes('callbackReceived'),
  'and it must say whether the callback came back at all');

// ── 页面要把这件事说出来 ──
assert.ok(ui.includes('portal.lastAttempt'),
  'the page must read the last attempt');
assert.ok(ui.includes('没有回到本系统'),
  'and it must say that the callback never came back');
assert.ok(ui.includes('停在登录页上'),
  'and it must point at the sign-in page as the likely place it stopped');

// ── 状态接口要带上它 ──
assert.ok(router.includes('brandPortalOAuthService.status'),
  'the status endpoint must be there');
assert.ok(service.includes('lastAttempt,'),
  'and the status answer must carry it');

// ── 两个页面：各自是什么 ──
//
// ★ 2026-12-06 实测（真实跳转链 + 真实错误码）：
//
//   授权页（我们发的那个链接）：
//     open.shopee.com/auth?auth_type=principal
//       → open.shopee.com/opservice/api/v1/oauth2/login?auth_shop=0&id=2045597
//       → account.seller.shopee.com/signin/oauth/?login_types=[6]
//     登录接口：POST account.seller.shopee.com/api/brandportal/oauth/v1/login
//
//   品牌门户：
//     brandportal.shopee.com → /seller/ ，登录页 /seller/login
//     登录接口：POST brandportal.shopee.com/api/v2/login
//
// ★ **同一个邮箱在两处答同一个错误码** ——
//   已注册的：10009 Incorrect password
//   未注册的：10008 The email is not registered
//   ⇒ 两处是**同一套账号系统、同一套凭证**。
// ★ 而授权页只给「Brand Portal Account」一种账号类型
//   （login_types=[6]），所以店铺主账号登不进去 ——
//   不是密码错，是账号类型不对。
assert.ok(ui.includes('brandportal.shopee.com/seller/login'),
  'the hint must name the brand portal, where the password is reset');
assert.ok(ui.includes('open.shopee.com/auth'),
  'and the authorization page, which is a different thing');
assert.ok(ui.includes('同一套'),
  'and it must say that the two pages take the same credentials');
assert.ok(ui.includes('10009') && ui.includes('10008'),
  'and it must show the evidence — the two error codes that prove it');

// ★ 重设密码在门户上做 ——
//   授权页那行「Reset Password」是常驻文案，点了没有反应
//   （实测：页面上唯一可点的元素只有 Log In）。
assert.ok(ui.includes('Forgot Password'),
  'the hint must say where the password reset button actually is');
assert.ok(ui.includes('点了没有反应'),
  'and it must say that the one on the authorization page does nothing');

console.log('The Brand Portal refusal is explained rather than guessed at: ok');
