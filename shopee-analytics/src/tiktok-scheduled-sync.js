'use strict';

/**
 * TikTok 周期同步的「计划」层 —— 纯函数，不碰数据库、不发请求。
 * ============================================================================================
 * ★ 为什么单独一层
 *   scripts/sync-scheduler.cjs 原本只驱动 Shopee 的 daily/hourly 同步。
 *   TikTok 的 Shop 数据同步脚本（scripts/sync-tiktok.cjs）一直是孤儿，
 *   Marketing 报表同步更是只有手动 POST 接口、连 CLI 都没有。
 *
 *   把「这一轮要不要跑、跑哪些、跳过哪些、为什么跳过」抽成纯函数，
 *   才能在不连生产库、不调真实 API 的前提下，用测试锁住下面这些约束。
 *
 * ★ 数据真实性铁律（务必守住）
 *   1. 默认关闭：没有显式 YES 开关就什么都不跑，不擅自触发真实 API 抓取或写库。
 *   2. 只在 daily 窗口触发，不进 hourly（TikTok 报表按天）。
 *   3. 尊重部署模式：只有 PRODUCTION 才允许；OFFLINE_BASELINE / PILOT_* 一律跳过。
 *   4. Marketing 报表需要 advertiserId → (shopId, shopCipher) 的真实映射。
 *      系统授权时只保存了 advertiser_id，没有持久化 shop_cipher。
 *      ★ 绝不拿 advertiserId 冒充 shopId 写库 —— runner 自身也会拒绝缺失映射。
 *   5. 人工配置的映射必须能被识别为「人工来源」，日志里标注，不冒充 API 抓取结果。
 */

const { resolveDeploymentMode, PRODUCTION } = require('./deployment-mode');

/** 总开关名称。生产 runtime/.env 未写 = 关闭，行为与改动前完全一致。 */
const SCHEDULED_SYNC_ENABLE_KEY = 'TIKTOK_ANALYTICS_ENABLE_SCHEDULED_SYNC';

/** 人工映射变量：advertiserId → { storeIds, shopCipher, regionGroup } 的 JSON 对象。 */
const ADVERTISER_STORE_MAP_KEY = 'TIKTOK_MARKETING_ADVERTISER_STORE_MAP';

/** 人工映射的来源标注，写进日志，避免被误读成 API 抓取结果。 */
const MAPPING_SOURCE = `${ADVERTISER_STORE_MAP_KEY} (manual operator config, not an API result)`;

/**
 * 解析并严格校验人工配置的「广告主 → 店铺」映射。
 *
 * 期望格式（JSON 对象）：
 *   { "<advertiserId>": { "storeIds": ["<shopId>"], "shopCipher": "<cipher>", "regionGroup": "ROW" } }
 *
 * ★ 任何一条缺 shopCipher 或 storeIds[0] 都会被跳过并产出 warning ——
 *   TikTokMarketingSyncRunner 在 storeIds 为空时会显式报错；这里提前拦截，
 *   是为了把配置缺口与真实 API 故障分开记录。
 *
 * @param {string} raw JSON 文本
 * @returns {{map: object, warnings: Array<object>, error: string|null, configured: boolean}}
 */
function parseAdvertiserStoreMap(raw) {
  const empty = { map: {}, warnings: [], error: null, configured: false };
  if (raw === undefined || raw === null || String(raw).trim() === '') return empty;

  let parsed;
  try {
    parsed = JSON.parse(String(raw));
  } catch (error) {
    return {
      ...empty,
      configured: true,
      error: `${ADVERTISER_STORE_MAP_KEY} is not valid JSON: ${error && error.message ? error.message : String(error)}`,
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ...empty, configured: true, error: `${ADVERTISER_STORE_MAP_KEY} must be a JSON object keyed by advertiserId` };
  }

  const map = {};
  const warnings = [];
  for (const [advertiserId, entry] of Object.entries(parsed)) {
    if (!String(advertiserId).trim()) {
      warnings.push({ advertiserId: String(advertiserId), reason: 'empty advertiserId' });
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      warnings.push({ advertiserId, reason: 'entry must be an object with storeIds/shopCipher' });
      continue;
    }
    const storeIds = Array.isArray(entry.storeIds)
      ? entry.storeIds.map(id => String(id == null ? '' : id).trim()).filter(Boolean)
      : [];
    const shopCipher = String(entry.shopCipher == null ? '' : entry.shopCipher).trim();
    const regionGroup = String(entry.regionGroup || 'ROW').trim().toUpperCase();

    if (!shopCipher) {
      warnings.push({ advertiserId, reason: 'missing shopCipher; refusing to fall back to advertiserId as shopId' });
      continue;
    }
    if (!storeIds.length) {
      warnings.push({ advertiserId, reason: 'missing storeIds[0]; refusing to fall back to advertiserId as shopId' });
      continue;
    }
    if (regionGroup !== 'ROW' && regionGroup !== 'US') {
      warnings.push({ advertiserId, reason: `unsupported regionGroup ${regionGroup}` });
      continue;
    }
    map[advertiserId] = { storeIds, shopCipher, regionGroup };
  }

  return { map, warnings, error: null, configured: true };
}

/**
 * 这一轮 TikTok 周期同步要做什么。
 *
 * @param {object} env
 * @param {object} [options]
 * @param {string} [options.mode] 每日时段；只有 'daily' 会返回任务
 * @returns {{
 *   enabled: boolean,
 *   deploymentMode: string,
 *   jobs: Array<{name: string, script: string}>,
 *   skips: Array<{name: string, reason: string}>,
 *   advertiserStoreMap: object,
 *   mappingSource: string,
 *   mappingWarnings: Array<object>
 * }}
 */
function planTiktokScheduledSync(env = process.env, options = {}) {
  const jobMode = options.mode || 'daily';
  const deploymentMode = resolveDeploymentMode(env);
  const skips = [];
  const result = {
    enabled: false,
    deploymentMode,
    jobs: [],
    skips,
    advertiserStoreMap: {},
    mappingSource: MAPPING_SOURCE,
    mappingWarnings: [],
  };

  // 1. 只跟 daily 全量刷新走。hourly 增量不碰 TikTok。
  if (jobMode !== 'daily') {
    skips.push({ name: 'tiktok', reason: 'TikTok sync only runs in the daily full-refresh window' });
    return result;
  }

  // 2. 默认关闭。没有显式 YES 就保持改动前的行为。
  if (String(env[SCHEDULED_SYNC_ENABLE_KEY] || '').trim() !== 'YES') {
    skips.push({
      name: 'tiktok',
      reason: `${SCHEDULED_SYNC_ENABLE_KEY} is not YES; TikTok scheduled sync is disabled by default`,
    });
    return result;
  }

  // 3. 部署模式闸门：非 PRODUCTION 一律不跑真实 API。
  if (deploymentMode !== PRODUCTION) {
    skips.push({
      name: 'tiktok',
      reason: `deployment mode ${deploymentMode} is not ${PRODUCTION}; recurring sync stays idle`,
    });
    return result;
  }

  result.enabled = true;

  // 4. Shop 数据同步 + Shop token 刷新：复用已有的孤儿脚本，
  //    它自己会校验 TIKTOK_ANALYTICS_ENABLE_SYNC=YES 并调 assertOnlineOperationAllowed。
  //    没有已授权店铺时脚本会输出 tiktok-sync-skipped 并正常退出，不写任何值。
  result.jobs.push({ name: 'shop-data', script: 'sync-tiktok.cjs' });

  // 5. Marketing token 刷新：24 小时 token 是例行维护，只换凭据、不写业务数据。
  //    没授权广告主时脚本会显式跳过，不报错。
  result.jobs.push({ name: 'marketing-token-refresh', script: 'refresh-tiktok-marketing-tokens.cjs' });
  result.jobs.push({ name: 'account-token-refresh', script: 'refresh-tiktok-account-tokens.cjs' });

  // 6. Marketing 报表同步：必须有真实的人工映射才跑。
  const mapping = parseAdvertiserStoreMap(env[ADVERTISER_STORE_MAP_KEY]);
  result.mappingWarnings = mapping.warnings;
  for (const warning of mapping.warnings) {
    skips.push({
      name: `marketing-reports:${warning.advertiserId}`,
      reason: warning.reason,
    });
  }
  if (mapping.error) {
    skips.push({ name: 'marketing-reports', reason: mapping.error });
    return result;
  }
  if (!mapping.configured) {
    skips.push({
      name: 'marketing-reports',
      reason: `未同步 · 缺 advertiserId → (shopId, shopCipher) 映射（${ADVERTISER_STORE_MAP_KEY} 未配置）；授权时系统只保存 advertiser_id，无法自动推导，绝不臆造 shop_id`,
    });
    return result;
  }
  if (!Object.keys(mapping.map).length) {
    skips.push({
      name: 'marketing-reports',
      reason: '未同步 · 映射配置存在但没有一条通过校验（缺 shopCipher 或 storeIds[0]）',
    });
    return result;
  }

  result.advertiserStoreMap = mapping.map;
  result.jobs.push({ name: 'marketing-reports', script: 'sync-tiktok-marketing.cjs' });
  return result;
}

module.exports = {
  ADVERTISER_STORE_MAP_KEY,
  MAPPING_SOURCE,
  SCHEDULED_SYNC_ENABLE_KEY,
  parseAdvertiserStoreMap,
  planTiktokScheduledSync,
};
