'use strict';

const { fetchCampaignIds, fetchCampaignSettings } = require('./sync-campaigns');
const {
  fetchProductCampaignDailyPerformance,
  fetchProductCampaignHourlyPerformance,
  campaignFamilyForAdType,
} = require('./sync-product-ads');
const { fetchGmsDeletedItems } = require('./sync-gms');
const { fetchItemList, fetchItemBaseInfo, fetchModelList, fetchItemPromotions, summarizeStock, priceFields } = require('./sync-product');
const { fetchRecommendedRoi } = require('./sync-roi');
const { fetchAllVoucherDetails } = require('./sync-voucher');
const { fetchAllDiscountDetails } = require('./sync-discount');
const { fetchOrderList, fetchOrderDetails, normalizeOrder } = require('./sync-orders');
const { fetchAllReturnDetails } = require('./sync-returns');
const { fetchShopBiDay } = require('./sync-shop-bi');
const { fetchShopHealth } = require('./sync-account-health');
const { fetchShopTraffic, fetchProductTraffic } = require('./sync-business-insights');
const { fetchVideoOverview, fetchVideoList } = require('./sync-video');
const { fetchLiveSessions } = require('./sync-livestream');
const {
  fetchAmsDay, fetchAmsConversionRange,
  fetchAmsUpdateTime, fetchAmsCampaignKeyMetrics, fetchAmsOpenCampaignPerformance,
  fetchAmsTargetedCampaignPerformance, fetchAmsOpenCampaignAddedProducts,
  fetchAmsValidationList, validationReportMonthWindow, fetchAmsValidationReportRange,
  flattenAmsValidationOrders, fetchAmsProductPerformanceDay,
  fetchAmsProductPerformancePeriod,
  fetchAmsTargetedCampaignList, fetchAmsTargetedCampaignSettings,
  fetchAmsOpenCampaignNotAddedProducts, fetchAmsTargetedCampaignAddableProducts,
  fetchAmsAutoAddNewProductToggleStatus, fetchAmsShopSuggestedRate,
  fetchAmsRecommendedAffiliates, fetchAmsManagedAffiliateList, fetchAmsQueryAffiliates,
  AMS_OPTIMIZATION_FILTERS, fetchAmsOptimizationSuggestions, fetchAmsProductsSuggestedRate,
} = require('./sync-ams');
const { localDateRangeEpoch } = require('./backfill-utils');
const { backfillAffiliateContentCovers } = require('./affiliate-content-cover');
const { backfillAffiliateItemMedia } = require('./affiliate-item-media');
const { fetchHealthEvents, recordViolationSnapshots, DETAIL_METRIC_IDS } = require('./sync-account-health-events');
const { fetchShopLivestreamDay } = require('./sync-shop-livestream');
const { fetchShopInfo } = require('./sync-shop');
const { recordPages, recordSnapshot } = require('./raw-snapshot');
const { ENDPOINTS } = require('./catalog');

/**
 * 往前推几天。
 *
 * ★ 平台的 AMS 数据比今天晚两天才落库 ——
 *   所以那天取不到时要往前找，而不是当成失败。
 */
function addDaysIso(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + Number(days));
  return date.toISOString().slice(0, 10);
}

function requireRole(roleClients, role) {
  const entry = roleClients && roleClients[role];
  if (!entry || !entry.client) throw new Error(`Missing configured Shopee role client: ${role}`);
  return entry;
}

async function resolveRole(roleClients, role, shopId) {
  const entry = requireRole(roleClients, role);
  const accessToken = typeof entry.getAccessToken === 'function'
    ? await entry.getAccessToken(shopId)
    : entry.accessToken;
  if (!accessToken) throw new Error(`Missing access token for Shopee role: ${role}`);
  return { client: entry.client, accessToken };
}

class ShopeeSyncService {
  constructor({
    shopId,
    roleClients,
    rawRepository,
    campaignRepository,
    productRepository,
    promotionRepository,
    orderRepository,
    returnRepository,
    shopBiRepository,
    shopLivestreamRepository,
    shopHealthRepository,
    videoRepository,
    livestreamRepository,
    affiliateRepository,
    affiliateConversionRepository,
    affiliateCampaignRepository,
    shopRepository,
  }) {
    this.shopId = shopId;
    this.roleClients = roleClients;
    this.rawRepository = rawRepository;
    this.campaignRepository = campaignRepository;
    this.productRepository = productRepository;
    this.promotionRepository = promotionRepository;
    this.orderRepository = orderRepository;
    this.returnRepository = returnRepository;
    this.shopBiRepository = shopBiRepository;
    this.shopLivestreamRepository = shopLivestreamRepository;
    this.shopHealthRepository = shopHealthRepository;
    this.videoRepository = videoRepository;
    this.livestreamRepository = livestreamRepository;
    this.affiliateRepository = affiliateRepository;
    this.affiliateConversionRepository = affiliateConversionRepository;
    this.affiliateCampaignRepository = affiliateCampaignRepository;
    this.shopRepository = shopRepository;
  }

  async syncShopInfo() {
    const { client, accessToken } = await resolveRole(this.roleClients, 'ADS', this.shopId);
    const result = await fetchShopInfo({
      client,
      shopId: this.shopId,
      accessToken,
    });
    await recordSnapshot({
      repository: this.rawRepository,
      appRole: 'ADS',
      endpointKey: 'shopInfo',
      shopId: this.shopId,
      requestJson: {},
      responseJson: result.payload,
    });
    if (this.shopRepository) {
      await this.shopRepository.upsert({
        requestedShopId: this.shopId,
        shop: result.shop,
      });
    }
    return {
      shopId: result.shop.shopId || this.shopId,
      shopName: result.shop.shopName,
      region: result.shop.region,
      status: result.shop.status,
    };
  }

  async syncCampaignSettings({ eventDate = new Date().toISOString().slice(0, 10), adType = 'all', campaignIds: requestedCampaignIds = null } = {}) {
    const { client, accessToken } = await resolveRole(this.roleClients, 'ADS', this.shopId);
    const suppliedIds = Array.isArray(requestedCampaignIds)
      ? Array.from(new Set(requestedCampaignIds.map(Number).filter(Number.isSafeInteger)))
      : null;
    let campaignIds = suppliedIds;
    if (!campaignIds) {
      const list = await fetchCampaignIds({
        client, shopId: this.shopId, accessToken, adType,
      });
      await recordPages({
        repository: this.rawRepository,
        appRole: 'ADS',
        endpointKey: 'adsCampaignIds',
        shopId: this.shopId,
        pages: list.rawPages,
      });
      campaignIds = list.rows.map(row => row.campaignId);
    }
    const settings = await fetchCampaignSettings({
      client, shopId: this.shopId, accessToken, campaignIds,
    });
    await recordPages({
      repository: this.rawRepository,
      appRole: 'ADS',
      endpointKey: 'adsCampaignSettings',
      shopId: this.shopId,
      pages: settings.rawPages,
    });

    if (this.campaignRepository) {
      await this.campaignRepository.saveCampaignSettingsSnapshot({
        shopId: this.shopId,
        eventDate,
        settings: settings.rows,
      });
    }
    return { campaignCount: campaignIds.length, settingsCount: settings.rows.length };
  }

  async syncProductAdsDaily({
    startDate,
    endDate,
    adTypes = ['manual', 'auto'],
    includeSettings = true,
  } = {}) {
    if (!startDate || !endDate) throw new Error('startDate and endDate are required');
    const requestedTypes = Array.from(new Set((adTypes || []).map(value => String(value || '').toLowerCase())));
    if (!requestedTypes.length || requestedTypes.some(value => !['manual', 'auto'].includes(value))) {
      throw new Error('adTypes must contain manual and/or auto');
    }

    const { client, accessToken } = await resolveRole(this.roleClients, 'ADS', this.shopId);
    const summary = { campaignCount: 0, dailyRowCount: 0, byType: {} };

    for (const adType of requestedTypes) {
      const list = await fetchCampaignIds({ client, shopId: this.shopId, accessToken, adType });
      await recordPages({
        repository: this.rawRepository,
        appRole: 'ADS',
        endpointKey: `adsCampaignIds:${adType}`,
        shopId: this.shopId,
        pages: list.rawPages,
      });

      const campaignIds = list.rows
        .filter(row => String(row.adType || '').toLowerCase() === adType)
        .map(row => Number(row.campaignId))
        .filter(Number.isSafeInteger);

      if (this.rawRepository && typeof this.rawRepository.upsertCampaign === 'function') {
        for (const campaignId of campaignIds) {
          await this.rawRepository.upsertCampaign({
            shopId: this.shopId,
            campaignId,
            adType,
            campaignTypeRaw: 'PRODUCT_AD',
            campaignTypeNormalized: campaignFamilyForAdType(adType),
          });
        }
      }

      let settings = { rows: [], rawPages: [] };
      if (includeSettings) {
        settings = await fetchCampaignSettings({
          client, shopId: this.shopId, accessToken, campaignIds,
        });
        await recordPages({
          repository: this.rawRepository,
          appRole: 'ADS',
          endpointKey: `adsCampaignSettings:${adType}`,
          shopId: this.shopId,
          pages: settings.rawPages,
        });
        if (this.campaignRepository) {
          await this.campaignRepository.saveCampaignSettingsSnapshot({
            shopId: this.shopId,
            eventDate: endDate,
            settings: settings.rows,
          });
        }
      }

      const daily = await fetchProductCampaignDailyPerformance({
        client,
        shopId: this.shopId,
        accessToken,
        campaignIds,
        startDate,
        endDate,
      });
      await recordPages({
        repository: this.rawRepository,
        appRole: 'ADS',
        endpointKey: `adsDailyPerformance:${adType}`,
        shopId: this.shopId,
        pages: daily.rawPages,
      });

      for (const row of daily.rows) {
        if (!this.rawRepository) continue;
        await this.rawRepository.upsertCampaign({
          shopId: this.shopId,
          campaignId: row.campaignId,
          adType: row.adType,
          campaignTypeRaw: 'PRODUCT_AD',
          campaignTypeNormalized: campaignFamilyForAdType(row.adType),
        });
        await this.rawRepository.upsertCampaignDaily({
          shopId: this.shopId,
          campaignId: row.campaignId,
          eventDate: row.eventDate,
          performance: row.performance,
          rawJson: row.raw,
        });
      }

      summary.campaignCount += campaignIds.length;
      summary.dailyRowCount += daily.rows.length;
      summary.byType[adType] = {
        campaignCount: campaignIds.length,
        settingCount: settings.rows.length,
        dailyRowCount: daily.rows.length,
      };
    }
    return summary;
  }

  /**
   * 小时级广告表现（get_product_campaign_hourly_performance）。
   *
   * ★ 这个端点按单天取（performance_date），不是区间 ——
   *   所以按日期逐天调用。它是 Product Ads 唯一能拿到的分时数据。
   */
  async syncProductAdsHourly({
    dates = [],
    startDate = null,
    endDate = null,
    adTypes = ['manual', 'auto'],
  } = {}) {
    const requestedTypes = Array.from(new Set((adTypes || []).map(value => String(value || '').toLowerCase())));
    if (!requestedTypes.length || requestedTypes.some(value => !['manual', 'auto'].includes(value))) {
      throw new Error('adTypes must contain manual and/or auto');
    }
    const dateList = Array.from(new Set(Array.isArray(dates) ? dates.filter(Boolean) : []));
    if (!dateList.length && startDate && endDate) {
      for (let date = String(startDate); date <= String(endDate); date = addDaysIso(date, 1)) dateList.push(date);
    }
    if (!dateList.length) throw new Error('dates or startDate/endDate are required');

    const { client, accessToken } = await resolveRole(this.roleClients, 'ADS', this.shopId);
    const summary = { dates: dateList, campaignCount: 0, hourlyRowCount: 0, byType: {} };

    for (const adType of requestedTypes) {
      const list = await fetchCampaignIds({ client, shopId: this.shopId, accessToken, adType });
      await recordPages({
        repository: this.rawRepository,
        appRole: 'ADS',
        endpointKey: `adsCampaignIds:${adType}`,
        shopId: this.shopId,
        pages: list.rawPages,
      });
      const campaignIds = list.rows
        .filter(row => String(row.adType || '').toLowerCase() === adType)
        .map(row => Number(row.campaignId))
        .filter(Number.isSafeInteger);

      if (!campaignIds.length) {
        summary.byType[adType] = { campaignCount: 0, hourlyRowCount: 0 };
        continue;
      }

      const hourly = await fetchProductCampaignHourlyPerformance({
        client,
        shopId: this.shopId,
        accessToken,
        campaignIds,
        dates: dateList,
      });
      await recordPages({
        repository: this.rawRepository,
        appRole: 'ADS',
        endpointKey: `adsHourlyPerformance:${adType}`,
        shopId: this.shopId,
        pages: hourly.rawPages,
      });

      for (const row of hourly.rows) {
        if (!this.rawRepository) continue;
        await this.rawRepository.upsertCampaignHourly({
          shopId: this.shopId,
          campaignId: row.campaignId,
          eventDate: row.eventDate,
          hour: row.hour,
          performance: row.performance,
          rawJson: row.raw,
        });
      }

      summary.campaignCount += campaignIds.length;
      summary.hourlyRowCount += hourly.rows.length;
      summary.byType[adType] = { campaignCount: campaignIds.length, hourlyRowCount: hourly.rows.length };
    }
    return summary;
  }

  /**
   * GMS 已删除/被移除商品清单（list_gms_user_deleted_item）。
   * 该端点返回的是店铺级清单（包含 campaign_id），不是 API 表现数据。
   */
  async syncGmsDeletedItems() {
    const { client, accessToken } = await resolveRole(this.roleClients, 'ADS', this.shopId);
    const result = await fetchGmsDeletedItems({
      client,
      shopId: this.shopId,
      accessToken,
    });
    await recordSnapshot({
      repository: this.rawRepository,
      appRole: 'ADS',
      endpointKey: 'adsDeletedGmsItems',
      shopId: this.shopId,
      requestJson: {},
      responseJson: result.payload,
    });
    if (this.rawRepository && typeof this.rawRepository.replaceGmsDeletedItems === 'function') {
      await this.rawRepository.replaceGmsDeletedItems({
        shopId: this.shopId,
        campaignId: result.campaignId,
        itemIds: result.itemIds,
        rawJson: result.payload,
      });
    }
    return { campaignId: result.campaignId, itemCount: result.itemIds.length };
  }

  async syncProducts({
    itemStatus = ['NORMAL'],
    updateTimeFrom,
    updateTimeTo,
    includeModels = true,
  } = {}) {
    const { client, accessToken } = await resolveRole(this.roleClients, 'ADS', this.shopId);
    const list = await fetchItemList({
      client, shopId: this.shopId, accessToken,
      itemStatus, updateTimeFrom, updateTimeTo,
    });
    await recordPages({
      repository: this.rawRepository,
      appRole: 'ADS',
      endpointKey: 'products',
      shopId: this.shopId,
      pages: list.rawPages,
    });

    const itemIds = list.rows.map(item => item.itemId).filter(Boolean);
    const baseInfo = await fetchItemBaseInfo({
      client, shopId: this.shopId, accessToken, itemIds,
    });
    await recordPages({
      repository: this.rawRepository,
      appRole: 'ADS',
      endpointKey: 'productBaseInfo',
      shopId: this.shopId,
      pages: baseInfo.rawPages,
    });

    const baseById = new Map(baseInfo.rows.map(item => [String(item.itemId), item]));
    // 商品级促销活动（get_item_promotion）：目录里列了但此前从没调用过。
    // ★ 拿不到（无权限/限流/超时）不拖垮整轮商品同步：跳过促销，商品本体照常入库；
    //   拉取失败的商品不出现在 promotionsByItem 里，因此不会清掉已有促销记录。
    let promotionsByItem = new Map();
    try {
      const promotions = await fetchItemPromotions({
        client, shopId: this.shopId, accessToken, itemIds,
      });
      for (const page of promotions.rawPages) {
        await recordSnapshot({
          repository: this.rawRepository,
          appRole: 'ADS',
          endpointKey: 'productPromotions',
          shopId: this.shopId,
          requestJson: page.query,
          responseJson: page.payload,
        });
      }
      promotionsByItem = new Map(promotions.rows.map(row => [String(row.itemId), row.promotions]));
    } catch (error) {
      console.warn(`[sync-products] promotions skipped for shop ${this.shopId}: ${error && error.message}`);
    }
    for (const item of list.rows) {
      const base = baseById.get(String(item.itemId));
      const merged = {
        ...item,
        ...(base || {}),
        itemStatus: item.itemStatus,
        updateTime: (base && base.updateTime) || item.updateTime,
        raw: { item_list: item.raw, base_info: base && base.raw },
      };
      if (this.productRepository) await this.productRepository.upsertItem({ shopId: this.shopId, item: merged });
      if (this.productRepository && typeof this.productRepository.replacePromotions === 'function'
        && promotionsByItem.has(String(item.itemId))) {
        await this.productRepository.replacePromotions({
          shopId: this.shopId,
          itemId: item.itemId,
          promotions: promotionsByItem.get(String(item.itemId)) || [],
        });
      }
      if (!includeModels || !item.itemId) continue;
      const models = await fetchModelList({
        client, shopId: this.shopId, accessToken, itemId: item.itemId,
      });
      await recordSnapshot({
        repository: this.rawRepository,
        appRole: 'ADS',
        endpointKey: 'productModels',
        shopId: this.shopId,
        requestJson: models.query,
        responseJson: models.payload,
      });
      // ★ 单规格商品（has_model=false）get_model_list 返回空数组 ——
      //   不是「没数据」，价格和库存在 get_item_base_info 的 item 级字段里。
      //   合成一条 model_id=0 的规格行，页面按规格聚合时才有价可读、有库存可算；
      //   否则这类商品的 SKU 数、价格、库存全是「—」。
      let modelRows = models.rows;
      if (!modelRows.length && base && base.hasModel === false) {
        const basePrice = priceFields(base.raw && base.raw.price_info);
        modelRows = [{
          modelId: 0,
          modelName: null,
          modelSku: base.itemSku || null,
          currentPrice: base.currentPrice ?? basePrice.currentPrice ?? null,
          originalPrice: base.originalPrice ?? basePrice.originalPrice ?? null,
          stock: base.stock ?? summarizeStock(base.raw && base.raw.stock_info_v2) ?? null,
          raw: { synthetic: true, source: 'item_base_info', has_model: false },
        }];
      }
      if (this.productRepository) {
        await this.productRepository.replaceModels({
          shopId: this.shopId,
          itemId: item.itemId,
          models: modelRows,
        });
      }
    }
    return { itemCount: list.rows.length, baseInfoCount: baseInfo.rows.length };
  }

  async syncRecommendedRoi({ itemIds, observedAt = new Date() }) {
    const { client, accessToken } = await resolveRole(this.roleClients, 'ADS', this.shopId);
    let count = 0;
    for (const itemId of itemIds || []) {
      const result = await fetchRecommendedRoi({
        client, shopId: this.shopId, accessToken, itemId,
      });
      await recordSnapshot({
        repository: this.rawRepository,
        appRole: 'ADS',
        endpointKey: 'adsRecommendedRoi',
        shopId: this.shopId,
        requestJson: result.query,
        responseJson: result.payload,
      });
      if (this.productRepository) {
        await this.productRepository.insertRecommendedRoi({
          shopId: this.shopId,
          itemId,
          observedAt,
          recommendation: result.recommendation,
        });
      }
      count += 1;
    }
    return { itemCount: count };
  }

  async syncPromotions({ discountStatus = 'all' } = {}) {
    const { client, accessToken } = await resolveRole(this.roleClients, 'ERP', this.shopId);

    const vouchers = await fetchAllVoucherDetails({
      client, shopId: this.shopId, accessToken,
    });
    await recordPages({
      repository: this.rawRepository,
      appRole: 'ERP',
      endpointKey: 'vouchers',
      shopId: this.shopId,
      pages: vouchers.list.rawPages,
    });
    for (const detail of vouchers.details) {
      await recordSnapshot({
        repository: this.rawRepository,
        appRole: 'ERP',
        endpointKey: 'voucherDetail',
        shopId: this.shopId,
        requestJson: detail.query,
        responseJson: detail.payload,
      });
      if (this.promotionRepository) {
        await this.promotionRepository.upsertVoucher({ shopId: this.shopId, voucher: detail.voucher });
      }
    }

    const discounts = await fetchAllDiscountDetails({
      client, shopId: this.shopId, accessToken, discountStatus,
    });
    await recordPages({
      repository: this.rawRepository,
      appRole: 'ERP',
      endpointKey: 'discounts',
      shopId: this.shopId,
      pages: discounts.list.rawPages,
    });
    for (const detail of discounts.details) {
      await recordPages({
        repository: this.rawRepository,
        appRole: 'ERP',
        endpointKey: 'discountDetail',
        shopId: this.shopId,
        pages: detail.rawPages,
      });
      if (this.promotionRepository) {
        await this.promotionRepository.upsertDiscount({ shopId: this.shopId, discount: detail.discount });
      }
    }

    return {
      voucherCount: vouchers.details.length,
      discountCount: discounts.details.length,
    };
  }

  async syncOrders({ timeFrom, timeTo, timeRangeField = 'update_time', orderStatus }) {
    const { client, accessToken } = await resolveRole(this.roleClients, 'ADS', this.shopId);
    const list = await fetchOrderList({
      client, shopId: this.shopId, accessToken,
      timeFrom, timeTo, timeRangeField, orderStatus,
    });
    await recordPages({
      repository: this.rawRepository,
      appRole: 'ADS',
      endpointKey: 'orders',
      shopId: this.shopId,
      pages: list.rawPages,
    });

    // ★ list 已经带了明细，就别再逐个订单问一遍 ——
    //   那是九千多次调用换同一份数据，
    //   而且平台要限流，慢了反而更容易断。
    // ★ 只有 list 没给明细的那些，才真的去问。
    const withoutDetail = list.rows.filter(row => (
      !Array.isArray(row.item_info) && !Array.isArray(row.item_list)
    ));
    const details = withoutDetail.length
      ? await fetchOrderDetails({
        client,
        shopId: this.shopId,
        accessToken,
        orderSns: withoutDetail.map(row => row.order_sn),
      })
      : { orders: list.rows.map(normalizeOrder), rawPages: [] };
    await recordPages({
      repository: this.rawRepository,
      appRole: 'ADS',
      endpointKey: 'orderDetail',
      shopId: this.shopId,
      pages: details.rawPages,
    });
    if (this.orderRepository) {
      for (const order of details.orders) {
        await this.orderRepository.upsertOrder({ shopId: this.shopId, order });
      }
    }
    return { orderCount: details.orders.length };
  }

  /**
   * The traffic the shop brought in on its own, day by day.
   *
   * This is the natural side of the shop's figures: the visitors who came,
   * what they looked at, what they clicked, what they bought. It comes
   * from the business insights endpoints, which belong to the permission
   * pool of an ERP System application — the advertising application
   * cannot see it, and its figures are a different thing altogether.
   *
   * Each day is kept as it was reported, so that a series of days becomes
   * a trend rather than a single number.
   */
  /**
   * The traffic a shop brought in on its own.
   *
   * ★ Business Insights 归后台的 Marketing 类应用 ——
   *   官方 App Category 能力表写得很清楚：
   *   ERP System「不能获取」BI 流量，Marketing 才拿得到。
   *   拿 ERP 的令牌去调它，平台只会答 error_not_found。
   *
   * ★ ★ 而后台的 Marketing 应用，在系统里叫 STORE_OPS_BRAIN ——
   *   系统的角色名是按「我们想用它做什么」起的，
   *   后台的应用名是按「Shopee 把它归在哪一类」起的，两边对不上。
   *   后台 App List 上：
   *     Marketing        Live 2041936  ← 能拿店铺流量
   *     Affiliate Marketing  Live 2045585  ← 联盟类，拿不到
   *   而系统的 MARKETING 用的正是 2045585 ——
   *   **拿错了应用**，于是怎么授权都调不通。
   *   用户说「运营大脑就是 marketing」，指的正是这个。
   */
  async syncShopTraffic({ startDate, endDate }) {
    // ★ 平台上没有面向单店的流量端点（catalog.js 里记着实测结果）——
    //   后台那个 Marketing 类应用调不通（error_api_permission / error_not_found）。
    //   ★ 店铺的访客/浏览/点击/转化率走**品牌主体**那条路
    //   （syncShopBiDay → v2.principal.get_shop_sales_performance_detail）。
    //   ★ 所以这里不再去调一个必然失败的路径，
    //   而是把「取不到」连同原因报回去。
    const trafficEndpoint = ENDPOINTS.marketingOverview || {};
    if (trafficEndpoint.unavailable) {
      return {
        dayCount: 0,
        unavailable: trafficEndpoint.unavailable,
        unavailableReason: trafficEndpoint.unavailableReason || trafficEndpoint.unavailable,
        note: trafficEndpoint.note
          || '店铺访客数据由品牌主体（Brand Portal）的销售表现明细接口提供',
      };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'STORE_OPS_BRAIN', this.shopId);
    const result = await fetchShopTraffic({
      client,
      shopId: this.shopId,
      accessToken,
      startDate,
      endDate,
    });
    await recordSnapshot({
      repository: this.rawRepository,
      appRole: 'STORE_OPS_BRAIN',
      endpointKey: 'shopTraffic',
      shopId: this.shopId,
      eventDateFrom: startDate,
      eventDateTo: endDate,
      requestJson: { start_date: startDate, end_date: endDate },
      responseJson: result.payload,
    });
    if (this.shopBiRepository) {
      for (const row of result.rows) {
        await this.shopBiRepository.upsertDaily({ eventDate: row.eventDate, detail: row.detail });
      }
    }
    return { dayCount: result.rows.length };
  }

  /**
   * The videos of the shop, and what came of them.
   *
   * The videos belong to the person behind the shop rather than to the
   * shop itself, so the request is made in that person's name: the token
   * is theirs and the request is signed with their number.
   */
  async syncVideos({ userId, startDate, endDate, pageNo = 1, pageSize = 20 }) {
    const person = Number(userId);
    if (!Number.isSafeInteger(person) || person <= 0) {
      throw new Error('A user number is required to read the videos');
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'VIDEO', person);
    // ★ 概览接口一次只给一天（period_type=Day），漏抓一天就永久缺一天。
    //   所以从库里已有的最新一天续上（最多回补 7 天），再叠加调用方给的
    //   startDate（通常是昨天），令牌过期或调度暂停恢复后能自己把洞补上。
    let effectiveStart = startDate;
    if (this.videoRepository && typeof this.videoRepository.latestEventDate === 'function') {
      const latest = await this.videoRepository.latestEventDate({ shopId: this.shopId });
      if (latest) {
        const floor = addDaysIso(endDate, -8);
        const next = addDaysIso(latest, 1);
        const resume = next > floor ? next : floor;
        if (resume < effectiveStart) effectiveStart = resume;
      }
    }
    // ★ end_date 必须**早于当天** —— 平台的数据至少晚一天。
    //   所以这里一天一天地问：endDate 不含（它就是「今天」那一头）。
    const days = [];
    for (let day = effectiveStart; day < endDate && days.length < 93; day = addDaysIso(day, 1)) {
      days.push(day);
    }
    let dayCount = 0;
    for (const day of days) {
      const overview = await fetchVideoOverview({ client, userId: person, accessToken, startDate: day, endDate: day });
      await recordSnapshot({
        repository: this.rawRepository,
        appRole: 'VIDEO',
        endpointKey: 'videoOverviewPerformance',
        shopId: this.shopId,
        eventDateFrom: day,
        eventDateTo: day,
        requestJson: { period_type: 'Day', end_date: day },
        responseJson: overview.payload,
      });
      if (!this.videoRepository) continue;
      for (const row of overview.rows) {
        await this.videoRepository.upsertDaily({
          shopId: this.shopId,
          eventDate: row.eventDate,
          detail: { ...row.detail, raw: overview.raw },
        });
        dayCount += 1;
      }
    }
    // The videos themselves, so that a reader can see which one is worth
    // making more of.
    const list = await fetchVideoList({
      client, userId: person, accessToken, startDate, endDate: days.length ? days[days.length - 1] : endDate, pageNo, pageSize,
    });
    await recordSnapshot({
      repository: this.rawRepository,
      appRole: 'VIDEO',
      endpointKey: 'videoPerformanceList',
      shopId: this.shopId,
      eventDateFrom: effectiveStart,
      eventDateTo: endDate,
      requestJson: {
        period_type: 'Last30d',
        end_date: days.length ? days[days.length - 1] : endDate,
        page_no: pageNo,
        page_size: Math.min(Number(pageSize) || 20, 20),
        order_by: 'Views',
        sort: 'desc',
      },
      responseJson: list.payload,
    });
    if (this.videoRepository) {
      for (const item of list.items) {
        await this.videoRepository.upsertItem({
          shopId: this.shopId,
          videoId: item.videoId,
          eventDate: item.eventDate,
          title: item.title,
          status: item.status,
          publishedAt: item.publishedAt,
          detail: {
            ...item.detail,
            coverImageUrl: item.coverImageUrl,
            videoUrl: item.videoUrl,
            durationSeconds: item.durationSeconds,
            completionRate: item.completionRate,
            postType: item.postType,
            raw: list.raw,
          },
        });
      }
    }
    return { dayCount, videoCount: list.items.length };
  }

  /**
   * The livestreams of the shop, one session at a time.
   *
   * A livestream belongs to the person behind the shop, so the request
   * is made in that person's name. The day's total is worked out from
   * the sessions that make it up, so that the shop's live hours add up
   * without being counted twice.
   */
  async syncLivestreams({ userId, startDate, endDate, pageNo = 1, pageSize = 50 }) {
    const person = Number(userId);
    if (!Number.isSafeInteger(person) || person <= 0) {
      throw new Error('A user number is required to read the livestreams');
    }
    // ★ 平台上没有「列出直播会话」的端点（catalog.js 里记着实测结果）——
    //   直播应用只能按 session_id 查单场，
    //   拿不到「这家店播过哪几场」这个列表。
    // ★ 所以这里不再去调一个必然 404 的路径，
    //   而是把「取不到」这件事本身报回去：
    //   店铺的直播总览要走 Brand Portal 的
    //   /api/v2/principal/get_shop_livestream_performance。
    if ((ENDPOINTS.liveSessionList || {}).unavailable) {
      return {
        sessionCount: 0,
        unavailable: ENDPOINTS.liveSessionList.unavailable,
        unavailableReason: ENDPOINTS.liveSessionList.unavailableReason || ENDPOINTS.liveSessionList.unavailable,
        note: ENDPOINTS.liveSessionList.note || null,
      };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'ONLINE', person);
    const result = await fetchLiveSessions({
      client, userId: person, accessToken, startDate, endDate, pageNo, pageSize,
    });
    await recordSnapshot({
      repository: this.rawRepository,
      appRole: 'ONLINE',
      endpointKey: 'liveSessionList',
      shopId: this.shopId,
      eventDateFrom: startDate,
      eventDateTo: endDate,
      requestJson: { start_date: startDate, end_date: endDate, page_no: pageNo, page_size: pageSize },
      responseJson: result.payload,
    });
    if (!this.livestreamRepository) return { sessionCount: result.sessions.length };

    // The day's total is written from the sessions, so that a day with
    // two sessions is counted as two and not as one row per session.
    const byDay = new Map();
    for (const session of result.sessions) {
      await this.livestreamRepository.upsertSession({
        shopId: this.shopId,
        sessionId: session.sessionId,
        eventDate: session.eventDate,
        title: session.title,
        startedAt: session.startedAt,
        endedAt: session.endedAt,
        detail: { ...session.detail, raw: result.raw },
      });
      const day = byDay.get(session.eventDate) || {
        sessions: 0, seconds: 0, views: 0, viewers: 0, orders: 0, sales: 0,
      };
      day.sessions += 1;
      day.seconds += Number(session.detail.watchDurationSeconds || 0);
      day.views += Number(session.detail.views || 0);
      day.viewers += Number(session.detail.viewers || 0);
      day.orders += Number(session.detail.orders || 0);
      day.sales += Number(session.detail.sales || 0);
      byDay.set(session.eventDate, day);
    }
    for (const [eventDate, day] of byDay) {
      await this.livestreamRepository.upsertDaily({
        shopId: this.shopId,
        eventDate,
        detail: {
          liveSessions: day.sessions,
          liveHours: Math.round((day.seconds / 3600) * 1e4) / 1e4,
          liveViews: day.views,
          liveViewers: day.viewers,
          confirmedOrders: day.orders,
          confirmedSales: Math.round(day.sales * 1e6) / 1e6,
          raw: result.raw,
        },
      });
    }
    return { sessionCount: result.sessions.length, dayCount: byDay.size };
  }

  async syncShopBiDay({ date, timezone, principalId, currency = 'LOCAL' }) {
    const entry = requireRole(this.roleClients, 'BRAND_PORTAL');
    const normalizedPrincipalId = Number(principalId);
    if (!Number.isSafeInteger(normalizedPrincipalId) || normalizedPrincipalId <= 0) throw new Error('Brand Portal principalId is required');
    const accessToken = typeof entry.getAccessToken === 'function'
      ? await entry.getAccessToken(normalizedPrincipalId)
      : entry.accessToken;
    if (!accessToken) throw new Error('Missing access token for Shopee role: BRAND_PORTAL');
    const result = await fetchShopBiDay({
      client: entry.client,
      shopId: this.shopId,
      principalId: normalizedPrincipalId,
      accessToken,
      date,
      timezone,
      currency,
    });
    await recordSnapshot({
      repository: this.rawRepository,
      appRole: 'BRAND_PORTAL',
      endpointKey: 'shopSalesPerformance',
      shopId: this.shopId,
      eventDateFrom: date,
      eventDateTo: date,
      requestJson: result.body,
      responseJson: result.payload,
    });
    if (this.shopBiRepository) {
      for (const detail of result.details) {
        await this.shopBiRepository.upsertDaily({ eventDate: date, detail });
      }
    }
    return { detailCount: result.details.length };
  }

  async syncShopLivestreamDay({ date, timezone, principalId, currency = 'LOCAL' }) {
    const entry = requireRole(this.roleClients, 'BRAND_PORTAL');
    const normalizedPrincipalId = Number(principalId);
    if (!Number.isSafeInteger(normalizedPrincipalId) || normalizedPrincipalId <= 0) {
      throw new Error('Brand Portal principalId is required');
    }
    const accessToken = typeof entry.getAccessToken === 'function'
      ? await entry.getAccessToken(normalizedPrincipalId)
      : entry.accessToken;
    if (!accessToken) throw new Error('Missing access token for Shopee role: BRAND_PORTAL');
    const result = await fetchShopLivestreamDay({
      client: entry.client,
      shopId: this.shopId,
      principalId: normalizedPrincipalId,
      accessToken,
      date,
      timezone,
      currency,
    });
    await recordSnapshot({
      repository: this.rawRepository,
      appRole: 'BRAND_PORTAL',
      endpointKey: 'shopLivestreamPerformance',
      shopId: this.shopId,
      eventDateFrom: date,
      eventDateTo: date,
      requestJson: result.body,
      responseJson: result.payload,
    });
    if (this.shopLivestreamRepository) {
      for (const detail of result.details) {
        await this.shopLivestreamRepository.upsertDaily({ eventDate: date, detail });
      }
    }
    return { detailCount: result.details.length };
  }

  /**
   * 联盟营销的一天。
   *
   * ★ 这一组以前只有卖家中心导出的数据 ——
   *   现在 AMS 应用授权后由接口同步，导入的那份还在，
   *   两者写进同一张表，来源在 raw_json 里分得清。
   *
   * ★ AMS 模块只有 Affiliate Marketing 类的应用能调 ——
   *   用错应用类别，平台答的是「这个应用类别没有这个接口的权限」。
   *
   * ★ 平台的数据比今天晚两天才落库 ——
   *   所以往前试几天，直到有一天平台有为止。
   *   「还没有这一天」不是错，是还没算完，不该让同步挂掉。
   */
  /**
   * 联盟营销的一天。
   *
   * ★ AMS 的数**比日历晚两天左右**才落库（实测 12-07 上午问 12-06，
   *   平台答「start_date cannot be later than latest data date」）。
   *   所以「昨天」常常还没有数 —— 那不是漏抓，是平台还没算。
   *
   * ★ ★ 窗口里的每一天都要**各自**试一次，不能「找到第一个有数的天就收工」：
   *   平台晚出数的那一天（比方说 12-06）恰好被更早的、已经有的那天挡住时
   *   （12-07 先出数），那一格就永远不会被再试一次 —— 那一格就永久空着。
   *   实测 12-05 那行就是 12-07 凌晨才写进去的（synced_at），
   *   而它前面的 12-06 至今仍是空的，正是这个道理。
   *   现在改成逐日补：窗口内哪天没有就抓哪天，平台还没出的就跳过，
   *   不影响同一天里其它日子的补齐。
   */
  async syncAffiliateDay({ eventDate, lookbackDays = 3 }) {
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const written = [];
    const detailed = [];
    const notReady = [];
    const existing = [];
    const errors = [];
    let lastNotReady = eventDate;
    for (let offset = 0; offset < Math.max(1, lookbackDays); offset += 1) {
      const day = offset === 0 ? eventDate : addDaysIso(eventDate, -offset);
      // ★ 库里有的日子不重抓：AMS 的真值不会变，重抓只是覆盖同样的数。
      // ★ 但只落过「按天汇总」的老行（明细表是后加的）还缺每条内容 / 每位达人 ——
      //   这种日子再抓一次，只补明细、不重写按天的数。
      let detailsOnly = false;
      if (this.affiliateRepository && typeof this.affiliateRepository.hasDaily === 'function') {
        const has = await this.affiliateRepository.hasDaily({ shopId: this.shopId, eventDate: day });
        if (has) {
          const synced = typeof this.affiliateRepository.detailsSynced === 'function'
            ? await this.affiliateRepository.detailsSynced({ shopId: this.shopId, eventDate: day })
            : true;
          if (synced) {
            existing.push(day);
            continue;
          }
          detailsOnly = true;
        }
      }
      let result;
      try {
        result = await fetchAmsDay({ client, shopId: this.shopId, accessToken, date: day });
      } catch (error) {
        // ★ 这一天端点真出错了（不是「还没算」）——
        //   记下来，继续试别的日子：
        //   一天的错误不该把整段窗口都挡住。
        errors.push({ date: day, message: String((error && error.message) || error) });
        continue;
      }
      // ★ 平台还没算到这一天 —— 这不是错，是还没到。
      if (result.notReadyYet) {
        notReady.push(day);
        lastNotReady = day;
        continue;
      }
      await recordSnapshot({
        repository: this.rawRepository,
        appRole: 'MARKETING',
        endpointKey: 'amsShopPerformance',
        shopId: this.shopId,
        requestJson: { date: day },
        responseJson: result.raw.shop,
      });
      if (this.affiliateRepository) {
        if (!detailsOnly) {
          await this.affiliateRepository.upsertDaily({
            shopId: this.shopId,
            eventDate: day,
            shop: result.shop,
            content: result.content,
            affiliate: result.affiliate,
          });
        }
        // ★ 逐条明细（每条内容 / 每个达人）+ 记下这一天已经落过明细。
        if (typeof this.affiliateRepository.replaceContentRows === 'function') {
          const contentCount = await this.affiliateRepository.replaceContentRows({
            shopId: this.shopId,
            eventDate: day,
            rows: result.contentRows || [],
          });
          const partnerCount = await this.affiliateRepository.replacePartnerRows({
            shopId: this.shopId,
            eventDate: day,
            rows: result.affiliateRows || [],
          });
          await this.affiliateRepository.markDetailsSynced({
            shopId: this.shopId,
            eventDate: day,
            contentCount,
            partnerCount,
          });
        }
      }
      if (detailsOnly) detailed.push(day);
      else written.push(day);
    }
    // ★ 一天都没写成、而是因为端点真出错 —— 失败要看得见。
    if (!written.length && !detailed.length && errors.length) {
      const first = errors[0];
      throw new Error(`AMS 联盟营销取数失败：${first.message}`);
    }
    return {
      written,
      detailed,
      notReady,
      existing,
      errors,
      // ★ 平台还没数 ≠ 失败：回填的续传游标不能因为它跳过这一段，
      //   否则以后就再也不会回头取它了。
      notReadyYet: !written.length && notReady.length > 0,
      eventDate: written[0] || detailed[0] || lastNotReady,
    };
  }

  /**
   * AMS order-level conversion report. The report is independent from the
   * daily performance aggregates, so a conversion failure must not roll back
   * an otherwise successful affiliate day.
   */
  async syncAffiliateConversions({ startDate, endDate, timezone }) {
    if (!this.affiliateConversionRepository) {
      return { written: 0, skipped: 'NO_AFFILIATE_CONVERSION_REPOSITORY' };
    }
    if (!timezone) throw new Error('timezone is required for affiliate conversions');
    if (startDate > endDate) throw new Error('startDate must be <= endDate');
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const range = localDateRangeEpoch(startDate, endDate, timezone);
    const result = await fetchAmsConversionRange({
      client,
      shopId: this.shopId,
      accessToken,
      startDate: range.timeFrom,
      endDate: range.timeTo,
    });
    if (result.truncated) throw new Error('AMS conversion report exceeded the pagination safety limit');
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const rows = result.rows.map(row => {
      const rawTime = row.place_order_time;
      let orderedAt = null;
      if (typeof rawTime === 'number' && Number.isFinite(rawTime)) {
        orderedAt = new Date(rawTime * 1000);
      } else if (rawTime !== null && rawTime !== undefined && rawTime !== '') {
        const text = String(rawTime).trim().replace(' ', 'T');
        orderedAt = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`);
      }
      const eventDate = orderedAt && !Number.isNaN(orderedAt.getTime())
        ? formatter.format(orderedAt)
        : startDate;
      return { ...row, eventDate };
    }).filter(row => row.eventDate >= startDate && row.eventDate <= endDate);
    const written = await this.affiliateConversionRepository.upsertRange({
      shopId: this.shopId, rows,
    });
    return { written, fetched: result.rows.length, totalCount: result.totalCount };
  }

  /**
   * AMS 效果数据的最新更新日期（get_performance_data_update_time）。
   * 返回值写明平台的数据更新到哪一天，页面据此解释「为什么今天还没有数」。
   */
  async syncAmsUpdateTime() {
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const result = await fetchAmsUpdateTime({ client, shopId: this.shopId, accessToken });
    if (this.affiliateCampaignRepository) {
      await this.affiliateCampaignRepository.upsertUpdateTime({
        shopId: this.shopId,
        lastReportDate: result.lastReportDate,
        raw: result.raw,
      });
    }
    return result;
  }

  /**
   * 活动表现：活动关键指标 + 开放推广商品表现 + 定向推广活动表现（逐天）。
   * ★ 平台的 AMS 数据有 T+N 延迟：还没出数的日子直接跳过，不写 0。
   */
  async syncAmsCampaignPerformance({ eventDate, lookbackDays = 1 } = {}) {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', days: [], notReady: [], errors: [] };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const days = [];
    const notReady = [];
    const errors = [];
    let openRows = 0;
    let targetedRows = 0;
    for (let offset = 0; offset < Math.max(1, lookbackDays); offset += 1) {
      const day = offset === 0 ? eventDate : addDaysIso(eventDate, -offset);
      try {
        const key = await fetchAmsCampaignKeyMetrics({ client, shopId: this.shopId, accessToken, date: day });
        if (key.notReadyYet) {
          notReady.push(day);
          continue;
        }
        await this.affiliateCampaignRepository.upsertCampaignKeyMetrics({
          shopId: this.shopId,
          eventDate: day,
          open: key.value.open,
          targeted: key.value.targeted,
          raw: { fetchedDateRange: key.value.fetchedDateRange },
        });
      } catch (error) {
        errors.push({ date: day, step: 'campaign-key-metrics', message: String((error && error.message) || error) });
        continue;
      }
      try {
        const open = await fetchAmsOpenCampaignPerformance({ client, shopId: this.shopId, accessToken, date: day });
        if (!open.notReadyYet) {
          openRows += await this.affiliateCampaignRepository.replaceOpenPerformance({
            shopId: this.shopId,
            eventDate: day,
            rows: open.rows,
          });
        }
      } catch (error) {
        errors.push({ date: day, step: 'open-campaign-performance', message: String((error && error.message) || error) });
      }
      try {
        const targeted = await fetchAmsTargetedCampaignPerformance({ client, shopId: this.shopId, accessToken, date: day });
        if (!targeted.notReadyYet) {
          targetedRows += await this.affiliateCampaignRepository.replaceTargetedPerformance({
            shopId: this.shopId,
            eventDate: day,
            rows: targeted.rows,
          });
        }
      } catch (error) {
        errors.push({ date: day, step: 'targeted-campaign-performance', message: String((error && error.message) || error) });
      }
      days.push(day);
    }
    if (!days.length && errors.length) {
      throw new Error(`AMS 活动表现取数失败：${errors[0].message}`);
    }
    return { days, notReady, openRows, targetedRows, errors };
  }

  /** 已加入开放推广的商品与佣金设置（当前快照，整店替换）。 */
  async syncAmsOpenCampaignProducts() {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', items: 0 };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const result = await fetchAmsOpenCampaignAddedProducts({ client, shopId: this.shopId, accessToken });
    const items = await this.affiliateCampaignRepository.replaceOpenCampaignProducts({
      shopId: this.shopId,
      rows: result.rows,
    });
    return { items, totalCount: result.totalCount, truncated: result.truncated };
  }

  /**
   * 一张月度结算账单的订单级对账明细（get_validation_report）。
   * ★ 查询时间窗是账单月往前两个自然月（见 validationReportMonthWindow）。
   */
  async syncAmsValidationReport({ validationId, validationMonth, campaignSource = 'Seller', timezone }) {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', written: 0 };
    }
    if (!timezone) throw new Error('timezone is required for validation report');
    const window = validationReportMonthWindow(validationMonth);
    const range = localDateRangeEpoch(window.startDate, window.endDate, timezone);
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    try {
      const report = await fetchAmsValidationReportRange({
        client,
        shopId: this.shopId,
        accessToken,
        validationId,
        validationMonth,
        campaignSource,
        startTime: range.timeFrom,
        endTime: range.timeTo,
      });
      const lines = flattenAmsValidationOrders(report.orders);
      const written = await this.affiliateCampaignRepository.replaceValidationReport({
        shopId: this.shopId,
        validationId,
        validationMonth,
        lines,
      });
      await this.affiliateCampaignRepository.markValidationReport({
        shopId: this.shopId,
        validationId,
        status: 'synced',
        rowCount: written,
        error: null,
      });
      return { written, orders: report.orders.length, totalCount: report.totalCount, truncated: report.truncated };
    } catch (error) {
      await this.affiliateCampaignRepository.markValidationReport({
        shopId: this.shopId,
        validationId,
        status: 'failed',
        error: String((error && error.message) || error),
      });
      throw error;
    }
  }

  /**
   * 月度结算账单列表 + 顺带抓几张待抓的对账明细（reportLimit 控制每次抓几张）。
   */
  async syncAmsValidation({ timezone, reportLimit = 2, forceReport = false } = {}) {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', bills: 0, reports: [], errors: [] };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const list = await fetchAmsValidationList({ client, shopId: this.shopId, accessToken });
    const bills = await this.affiliateCampaignRepository.upsertValidationBills({
      shopId: this.shopId,
      bills: list.rows,
    });
    const pending = await this.affiliateCampaignRepository.listValidationBillsForReport({
      shopId: this.shopId,
      limit: reportLimit,
      force: forceReport,
    });
    const reports = [];
    const errors = [];
    for (const bill of pending) {
      try {
        const result = await this.syncAmsValidationReport({
          validationId: bill.validationId,
          validationMonth: bill.validationMonth,
          campaignSource: bill.campaignSource || 'Seller',
          timezone,
        });
        reports.push({ validationId: bill.validationId, validationMonth: bill.validationMonth, written: result.written });
      } catch (error) {
        errors.push({
          validationId: bill.validationId,
          validationMonth: bill.validationMonth,
          message: String((error && error.message) || error),
        });
      }
    }
    return { bills, reports, errors };
  }

  /**
   * 定向推广活动列表与设置（get_targeted_campaign_list / get_targeted_campaign_settings）。
   * ★ 列表按活动整体快照；设置逐个活动抓（预算 / 留言 / 商品费率 / 达人名单），
   *   已抓过的活动默认不重抓，force=true 回填时全部重抓。
   */
  async syncAmsTargetedCampaigns({ force = false, settingsLimit = 100 } = {}) {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', campaigns: 0, settingsSynced: 0, settingsFailed: 0, errors: [] };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const list = await fetchAmsTargetedCampaignList({ client, shopId: this.shopId, accessToken });
    const campaigns = await this.affiliateCampaignRepository.replaceTargetedCampaigns({
      shopId: this.shopId,
      campaigns: list.rows,
    });
    const pending = await this.affiliateCampaignRepository.listTargetedCampaignsForSettings({
      shopId: this.shopId,
      limit: settingsLimit,
      force,
    });
    let settingsSynced = 0;
    let settingsFailed = 0;
    const errors = [];
    for (const camp of pending) {
      try {
        const settings = await fetchAmsTargetedCampaignSettings({
          client, shopId: this.shopId, accessToken, campaignId: camp.campaignId,
        });
        await this.affiliateCampaignRepository.saveTargetedCampaignSettings({
          shopId: this.shopId,
          campaignId: camp.campaignId,
          settings,
          items: settings.items,
          affiliates: settings.affiliates,
        });
        settingsSynced += 1;
      } catch (error) {
        settingsFailed += 1;
        const message = String((error && error.message) || error);
        const status = /invalid campaign_id|ShopeeManaged|cannot be queried/i.test(message) ? 'unsupported' : 'failed';
        await this.affiliateCampaignRepository.markTargetedCampaignSettings({
          shopId: this.shopId, campaignId: camp.campaignId, status, error: message,
        });
        errors.push({ campaignId: camp.campaignId, message: message.slice(0, 240) });
      }
    }
    return {
      campaigns,
      totalCount: list.totalCount,
      truncated: list.truncated,
      settingsSynced,
      settingsFailed,
      errors,
    };
  }

  /** 店铺开放推广设置：自动新增开关 / 默认佣金率 / 建议佣金率 / 已管理达人数（及列表若返回）。 */
  async syncAmsShopSettings() {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY' };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const [autoAdd, suggested, managed] = await Promise.all([
      fetchAmsAutoAddNewProductToggleStatus({ client, shopId: this.shopId, accessToken }),
      fetchAmsShopSuggestedRate({ client, shopId: this.shopId, accessToken }),
      fetchAmsManagedAffiliateList({ client, shopId: this.shopId, accessToken }),
    ]);
    if (managed.rows.length || managed.totalCount === 0) {
      await this.affiliateCampaignRepository.resetAffiliateProfileFlag({ shopId: this.shopId, flag: 'is_managed' });
    }
    let managedProfiles = 0;
    if (managed.rows.length) {
      managedProfiles = await this.affiliateCampaignRepository.upsertAffiliateProfiles({
        shopId: this.shopId, rows: managed.rows, flag: 'is_managed',
      });
    }
    await this.affiliateCampaignRepository.upsertShopSetting({
      shopId: this.shopId,
      isOpen: autoAdd.isOpen,
      commissionRate: autoAdd.commissionRate,
      minRate: suggested.minRate,
      maxRate: suggested.maxRate,
      managedCount: managed.totalCount,
      raw: { autoAdd: autoAdd.raw, suggested: suggested.raw, managed: managed.raw },
    });
    return {
      autoAddIsOpen: autoAdd.isOpen,
      autoAddCommissionRate: autoAdd.commissionRate,
      suggestedMinRate: suggested.minRate,
      suggestedMaxRate: suggested.maxRate,
      managedAffiliateCount: managed.totalCount,
      managedProfiles,
    };
  }

  /** 未加入开放推广的商品（当前快照，整店替换）。 */
  async syncAmsOpenCampaignNotAddedProducts() {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', items: 0 };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const result = await fetchAmsOpenCampaignNotAddedProducts({ client, shopId: this.shopId, accessToken });
    const items = await this.affiliateCampaignRepository.replaceOpenCampaignNotAddedProducts({
      shopId: this.shopId, rows: result.rows,
    });
    return { items, totalCount: result.totalCount, truncated: result.truncated };
  }

  /** 可加入定向活动的商品（当前快照，整店替换）。 */
  async syncAmsTargetedCampaignAddableProducts() {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', items: 0 };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const result = await fetchAmsTargetedCampaignAddableProducts({ client, shopId: this.shopId, accessToken });
    const items = await this.affiliateCampaignRepository.replaceTargetedCampaignAddableProducts({
      shopId: this.shopId, rows: result.rows,
    });
    return { items, totalCount: result.totalCount, truncated: result.truncated };
  }

  /** 平台推荐达人（get_recommended_affiliate_list）：整店推荐标记 + 档案 upsert。 */
  async syncAmsRecommendedAffiliates() {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', rows: 0 };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const result = await fetchAmsRecommendedAffiliates({ client, shopId: this.shopId, accessToken });
    await this.affiliateCampaignRepository.resetAffiliateProfileFlag({ shopId: this.shopId, flag: 'is_recommended' });
    const rows = await this.affiliateCampaignRepository.upsertAffiliateProfiles({
      shopId: this.shopId, rows: result.rows, flag: 'is_recommended',
    });
    return { rows, totalCount: result.totalCount };
  }

  /** 用 query_affiliate_list 补齐定向活动里还没档案的达人（名称 / 头像 / 社媒 / 区间）。 */
  async syncAmsAffiliateProfiles() {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', rows: 0 };
    }
    const ids = await this.affiliateCampaignRepository.listMissingTargetedAffiliateIds({ shopId: this.shopId, limit: 400 });
    if (!ids.length) return { rows: 0, queried: 0 };
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const result = await fetchAmsQueryAffiliates({ client, shopId: this.shopId, accessToken, affiliateIds: ids });
    const rows = await this.affiliateCampaignRepository.upsertAffiliateProfiles({
      shopId: this.shopId, rows: result.rows, flag: 'is_queried',
    });
    return { rows, queried: ids.length };
  }

  /**
   * 达人明细头像补齐：get_affiliate_performance 不返回头像，
   * 用明细里出现的达人 ID 批量查 query_affiliate_list，把头像写进档案表；
   * listAffiliatePartners 查询时 JOIN 档案表补出 avatar_url，前端才能显示真头像。
   */
  async syncAffiliatePartnerAvatars({ days = 30, limit = 1000 } = {}) {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', rows: 0 };
    }
    if (typeof this.affiliateCampaignRepository.listPartnerAffiliateIdsMissingAvatar !== 'function') {
      return { skipped: 'NO_PARTNER_AVATAR_SOURCE', rows: 0 };
    }
    const ids = await this.affiliateCampaignRepository.listPartnerAffiliateIdsMissingAvatar({
      shopId: this.shopId, days, limit,
    });
    if (!ids.length) return { rows: 0, queried: 0 };
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const result = await fetchAmsQueryAffiliates({ client, shopId: this.shopId, accessToken, affiliateIds: ids });
    const written = await this.affiliateCampaignRepository.upsertAffiliateProfiles({
      shopId: this.shopId, rows: result.rows, flag: 'is_queried',
    });
    return { rows: written, queried: ids.length };
  }

  /** 商品优化建议（三种 rcmd_reason_filter）。 */
  async syncAmsOptimizationSuggestions() {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', filters: [], rows: 0, errors: [] };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const filters = [];
    const errors = [];
    let rows = 0;
    for (const filterKey of AMS_OPTIMIZATION_FILTERS) {
      try {
        const result = await fetchAmsOptimizationSuggestions({
          client, shopId: this.shopId, accessToken, filterKey,
        });
        const written = await this.affiliateCampaignRepository.replaceOptimizationSuggestions({
          shopId: this.shopId, filterKey, rows: result.rows,
        });
        rows += written;
        filters.push({ filterKey, rows: written, totalCount: result.totalCount, truncated: result.truncated });
      } catch (error) {
        errors.push({ filterKey, message: String((error && error.message) || error).slice(0, 240) });
      }
    }
    if (!filters.length && errors.length) {
      throw new Error(`AMS 优化建议取数失败：${errors[0].message}`);
    }
    return { rows, filters, errors };
  }

  /** 商品建议佣金率（batch_get_products_suggested_rate）：对店铺当前候选商品批量查。 */
  async syncAmsProductSuggestedRates() {
    if (!this.affiliateCampaignRepository) {
      return { skipped: 'NO_AFFILIATE_CAMPAIGN_REPOSITORY', rows: 0 };
    }
    const itemIds = await this.affiliateCampaignRepository.listItemIdsForSuggestedRate({
      shopId: this.shopId, limit: 5000,
    });
    if (!itemIds.length) return { rows: 0, requested: 0 };
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const result = await fetchAmsProductsSuggestedRate({
      client, shopId: this.shopId, accessToken, itemIds,
    });
    const names = await this.affiliateCampaignRepository.listItemNames({ shopId: this.shopId, itemIds });
    const rowsWithNames = result.rows.map(row => ({
      ...row,
      itemName: row.itemId != null && names.has(Number(row.itemId)) ? names.get(Number(row.itemId)) : null,
    }));
    const rows = await this.affiliateCampaignRepository.replaceProductSuggestedRates({
      shopId: this.shopId, rows: rowsWithNames,
    });
    return { rows, requested: itemIds.length };
  }

  /**
   * 下架商品主图补全：AMS 各表里的 item_id 若在 shopee_products 查不到图
   * （每日只同步在售商品），走 get_item_base_info 取主图存独立小表。
   */
  async syncAffiliateItemMedia({ limit = 2000 } = {}) {
    const pool = (this.affiliateCampaignRepository && this.affiliateCampaignRepository.pool)
      || (this.productRepository && this.productRepository.pool);
    return backfillAffiliateItemMedia({
      pool,
      roleClients: this.roleClients,
      shopIds: [this.shopId],
      limit,
      resolveRole: resolveRole,
    });
  }

  /**
   * 商品经营指标（AMS get_product_performance），逐天写入 shopee_product_performance_daily。
   * ★ 与 scripts/sync-product-performance.cjs 同一口径，日常同步走这里，避免数据停在某一天。
   */
  async syncProductPerformance({ eventDate, lookbackDays = 7 } = {}) {
    if (!this.productRepository || typeof this.productRepository.upsertPerformanceDaily !== 'function') {
      return { skipped: 'NO_PRODUCT_PERFORMANCE_WRITER', days: [], notReady: [], errors: [], rows: 0 };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const days = [];
    const notReady = [];
    const errors = [];
    let rows = 0;
    for (let offset = 0; offset < Math.max(1, lookbackDays); offset += 1) {
      const day = offset === 0 ? eventDate : addDaysIso(eventDate, -offset);
      try {
        const result = await fetchAmsProductPerformanceDay({ client, shopId: this.shopId, accessToken, date: day });
        if (result.notReadyYet) {
          notReady.push(day);
          continue;
        }
        rows += await this.productRepository.upsertPerformanceDaily({
          shopId: this.shopId,
          eventDate: day,
          rows: result.rows,
        });
        days.push(day);
      } catch (error) {
        errors.push({ date: day, message: String((error && error.message) || error) });
      }
    }
    if (!days.length && errors.length) {
      throw new Error(`AMS 商品绩效取数失败：${errors[0].message}`);
    }
    return { days, notReady, errors, rows };
  }

  /**
   * AMS 商品绩效滚动窗口与分渠道快照（get_product_performance）。
   * ★ 实测 Last7d / Last30d、ConfirmedOrder / PlacedOrder、四个 channel 均可用；
   *   按 (period, order_type, channel) 覆盖写入 shopee_product_performance_period，
   *   供详情「经营表现」展示联盟近7/30天与渠道拆分。
   * ★ 与 syncProductPerformance 独立，失败不影响主同步。
   */
  async syncProductPerformancePeriod({
    endDate,
    periods = ['Last7d', 'Last30d'],
    channels = ['AllChannel', 'SocialMedia', 'ShopeeVideo', 'LiveStreaming'],
    combinations = null,
  } = {}) {
    if (!this.productRepository || typeof this.productRepository.upsertPerformancePeriod !== 'function') {
      return { skipped: 'NO_PRODUCT_PERFORMANCE_PERIOD_WRITER', rows: 0, errors: [] };
    }
    const { client, accessToken } = await resolveRole(this.roleClients, 'MARKETING', this.shopId);
    const end = endDate || addDaysIso(new Date().toISOString().slice(0, 10), -1);
    const startDate = addDaysIso(end, -30);
    // 下单 / 确认两套口径只采全渠道，用于算确认率；分渠道只采确认口径，避免请求翻倍。
    const tasks = combinations || [
      ...periods.flatMap(periodType => channels.map(channel => ({ periodType, orderType: 'ConfirmedOrder', channel }))),
      ...periods.map(periodType => ({ periodType, orderType: 'PlacedOrder', channel: 'AllChannel' })),
    ];
    const errors = [];
    const notReady = [];
    const finished = [];
    let rows = 0;
    for (const task of tasks) {
      const label = `${task.periodType}/${task.orderType}/${task.channel}`;
      try {
        const result = await fetchAmsProductPerformancePeriod({
          client, shopId: this.shopId, accessToken,
          ...task, startDate, endDate: end,
        });
        if (result.notReadyYet) {
          notReady.push(label);
          continue;
        }
        rows += await this.productRepository.upsertPerformancePeriod({
          shopId: this.shopId,
          periodType: task.periodType,
          orderType: task.orderType,
          channel: task.channel,
          fetchedDateRange: result.fetchedDateRange,
          rows: result.rows,
        });
        finished.push(label);
      } catch (error) {
        errors.push({ label, message: String((error && error.message) || error) });
      }
    }
    if (!finished.length && errors.length) {
      throw new Error(`AMS 商品绩效多周期取数失败：${errors[0].label} ${errors[0].message}`);
    }
    return { finished, notReady, errors, rows };
  }

  /**
   * 给这家店还没封面的联盟内容补齐封面。
   *
   * AMS 不返回封面，封面从 Shopee Video 公开分享页读 og:image（见
   * affiliate-content-cover.js）。单独一步、限条数、失败不影响主同步：
   * 每天新增的内容不多，每次同步顺手补几条就够，历史存量用回填脚本。
   */
  async syncAffiliateCovers({ limit = 12, delayMs = 900, fetchImpl = undefined } = {}) {
    if (!this.affiliateRepository
      || typeof this.affiliateRepository.listContentCoverCandidates !== 'function'
      || typeof this.affiliateRepository.saveContentCover !== 'function') {
      return { total: 0, checked: 0, resolved: 0, notFound: 0, failed: 0, skipped: 'NO_AFFILIATE_REPOSITORY' };
    }
    return backfillAffiliateContentCovers({
      repository: this.affiliateRepository,
      shopIds: [this.shopId],
      limit,
      delayMs,
      fetchImpl: fetchImpl || fetch,
    });
  }

  /**
   * The shop's score and how well it is being run.
   *
   * The endpoint answers with a current period and a previous one rather
   * than a day by day series, so the reading is kept against the day it
   * was taken. Over days that becomes a trend.
   */
  async syncShopHealth({ eventDate }) {
    const { client, accessToken } = await resolveRole(this.roleClients, 'ERP', this.shopId);
    const result = await fetchShopHealth({ client, shopId: this.shopId, accessToken });
    await recordSnapshot({
      repository: this.rawRepository,
      appRole: 'ERP',
      endpointKey: 'accountHealth',
      shopId: this.shopId,
      requestJson: {},
      responseJson: result.payload,
    });
    if (this.shopHealthRepository) {
      await this.shopHealthRepository.upsertDaily({
        eventDate,
        health: { ...result.health, shopId: this.shopId },
      });
      // The figures say a shop's cancellation rate is this; the detail says
      // which order was cancelled and why. Both are kept.
      const metricIds = result.health.metricIds || {};
      // 只给官方明确支持来源明细的 metric_id 发请求；
      // 其余指标的上期值与达标线已在读数里，不必再打一遍接口。
      const wanted = Object.values(metricIds)
        .map(id => Number(id))
        .filter(id => Number.isFinite(id) && DETAIL_METRIC_IDS.has(id));
      const events = await fetchHealthEvents({
        client,
        shopId: this.shopId,
        accessToken,
        metricKeys: wanted,
      });
      if (events.events.length) {
        await this.shopHealthRepository.upsertEvents({
          eventDate,
          events: events.events.map(event => ({ ...event, shopId: this.shopId })),
        });
      }
      // ★ 违规与处罚的原始响应存档 ——
      //   平台自己报「本季度扣分 N 条」，这个 N 就是页面上「违规」那一列的真值。
      //   存进快照表（有 endpoint_key + shop_id + synced_at 索引），
      //   页面读最近一条就知道平台最新说了什么。
      await recordViolationSnapshots({
        repository: this.rawRepository,
        shopId: this.shopId,
        violation: events.violation,
      });
    }
    return { shopRating: result.health.shopRating };
  }

  async syncReturns({ createTimeFrom, createTimeTo, updateTimeFrom, updateTimeTo, status }) {
    const { client, accessToken } = await resolveRole(this.roleClients, 'ERP', this.shopId);
    const result = await fetchAllReturnDetails({
      client,
      shopId: this.shopId,
      accessToken,
      createTimeFrom,
      createTimeTo,
      updateTimeFrom,
      updateTimeTo,
      status,
    });
    await recordPages({
      repository: this.rawRepository,
      appRole: 'ERP',
      endpointKey: 'returns',
      shopId: this.shopId,
      pages: result.list.rawPages,
    });
    for (const detail of result.details) {
      await recordSnapshot({
        repository: this.rawRepository,
        appRole: 'ERP',
        endpointKey: 'returnDetail',
        shopId: this.shopId,
        requestJson: detail.query,
        responseJson: detail.payload,
      });
      if (this.returnRepository) {
        await this.returnRepository.upsertReturn({
          shopId: this.shopId,
          returnRecord: detail.returnRecord,
        });
      }
    }
    return { returnCount: result.details.length };
  }
}

module.exports = { ShopeeSyncService, requireRole, resolveRole };
