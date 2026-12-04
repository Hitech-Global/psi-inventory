'use strict';

/**
 * 授权了也拿不到数 —— 页面要说得清楚。
 *
 * ★ 有些能力在平台上压根没有那个端点，
 *   或者这个应用类别没有它的权限。
 *   ★ 那时候「已授权」会误导 ——
 *   读者以为是自己哪里配错了，
 *   而实际上授权与不授权拿到的东西**一样**。
 *   ★ 而后台的 Marketing（系统里的 STORE_OPS_BRAIN）
 *   正是这样一个：它的两项能力都取不到，
 *   所以它的令牌好不好，一点都不影响看到的东西。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const router = read('src/http-router.js');
const ui = read('web/platform-connections-ui-v1.js');
const backend = require('../src/backend-applications');

// ── 权威源：那个角色确实什么能力都取不到 ──
const brainCaps = backend.ROLE_CAPABILITIES.STORE_OPS_BRAIN || [];
assert(brainCaps.length > 0, 'it has capabilities');
for (const key of brainCaps) {
  const endpoint = backend.CAPABILITY_ENDPOINTS[key];
  assert(endpoint && endpoint.unavailable,
    `${key} is not available on the platform — that is why its token makes no difference`);
}
// ── 两种原因要分得清 ──
// ★ 「平台上没有这个端点」跟「这个类别没权限」不是一回事。
assert.equal(
  backend.CAPABILITY_ENDPOINTS['shop-traffic'].unavailableReason,
  'NO_SUCH_ENDPOINT',
  'there is no such endpoint on the platform',
);
assert.equal(
  backend.CAPABILITY_ENDPOINTS['product-traffic'].unavailableReason,
  'APP_CATEGORY_HAS_NO_PERMISSION',
  'that one exists, but this category of application has no permission for it',
);
// ★ 不能只是 true ——
//   页面要靠它分两种情况。
assert(
  backend.CAPABILITY_ENDPOINTS['shop-traffic'].unavailableReason !== true,
  'the reason must be more than a yes',
);

// ★ 别的角色是有真东西的 ——
//   不然这个提示会挂得到处都是。
const erpCaps = backend.ROLE_CAPABILITIES.ERP || [];
for (const key of erpCaps) {
  const endpoint = backend.CAPABILITY_ENDPOINTS[key];
  assert(!endpoint.unavailable, `${key} works, so it must not be marked unavailable`);
}

// ── 接口要带出来 ──
assert(
  router.includes('APPLICATION_CATALOGUE_UNAVAILABLE'),
  'the endpoint must say which applications cannot fetch anything',
);
assert(
  router.includes('applicationUnavailable: APPLICATION_CATALOGUE_UNAVAILABLE'),
  'and the connections page must receive it',
);
assert(
  router.includes('BACKEND_TO_ROLE'),
  'it has to look the capabilities up by the application',
);

// ── 页面要显示 ──
assert(
  ui.includes('function unavailableMarkup(connection)'),
  'the page must have something to say about it',
);
assert(
  ui.includes('平台上没有这个端点'),
  'and it must say the endpoint is not there',
);
assert(
  ui.includes('这个应用类别没有它的权限'),
  'and that the other reason is a different one',
);
assert(
  ui.includes('授权它也拿不到'),
  'and that authorising changes nothing',
);
// ★ 「已授权」本身不该被藏起来 ——
//   它是真的（令牌在），
//   只是拿不到数。
assert(
  ui.includes('unavailableMarkup(row.connection)'),
  'the note must be shown next to the application',
);

console.log('An application that cannot fetch anything says so: ok');
