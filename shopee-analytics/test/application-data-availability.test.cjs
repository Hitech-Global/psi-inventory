'use strict';

/**
 * 这些应用的数据从哪来 —— 分三组。
 *
 * ★ 读者要决定的是**值不值得去授权** ——
 *   拿到数的值得去，平台给的不用去，
 *   ★ 而我们还没接的，**那是我们的活** ——
 *   让他知道差在哪，比让他白跑一趟强。
 *
 * ★ 三组要分得清 ——
 *   'platform_unavailable' 是**平台不给**（实测过），
 *   'not_integrated' 是**我们没写同步器**。
 *   ★ 这两个混在一起，他就不知道该找谁了。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const ui = read('web/platform-connections-ui-v1.js');
const router = read('src/http-router.js');
const styles = read('web/styles.css');
const backend = require('../src/backend-applications');
const { ENDPOINTS } = require('../src/catalog');

// ── 判定 ──
assert(typeof backend.applicationDataAvailability === 'function',
  'there must be a way to say where the data comes from');

const byBackend = {};
for (const key of Object.keys(backend.BACKEND_APPLICATIONS)) {
  byBackend[key] = backend.applicationDataAvailability(key);
}

// ★ 拿到数的：端点在、类别对
for (const key of ['ERP', 'ADS', 'VIDEO', 'BRAND_PORTAL', 'ORDER_ANALYSIS']) {
  assert.strictEqual(byBackend[key], 'usable', `${key} fetches data once authorised`);
}

// ★ 直播（ONLINE）—— 平台上**没有**「列出直播会话」的端点。
//   2026-12-05 用真令牌把 5 个候选路径都问过：
//   /api/v2/livestream/get_session_list、get_live_session_list、
//   get_shop_live_session_list、/api/v2/live/get_session_list、
//   /api/v2/video/get_live_session_list —— 全部 error_not_found。
//   （get_session_detail / get_session_metric 答的是
//     「Partner_id is invalid」，那是签名参数不对 —— 说明端点存在，
//     能按 session_id 查**单场**，但列不出「这家店播过哪几场」。）
// ★ 所以这一类应用拿不到店铺的直播总览 ——
//   直播总览要走品牌主体（Brand Portal）的
//   /api/v2/principal/get_shop_livestream_performance。
assert.strictEqual(byBackend.ONLINE, 'platform_unavailable',
  'the livestream application cannot give the shop its live overview — there is no session-list endpoint');

// ★ 平台上实测取不到的：那个后台的 Marketing
assert.strictEqual(byBackend.MARKETING, 'platform_unavailable',
  'the Marketing application cannot fetch anything — that was measured');
// ★ 联盟类：**已经接通了**。
//   2026-12-03 写好了 AMS 的同步器并上线，
//   生产上 Redragon 印尼 OS 已有真实数据：
//     2026-12-01  GMV 10,224,531 · 佣金 471,183.84
//     2026-12-02  GMV  9,728,413 · 佣金 377,603.91
//     2026-12-03  GMV 11,409,135 · 佣金 451,367.63
//   ★ 以前这里写的是 'not_integrated'（「我们还没接」）——
//     那是能力清单漏登记了 AMS 这一项，不是真的没接。
//     页面上那句「我们还没接 · 授权后可以试」会让人白等。
assert.strictEqual(byBackend.AFFILIATE, 'usable',
  'the affiliate application fetches the affiliate figures — the synchronisation was written on 2026-12-03');

// ★ 「我们还没接」要有依据 ——
//   catalog 里确实有那个角色的端点，
//   而能力清单里没有登记它。
// ★ ★ 注意方向 ——
//   ROLE_TO_BACKEND 是「角色 → 后台应用」，
//   BACKEND_TO_ROLE 才是「后台应用 → 角色」。
const affiliateRole = backend.BACKEND_TO_ROLE.AFFILIATE;
assert.strictEqual(affiliateRole, 'MARKETING', 'the affiliate application is the MARKETING role');
assert(
  Object.values(ENDPOINTS).filter(entry => entry.app === affiliateRole).length > 0,
  'there really are endpoints for it in the catalogue',
);

// ── 接口要带出来 ──
assert(router.includes('APPLICATION_CATALOGUE_AVAILABILITY'), 'the endpoint must say it');
assert(router.includes('applicationAvailability: APPLICATION_CATALOGUE_AVAILABILITY'),
  'and the connections page must receive it');
assert(ui.includes('named.applicationAvailability'), 'and the page must keep it');

// ── 页面要分组 ──
assert(ui.includes('function renderAvailabilityGroups(groups)'), 'the groups must be drawn');
assert(ui.includes('groupsUsable'), 'the first group');
assert(ui.includes('groupsPlatformUnavailable'), 'the second group');
assert(ui.includes('groupsNotIntegrated'), 'the third group');
// ★ 每组都要说清楚 ——
//   只说「哪些能拿到」而不说「为什么」，读者还是不知道该做什么。
assert(ui.includes('groupsUsableNote'), 'and each group must say why');
assert(ui.includes('groupsPlatformUnavailableNote'), 'all three');
assert(ui.includes('groupsNotIntegratedNote'), 'all three');
// ★ 「我们还没接」那句要说清那是我们的活 ——
assert(ui.includes('这是我们的活'), 'and that one is our work, not his');

// ── 筛选 ──
assert(ui.includes("data-apps-filter=\"usable\""), 'the groups must be filterable');
assert(ui.includes("data-apps-filter=\"platform_unavailable\""), 'all three');
assert(ui.includes("data-apps-filter=\"not_integrated\""), 'all three');
assert(styles.includes('.apps-groups'), 'and the groups must look like something');

console.log('The applications are grouped by where their data comes from: ok');
