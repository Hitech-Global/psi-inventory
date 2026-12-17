'use strict';

const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ShopeeShopProfileRepository } = require('../src/shop-profile-repository');
const { runShopSyncCycle } = require('../src/shop-sync-runner');
const { ensureAutomaticHistory } = require('../src/history-repair');
const { parseCampaignIds } = require('../src/sync-cycle-utils');
const { PARTIAL_FAILURE_EXIT, summariseOutcome } = require('../src/sync-outcome');
const {
  assertOnlineOperationAllowed,
  isPilotGmvMax,
  loadPilotShopGmvMaxSyncConfig,
  validatePilotProfileCampaignSeeds,
} = require('../src/deployment-mode');

function parseIdFilter(value) {
  return new Set(
    String(value || '')
      .split(',')
      .map(part => part.trim())
      .filter(Boolean)
      .map(Number)
      .filter(value => Number.isSafeInteger(value) && value > 0),
  );
}

function selectPilotShop(shops, pilotConfig) {
  const matches = (shops || []).filter(shop => Number(shop.shopId) === pilotConfig.shopId &&
    String(shop.brandCode || '').trim().toUpperCase() === pilotConfig.brand.toUpperCase());
  if (matches.length !== 1) throw new Error('PILOT_GMV_MAX requires exactly one matching active shop profile');
  validatePilotProfileCampaignSeeds(matches[0], pilotConfig);
  return matches;
}

/**
 * 哪些店该进这一轮同步。
 *
 * ★ 一家店接了哪个应用，就该同步哪个应用给得出的数 ——
 *   以前这道门只看 ADS（广告）授权：没有广告令牌的店，整家跳过。
 *   于是七家店里接了 ERP 的五家从没进来过 ——
 *   退货、店铺评分、店铺流量一天也没取过，
 *   页面上却写着「缺少 ERP 连接」，而 ERP 授权明明是好的。
 *
 * ★ 所以现在分两层：
 *   进不进来 —— 有任何一个应用的授权就进来；
 *   进来之后 —— 每一步各自看自己那个应用的令牌，没有就跳过那一步。
 */
function selectProductionApiShops(shops) {
  const skippedShops = [];
  const eligible = [];
  for (const shop of shops || []) {
    if (!shop.oauthAuthorized && !shop.erpAuthorized) {
      skippedShops.push({ shopId: shop.shopId, reason: 'NO_API_TOKEN' });
    } else if (!shop.timezone) {
      skippedShops.push({ shopId: shop.shopId, reason: 'NO_TIMEZONE' });
    } else {
      eligible.push(shop);
    }
  }
  return { shops: eligible, skippedShops };
}
function resolveSeededGmsCampaignIds({ shop, pilot, pilotConfig, globalGmsSeeds }) {
  if (pilot) {
    validatePilotProfileCampaignSeeds(shop, pilotConfig);
    return pilotConfig.campaignIds;
  }
  return Array.from(new Set([
    ...(globalGmsSeeds || []),
    ...(shop.gmsCampaignSeedIds || []),
  ]));
}

async function main() {
  assertOnlineOperationAllowed('Shopee multi-shop sync');
  if (process.env.SHOPEE_ANALYTICS_ENABLE_SYNC_ALL_SHOPS !== 'YES') {
    throw new Error('Refusing multi-shop sync. Set SHOPEE_ANALYTICS_ENABLE_SYNC_ALL_SHOPS=YES explicitly.');
  }

  const mode = process.argv[2] || 'hourly';
  if (!['hourly', 'daily'].includes(mode)) throw new Error('mode must be hourly or daily');

  const countryFilter = String(process.env.SHOPEE_SYNC_COUNTRY || '').trim().toUpperCase();
  const brandFilter = String(process.env.SHOPEE_SYNC_BRAND || '').trim().toUpperCase();
  const shopIdFilter = parseIdFilter(process.env.SHOPEE_SYNC_SHOP_IDS);
  const pilot = isPilotGmvMax();
  const pilotConfig = loadPilotShopGmvMaxSyncConfig();
  const seededGmsCampaignIds = pilot
    ? pilotConfig.campaignIds
    : parseCampaignIds(process.env.SHOPEE_GMS_CAMPAIGN_IDS);

  const pool = createAnalyticsPool();
  try {
    const profileRepository = new ShopeeShopProfileRepository({ pool });
    const runtime = createSyncRuntime({ pool });
    let shops = await profileRepository.list({ activeOnly: true });

    let skippedShops = [];
    if (pilot) {
      shops = selectPilotShop(shops, pilotConfig);
    } else {
      const productionSelection = selectProductionApiShops(shops);
      shops = productionSelection.shops;
      skippedShops = productionSelection.skippedShops;
      if (countryFilter) shops = shops.filter(shop => shop.countryCode === countryFilter);
      if (brandFilter) shops = shops.filter(shop => shop.brandCode === brandFilter);
      if (shopIdFilter.size) shops = shops.filter(shop => shopIdFilter.has(shop.shopId));
    }

    if (!shops.length) {
      console.log(JSON.stringify({ mode, shopCount: 0, okShopCount: 0, failedShopCount: 0, skippedShops }, null, 2));
      return;
    }

    const summaries = [];
    for (const shop of shops) {
      const shopGmsSeeds = resolveSeededGmsCampaignIds({
        shop,
        pilot,
        pilotConfig,
        globalGmsSeeds: seededGmsCampaignIds,
      });
      const summary = await runShopSyncCycle({
        runtime,
        shop,
        mode,
        seededGmsCampaignIds: shopGmsSeeds,
        // 每天第一个 daily 时段由 scheduler 置 SHOPEE_PRODUCT_FULL_SYNC=YES，
        // 触发一次全量商品同步，兜回长期未更新的老商品。
        fullProductSync: String(process.env.SHOPEE_PRODUCT_FULL_SYNC || '').toUpperCase() === 'YES',
      });
      if (!pilot) {
        try {
          summary.historyRepair = await ensureAutomaticHistory({
            runtime,
            profileRepository,
            shop,
            seededGmsCampaignIds: shopGmsSeeds,
          });
          if (!summary.historyRepair.ok) summary.ok = false;
        } catch (error) {
          summary.historyRepair = {
            ok: false,
            error: error && error.message ? error.message : String(error),
          };
          summary.ok = false;
        }
      }
      summaries.push(summary);
    }

    const failed = summaries.filter(summary => !summary.ok);
    const outcome = summariseOutcome(summaries);
    // ★ 把是哪家店、哪几个步骤失败，明明白白写进输出里。
    //   以前只有一句 "exited with code 1"，看到日志的人得自己翻几百行 JSON。
    const failedShops = failed.map(summary => ({
      shopId: summary.shopId,
      displayName: summary.displayName,
      failedSteps: (summary.steps || [])
        .filter(step => step && step.ok === false)
        .map(step => ({ name: step.name, error: step.error || null })),
    }));
    console.log(JSON.stringify({
      mode,
      shopCount: outcome.shopCount,
      okShopCount: outcome.okShopCount,
      failedShopCount: outcome.failedShopCount,
      partialFailure: outcome.partialFailure,
      failedShops,
      skippedShops,
      summaries,
    }, null, 2));

    // ★ 一家店失败，不再把整轮判成失败。
    //   其余店的数据已经写进库里了 —— 整轮判死只会让人误以为白跑了一轮。
    //   部分失败用单独的退出码，调度器照样会记一条 partial-failure，告警不丢。
    if (outcome.failedShopCount) {
      process.exitCode = outcome.partialFailure ? PARTIAL_FAILURE_EXIT : 1;
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { parseIdFilter, selectPilotShop, selectProductionApiShops, resolveSeededGmsCampaignIds, main };
