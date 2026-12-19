'use strict';

/**
 * 回填联盟营销（AMS）扩展数据：
 *   - 平台数据更新时间（get_performance_data_update_time）
 *   - 活动关键指标 / 开放推广商品表现 / 定向推广活动表现（get_campaign_key_metrics_performance、
 *     get_open_campaign_performance、get_targeted_campaign_performance）
 *   - 已加入开放推广的商品（get_open_campaign_added_product）
 *   - 月度结算账单与对账明细（get_validation_list / get_validation_report）
 *   - 商品级联盟表现（get_product_performance → shopee_product_performance_daily）
 *
 * 日常同步（shop-sync-runner）也会跑这些步骤；本脚本用于首次回填历史日期/月份。
 *
 * Usage:
 *   node scripts/sync-affiliate-extra.cjs [--shop 1520133690] [--lookback 14] [--months 12]
 *     [--only update-time,campaigns,products,validation] [--skip-campaigns] [--skip-products]
 *     [--skip-validation] [--skip-update-time] [--report-limit 12]
 */
const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ShopeeSyncService } = require('../src/sync-service');
const { fetchAmsValidationList } = require('../src/sync-ams');
const { resolveShopTimezone } = require('../src/shop-timezone');

function parseArgs(argv) {
  const args = {
    shopId: null, lookback: 14, months: 12,
    updateTime: true, campaigns: true, products: true, validation: true,
    targeted: true, shopSettings: true, notAdded: true, addable: true,
    recommended: true, profiles: true, optimization: true, suggestedRates: true,
    reportLimit: 12,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === '--shop') args.shopId = Number(argv[++i]);
    else if (key === '--lookback') args.lookback = Math.max(1, Number(argv[++i]) || 14);
    else if (key === '--months') args.months = Math.max(1, Number(argv[++i]) || 12);
    else if (key === '--report-limit') args.reportLimit = Math.max(1, Number(argv[++i]) || 12);
    else if (key === '--skip-campaigns') args.campaigns = false;
    else if (key === '--skip-products') args.products = false;
    else if (key === '--skip-validation') args.validation = false;
    else if (key === '--skip-update-time') args.updateTime = false;
    else if (key === '--only') {
      const only = new Set(String(argv[++i] || '').split(',').map(item => item.trim()));
      args.updateTime = only.has('update-time');
      args.campaigns = only.has('campaigns');
      args.products = only.has('products');
      args.validation = only.has('validation');
      args.targeted = only.has('targeted');
      args.shopSettings = only.has('shop-settings');
      args.notAdded = only.has('not-added');
      args.addable = only.has('addable');
      args.recommended = only.has('recommended');
      args.profiles = only.has('profiles');
      args.optimization = only.has('optimization');
      args.suggestedRates = only.has('suggested-rates');
    }
  }
  return args;
}

function daysBefore(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  const runtime = createSyncRuntime({ pool });
  const marketing = runtime.roleClients.MARKETING;
  if (!marketing) throw new Error('MARKETING client not configured; check SHOPEE_MARKETING_* env');

  const shops = await runtime.queryRepository.listShops({ activeOnly: false });
  const shopMap = new Map(shops.map(shop => [Number(shop.shopId), shop]));
  let shopIds;
  if (args.shopId && Number.isSafeInteger(args.shopId) && args.shopId > 0) {
    shopIds = [args.shopId];
  } else {
    const rows = await pool.query("SELECT DISTINCT shop_id FROM shopee_app_tokens WHERE app_role='MARKETING' ORDER BY shop_id");
    shopIds = rows.rows.map(row => Number(row.shop_id));
  }

  const yesterday = daysBefore(new Date().toISOString().slice(0, 10), 1);
  let failures = 0;
  for (const shopId of shopIds) {
    const shop = shopMap.get(shopId) || { shopId, timezone: 'Asia/Jakarta' };
    const timezone = resolveShopTimezone(shop) || 'Asia/Jakarta';
    const service = new ShopeeSyncService({
      shopId,
      roleClients: runtime.roleClients,
      rawRepository: runtime.rawRepository,
      campaignRepository: runtime.campaignRepository,
      productRepository: runtime.productRepository,
      promotionRepository: runtime.promotionRepository,
      orderRepository: runtime.orderRepository,
      returnRepository: runtime.returnRepository,
      shopBiRepository: runtime.shopBiRepository,
      shopLivestreamRepository: runtime.shopLivestreamRepository,
      shopHealthRepository: runtime.shopHealthRepository,
      videoRepository: runtime.videoRepository,
      livestreamRepository: runtime.livestreamRepository,
      affiliateRepository: runtime.affiliateRepository,
      affiliateConversionRepository: runtime.affiliateConversionRepository,
      affiliateCampaignRepository: runtime.affiliateCampaignRepository,
      shopRepository: runtime.shopRepository,
    });
    console.log(`\n=== shop ${shopId} (${shop.displayName || ''}) tz=${timezone} ===`);

    try {
      const accessToken = await marketing.getAccessToken(shopId);
      if (args.updateTime) {
        const result = await service.syncAmsUpdateTime();
        console.log(`update-time: last_report_date=${result.lastReportDate}`);
      }
      if (args.products) {
        const result = await service.syncProductPerformance({ eventDate: yesterday, lookbackDays: args.lookback });
        const done = result.days.length ? `${result.days[result.days.length - 1]}..${result.days[0]}` : '-';
        console.log(`product-performance: rows=${result.rows} days=${done} notReady=${result.notReady.length} errors=${result.errors.length}`);
      }
      if (args.campaigns) {
        const result = await service.syncAmsCampaignPerformance({ eventDate: yesterday, lookbackDays: args.lookback });
        console.log(`campaigns: days=${result.days.length} openRows=${result.openRows} targetedRows=${result.targetedRows} notReady=${result.notReady.length} errors=${result.errors.length}`);
        if (result.errors.length) console.log('  campaign errors:', JSON.stringify(result.errors.slice(0, 3)));
        const added = await service.syncAmsOpenCampaignProducts();
        console.log(`open-campaign-products: items=${added.items} total=${added.totalCount} truncated=${added.truncated}`);
      }
      if (args.validation) {
        const list = await fetchAmsValidationList({ client: marketing.client, shopId, accessToken });
        const billCount = await runtime.affiliateCampaignRepository.upsertValidationBills({ shopId, bills: list.rows });
        console.log(`validation-bills: upserted=${billCount}`);
        const bills = await runtime.affiliateCampaignRepository.listValidationBillsForReport({
          shopId, limit: args.months, force: true,
        });
        for (const bill of bills) {
          try {
            const result = await service.syncAmsValidationReport({
              validationId: bill.validationId,
              validationMonth: bill.validationMonth,
              campaignSource: bill.campaignSource || 'Seller',
              timezone,
            });
            console.log(`  report ${bill.validationId} ${bill.validationMonth}: rows=${result.written} orders=${result.orders} total=${result.totalCount}${result.truncated ? ' TRUNCATED' : ''}`);
          } catch (error) {
            failures += 1;
            console.log(`  report ${bill.validationId} ${bill.validationMonth}: ERROR ${String((error && error.message) || error).slice(0, 200)}`);
          }
        }
      }
      if (args.targeted) {
        const result = await service.syncAmsTargetedCampaigns({ force: true, settingsLimit: 500 });
        console.log(`targeted-campaigns: campaigns=${result.campaigns}/${result.totalCount} settingsSynced=${result.settingsSynced} settingsFailed=${result.settingsFailed}${result.truncated ? ' TRUNCATED' : ''}`);
        if (result.errors && result.errors.length) console.log('  targeted errors:', JSON.stringify(result.errors.slice(0, 3)));
      }
      if (args.shopSettings) {
        const result = await service.syncAmsShopSettings();
        console.log(`shop-settings: autoAdd=${result.autoAddIsOpen} rate=${result.autoAddCommissionRate} suggested=${result.suggestedMinRate}~${result.suggestedMaxRate} managed=${result.managedAffiliateCount} managedProfiles=${result.managedProfiles}`);
      }
      if (args.notAdded) {
        const result = await service.syncAmsOpenCampaignNotAddedProducts();
        console.log(`open-not-added: items=${result.items}/${result.totalCount}${result.truncated ? ' TRUNCATED' : ''}`);
      }
      if (args.addable) {
        const result = await service.syncAmsTargetedCampaignAddableProducts();
        console.log(`targeted-addable: items=${result.items}/${result.totalCount}${result.truncated ? ' TRUNCATED' : ''}`);
      }
      if (args.recommended) {
        const result = await service.syncAmsRecommendedAffiliates();
        console.log(`recommended-affiliates: rows=${result.rows}/${result.totalCount}`);
      }
      if (args.profiles) {
        const result = await service.syncAmsAffiliateProfiles();
        console.log(`affiliate-profiles: queried=${result.queried} rows=${result.rows}`);
      }
      if (args.optimization) {
        const result = await service.syncAmsOptimizationSuggestions();
        console.log(`optimization-suggestions: rows=${result.rows} filters=${result.filters.map(f => `${f.filterKey}:${f.rows}`).join(',')}${result.errors.length ? ` errors=${result.errors.length}` : ''}`);
        if (result.errors.length) console.log('  optimization errors:', JSON.stringify(result.errors.slice(0, 3)));
      }
      if (args.suggestedRates) {
        const result = await service.syncAmsProductSuggestedRates();
        console.log(`suggested-rates: rows=${result.rows} requested=${result.requested}`);
      }
    } catch (error) {
      failures += 1;
      console.log(`shop ${shopId}: ERROR ${String((error && error.message) || error).slice(0, 240)}`);
    }
  }
  console.log(`\naffiliate extra backfill finished; failures=${failures}`);
  await pool.end();
  if (failures) process.exitCode = 1;
}

main().catch(error => { console.error(String((error && error.stack) || error)); process.exit(1); });
