'use strict';

/**
 * Shopee 内容营销页的 Video / Livestream 授权新鲜度（只读）。
 * ============================================================================================
 * ★ 为什么要单独做这一层
 *   Shopee 短视频与直播表现属于**主播个人（user）**，不是店铺本身；
 *   库表 shopee_app_tokens 里 VIDEO / ONLINE 两行的 shop_id 实际装的是 video_user_id /
 *   livestream_user_id。同步器里 videos / livestreams 是可选步骤，令牌过期后
 *   静默跳过，页面上就只剩停在旧日期的表格，看不出授权已经断了。
 *
 * ★ 有效期口径（务必说清，避免误判成「365 天授权很快就过期」）
 *   - access_token：4 小时（库里 expires_at - last_refresh_at 恒为 04:00:00）；
 *   - refresh_token：约 365 天，系统正常情况下每 4 小时用 refresh_token 自动续期；
 *   - 所以「365 天」指的是授权期，不是 access_token 的有效期。
 *   本模块只依据真实库内 expires_at / last_refresh_at / refresh_error 出告警，
 *   不推测续期失败原因，不伪造数据。
 */

const ROLE_CONFIG = Object.freeze({
  VIDEO: {
    profileColumn: 'video_user_id',
    label: 'Video 应用（短视频）',
    connectLabel: '连接视频',
    pageHint: '短视频',
  },
  ONLINE: {
    profileColumn: 'livestream_user_id',
    label: 'Livestream 应用（直播）',
    connectLabel: '连接直播',
    pageHint: '直播',
  },
});

const REFRESH_ERROR_PREVIEW = 140;

function isoOf(value) {
  if (value == null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function shortStamp(value) {
  const iso = isoOf(value);
  if (!iso) return null;
  // 用 UTC 明确标注，避免把服务器时区与用户浏览器时区混为一谈。
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

/**
 * 纯函数：按店铺主播映射 + token 行算出每个角色的新鲜度与页面提示。
 *
 * @param {object} options
 * @param {Array<object>} [options.profiles] 可见店铺（含 shopId / displayName / video_user_id / livestream_user_id）
 * @param {Array<object>} [options.tokens] shopee_app_tokens 中 VIDEO / ONLINE 的行
 * @param {Date} [options.now]
 */
function buildShopContentTokenStatus({ profiles = [], tokens = [], now = new Date() } = {}) {
  const checkedAt = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  const nowMs = new Date(checkedAt).getTime();
  const roles = {};
  const warnings = [];

  for (const [role, config] of Object.entries(ROLE_CONFIG)) {
    const linked = (profiles || []).filter(profile => profile && profile[config.profileColumn]);
    const roleTokens = (tokens || []).filter(token => token && String(token.appRole).toUpperCase() === role);
    const byUser = new Map(roleTokens.map(token => [String(token.shopId), token]));

    let expiredCount = 0;
    let missingCount = 0;
    let expiringSoonCount = 0;
    let latestExpiresAt = null;
    let latestRefreshAt = null;
    const refreshErrors = [];

    for (const profile of linked) {
      const token = byUser.get(String(profile[config.profileColumn]));
      if (!token) {
        missingCount += 1;
        continue;
      }
      const expiresIso = isoOf(token.expiresAt);
      const refreshIso = isoOf(token.lastRefreshAt);
      if (expiresIso && (!latestExpiresAt || expiresIso > latestExpiresAt)) latestExpiresAt = expiresIso;
      if (refreshIso && (!latestRefreshAt || refreshIso > latestRefreshAt)) latestRefreshAt = refreshIso;
      if (expiresIso) {
        const leftMs = new Date(expiresIso).getTime() - nowMs;
        if (leftMs <= 0) expiredCount += 1;
        else if (leftMs <= 30 * 60_000) expiringSoonCount += 1;
      } else {
        expiredCount += 1;
      }
      if (token.refreshError) {
        refreshErrors.push({
          shopId: profile.shopId,
          displayName: profile.displayName || null,
          message: String(token.refreshError).slice(0, REFRESH_ERROR_PREVIEW),
        });
      }
    }

    roles[role] = {
      label: config.label,
      configuredCount: linked.length,
      expiredCount,
      expiringSoonCount,
      missingCount,
      latestExpiresAt,
      latestRefreshAt,
      refreshErrors,
    };

    if (expiredCount) {
      const detail = latestRefreshAt
        ? `最后续期 ${shortStamp(latestRefreshAt)}`
        : '库内没有成功续期时间';
      const errHint = refreshErrors.length
        ? `；最近一次续期报错：${refreshErrors[0].message}`
        : '';
      warnings.push(
        `${config.label}的 access_token 已过期（access_token 有效期 4 小时，365 天是 refresh_token 的授权期）：` +
        `${expiredCount}/${linked.length} 个已连接主播${detail}${errHint}。` +
        `${config.pageHint}每日同步会跳过该应用，数据停在最后一次成功日期；` +
        `请在「平台接入 → 按店铺授权」重新点「${config.connectLabel}」，或检查 refresh_token 自动续期。`,
      );
    } else if (expiringSoonCount) {
      warnings.push(
        `${config.label}有 ${expiringSoonCount}/${linked.length} 个主播的 access_token 将在 30 分钟内到期，` +
        `如自动续期失败，${config.pageHint}数据会暂停更新（refresh_token 授权期约 365 天）。`,
      );
    }
    if (missingCount) {
      warnings.push(
        `${config.label}有 ${missingCount}/${linked.length} 个已连接主播在本地找不到令牌记录；` +
        `请在「平台接入 → 按店铺授权」重新点「${config.connectLabel}」。`,
      );
    }
  }

  return { checkedAt, roles, warnings };
}

/**
 * 从生产库只读 VIDEO / ONLINE 令牌并计算提示；无连接池时返回 null。
 */
async function readShopContentTokenStatus(pool, { profiles = [], now = new Date() } = {}) {
  if (!pool || typeof pool.query !== 'function') return null;
  try {
    const result = await pool.query(
      `SELECT app_role AS "appRole", shop_id::text AS "shopId",
              expires_at AS "expiresAt", last_refresh_at AS "lastRefreshAt",
              refresh_error AS "refreshError"
         FROM shopee_app_tokens
        WHERE app_role IN ('VIDEO', 'ONLINE')`,
    );
    return buildShopContentTokenStatus({ profiles, tokens: result.rows || [], now });
  } catch (error) {
    return {
      checkedAt: (now instanceof Date ? now : new Date(now)).toISOString(),
      roles: {},
      warnings: [],
      available: false,
      error: error && error.message ? error.message : String(error),
    };
  }
}

module.exports = {
  ROLE_CONFIG,
  buildShopContentTokenStatus,
  readShopContentTokenStatus,
};
