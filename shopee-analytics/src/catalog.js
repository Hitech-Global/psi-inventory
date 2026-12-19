'use strict';

const ENDPOINTS = Object.freeze({
  adsCampaignIds: { app: 'ADS', method: 'GET', path: '/api/v2/ads/get_product_level_campaign_id_list' },
  adsCampaignSettings: { app: 'ADS', method: 'GET', path: '/api/v2/ads/get_product_level_campaign_setting_info' },
  adsGmsCampaignPerformance: { app: 'ADS', method: 'POST', path: '/api/v2/ads/get_gms_campaign_performance' },
  adsGmsItemPerformance: { app: 'ADS', method: 'POST', path: '/api/v2/ads/get_gms_item_performance' },
  adsDailyPerformance: { app: 'ADS', method: 'GET', path: '/api/v2/ads/get_product_campaign_daily_performance' },
  adsHourlyPerformance: { app: 'ADS', method: 'GET', path: '/api/v2/ads/get_product_campaign_hourly_performance' },
  adsAllCpcDailyPerformance: { app: 'ADS', method: 'GET', path: '/api/v2/ads/get_all_cpc_ads_daily_performance' },
  adsRecommendedRoi: { app: 'ADS', method: 'GET', path: '/api/v2/ads/get_product_recommended_roi_target' },
  adsDeletedGmsItems: { app: 'ADS', method: 'POST', path: '/api/v2/ads/list_gms_user_deleted_item' },
  products: { app: 'ADS', method: 'GET', path: '/api/v2/product/get_item_list' },
  productBaseInfo: { app: 'ADS', method: 'GET', path: '/api/v2/product/get_item_base_info' },
  productModels: { app: 'ADS', method: 'GET', path: '/api/v2/product/get_model_list' },
  productPromotions: { app: 'ADS', method: 'GET', path: '/api/v2/product/get_item_promotion' },
  // ★ 商品扩展信息（2026-12-18 实测，ADS/PRODUCT/MARKETING 三类 token 都通）：
  //   /api/v2/product/get_item_extra_info 一次最多 50 个 item_id，返回
  //   sale（累计销量）/ views（浏览量）/ likes（点赞）/ rating_star（平均评分）
  //   / comment_count（评价数）。
  //   ★ 这是**官方**的商品级评分与评价数来源 —— 不需要第三方 token。
  //   ★ 注意：sale / views 是平台累计口径，不是「近7天」；界面标注单独口径。
  productExtraInfo: { app: 'ADS', method: 'GET', path: '/api/v2/product/get_item_extra_info' },
  // ★ 商品评论详情（2026-12-18 实测：PRODUCT / ERP 类型 token 有权限，
  //   ADS / MARKETING 无权限）。参数 item_id + page_size(1~100) + cursor，
  //   返回 item_comment_list / more / next_cursor。
  productComments: { app: 'PRODUCT', method: 'GET', path: '/api/v2/product/get_comment' },
  // ★ 商品管理（Product Management，Live 2058445）这一类的商品接口 ——
  //   它管的是**商品本身**：商品列表、刊登状态、类目、SKU 价格与库存。
  //   ★ 与上面那几个 ADS 类接口的区别 ——
  //     ADS 那三个（get_item_list / get_item_base_info / get_model_list）
  //     是广告应用顺带给的商品读数：能拿到 item 与 model，
  //     但拿不到完整的刊登状态与类目。
  //     Product Management 类是「商品刊登」那一类，
  //     官方边界写明它能管商品列表、类目、属性、批量上下架 ——
  //     所以商品的**权威状态**要用这一组接口取。
  // ★ 2026-12-17 标记废弃：get_product_list / get_product_item_list 这两个路径在 Shopee 平台
  //   并不存在（实测 404 error_not_found，PRODUCT 与 ADS 两种 token 都调不通），
  //   依赖它们的 sync-product-management 同步从未成功过。真实商品链路是上面的
  //   products / productBaseInfo / productModels（get_item_list 那组）。
  //   生产里的 daily 商品同步已改为走 service.syncProducts()，这两个常量仅为兼容旧测试保留。
  productListing: { app: 'PRODUCT', method: 'GET', path: '/api/v2/product/get_product_list' },
  productListingItems: { app: 'PRODUCT', method: 'GET', path: '/api/v2/product/get_product_item_list' },
  productCategory: { app: 'PRODUCT', method: 'GET', path: '/api/v2/product/get_category' },
  orders: { app: 'ADS', method: 'GET', path: '/api/v2/order/get_order_list' },
  orderDetail: { app: 'ADS', method: 'GET', path: '/api/v2/order/get_order_detail' },
  shopInfo: { app: 'ADS', method: 'GET', path: '/api/v2/shop/get_shop_info' },
  // ★ 优惠券与折扣归 ERP 应用（后台 ERP System，2045604）。
  //   以前这里写的是 STORE_OPS —— 而 STORE_OPS 从来没有对应的后台应用：
  //   没有 partner、没有令牌、没有授权入口，ROLE_TO_BACKEND 里也没有它。
  //   于是 promotions 同步整段被跳过（NO_STORE_OPS_CLIENT），数据一直是空的。
  //   ★ 生产机实测：拿 ERP 的凭证实调这两个端点都能通 ——
  //     voucher 列表 242 条、discount 列表 11 条，参数也是对的。
  vouchers: { app: 'ERP', method: 'GET', path: '/api/v2/voucher/get_voucher_list' },
  voucherDetail: { app: 'ERP', method: 'GET', path: '/api/v2/voucher/get_voucher' },
  discounts: { app: 'ERP', method: 'GET', path: '/api/v2/discount/get_discount_list' },
  discountDetail: { app: 'ERP', method: 'GET', path: '/api/v2/discount/get_discount' },
  returns: { app: 'ERP', method: 'GET', path: '/api/v2/returns/get_return_list' },
  returnDetail: { app: 'ERP', method: 'GET', path: '/api/v2/returns/get_return_detail' },
  shopSalesPerformance: { app: 'BRAND_PORTAL', method: 'POST', path: '/api/v2/principal/get_shop_sales_performance_detail' },
  shopLivestreamPerformance: { app: 'BRAND_PORTAL', method: 'POST', path: '/api/v2/principal/get_shop_livestream_performance' },
  // 店铺自然流量与转化：访客、浏览、点击、加购、订单、转化率。
  //
  // These two are the Business Insights endpoints, and they are the only
  // ones that carry a single shop's own traffic.
  //
  // ★ 官方 App Category 能力表说得很清楚：
  //   Business Insights（店铺自然流量）属于 **Marketing** 类，
  //   而 **ERP System** 类「不能获取」这一项。
  //   所以这两个端点归 MARKETING，不归 ERP ——
  //   归错了，拿 ERP 的令牌去调它，平台只会答「error_not_found」。
  //   （这正是实测到的：ERP 应用调它被拒，而路径本身是对的。）
  //
  // An application that has not had the permission pool turned on answers
  // "error_not_found" for them, which is why they are kept apart from the
  // endpoints that every application may call.
  //
  // ★ permissionPool 记的是「这个端点要哪个权限包」——
  //   有了它，被拒的时候才分得清：
  //   是路径写错了（该修），还是这个应用压根没这个权限（改代码改不掉）。
  // ★ Business Insights（店铺自然流量）归后台的 Marketing 类应用 ——
  //   官方 App Category 能力表：ERP System「不能获取」BI 流量，
  //   Marketing 才拿得到。系统里这个角色叫 STORE_OPS_BRAIN ——
  //   后台 App List 上它是 Live 2041936 / App Category: Marketing。
  //   （系统的 MARKETING 用的是 2045585，那是 Affiliate 类，拿不到。）
  // ★ 这个路径在平台上**不存在** ——
  //   逐个候选路径问过去，只有 get_marketing_hot_listing 答「端点存在」，
  //   其余全是 error_not_found（路径没有），而不是 error_api_permission
  //   （端点有、这个应用没权限）。
  //   ★ 官方公告（2026-09-24）里 Business Insights 只新增了
  //     v2.business_insights.get_marketing_hot_listing（Buybox / Hot Listing）。
  //   ★ 所以「店铺营业额·访客·转化率」这一项，
  //     **目前没有能取它的接口** ——
  //     库里那 93 天是卖家中心导出后导入的，不是 API 取的。
  //   ★ 保留这个定义，是为了让「这一项没有数」这件事有个明确的名字，
  //     而不是笼统地显示成「没同步」。
  //
  // ★★★ 2026-12-03 用真令牌实测过两个应用类别 ——
  //   Marketing 类（2041936，本应用的类别）：
  //     get_marketing_hot_listing → "This app type has no permission to this API."
  //     get_marketing_overview   → error_not_found
  //   ERP System 类（2045604）：
  //     get_marketing_hot_listing → 404（该区域没有这个端点）
  //     get_marketing_overview   → error_not_found
  //   ★ 官方公告写明这个接口的适用范围是 BR（巴西）——
  //     我们的店在印尼与马来西亚，所以拿不到。
  //   ★ 结论：**访客数据没有任何能取它的接口**，
  //     哪个应用类别都不行。这不是配置问题。
  marketingOverview: {
    app: 'STORE_OPS_BRAIN',
    method: 'POST',
    path: '/api/v2/business_insights/get_marketing_overview',
    permissionPool: 'BUSINESS_INSIGHTS',
    // ★ 平台上没有这个路径 —— 留着是为了把「没有这个接口」
    //   与「没有授权」「没同步」分开。
    //
    // ★ 2026-12-03/05 用真令牌实测：
    //   Marketing 类（2041936）→ error_not_found
    //   ERP System 类（2045604）→ error_not_found
    //   另 13 个候选「店铺流量」路径（get_shop_traffic / get_shop_analytics /
    //   get_shop_insights / get_traffic / get_shop_sales_performance /
    //   shop/get_shop_traffic / shop_analytics/* / insights/* …）
    //   —— 全部 error_not_found。
    //   → 平台上**真的没有面向单店的流量端点**。
    // ★ 而访客、浏览、点击、转化率**是拿得到的** ——
    //   走品牌主体那条路：
    //   /api/v2/principal/get_shop_sales_performance_detail
    //   用普通店铺令牌去问，平台答
    //   「There is no principal_id in query.」——
    //   端点是在的，只是缺了 Brand Portal 那一层授权。
    unavailable: 'NO_SUCH_ENDPOINT',
  },
  marketingHotListing: {
    app: 'STORE_OPS_BRAIN',
    method: 'POST',
    path: '/api/v2/business_insights/get_marketing_hot_listing',
    permissionPool: 'BUSINESS_INSIGHTS',
    // ★ 这是 Buybox（Hot Listing）的数据，不是访客 ——
    //   它给的是商品的曝光与点击，不是店的访客。
    // ★ 实测（2026-12-03/05，用真令牌）：
    //   Marketing 类应用 → "This app type has no permission to this API."
    //   ERP System 类应用 → 带 country=ID 时
    //     "invalid parameter, period does not exist"
    //     （14 种 period 取值 × 2 个日期窗口，全是这一句 —— 说明印尼没有 Buybox）
    //     带 country=BR 时 → ERROR_NOT_FOUND
    //   同族的两条 buybox 路径：ERP 类答 ERROR_SP_SERVICE_ROUTE_NOT_FOUND，
    //     Marketing 类答「This app type has no permission to this API.」
    //   → 两个类别都取不到。
    unavailable: 'APP_CATEGORY_HAS_NO_PERMISSION',
    note: '这个接口给的是 Buybox 商品数据，不是访客；而且适用范围是 BR，我们的店在印尼与马来西亚',
  },
  // The videos a shop published, and how they performed.
  //
  // These belong to the person behind the shop rather than to the shop
  // itself, so they are signed with the user's number and carry it.
  // The spelling of one of them is the platform's own.
  videoList: { app: 'VIDEO', method: 'GET', path: '/api/v2/video/get_video_list', identity: 'user' },
  videoOverviewPerformance: { app: 'VIDEO', method: 'GET', path: '/api/v2/video/get_overview_performance', identity: 'user' },
  videoMetricTrend: { app: 'VIDEO', method: 'GET', path: '/api/v2/video/get_metric_trend', identity: 'user' },
  videoPerformanceList: { app: 'VIDEO', method: 'GET', path: '/api/v2/video/get_video_performance_list', identity: 'user' },
  videoProdcutPerformanceList: { app: 'VIDEO', method: 'GET', path: '/api/v2/video/get_prodcut_performance_list', identity: 'user' },
  // The livestreams: the sessions themselves, and what came of them.
  //
  // ★ 平台上**没有**「列出这家店播过哪几场」的端点 ——
  //   2026-12-05 用真令牌把候选路径逐个问过去：
  //   /api/v2/livestream/get_session_list         → 404 error_not_found
  //   /api/v2/livestream/get_live_session_list     → 404 error_not_found
  //   /api/v2/livestream/get_shop_live_session_list→ 404 error_not_found
  //   /api/v2/live/get_session_list                → 404 error_not_found
  //   /api/v2/video/get_live_session_list          → 404 error_not_found
  //   而 get_session_detail / get_session_metric / get_video_list
  //   答的是「Partner_id is invalid」——
  //   那是签名参数不对，不是路径不存在，**说明端点是在的**。
  // ★ 所以直播应用只能按 session_id 查单场，
  //   拿不到「这家店播过哪几场」这个列表。
  //   店铺的直播总览要走 Brand Portal 的
  //   /api/v2/principal/get_shop_livestream_performance。
  liveSessionList: {
    app: 'ONLINE',
    method: 'GET',
    path: '/api/v2/livestream/get_session_list',
    identity: 'user',
    unavailable: 'NO_SUCH_ENDPOINT',
    unavailableReason: 'NO_SUCH_ENDPOINT',
    note: '平台上没有列出直播会话的端点；直播应用只能按 session_id 查单场。店铺直播总览要走 Brand Portal 的 get_shop_livestream_performance',
  },
  liveSessionMetric: { app: 'ONLINE', method: 'GET', path: '/api/v2/livestream/get_session_metric', identity: 'user' },
  // 店铺评分与履约质量。ERP System 类应用才有这个权限 —— 广告类应用调它会被拒。
  accountHealth: { app: 'ERP', method: 'GET', path: '/api/v2/account_health/get_shop_performance' },
  // 罚分、处罚、有问题的商品、迟发订单：绩效与违规这一块。
  penaltyPointHistory: { app: 'ERP', method: 'GET', path: '/api/v2/account_health/get_penalty_point_history' },
  punishmentHistory: { app: 'ERP', method: 'GET', path: '/api/v2/account_health/get_punishment_history' },
  listingsWithIssues: { app: 'ERP', method: 'GET', path: '/api/v2/account_health/get_listings_with_issues' },
  lateOrders: { app: 'ERP', method: 'GET', path: '/api/v2/account_health/get_late_orders' },
  // 某个指标背后具体是哪些订单、什么原因码。指标本身只给比例，明细给原因。
  metricSourceDetail: { app: 'ERP', method: 'GET', path: '/api/v2/account_health/get_metric_source_detail' },

  // ── 联盟营销（AMS）──────────────────────────────────────────────────
  // 只有 Affiliate Marketing Solution 类应用能调这组接口。绩效、转换
  // 报告和对账账单都在这里 —— 佣金和投产比不必再从卖家中心导出了。
  amsPerformanceUpdateTime: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_performance_data_update_time' },
  amsShopPerformance: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_shop_performance' },
  amsProductPerformance: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_product_performance' },
  amsAffiliatePerformance: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_affiliate_performance' },
  amsContentPerformance: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_content_performance' },
  amsCampaignKeyMetrics: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_campaign_key_metrics_performance' },
  amsOpenCampaignPerformance: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_open_campaign_performance' },
  amsTargetedCampaignPerformance: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_targeted_campaign_performance' },
  amsConversionReport: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_conversion_report' },
  amsValidationList: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_validation_list' },
  amsValidationReport: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_validation_report' },
  amsOpenCampaignAddedProduct: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_open_campaign_added_product' },
  amsOpenCampaignNotAddedProduct: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_open_campaign_not_added_product' },
  amsTargetedCampaignAddableProduct: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_targeted_campaign_addable_product_list' },
  amsTargetedCampaignList: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_targeted_campaign_list' },
  amsTargetedCampaignSettings: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_targeted_campaign_settings' },
  amsAutoAddNewProductToggleStatus: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_auto_add_new_product_toggle_status' },
  amsShopSuggestedRate: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_shop_suggested_rate' },
  amsRecommendedAffiliateList: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_recommended_affiliate_list' },
  amsManagedAffiliateList: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_managed_affiliate_list' },
  amsQueryAffiliateList: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/query_affiliate_list' },
  amsOptimizationSuggestionProduct: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/get_optimization_suggestion_product' },
  amsBatchProductsSuggestedRate: { app: 'MARKETING', method: 'GET', path: '/api/v2/ams/batch_get_products_suggested_rate' },

  // ── 视频与直播──────────────────────────────────────────────────────
  // ★ 短视频归 Shopee Video Management 类，直播归 Livestream Management 类 ——
  //   两者是不同的应用类别，所以是两个 partner、两把钥匙、两个令牌。
  //   （这里以前写了两个同名的键，后写的把前写的盖掉了 ——
  //     于是直播的端点悄悄变成了短视频的。）
  shopLiveSessionList: { app: 'ONLINE', method: 'GET', path: '/api/v2/live/get_live_session_list' },

  // ── 线上店铺────────────────────────────────────────────────────────
  onlineShopList: { app: 'ONLINE', method: 'GET', path: '/api/v2/online/get_online_shop_list' },

  // ── 运营大脑与订单分析──────────────────────────────────────────────
  storeOpsBrainOverview: { app: 'STORE_OPS_BRAIN', method: 'GET', path: '/api/v2/store_ops_brain/get_overview' },
  orderAnalysis: { app: 'ORDER_ANALYSIS', method: 'GET', path: '/api/v2/order_analysis/get_order_analysis' },
});

const SYNC_POLICY = Object.freeze({
  adsCampaignIds: { minutes: 60 },
  adsCampaignSettings: { minutes: 60 },
  adsGmsCampaignPerformance: { minutes: 60, refreshDays: 7 },
  adsGmsItemPerformance: { minutes: 60, refreshDays: 7 },
  adsDailyPerformance: { minutes: 60, refreshDays: 7 },
  adsHourlyPerformance: { minutes: 60, refreshDays: 2 },
  adsRecommendedRoi: { minutes: 1440 },
  products: { minutes: 360 },
  productBaseInfo: { minutes: 360 },
  productModels: { minutes: 360 },
  productPromotions: { minutes: 60 },
  productExtraInfo: { minutes: 360 },
  productComments: { minutes: 360 },
  orders: { minutes: 15, refreshDays: 15 },
  vouchers: { minutes: 60 },
  discounts: { minutes: 60 },
  returns: { minutes: 30 },
  shopInfo: { minutes: 1440 },
  shopSalesPerformance: { minutes: 1440 },
  accountHealth: { minutes: 360 },
  penaltyPointHistory: { minutes: 360 },
  listingsWithIssues: { minutes: 360 },
  lateOrders: { minutes: 360 },
  // 联盟绩效每天更新一次，账单也是。
  amsPerformanceUpdateTime: { minutes: 1440 },
  amsShopPerformance: { minutes: 360 },
  amsProductPerformance: { minutes: 360 },
  amsAffiliatePerformance: { minutes: 360 },
  amsContentPerformance: { minutes: 360 },
  amsCampaignKeyMetrics: { minutes: 360 },
  amsOpenCampaignPerformance: { minutes: 360 },
  amsConversionReport: { minutes: 360 },
  amsValidationList: { minutes: 1440 },
  amsValidationReport: { minutes: 1440 },
  amsOpenCampaignAddedProduct: { minutes: 1440 },
  amsOpenCampaignNotAddedProduct: { minutes: 1440 },
  amsTargetedCampaignAddableProduct: { minutes: 1440 },
  amsTargetedCampaignList: { minutes: 1440 },
  amsTargetedCampaignSettings: { minutes: 1440 },
  amsAutoAddNewProductToggleStatus: { minutes: 1440 },
  amsShopSuggestedRate: { minutes: 1440 },
  amsRecommendedAffiliateList: { minutes: 1440 },
  amsManagedAffiliateList: { minutes: 1440 },
  amsQueryAffiliateList: { minutes: 1440 },
  amsOptimizationSuggestionProduct: { minutes: 1440 },
  amsBatchProductsSuggestedRate: { minutes: 1440 },
  videoList: { minutes: 360 },
  liveSessionList: { minutes: 360 },
  onlineShopList: { minutes: 1440 },
  storeOpsBrainOverview: { minutes: 360 },
  orderAnalysis: { minutes: 360 },
});

module.exports = { ENDPOINTS, SYNC_POLICY };
