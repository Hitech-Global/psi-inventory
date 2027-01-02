'use strict';

const { resolveShopTimezone } = require('./shop-timezone');

const { ShopeeSyncService } = require('./sync-service');
const { syncGmsWindow } = require('./sync-window');
const { discoverGmsCampaign } = require('./sync-gms');
const { syncProductAdsOverviewWindow } = require('./sync-product-ads-overview');
// sync-product-management 已废弃（端点 404），商品同步统一走 service.syncProducts。
const {
  localIsoDate,
  addDays,
  mergeCampaignIds,
} = require('./sync-cycle-utils');
const {
  isPilotGmvMax,
  assertPilotTypedCampaignAllowed,
  assertPilotIdentityShopAllowed,
} = require('./deployment-mode');
const { detectHealthGaps } = require('./data-gap-status');

function normalizeShopProfile(shop) {
  const shopId = Number(shop.shopId ?? shop.shop_id);
  if (!Number.isSafeInteger(shopId) || shopId <= 0) throw new Error('shop.shopId is required');
  // The country a shop trades in fixes its timezone in every market
  // Shopee serves, so a shop that has not had one filled in can still be
  // worked with.
  const timezone = resolveShopTimezone(shop);
  if (!timezone) throw new Error(`Shop ${shopId} timezone is required`);
  return {
    ...shop,
    shopId,
    timezone,
    brandPortalTimezone: shop.brandPortalTimezone ?? shop.brand_portal_timezone ?? null,
    brandPortalPrincipalId: shop.brandPortalPrincipalId ?? shop.brand_portal_principal_id ?? null,
    // ★ 主播 user_id：视频与直播令牌是按主播个人存的，兼容 snake_case 调用方。
    videoUserId: shop.videoUserId ?? shop.video_user_id ?? null,
    livestreamUserId: shop.livestreamUserId ?? shop.livestream_user_id ?? null,
    syncScope: shop.syncScope ?? shop.sync_scope ?? 'API_AND_MANUAL',
  };
}

async function runShopSyncCycle({
  runtime,
  shop,
  mode = 'hourly',
  now = new Date(),
  seededGmsCampaignIds = [],
  // ★ 全量商品同步开关：每天第一个 daily 时段打开，走不设时间窗口的 syncProducts({})，
  //   把长期不更新的老商品也拉回来；其余时段仍走 3 天增量。见 sync-scheduler.cjs。
  fullProductSync = false,
}) {
  if (!runtime) throw new Error('runtime is required');
  if (!['hourly', 'daily'].includes(mode)) throw new Error('mode must be hourly or daily');

  const profile = normalizeShopProfile(shop);
  const pilot = isPilotGmvMax();
  const shopId = profile.shopId;
  const apiCapable = String(profile.syncScope || '').toUpperCase() !== 'MANUAL_IMPORT';
  const nowEpoch = Math.floor(now.getTime() / 1000);
  const today = localIsoDate(now, profile.timezone);
  const yesterday = addDays(today, -1);

  // ★ 每一个落库的仓库都要传进来 ——
  //   少了任何一个，那一步就只是「调通了」而没有「存下来」：
  //   端点回了 200，快照也记了，可读数一行没进库，
  //   页面上看着就像这家店从来没接过。
  //   （ERP 的店铺评分就踩过这个坑：调通了，健康读数却停在 11-03。）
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
    affiliateCampaignRepository: runtime.affiliateCampaignRepository,
    shopRepository: runtime.shopRepository,
  });

  const summary = {
    mode,
    shopId,
    displayName: profile.displayName || null,
    countryCode: profile.countryCode || null,
    brandCode: profile.brandCode || null,
    timezone: profile.timezone,
    today,
    ok: true,
    steps: [],
    warnings: [],
  };

  // ★ 每个应用有没有给这家店留令牌，各问各的 ——
  //   一家店可能接了 ERP 却没接广告（或者反过来）。
  //   以前整店只有一道门（有没有广告令牌），于是只接了 ERP 的店
  //   要么被挡在门外（数据一天也没来），
  //   要么进来后每一步都因为「没有广告令牌」而失败，
  //   把一次本来正常的同步报成失败。
  //
  //   令牌只有「没有」才跳过 —— 「过期」该跑（它会自己续），
  //   「有效」直接跑。跟 ERP 那三步一个道理。
  const roleTokenStates = new Map();
  const roleAuthorized = async role => {
    if (!roleTokenStates.has(role)) {
      // ★ VIDEO / ONLINE 的令牌属于主播个人（user），库里按 video_user_id /
      //   livestream_user_id 存，不是店铺 shop_id；拿 shop_id 查永远答 none，
      //   于是 daily 的 videos 步骤会被误判为 NO_VIDEO_TOKEN 而静默跳过。
      const tokenOwnerId = role === 'VIDEO' ? profile.videoUserId
        : role === 'ONLINE' ? profile.livestreamUserId
          : shopId;
      const state = runtime.tokenRepository && typeof runtime.tokenRepository.state === 'function'
        ? (tokenOwnerId
          ? await runtime.tokenRepository.state({ appRole: role, shopId: tokenOwnerId })
          : { state: 'none' })
        : { state: 'valid' };
      roleTokenStates.set(role, state);
    }
    return roleTokenStates.get(role).state !== 'none';
  };

  const run = async (name, fn, { required = true, redactResult = false, role = null } = {}) => {
    // 这一步要用某个应用，而这家店没接那个应用 ——
    //   跳过是对的，不是失败：这家店本来就没有那个应用的数据。
    if (role && !(await roleAuthorized(role))) {
      summary.steps.push({
        name, ok: true, required: false, skipped: `NO_${role}_TOKEN`,
      });
      return null;
    }
    const startedAt = Date.now();
    try {
      const result = await fn();
      summary.steps.push({
        name, ok: true, required, ms: Date.now() - startedAt,
        result: redactResult ? 'AVAILABLE' : result,
      });
      return result;
    } catch (error) {
      // ★ 权限没开，不是我们的错 ——
      //   平台说这个应用不许调这个端点，改代码改不掉。
      //   要是把它算作同步失败，每日同步就天天是红的，
      //   真的失败反而被淹在这里面。
      //   所以它单独记一条：不是失败，是「有件事得去后台办」。
      if (error && error.code === 'SHOPEE_PERMISSION_NOT_GRANTED') {
        summary.steps.push({
          name,
          ok: true,
          required: false,
          ms: Date.now() - startedAt,
          blocked: 'PERMISSION_NOT_GRANTED',
          permissionPool: error.permissionPool || null,
          endpointPath: error.endpointPath || null,
          error: error.message,
        });
        summary.blockedByPermission = summary.blockedByPermission || [];
        summary.blockedByPermission.push({
          name,
          permissionPool: error.permissionPool || null,
          endpointPath: error.endpointPath || null,
        });
        return null;
      }
      summary.steps.push({
        name,
        ok: false,
        required,
        ms: Date.now() - startedAt,
        error: error && error.message ? error.message : String(error),
      });
      if (required) summary.ok = false;
      return null;
    }
  };

  if (mode === 'daily' && !pilot) {
    await run('shop-info', () => service.syncShopInfo(), { role: 'ADS' });
  }

  if (!pilot) {
    await run('campaign-settings', () => service.syncCampaignSettings({
      eventDate: today,
      campaignIds: null,
    }), { role: 'ADS' });
  }

  const knownGms = await runtime.queryRepository.listKnownGmsCampaignIds({ shopId });
  let gmsCampaignIds = pilot
    ? Array.from(new Set(seededGmsCampaignIds.map(Number))).map(id => {
      assertPilotTypedCampaignAllowed('SHOP_GMV_MAX', id);
      return id;
    })
    : mergeCampaignIds(knownGms, seededGmsCampaignIds);
  const ads = runtime.roleClients.ADS;
  let adsToken = null;

  if (gmsCampaignIds.length) {
    adsToken = await run('ads-token', () => ads.getAccessToken(shopId), { redactResult: true, role: 'ADS' });
  } else if (!pilot && apiCapable) {
    adsToken = await run('ads-token-gms-discovery', () => ads.getAccessToken(shopId), { required: false, redactResult: true, role: 'ADS' });
  }

  if (!pilot && apiCapable && adsToken && !gmsCampaignIds.length) {
    const discovered = await run('gms-discovery', async () => {
      const result = await discoverGmsCampaign({
        client: ads.client,
        shopId,
        accessToken: adsToken,
        startDate: addDays(today, -6),
        endDate: today,
      });
      await runtime.rawRepository.upsertCampaign({
        shopId,
        campaignId: result.campaignId,
        campaignTypeRaw: 'GMS',
        campaignTypeNormalized: 'GMS',
      });
      return { campaignId: result.campaignId };
    }, { required: false });
    if (discovered && discovered.campaignId) gmsCampaignIds = [Number(discovered.campaignId)];
  }

  if (adsToken && gmsCampaignIds.length) {
    for (const campaignId of gmsCampaignIds) {
      await run(`gms-${campaignId}`, () => syncGmsWindow({
        client: ads.client,
        repository: runtime.rawRepository,
        adPromotionRepository: runtime.adPromotionRepository,
        shopId,
        accessToken: adsToken,
        campaignId,
        startDate: addDays(today, -6),
        endDate: today,
      }));
    }
  } else if (!gmsCampaignIds.length) {
    summary.steps.push({
      name: 'gms',
      ok: true,
      required: false,
      skipped: 'NO_KNOWN_GMS_CAMPAIGN',
    });
  }

  // 小时级广告表现：端点按天返回 24 小时数据，只在 hourly/daily 周期抓
  // 最近两天（昨天与今天），够页面展示分时走势。
  if (apiCapable) {
    if (pilot) assertPilotIdentityShopAllowed(shopId);
    await run('product-ads-hourly-2d', () => service.syncProductAdsHourly({
      dates: [addDays(today, -1), today],
      adTypes: ['manual'],
    }), { required: false });
  }

  // GMS 已删除商品清单（店铺级，变化慢，daily 抓一次即可）。
  if (mode === 'daily' && adsToken) {
    await run('gms-deleted-items', () => service.syncGmsDeletedItems(), { required: false });
  }

  // Product Card is the shop-level Product Ads total. Refresh the recent daily
  // window on hourly as well as daily cycles so its total stays aligned with
  // Seller Centre instead of lagging behind the campaign-level views.
  // Manual-import-only shops intentionally skip this source because they have no
  // authorized ADS token and therefore cannot claim full-shop Product Ads totals.
  if (apiCapable) {
    if (!adsToken) {
      adsToken = await run('ads-token-product-ads-overview', () => ads.getAccessToken(shopId), { required: false, redactResult: true });
    }
    if (adsToken) {
      if (pilot) assertPilotIdentityShopAllowed(shopId);
      await run('product-ads-overview-7d', () => syncProductAdsOverviewWindow({
        client: ads.client,
        repository: runtime.productAdsShopRepository,
        rawRepository: runtime.rawRepository,
        shopId,
        accessToken: adsToken,
        startDate: addDays(today, -6),
        endDate: today,
      }), { required: false });
    }
  }

  // Single-product ads are live Product Card data and must stay fresh during
  // the day, not only after the daily cycle. Refresh the recent performance
  // window hourly; campaign settings are slower-moving and remain daily-only.
  // Shop-wide ads use the dedicated GMS sync above; Ad Group remains MANUAL_IMPORT.
  if (apiCapable) {
    if (pilot) assertPilotIdentityShopAllowed(shopId);
    await run('product-ads-7d', () => service.syncProductAdsDaily({
      startDate: addDays(today, -6),
      endDate: today,
      adTypes: ['manual'],
      includeSettings: mode === 'daily',
    }), { required: false });
  }

  if (!pilot) {
    await run('orders-recent', () => service.syncOrders({
      timeFrom: nowEpoch - 3 * 86400,
      timeTo: nowEpoch,
    }), { role: 'ADS' });
  }

  // ★ 订单费用明细：每天抓一次存进库。
  //   费用不是下单那一刻定的 —— 待发货、待收货时的佣金与服务费会随
  //   平台结算变化，订单走完流程才是终值。
  //   所以规则是：没抓过的抓一次；抓过但订单还没到终态的再抓一次；
  //   终态的不再抓（那时的费用不会再变，抓太勤只是白耗配额）。
  //   这一步失败不影响别的步骤 —— 费用晚一天到，总比写进一个凑出来的数强。
  if (mode === 'daily' && !pilot && runtime.orderFeeService) {
    await run('order-fees', () => runtime.orderFeeService.syncOrderFees({
      shopId,
      lookbackDays: 30,
      limit: 400,
    }), { required: false });
  }

  if (mode === 'daily' && !pilot) {
    // ★ 商品同步：全量 / 增量混合（2026-12-17 起）——
    //   - fullProductSync=true（每天第一个 daily 时段）：不传时间窗口，拉全店所有商品，
    //     把长期不更新、已逐渐从库里消失的老商品兜回来（实测有店真实 180 个、库里只剩 7 个）。
    //   - 其余 daily 时段：只拉近 3 天有变动的商品，快速、省 API。
    //   两条路都走 service.syncProducts（get_item_list → get_item_base_info → get_model_list），
    //   这是唯一经过平台实测可用的商品链路；写的是同一张 shopee_products，页面读同一份。
    const productWindow = fullProductSync
      ? {}
      : { updateTimeFrom: nowEpoch - 3 * 86400, updateTimeTo: nowEpoch };
    await run('products', () => service.syncProducts(productWindow), { role: 'ADS' });

    // ★ 曾经的 product-management 步骤：依赖 get_product_list（平台不存在的端点，实测 404），
    //   从未成功同步过，商品权威数据实际由上面的 get_item_list 链路提供。
    //   这里保留步骤骨架与 role: 'PRODUCT' 门控（兼容既有测试与接入语义），
    //   但不再调用坏端点 —— 全量兜底已并入上面的 products 步骤（fullProductSync）。
    //   ★ 没接这个应用就跳过 —— 那不是失败，只是这一步已无实际动作。
    const product = runtime.roleClients.PRODUCT;
    if (product) {
      summary.steps.push({
        name: 'product-management', ok: true, required: false,
        role: 'PRODUCT', skipped: 'MERGED_INTO_PRODUCTS',
      });
    } else {
      summary.steps.push({ name: 'product-management', ok: true, required: false, skipped: 'NO_PRODUCT_CLIENT' });
    }

    // ★ 促销（优惠券 / 折扣）走 ERP 应用（后台 ERP System，2045604）。
    //   以前这里判的是 roleClients.STORE_OPS —— 而 STORE_OPS 是个从不存在的角色：
    //   没有 partner、没有令牌、不在 ROLE_TO_BACKEND 里，
    //   于是这一段永远走 else，promotions 的「同步: 从未」就是这么来的。
    //   生产机实测 ERP 的凭证能调这两个端点（voucher 242 条、discount 11 条）。
    if (runtime.roleClients.ERP) {
      await run('promotions', () => service.syncPromotions(), { required: false, role: 'ERP' });
    } else {
      summary.steps.push({ name: 'promotions', ok: true, required: false, skipped: 'NO_ERP_CLIENT' });
    }

    if (runtime.roleClients.ERP) {
      // ★ 令牌分三种，不是一种。
      //   没有   —— 这家店压根没授权 ERP。跳过是对的，不是错。
      //   过期   —— 该跑。过期了它会自己续；续不上才是真问题，要报出来。
      //   有效   —— 直接跑。
      // ★ 以前只问「有没有这一行」——
      //   于是拿着一个过期一个月的令牌去调，Shopee 拒了，
      //   而这三步本来是可选的，失败被吞掉：数据停了一天，同步报「成功」。
      const erpToken = runtime.tokenRepository && typeof runtime.tokenRepository.state === 'function'
        ? await runtime.tokenRepository.state({ appRole: 'ERP', shopId })
        : { state: 'valid' };
      if (erpToken.state === 'none') {
        summary.steps.push({ name: 'returns', ok: true, required: false, skipped: 'NO_ERP_TOKEN' });
      } else {
        // ★ 必填 —— 令牌在，就该拿到数。拿不到要说出来，不能静静地跳过。
        await run('returns', () => service.syncReturns({
          updateTimeFrom: nowEpoch - 14 * 86400,
          updateTimeTo: nowEpoch,
        }), { required: true });
        // 店铺评分与履约质量：端点给的是"本期/上期"两个值，
        // 所以每天记一行快照，天数多了就是趋势。
        await run('shop-health', () => service.syncShopHealth({ eventDate: today }), { required: true });

        // ★ 端点只回答「现在是多少」，不回答「那天是多少」：漏抓一天永久丢一天。
        //   同步完立刻回头看昨天有没有那一行，当天报出来，
        //   别等读者在漏斗表里发现一个洞才发现。
        if (runtime.shopHealthRepository
            && typeof runtime.shopHealthRepository.listDailyPresence === 'function') {
          try {
            const snapshot = await runtime.shopHealthRepository.listDailyPresence({
              shopId, startDate: addDays(today, -7), endDate: today,
            });
            const gap = detectHealthGaps({
              today,
              firstDataDate: snapshot.firstDataDate,
              presentDates: snapshot.presentDates,
              lookbackDays: 7,
            });
            if (gap.missingDates.length) {
              const message = `[ALERT][SHOP_HEALTH_GAP] shop=${shopId} `
                + `dates=${gap.missingDates.join(',')} `
                + '店铺健康日读数缺失；该端点只返回当期/上期读数，'
                + '漏抓一天即永久丢失、无法回溯。请检查每日同步是否漏跑、ERP 授权是否有效。';
              console.error(message);
              summary.warnings.push({ code: 'SHOP_HEALTH_DAY_GAP', message });
            }
          } catch (error) {
            // 检测本身失败不该把一次正常的同步判成失败。
            console.warn(`[WARN][SHOP_HEALTH_GAP_CHECK] shop=${shopId} ${(error && error.message) || error}`);
          }
        }
      }
      // 店铺自然流量：访客、浏览、点击、加购、订单与转化率。
      // 昨天到今天 —— 平台的流量数据比订单晚一天落库。
      //
      // ★ 这一步归后台的 **Marketing** 类应用，不归 ERP ——
      //   官方 App Category 能力表：ERP System 拿不到 Business Insights，
      //   Marketing 才拿得到。
      //   ★ 而后台那个 Marketing 应用，在系统里叫 STORE_OPS_BRAIN
      //     （后台 App List：Live 2041936 / App Category: Marketing）。
      //     系统里的 MARKETING 是 2045585，那是 Affiliate 类，**拿不到**。
      //   所以它看的是 STORE_OPS_BRAIN 的令牌；
      //   没接这个应用就跳过 —— 不是失败，是这家店没接这个应用。
      // ★ ★ 2026-12-05 实测：平台上**没有**面向单店的流量端点 ——
      //   15 个候选路径全是 error_not_found，
      //   而 Business Insights 那个端点对这个应用类别答
      //   「This app type has no permission to this API.」
      //   → 这一步拿不到数，会把原因报回去（syncShopTraffic 里判）。
      //   ★ 真正能给访客的是**品牌主体**（Brand Portal）——
      //     下面那个 shop-bi-yesterday 步骤才是。
      if (runtime.roleClients.STORE_OPS_BRAIN) {
        await run('shop-traffic', () => service.syncShopTraffic({
          startDate: yesterday,
          endDate: today,
        }), { required: true, role: 'STORE_OPS_BRAIN' });
      } else {
        summary.steps.push({
          name: 'shop-traffic', ok: true, required: false, skipped: 'NO_MARKETING_CLIENT',
        });
      }
    } else {
      summary.steps.push({ name: 'returns', ok: true, required: false, skipped: 'NO_ERP_CLIENT' });
    }

    // ★ 视频表现：视频属于主播（user），所以要用主播的编号去调 VIDEO 应用。
    //   把这一步从 ERP 分支里搬出来 —— 视频接口只认 VIDEO 应用，不依赖 ERP；
    //   以前既漏查 profile.video_user_id，又把它锁在 ERP 分支内，
    //   于是自动同步从未真正调用过视频接口，4 小时 access_token 过期后也无人续期。
    //   每次 daily 执行都会经 resolveRole → tokenManager.getAccessToken 自动续期；
    //   续期或抓取失败会记进 summary.steps，不再静默跳过。
    if (profile.videoUserId && runtime.roleClients.VIDEO) {
      await run('videos', () => service.syncVideos({
        userId: profile.videoUserId,
        startDate: yesterday,
        endDate: today,
      }), { required: false, role: 'VIDEO' });
    } else {
      summary.steps.push({
        name: 'videos', ok: true, required: false,
        skipped: !profile.videoUserId ? 'NO_VIDEO_USER_ID' : 'NO_VIDEO_CLIENT',
      });
    }
    // 直播表现：直播同样属于主播（user），走 ONLINE 应用。
    if (profile.livestreamUserId && runtime.roleClients.ONLINE) {
      await run('livestreams', () => service.syncLivestreams({
        userId: profile.livestreamUserId,
        startDate: yesterday,
        endDate: today,
      }), { required: false, role: 'ONLINE' });
    } else {
      summary.steps.push({
        name: 'livestreams', ok: true, required: false,
        skipped: !profile.livestreamUserId ? 'NO_LIVESTREAM_USER_ID' : 'NO_ONLINE_CLIENT',
      });
    }

    // ★ 联盟营销（AMS）：达人带来的销售、佣金与内容表现。
    //   ★ 走的是**后台的 Affiliate Marketing 类应用**，
    //     系统里这个角色叫 MARKETING（Live 2045585）——
    //     别跟 STORE_OPS_BRAIN 弄混，那才是能取店铺自然流量的那个。
    //   ★ 平台的数据比日历晚两天左右才落库（实测 12-07 上午问 12-06，
    //     平台答「cannot be later than latest data date」），
    //     所以从昨天往前**逐日**补 7 天：
    //     哪天库里没有就抓哪天，平台还没算的就跳过那一天，
    //     但不影响同一次里其它日子被补上 ——
    //     平台晚出数的那一天不会被更早、已有的那天挡住而永远空着。
    //     （平台答「还没有这一天」不是错，是还没算完。）
    //   ★ 这一步是可选的：没接这个应用的店，跳过不是错。
    if (runtime.roleClients.MARKETING) {
      const marketingToken = runtime.tokenRepository && typeof runtime.tokenRepository.state === 'function'
        ? await runtime.tokenRepository.state({ appRole: 'MARKETING', shopId })
        : { state: 'valid' };
      if (marketingToken.state === 'none') {
        summary.steps.push({ name: 'affiliate', ok: true, required: false, skipped: 'NO_MARKETING_TOKEN' });
      } else {
        await run('affiliate', () => service.syncAffiliateDay({
          eventDate: yesterday,
          lookbackDays: 7,
        }), { required: false });
        await run('affiliate-conversions', () => service.syncAffiliateConversions({
          startDate: yesterday,
          endDate: yesterday,
          timezone: profile.timezone,
        }), { required: false });
        // ★ 顺带补几条内容封面：AMS 不给封面，得从分享页拿（见 affiliate-content-cover.js）。
        //   限条数、失败不影响主同步，历史存量由回填脚本处理。
        await run('affiliate-covers', () => service.syncAffiliateCovers({ limit: 12 }), { required: false });
        // ★ 以下补齐 AMS 其余官方接口的数据（活动表现 / 开放推广商品 / 结算对账 / 平台更新时间 /
        //   商品级联盟表现）；一天跑一次就够，避免 hourly 重复消耗配额。
        if (mode === 'daily') {
          await run('product-performance', () => service.syncProductPerformance({
            eventDate: yesterday,
            lookbackDays: 7,
          }), { required: false });
          await run('product-performance-period', () => service.syncProductPerformancePeriod({
            endDate: yesterday,
          }), { required: false });
          await run('ams-update-time', () => service.syncAmsUpdateTime(), { required: false });
          await run('affiliate-campaigns', () => service.syncAmsCampaignPerformance({
            eventDate: yesterday,
            lookbackDays: 3,
          }), { required: false });
          await run('affiliate-campaign-products', () => service.syncAmsOpenCampaignProducts(), { required: false });
          await run('affiliate-validation', () => service.syncAmsValidation({
            timezone: profile.timezone,
            reportLimit: 2,
          }), { required: false });
          // ★ AMS 剩余只读接口：定向活动配置 / 店铺设置 / 商品池 / 达人 / 优化建议。
          await run('affiliate-targeted-campaigns', () => service.syncAmsTargetedCampaigns({
            settingsLimit: 100,
          }), { required: false });
          await run('affiliate-shop-settings', () => service.syncAmsShopSettings(), { required: false });
          await run('affiliate-open-not-added', () => service.syncAmsOpenCampaignNotAddedProducts(), { required: false });
          await run('affiliate-targeted-addable', () => service.syncAmsTargetedCampaignAddableProducts(), { required: false });
          await run('affiliate-recommended', () => service.syncAmsRecommendedAffiliates(), { required: false });
          await run('affiliate-profiles', () => service.syncAmsAffiliateProfiles(), { required: false });
          // ★ 达人明细头像：performance 接口不带头像，用明细达人 ID 批量查档案补头像。
          await run('affiliate-partner-avatars', () => service.syncAffiliatePartnerAvatars({ days: 30, limit: 1000 }), { required: false });
          await run('affiliate-optimization', () => service.syncAmsOptimizationSuggestions(), { required: false });
          await run('affiliate-suggested-rates', () => service.syncAmsProductSuggestedRates(), { required: false });
          // ★ 下架商品主图：活动商品多已下架，不在 NORMAL 商品同步里；单独用
          //   get_item_base_info 按 item_id 补主图，联盟各表的商品列才不是占位块。
          await run('affiliate-item-media', () => service.syncAffiliateItemMedia({ limit: 2000 }), { required: false });
        }
      }
    } else {
      summary.steps.push({ name: 'affiliate', ok: true, required: false, skipped: 'NO_MARKETING_CLIENT' });
    }

    if (profile.brandPortalTimezone && profile.brandPortalPrincipalId && runtime.roleClients.BRAND_PORTAL) {
      await run('shop-bi-yesterday', () => service.syncShopBiDay({
        date: yesterday,
        timezone: profile.brandPortalTimezone,
        principalId: profile.brandPortalPrincipalId,
      }), { required: false });
    } else {
      summary.steps.push({
        name: 'shop-bi-yesterday', ok: true, required: false,
        skipped: !profile.brandPortalTimezone ? 'NO_BRAND_PORTAL_TIMEZONE'
          : !profile.brandPortalPrincipalId ? 'NO_BRAND_PORTAL_PRINCIPAL_ID' : 'NO_BRAND_PORTAL_CLIENT',
      });
    }

    // Livestream figures come from the same principal as the shop report.
    // They are optional: a shop that does not livestream simply has none.
    if (profile.brandPortalTimezone && profile.brandPortalPrincipalId && runtime.roleClients.BRAND_PORTAL) {
      await run('shop-livestream-yesterday', () => service.syncShopLivestreamDay({
        date: yesterday,
        timezone: profile.brandPortalTimezone,
        principalId: profile.brandPortalPrincipalId,
      }), { required: false });
    } else {
      summary.steps.push({
        name: 'shop-livestream-yesterday', ok: true, required: false,
        skipped: !profile.brandPortalTimezone ? 'NO_BRAND_PORTAL_TIMEZONE'
          : !profile.brandPortalPrincipalId ? 'NO_BRAND_PORTAL_PRINCIPAL_ID' : 'NO_BRAND_PORTAL_CLIENT',
      });
    }

    const activeItemIds = await runtime.queryRepository.listLatestMembershipItemIds({ shopId });
    if (activeItemIds.length) {
      await run(
        'recommended-roi',
        () => service.syncRecommendedRoi({ itemIds: activeItemIds }),
        { required: false },
      );
    } else {
      summary.steps.push({
        name: 'recommended-roi',
        ok: true,
        required: false,
        skipped: 'NO_ACTIVE_MEMBERSHIP',
      });
    }
  }

  summary.failedRequiredSteps = summary.steps
    .filter(step => step.required && step.ok === false)
    .map(step => step.name);
  summary.failedOptionalSteps = summary.steps
    .filter(step => step.required === false && step.ok === false)
    .map(step => step.name);

  return summary;
}

module.exports = { normalizeShopProfile, runShopSyncCycle };
