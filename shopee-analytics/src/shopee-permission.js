'use strict';

/**
 * 有时拿不到，不是因为坏了，而是因为这个应用没被允许调这个端点。
 *
 * Shopee 用同一个 "error_not_found" 回答两件事：
 *   路径写错了；
 *   路径对，但这个应用没开对应的权限包。
 *
 * ★ 两者必须分开 ——
 *   路径错了是代码的错，该修；
 *   权限没开是平台那边的事实，改代码改不掉。
 *
 * ★ 为什么非要分开：
 *   权限包没开的那一步，天天都会失败。
 *   要是把它算作同步失败，每日同步就永远是红的，
 *   于是真的失败也被淹没在这里面 ——
 *   那正是「静默失败」换了个方向：不再安静，而是永远在喊。
 *
 * 所以这里只认一种确凿的形态：端点自己说了「没有这个权限」。
 * 拿不准的一律按失败报出来。
 */

/**
 * 这个应用能不能调这个端点。
 *
 * @param {object} endpoint Shopee 的一个端点
 * @param {object} error 客户端抛出的错误
 * @returns {boolean}
 */
function isPermissionRefusal(endpoint, error) {
  if (!endpoint || !error) return false;
  // 只有那些「要额外权限包」的端点才可能是因为权限被拒。
  if (!endpoint.permissionPool) return false;
  const code = error.code ? String(error.code) : '';
  const message = error.message ? String(error.message) : '';
  return code === 'error_not_found' || /not\s*found/i.test(message);
}

module.exports = { isPermissionRefusal };
