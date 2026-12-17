'use strict';

/**
 * TikTok 配置就绪判定 —— 单一真值源。
 * ============================================================================================
 * ★ 为什么单独一个模块
 *   之前 `/tiktok/config` 与 `/tiktok/oauth/start` 各自判断「回调地址配没配」，
 *   都是直接看 `TIKTOK_REDIRECT_URL` 这个变量在不在。
 *   但真正发起授权时，`resolveTikTokRedirectUrl()` 在变量为空时会用
 *   `FEISHU_EXTERNAL_BASE_URL` 自动拼出回调地址 —— 于是出现了
 *   「配置页说没配齐、点授权却其实能成功」的判定门槛不一致。
 *
 *   Marketing 侧同理：`resolveMarketingRedirectUrl()` 支持从
 *   `TIKTOK_MARKETING_REDIRECT_BASE` / `PUBLIC_BASE_URL` 推导，
 *   但配置页把 `TIKTOK_MARKETING_REDIRECT_URL` 当成必须显式填的一项。
 *
 *   修法不是「放宽配置页」，而是让配置页与授权动作**调用同一个解析函数**：
 *   解析得出合法回调地址就算 ready，解析不出才算缺。
 *   这样 `/config` 说的 ready 与 `beginAuthorization()` 的真实行为永远一致。
 *
 * ★ 只回布尔，绝不回值
 *   这一层输出的每个字段都是布尔或说明文字，密钥本身不离开服务端。
 */

const { resolveTikTokRedirectUrl } = require('./tiktok-oauth-service');
const { resolveMarketingRedirectUrl } = require('./tiktok-marketing-oauth-service');
const { resolveAccountRedirectUrl, resolveAccountAuthorizeUrl } = require('./tiktok-account-oauth-service');

/**
 * Shop 侧回调地址状态。
 *
 * @param {object} env
 * @returns {{configured: boolean, derived: boolean, source: string|null, reason: string|null}}
 */
function shopRedirectStatus(env = process.env) {
  const explicit = Boolean(String(env.TIKTOK_REDIRECT_URL || '').trim());
  try {
    resolveTikTokRedirectUrl(env);
    return {
      configured: true,
      derived: !explicit,
      source: explicit ? 'TIKTOK_REDIRECT_URL' : 'FEISHU_EXTERNAL_BASE_URL',
      reason: null,
    };
  } catch (error) {
    return {
      configured: false,
      derived: false,
      source: null,
      reason: error && error.message ? error.message : String(error),
    };
  }
}

/**
 * Marketing 侧回调地址状态。
 *
 * 注意：这里刻意不把 `FEISHU_EXTERNAL_BASE_URL` 塞进去当兜底 ——
 * `beginAuthorization()` 用的是原始 env，若这里假装能推导而实际授权时抛错，
 * 只会制造另一种「说能跑其实跑不了」的不一致。
 *
 * @param {object} env
 * @returns {{configured: boolean, derived: boolean, source: string|null, reason: string|null}}
 */
function marketingRedirectStatus(env = process.env) {
  const explicit = Boolean(String(env.TIKTOK_MARKETING_REDIRECT_URL || '').trim());
  const derivedBase = String(env.TIKTOK_MARKETING_REDIRECT_BASE || '').trim()
    || String(env.PUBLIC_BASE_URL || '').trim();
  try {
    resolveMarketingRedirectUrl(env);
    return {
      configured: true,
      derived: !explicit,
      source: explicit ? 'TIKTOK_MARKETING_REDIRECT_URL' : (derivedBase ? 'derived base URL' : 'explicit value'),
      reason: null,
    };
  } catch (error) {
    return {
      configured: false,
      derived: false,
      source: null,
      reason: error && error.message ? error.message : String(error),
    };
  }
}

function accountRedirectStatus(env = process.env) {
  try {
    resolveAccountRedirectUrl(env);
    return { configured: true, reason: null };
  } catch (error) {
    return { configured: false, reason: error.message };
  }
}

function accountAuthorizeUrlStatus(env = process.env) {
  try {
    resolveAccountAuthorizeUrl(env);
    return { configured: true, reason: null };
  } catch (error) {
    return { configured: false, reason: error.message };
  }
}

/** Shop 侧必填变量（回调地址单独由 shopRedirectStatus 判定）。 */
const SHOP_CREDENTIAL_KEYS = Object.freeze([
  'TIKTOK_APP_KEY',
  'TIKTOK_APP_SECRET',
  'TIKTOK_SERVICE_ID',
]);

/** Marketing 侧必填变量（回调地址单独由 marketingRedirectStatus 判定）。 */
const MARKETING_CREDENTIAL_KEYS = Object.freeze([
  'TIKTOK_MARKETING_APP_ID',
  'TIKTOK_MARKETING_APP_SECRET',
]);

const ACCOUNT_CREDENTIAL_KEYS = Object.freeze([
  'TIKTOK_ACCOUNTS_CLIENT_ID',
  'TIKTOK_ACCOUNTS_CLIENT_SECRET',
  'TIKTOK_ACCOUNTS_AUTHORIZE_URL',
]);

/**
 * 授权前缺哪些配置。供 `/tiktok/oauth/start` 使用，
 * 与 `/config` 的 `shop.missing` 是同一份判定，不会互相打架。
 *
 * @param {object} env
 * @returns {Array<string>}
 */
function shopConfigMissing(env = process.env) {
  const missing = SHOP_CREDENTIAL_KEYS.filter(key => !String(env[key] || '').trim());
  if (!shopRedirectStatus(env).configured) missing.push('TIKTOK_REDIRECT_URL');
  return missing;
}

/**
 * 完整配置清单。字段与前端 `renderTiktokConfig` 约定一致：
 * `items[].configured` 只回布尔，`ready` / `missing` 由它派生。
 *
 * @param {object} env
 * @returns {{shop: object, marketing: object}}
 */
function describeTikTokConfig(env = process.env) {
  const shopRedirect = shopRedirectStatus(env);
  const marketingRedirect = marketingRedirectStatus(env);
  const accountRedirect = accountRedirectStatus(env);
  const accountAuthorize = accountAuthorizeUrlStatus(env);

  const shop = [
    {
      key: 'TIKTOK_APP_KEY',
      label: 'TikTok Shop 应用 ID',
      where: 'Partner Center → My Apps → App Detail → Basic Information',
      note: '应用的后台标识，与 secret 成对。',
    },
    {
      key: 'TIKTOK_APP_SECRET',
      label: 'TikTok Shop 应用密钥',
      where: '同上（App Detail 页）',
      note: '与 app_key 成对；密钥不完整时平台会报权限不足。',
    },
    {
      key: 'TIKTOK_SERVICE_ID',
      label: '服务标识',
      where: 'Partner Center → My Apps → App Detail → 授权的 API 服务',
      note: '申请了哪些服务就有哪些 service_id；填了没申请的服务会被平台拒。',
    },
    {
      key: 'TIKTOK_REDIRECT_URL',
      label: '授权回调地址',
      where: 'Partner Center → My Apps → App Detail → 授权回调地址',
      note: '可显式填写；留空时由 FEISHU_EXTERNAL_BASE_URL 自动推导。两者都没有时授权会失败。',
    },
  ];
  const marketing = [
    {
      key: 'TIKTOK_MARKETING_APP_ID',
      label: 'Marketing 应用 ID',
      where: 'TikTok API for Business 开发者门户 → My Apps',
      note: '广告线用，与上面的 Shop 应用是两套独立的凭据。',
    },
    {
      key: 'TIKTOK_MARKETING_APP_SECRET',
      label: 'Marketing 应用密钥',
      where: '同上',
      note: '与 app_id 成对。',
    },
    {
      key: 'TIKTOK_MARKETING_REDIRECT_URL',
      label: '广告授权回调地址',
      where: '开发者门户 → My Apps → 授权回调地址',
      note: '与 Shop 侧的回调地址不同；也可由 TIKTOK_MARKETING_REDIRECT_BASE / PUBLIC_BASE_URL 推导。',
    },
  ];

  const account = [
    {
      key: 'TIKTOK_ACCOUNTS_CLIENT_ID', label: 'Accounts 应用 Client ID',
      where: 'TikTok API for Business → My Apps → Accounts API',
      note: '与 Marketing app_id 分开配置。',
    },
    {
      key: 'TIKTOK_ACCOUNTS_CLIENT_SECRET', label: 'Accounts 应用 Client Secret',
      where: '同上', note: '仅存服务端 runtime/.env，不进入 Git 或响应。',
    },
    {
      key: 'TIKTOK_ACCOUNTS_AUTHORIZE_URL', label: '账号持有人授权 URL',
      where: '开发者门户 → App Detail → Basic Information',
      note: '直接使用门户生成的完整 URL；系统只补一次性 state。',
    },
    {
      key: 'TIKTOK_ACCOUNTS_REDIRECT_URL', label: 'Accounts 授权回调地址',
      where: '开发者门户 → 已登记的 redirect URL',
      note: '必须与门户登记值完全一致。',
    },
  ];

  // ★ 回调地址这一项不看「变量在不在」，而看「解析函数能不能算出合法地址」。
  //   其余项仍只回「配没配」布尔，绝不把 env 的值放进响应。
  const describe = (items, redirect) => items.map(item => ({
    key: item.key,
    label: item.label,
    where: item.where,
    note: item.note,
    configured: item.key === 'TIKTOK_REDIRECT_URL'
      ? shopRedirect.configured
      : item.key === 'TIKTOK_MARKETING_REDIRECT_URL'
        ? marketingRedirect.configured
        : item.key === 'TIKTOK_ACCOUNTS_REDIRECT_URL'
          ? accountRedirect.configured
          : item.key === 'TIKTOK_ACCOUNTS_AUTHORIZE_URL'
            ? accountAuthorize.configured
            : Boolean(String(env[item.key] || '').trim()),
  }));

  const shopItems = describe(shop, shopRedirect);
  const marketingItems = describe(marketing, marketingRedirect);
  const accountItems = describe(account, accountRedirect);
  return {
    shop: {
      items: shopItems,
      ready: shopItems.every(item => item.configured),
      missing: shopItems.filter(item => !item.configured).map(item => item.key),
      redirect: shopRedirect,
    },
    marketing: {
      items: marketingItems,
      ready: marketingItems.every(item => item.configured),
      missing: marketingItems.filter(item => !item.configured).map(item => item.key),
      redirect: marketingRedirect,
    },
    account: {
      items: accountItems,
      ready: accountItems.every(item => item.configured),
      missing: accountItems.filter(item => !item.configured).map(item => item.key),
      redirect: accountRedirect,
      authorizeUrl: accountAuthorize,
    },
  };
}

module.exports = {
  ACCOUNT_CREDENTIAL_KEYS,
  MARKETING_CREDENTIAL_KEYS,
  SHOP_CREDENTIAL_KEYS,
  describeTikTokConfig,
  marketingRedirectStatus,
  shopConfigMissing,
  shopRedirectStatus,
};
