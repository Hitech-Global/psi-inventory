'use strict';

/**
 * 「平台没这个接口」与「这个应用没这个权限」，是两件事。
 *
 * ★ 它们要办的事完全不同 ——
 *   前者：改代码也没用，得等平台提供这个接口，或者换个数据来源；
 *   后者：去后台把权限勾上就有了。
 *
 * ★ 以前一律当成「权限被拒」——
 *   error_not_found 被算成权限问题，
 *   于是提示说「去后台开权限」，读者照着做，做了也没用：
 *   因为那个路径压根不存在。
 *
 * ★ 而 Shopee 那边确实是这么回的 ——
 *   get_marketing_hot_listing（2026-09-24 新增）回 error_api_permission，
 *   意思是「端点在，你这个应用类别没勾它」；
 *   不存在的路径回 error_not_found。
 *   两种回答必须分开看。
 */

const assert = require('assert');
const path = require('path');

const root = path.join(__dirname, '..');
const { isPermissionRefusal } = require('../src/shopee-permission');
const { ENDPOINTS } = require('../src/catalog');

const endpoint = { path: '/api/v2/business_insights/get_marketing_overview', permissionPool: 'BUSINESS_INSIGHTS' };

// ── 没有这个接口，不是权限问题 ──
assert.equal(
  isPermissionRefusal(endpoint, { code: 'error_not_found', message: 'not found' }),
  false,
  'a missing endpoint must not be reported as a missing permission',
);

// ── 平台明说没权限，就是权限问题 ──
assert.equal(
  isPermissionRefusal(endpoint, { code: 'error_api_permission', message: 'no permission' }),
  true,
  'an explicit permission refusal must be recognised',
);

// ── 没有权限包的端点，不会是权限被拒 ──
assert.equal(
  isPermissionRefusal({ path: '/api/v2/order/get_order_list' }, { code: 'error_api_permission' }),
  false,
  'an endpoint with no permission pool cannot be refused for its permissions',
);

// ── 同步时要把两者分开说 ──
const insights = require('node:fs').readFileSync(path.join(root, 'src', 'sync-business-insights.js'), 'utf8');
assert(
  insights.includes("error.code === 'error_not_found'"),
  'the missing endpoint must be told apart from the missing permission',
);
assert(
  insights.includes('SHOPEE_ENDPOINT_NOT_FOUND'),
  'the missing endpoint must have a name of its own',
);
assert(
  insights.includes('SHOPEE_PERMISSION_NOT_GRANTED'),
  'the missing permission must keep its own name',
);
// 而且「没接口」要在「没权限」之前判。
assert(
  insights.indexOf("error.code === 'error_not_found'") < insights.indexOf('isPermissionRefusal(endpoint, error)'),
  'the missing endpoint must be checked first — otherwise it is claimed to be a permission problem',
);

// ── 那个路径在平台上不存在，这件事实要写在代码里 ──
assert(
  ENDPOINTS.marketingOverview.unavailable === 'NO_SUCH_ENDPOINT',
  'the endpoint that does not exist must be marked as such, so the page can say so',
);

console.log('Missing endpoint and missing permission contract: ok');
