'use strict';

/**
 * 能力清单不许漏登记已经接通的同步器。
 *
 * ★ 这条规则是被一次真事故逼出来的 ——
 *   2026-12-06，页面上的「Affiliate Marketing」写着
 *   「我们还没接 · 授权后可以试」，
 *   而实际上 2026-12-03 就把 AMS 的同步器写好上线了，
 *   生产上 Redragon 印尼 OS 已经有四天真实数据：
 *     2026-12-01  GMV 10,224,531 · 佣金 471,183.84
 *     2026-12-02  GMV  9,728,413 · 佣金 377,603.91
 *     2026-12-03  GMV 11,409,135 · 佣金 451,367.63
 *     2026-12-04  GMV  5,097,385 · 佣金 166,621.86
 *
 * ★ 病根：ROLE_CAPABILITIES.MARKETING 是个**空数组** ——
 *   判定逻辑于是落到「catalog 里有端点、能力清单里没登记」
 *   → 'not_integrated' → 「我们还没接」。
 *
 * ★ 为什么值得专门写一条测试 ——
 *   同步器写好了，能力清单不会跟着更新；
 *   两者之间没有任何一处会互相提醒。
 *   所以这里把「某个角色有同步器」与
 *   「这个角色在能力清单里登记了对应的能力项」绑在一起。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const backend = require('../src/backend-applications');
const { ENDPOINTS } = require('../src/catalog');

// ── 每个角色只要在 catalog 里有端点，就得在能力清单里登记一项 ──
//
// ★ 为什么不是「有端点就等于可用」——
//   有些端点是**明确查过、取不到**的（Business Insights 那一族），
//   它们登记成 unavailable 的能力项，
//   而不是干脆不登记。
//   → 所以这里检查的是「登记了**某**一项」，
//     不是「登记的每一项都可用」。
const capabilities = backend.ROLE_CAPABILITIES;
for (const role of new Set(Object.values(backend.BACKEND_TO_ROLE))) {
  const endpoints = Object.values(ENDPOINTS).filter(entry => entry.app === role);
  if (!endpoints.length) continue;
  const registered = capabilities[role] || [];
  assert.ok(registered.length > 0,
    `the ${role} role has endpoints in the catalogue but no capability is registered for it — `
    + 'the page will say "we have not integrated it" even if the synchronisation exists');
}

// ── 已接通的同步器，角色必须登记对应的能力项 ──
//
// ★ 这一条更直接：源码里有同步器文件，
//   而角色没登记任何能力项 —— 那就是漏了。
const SYNCHRONISERS = [
  { file: 'src/sync-ams.js', role: 'MARKETING', capability: 'affiliate-performance' },
  { file: 'src/sync-video.js', role: 'VIDEO', capability: 'video-performance' },
  { file: 'src/sync-livestream.js', role: 'ONLINE', capability: 'livestream-performance' },
  { file: 'src/sync-shop-bi.js', role: 'BRAND_PORTAL', capability: 'brand-performance' },
];
for (const item of SYNCHRONISERS) {
  const source = read(item.file);
  assert.ok(source.length > 0, `${item.file} must exist`);
  const registered = capabilities[item.role] || [];
  assert.ok(registered.includes(item.capability),
    `the ${item.role} role must register ${item.capability} — ${item.file} is written and running, `
    + 'but without it the page says "not integrated yet"');
}

// ── 联盟类那一条要写对方向 ──
//
// ★ 以前 APPLICATION_LIMITS 里写着「联盟类拿不到 AMS 联盟佣金达人数据」
//   —— 那是**正好反了**：AMS 就是联盟类应用的专属能力。
//   而**营销类**那个应用（STORE_OPS_BRAIN）确实拿不到 AMS。
assert.ok(
  !backend.APPLICATION_LIMITS.MARKETING.includes('AMS 联盟佣金达人数据'),
  'the affiliate application must not be listed as lacking the affiliate figures',
);
assert.ok(
  backend.APPLICATION_LIMITS.STORE_OPS_BRAIN.includes('AMS 联盟佣金达人数据'),
  'the marketing application genuinely cannot get the affiliate figures — that must stay written down',
);

// ── 判定结果要与事实相符 ──
assert.strictEqual(backend.applicationDataAvailability('AFFILIATE'), 'usable',
  'the affiliate application fetches data — it is authorised and synchronised');
assert.strictEqual(backend.applicationDataAvailability('ONLINE'), 'platform_unavailable',
  'the livestream application cannot give the shop its live overview — there is no session-list endpoint');

// ── 直播那一项要说明「单场能查、列表查不到」──
//
// ★ 「平台上没有这个端点」这话太满：
//   get_session_detail / get_session_metric / get_session_item_metric
//   三个端点都在（2026-12-06 真令牌实测，答的是参数不对，不是路径没有），
//   只是拿不到 session_id 的列表。
const live = backend.CAPABILITY_ENDPOINTS['livestream-performance'];
assert.ok(live.note.includes('session_id'),
  'the livestream capability must say that a single session can be queried');
assert.ok(live.note.includes('get_shop_livestream_performance'),
  'and it must name the endpoint that gives the shop overview instead');
assert.ok(live.alternative,
  'and it must say which other application can provide it');

// ── 替代路径要一路传到前端 ──
const router = read('src/http-router.js');
assert.ok(router.includes('alternative: endpoint.alternative || null'),
  'the alternative must reach the page — the reader wants to know what to do, not just that it fails');
const ui = read('web/platform-connections-ui-v1.js');
assert.ok(ui.includes('capability.alternative'),
  'and the page must use it');
assert.ok(ui.includes('走别的应用可以') || ui.includes('换个应用'),
  'the badge must say that another application can provide it');

// ── note 要能直接显示在页面上 ──
//
// ★ 有一版 note 里写了 markdown 的加粗标记（**单场**）——
//   页面是直接把它当纯文本显示的，那两个星号就露出来了。
//   → note 里不许有 markdown 标记。
for (const [key, endpoint] of Object.entries(backend.CAPABILITY_ENDPOINTS)) {
  if (!endpoint.note) continue;
  assert.ok(!/[\*_`]{2}/.test(endpoint.note),
    `the note of ${key} must be plain text — the page prints it as it is, markdown marks would show up`);
}

// ── 摘要按**应用**数，不按行数 ──
//
// ★ 一个应用出现在 7 家店里就是 7 行 ——
//   摘要里说「14 个平台上取不到」会让人以为是 14 个应用。
const uiSource = read('web/platform-connections-ui-v1.js');
assert.ok(uiSource.includes('unusableEntries'),
  'the summary must count the applications, not the rows');
assert.ok(uiSource.includes('换个应用可以拿到'),
  'and it must say that some of them can be had from another application');
assert.ok(!uiSource.includes('其中 ${uselessCount}'),
  'the old line count must not come back');

console.log('The capability list does not miss a synchronisation we already wrote: ok');
