'use strict';

/**
 * Shop traffic funnel: one row per metric, one column per day.
 *
 * The shape follows the spreadsheet the team keeps by hand — metric names
 * down the left, dates across the top, and a change row above each of the
 * two headline numbers. What differs is that every metric here is derived
 * from a stored source, so a metric whose source has not been filled yet
 * reads as "no data" rather than as zero.
 *
 * That distinction matters. A funnel that shows zero visitors looks like a
 * shop with no traffic; a funnel that shows nothing tells the reader the
 * traffic data has not arrived. The second is true.
 */

const METRIC_GROUPS = [
  {
    key: 'change',
    label: '环比变化',
    labelEn: 'Change vs previous day',
    kind: 'change',
    rows: [
      { key: 'orderDelta', metric: 'order', label: 'Order 环比', labelEn: 'Order change' },
      { key: 'gmvDelta', metric: 'gmv', label: 'GMV 环比', labelEn: 'GMV change' },
    ],
  },
  {
    key: 'traffic',
    label: '流量漏斗',
    labelEn: 'Traffic funnel',
    kind: 'body',
    rows: [
      { key: 'visitor', label: 'Visitor', labelEn: 'Visitor', format: 'number' },
      { key: 'productViews', label: 'Product Views', labelEn: 'Product Views', format: 'number' },
      { key: 'productClicks', label: 'Product Clicks', labelEn: 'Product Clicks', format: 'number' },
      { key: 'ctr', label: 'CTR', labelEn: 'CTR', format: 'percent' },
      { key: 'order', label: 'Order', labelEn: 'Order', format: 'number' },
      { key: 'conversionRate', label: 'Conversion Rate', labelEn: 'Conversion Rate', format: 'percent' },
      { key: 'gmv', label: 'GMV', labelEn: 'GMV', format: 'money' },
    ],
  },
  {
    key: 'voucher',
    label: '优惠券与转化',
    labelEn: 'Voucher & conversion',
    kind: 'body',
    rows: [
      { key: 'unitsSold', label: 'Units Sold', labelEn: 'Units Sold', format: 'number' },
      { key: 'itemConversionRate', label: 'Item Conversion Rate', labelEn: 'Item Conversion Rate', format: 'percent' },
      { key: 'voucherSales', label: 'Voucher Sales', labelEn: 'Voucher Sales', format: 'money' },
      { key: 'voucherBuyers', label: 'Voucher Buyers', labelEn: 'Voucher Buyers', format: 'number' },
      { key: 'voucherUsageRate', label: 'Voucher Usage Rate', labelEn: 'Voucher Usage Rate', format: 'percent' },
      { key: 'voucherCir', label: 'Voucher Discount Rate', labelEn: 'Voucher Discount Rate', format: 'percent' },
      { key: 'voucherCost', label: 'Voucher Cost', labelEn: 'Voucher Cost', format: 'money' },
    ],
  },
  {
    key: 'livestream',
    label: '直播表现',
    labelEn: 'Livestream',
    kind: 'body',
    rows: [
      { key: 'liveSessions', label: 'Live Session', labelEn: 'Live Session', format: 'number' },
      { key: 'liveHours', label: 'Live Hour', labelEn: 'Live Hour', format: 'number' },
      { key: 'liveViewers', label: 'Live Viewer', labelEn: 'Live Viewer', format: 'number' },
      { key: 'liveViews', label: 'Live Views', labelEn: 'Live Views', format: 'number' },
      { key: 'liveConfirmedOrders', label: 'Live Order', labelEn: 'Live Order', format: 'number' },
      { key: 'liveConfirmedSales', label: 'Live GMV', labelEn: 'Live GMV', format: 'money' },
    ],
  },
  {
    key: 'shopHealth',
    label: '店铺健康',
    labelEn: 'Shop Health',
    kind: 'body',
    rows: [
      { key: 'shopRating', label: '店铺评分', labelEn: 'Shop Rating', format: 'number' },
      { key: 'returnRefundRate', label: '退货退款率', labelEn: 'Return & Refund Rate', format: 'percent' },
      { key: 'cancellationRate', label: '取消率', labelEn: 'Cancellation Rate', format: 'percent' },
      { key: 'lateShipmentRate', label: '迟发率', labelEn: 'Late Shipment Rate', format: 'percent' },
      { key: 'csatRate', label: '客服满意率', labelEn: 'CSAT', format: 'percent' },
    ],
  },
  {
    key: 'afterSales',
    label: '售后',
    labelEn: 'After-sales',
    kind: 'body',
    rows: [
      { key: 'refundOrder', label: 'Refund Order', labelEn: 'Refund Order', format: 'number' },
      { key: 'refundGmv', label: 'Refund GMV', labelEn: 'Refund GMV', format: 'money' },
      { key: 'cancelledOrder', label: 'Cancelled Order', labelEn: 'Cancelled Order', format: 'number' },
      { key: 'cancelledSales', label: 'Cancelled Sales', labelEn: 'Cancelled Sales', format: 'money' },
    ],
  },
  {
    key: 'advertising',
    label: '广告',
    labelEn: 'Advertising',
    kind: 'body',
    rows: [
      { key: 'adsExpense', label: 'Ads Expense', labelEn: 'Ads Expense', format: 'money' },
      { key: 'adsImpressions', label: 'Ads View', labelEn: 'Ads View', format: 'number' },
      { key: 'adsClicks', label: 'Ads Click', labelEn: 'Ads Click', format: 'number' },
      { key: 'adsCtr', label: 'Ads CTR', labelEn: 'Ads CTR', format: 'percent' },
      { key: 'adsCpc', label: 'Ads CPC', labelEn: 'Ads CPC', format: 'money' },
      { key: 'adsOrders', label: 'Ads Order', labelEn: 'Ads Order', format: 'number' },
      { key: 'adsGmv', label: 'Ads GMV', labelEn: 'Ads GMV', format: 'money' },
      { key: 'adsRoas', label: 'Ads ROI', labelEn: 'Ads ROI', format: 'number' },
      { key: 'adsOrderShare', label: 'Ads Order/Total Order', labelEn: 'Ads Order Share', format: 'percent' },
    ],
  },
  {
    key: 'affiliate',
    label: '联盟营销',
    labelEn: 'Affiliate marketing',
    kind: 'body',
    rows: [
      { key: 'affiliateGmv', label: 'AMS GMV', labelEn: 'AMS GMV', format: 'money' },
      { key: 'affiliateOrders', label: 'AMS Order', labelEn: 'AMS Order', format: 'number' },
      { key: 'affiliateCommission', label: 'AMS Commission', labelEn: 'AMS Commission', format: 'money' },
      { key: 'affiliateRoas', label: 'AMS ROI', labelEn: 'AMS ROI', format: 'number' },
      { key: 'affiliateFreeSamples', label: 'AMS Free Sample', labelEn: 'AMS Free Sample', format: 'number' },
      { key: 'affiliateContentViews', label: 'AMS Content Views', labelEn: 'AMS Content Views', format: 'number' },
      { key: 'affiliateContentViewers', label: 'AMS Content Viewers', labelEn: 'AMS Content Viewers', format: 'number' },
      { key: 'affiliateProductClicks', label: 'AMS Product Clicks', labelEn: 'AMS Product Clicks', format: 'number' },
    ],
  },
];

/**
 * 每个指标依赖哪个数据源组 —— 缺口标记按这个键去查当天的状态。
 *
 * 只有这三类能被明确归因：店铺健康（ERP 端点不给历史）、
 * 访客与直播（只有 Brand Portal 给）。广告、订单、售后这些留着
 * 普通的「—」，免得把「那天没广告花费」也说成缺数据。
 */
const METRIC_FLAG_KEYS = Object.freeze({
  visitor: 'visitor',
  productViews: 'visitor',
  productClicks: 'visitor',
  ctr: 'visitor',
  conversionRate: 'visitor',
  unitsSold: 'visitor',
  itemConversionRate: 'visitor',
  voucherSales: 'visitor',
  voucherBuyers: 'visitor',
  voucherUsageRate: 'visitor',
  voucherCir: 'visitor',
  voucherCost: 'visitor',
  shopRating: 'shopHealth',
  returnRefundRate: 'shopHealth',
  cancellationRate: 'shopHealth',
  lateShipmentRate: 'shopHealth',
  csatRate: 'shopHealth',
  liveSessions: 'livestream',
  liveHours: 'livestream',
  liveViewers: 'livestream',
  liveViews: 'livestream',
  liveConfirmedOrders: 'livestream',
  liveConfirmedSales: 'livestream',
  // ★ 联盟营销这一组：平台还没结算的那几天不是漏抓，
  //   格子要写明「待结算」，不能留一个会被读成 0 的「—」。
  affiliateGmv: 'affiliate',
  affiliateOrders: 'affiliate',
  affiliateCommission: 'affiliate',
  affiliateRoas: 'affiliate',
  affiliateFreeSamples: 'affiliate',
  affiliateContentViews: 'affiliate',
  affiliateContentViewers: 'affiliate',
  affiliateProductClicks: 'affiliate',
});

/**
 * Metrics that need a source that has not been filled in to show anything.
 *
 * The wording says where the figures come from and how to get them, because
 * a reader looking at a blank row should not have to work out whether the
 * data is missing because it was never fetched or because it was fetched
 * and came back empty.
 */
/**
 * 每一组数是怎么来的。
 *
 * ★ 「来自后台的 Marketing 应用」这句话只说了**哪个报表**，
 *   没说这个报表是应用同步来的，还是从卖家中心导出后导入的 ——
 *   而这两者的覆盖面差得很远：
 *   同步的每天都有，导入的只到导入那天为止。
 *
 * ★ 所以每一组数还要标出取数方式：
 *   'api'    —— 应用同步取得，会自己更新
 *   'import' —— 卖家中心导出后导入，只到导入那天
 *
 * ★ 而实际是哪种，**不能写死** ——
 *   同一个报表，这家店是同步来的，那家是导入的，
 *   甚至同一家店过一阵子就从同步变成了导入。
 *   所以这里写的是「默认是什么」，
 *   实际的那一家由调用方按写入痕迹判定后覆盖。
 */
const SOURCE_FETCH = {
  // ★ 访客这一组 —— 平台**没有面向单店的接口**能取它
  //   （2026-12-05 用真令牌把 15 个候选路径都问过，全是 error_not_found）。
  // ★ 但它**不是只能手工导入** ——
  //   它来自**品牌主体**那条路：
  //   /api/v2/principal/get_shop_sales_performance_detail
  //   （unique_visitors / product_views / product_clicks /
  //    item_conversion_rate / order_conversion_rate）。
  // ★ 所以默认值仍是 'import'：Brand Portal 还没授权之前，
  //   这一组确实只有导入的数据。授权之后由调用方按写入痕迹覆盖成 'api'。
  visitor: 'import',
  productViews: 'import',
  productClicks: 'import',
  ctr: 'import',
  conversionRate: 'import',
  unitsSold: 'import',
  itemConversionRate: 'import',
  voucherSales: 'import',
  voucherBuyers: 'import',
  voucherUsageRate: 'import',
  voucherCir: 'import',
  voucherCost: 'import',
  // ★ 销售额与取消金额是**订单接口**给的（漏斗里 gmv 优先用
  //   品牌主体的 sales，没有品牌数据时退回订单金额）。
  //   以前这里写的是「导入」，那是把「访客那一组」的来路
  //   顺手带到了销售额上 —— 实际上订单接口一直在给数。
  gmv: 'api',
  cancelledSales: 'api',
  // 广告 —— 广告接口按天取，会自己更新。
  adsExpense: 'api',
  adsImpressions: 'api',
  adsClicks: 'api',
  adsCtr: 'api',
  adsCpc: 'api',
  adsOrders: 'api',
  adsGmv: 'api',
  adsRoas: 'api',
  adsOrderShare: 'api',
  // 联盟 —— AMS 应用接口同步。
  //
  // ★ 2026-12-05 改了：以前写的是 'import'（卖家中心导出），
  //   因为那时 AMS 应用没授权。
  //   ★ 授权之后实测：AMS 模块的端点全部可用
  //     （get_shop_performance / get_affiliate_performance /
  //      get_content_performance / get_conversion_report），
  //     答的是「参数不对」而不是「这个应用类别没权限」。
  //   → 所以现在是从接口同步的，会自己更新。
  affiliateGmv: 'api',
  affiliateOrders: 'api',
  affiliateCommission: 'api',
  affiliateRoas: 'api',
  affiliateFreeSamples: 'api',
  affiliateContentViews: 'api',
  affiliateContentViewers: 'api',
  affiliateProductClicks: 'api',
  // 退货与店铺健康 —— ERP 应用同步。
  refundOrder: 'api',
  refundGmv: 'api',
  shopRating: 'api',
  returnRefundRate: 'api',
  cancellationRate: 'api',
  lateShipmentRate: 'api',
  csatRate: 'api',
  // 直播与视频 —— 各自的应用同步。
  liveSessions: 'api',
  liveHours: 'api',
  liveViews: 'api',
  liveViewers: 'api',
  liveConfirmedOrders: 'api',
  liveConfirmedSales: 'api',
};

const SOURCE_LABELS = {
  // ★ 访客这一组 —— 平台上没有面向单店的接口，
  //   但**品牌主体（Brand Portal）那一类应用有**：
  //   /api/v2/principal/get_shop_sales_performance_detail
  //   → unique_visitors / product_views / product_clicks /
  //     item_conversion_rate / order_conversion_rate
  //   ★ 在 Brand Portal 授权之前，这一组只有卖家中心导入的数据；
  //     授权之后就不用再导了。
  // ★ 「Business Insights」是卖家中心里那张表的真名 ——
  //   读者在卖家中心里找得到它，所以留着。
  visitor: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  productViews: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  productClicks: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  ctr: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  conversionRate: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  unitsSold: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  itemConversionRate: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  voucherSales: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  voucherBuyers: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  voucherUsageRate: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  voucherCir: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  voucherCost: '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）',
  adsExpense: '广告数据（Shopee 广告接口，按天）',
  adsImpressions: '广告数据（Shopee 广告接口，按天）',
  adsClicks: '广告数据（Shopee 广告接口，按天）',
  adsCtr: '广告数据（Shopee 广告接口，按天）',
  adsCpc: '广告数据（Shopee 广告接口，按天）',
  adsOrders: '广告数据（Shopee 广告接口，按天）',
  adsGmv: '广告数据（Shopee 广告接口，按天）',
  adsRoas: '广告数据（Shopee 广告接口，按天）',
  adsOrderShare: '广告数据（Shopee 广告接口，按天）',
  affiliateGmv: '联盟营销数据（AMS 应用接口，按天）',
  affiliateOrders: '联盟营销数据（AMS 应用接口，按天）',
  affiliateCommission: '联盟营销数据（AMS 应用接口，按天）',
  affiliateRoas: '联盟营销数据（AMS 应用接口，按天）',
  affiliateFreeSamples: '联盟营销数据（AMS 应用接口，按天）',
  affiliateContentViews: '联盟营销数据（AMS 应用接口，按天）',
  affiliateContentViewers: '联盟营销数据（AMS 应用接口，按天）',
  affiliateProductClicks: '联盟营销数据（AMS 应用接口，按天）',
  refundOrder: '退货数据（ERP 退货接口）',
  refundGmv: '退货数据（ERP 退货接口）',
  shopRating: '店铺健康（ERP 店铺表现接口）',
  returnRefundRate: '店铺健康（ERP 店铺表现接口）',
  cancellationRate: '店铺健康（ERP 店铺表现接口）',
  lateShipmentRate: '店铺健康（ERP 店铺表现接口）',
  csatRate: '店铺健康（ERP 店铺表现接口）',
  // ★ 销售额与取消金额来自**订单接口**（按天同步）；
  //   接入品牌主体之后，销售额会以品牌口径（sales）为准。
  gmv: '销售额（订单接口，按天；接入品牌主体后以品牌口径为准）',
  cancelledSales: '销售额（订单接口，按天）',
  liveSessions: '直播表现（Brand Portal 店铺直播表现接口）',
  liveHours: '直播表现（Brand Portal 店铺直播表现接口）',
  liveViews: '直播表现（Brand Portal 店铺直播表现接口）',
  liveViewers: '直播表现（Brand Portal 店铺直播表现接口）',
  liveConfirmedOrders: '直播表现（Brand Portal 店铺直播表现接口）',
  liveConfirmedSales: '直播表现（Brand Portal 店铺直播表现接口）',
};

/**
 * What to do about a source that is not filled in. The two gaps have
 * different remedies, and the page says which is which.
 */
const SOURCE_ACTIONS = {
  // ★ 访客这一组：平台上**没有面向单店的接口**能取它
  //   （2026-12-05 用真令牌把 15 个候选路径都问过，全是 error_not_found）。
  // ★ 但它**不是只能手工导入** —— 品牌主体（Brand Portal）那一类应用有：
  //   /api/v2/principal/get_shop_sales_performance_detail
  //   → unique_visitors / product_views / product_clicks /
  //     item_conversion_rate / order_conversion_rate
  '店铺访客数据（品牌主体的销售表现明细接口；未接品牌应用时为卖家中心 Business Insights 报表导入）':
    '访客、浏览、点击与转化率来自**品牌主体（Brand Portal）**那一类应用的销售表现明细接口 '
    + '（v2.principal.get_shop_sales_performance_detail，官方公告写明 Indonesia 在支持站点内）—— '
    + '在「平台接入」页给「Shopee Brand Portal」点一次「连接」完成授权后，'
    + '同步与回填会自动带出这一组，不用再手工导入。'
    + '（平台没有面向单店的访客接口：15 个候选路径实测全是「没有这个接口」。'
    + '在这家店接品牌应用之前，只能从卖家中心导出「店铺数据（Shop Statistics）」报表后带进来 —— '
    + '在「数据状态」页点「导入访客数据」，可以一次选好几份，文件会按文件名自动认店。）',
  '销售额（订单接口，按天；接入品牌主体后以品牌口径为准）':
    '销售额与取消金额由订单接口按天给出。接入品牌主体之后，销售额会改用品牌口径（sales）。',
  '销售额（订单接口，按天）':
    '取消金额由订单接口按天给出 —— 订单被取消时的那部分金额。',
  '退货数据（ERP 退货接口）':
    'ERP 退货接口已接入；在「店铺诊断」页点击「连接 ERP」完成授权后，'
    + '同步与回填会自动带出退货数据。若已回填而当期返回 0 条，说明该店这段区间确实没有退货。',
  '直播表现（Brand Portal 店铺直播表现接口）':
    '在「平台接入」页给「Shopee Brand Portal」点一次「连接」完成授权后，'
    + '同步与回填会自动带出直播场次、直播时长、观看人数与直播成交额。'
    + '（后台的 Livestream 应用管的是**自己的直播间**——开播、挂商品、看实时点赞；'
    + '它没有「列出所有直播场次」的接口，所以店铺层面的直播表现取自 Brand Portal。）',
  '店铺健康（ERP 店铺表现接口）':
    'ERP 店铺表现接口已接入；在「店铺接口」页点击「连接 ERP」完成授权后，'
    + '同步会带出店铺评分与履约质量（发货时效、取消率、退货退款率、客服满意率）。'
    + '若其中某几项为空而店铺评分有值，说明是这家店在平台侧返回的该项为 null，不是接口没接。',
  '广告数据（Shopee 广告接口，按天）':
    '在「广告诊断」页同步广告数据后，这里会带出曝光、点击、花费、成交与投产比。',
  '联盟营销数据（AMS 应用接口，按天）':
    '联盟营销（Affiliate）应用接口已接入并每天同步，带出达人带来的销售、订单、佣金、投产比，'
    + '以及内容播放与商品点击。'
    + '★ 但 AMS Free Sample 与 AMS Content Viewers 这两项，'
    + '平台**根本不提供** —— 它给的是播放量，不是观看人数；也没有免费样品这一口径。'
    + '这两项会一直显示「—」，不是同步没跑到。',
};

/**
 * 缺口按「能不能补、为什么空」分类 —— 不再把所有空格笼统说成「尚未就绪」。
 *   platform_unavailable : 平台根本没有这个口径，永远拿不到；
 *   shop_not_reported    : 接口已接入，但该店这一项平台返回 null；
 *   genuine_zero         : 接口已回填覆盖当前区间，平台确实返回 0 条记录；
 *   authorization_needed : 还缺对应应用授权，授权后系统可自动补；
 *   not_ready            : 其他尚未就绪。
 */
const GAP_KIND_LABELS = Object.freeze({
  platform_unavailable: '平台不提供',
  shop_not_reported: '该店平台未返回',
  genuine_zero: '已同步 · 零退货',
  authorization_needed: '待授权',
  not_ready: '尚未就绪',
});

const METRIC_GAP_KINDS = Object.freeze({
  visitor: 'authorization_needed',
  productViews: 'authorization_needed',
  productClicks: 'authorization_needed',
  ctr: 'authorization_needed',
  conversionRate: 'authorization_needed',
  liveSessions: 'authorization_needed',
  liveHours: 'authorization_needed',
  liveViewers: 'authorization_needed',
  liveViews: 'authorization_needed',
  liveConfirmedOrders: 'authorization_needed',
  liveConfirmedSales: 'authorization_needed',
  affiliateFreeSamples: 'platform_unavailable',
  affiliateContentViewers: 'platform_unavailable',
  returnRefundRate: 'shop_not_reported',
  cancellationRate: 'shop_not_reported',
  lateShipmentRate: 'shop_not_reported',
  csatRate: 'shop_not_reported',
  refundOrder: 'returns',
  refundGmv: 'returns',
});

const GAP_KIND_ACTIONS = Object.freeze({
  platform_unavailable: '【平台不提供】AMS Free Sample 与 AMS Content Viewers 这两项平台根本没有对应口径：'
    + 'AMS 只给内容播放量（Content Views）与商品点击，不给观看人数，也没有免费样品数。'
    + '联盟营销接口已接入并每天同步，这两行会一直显示「—」，不是同步没跑到。',
  shop_not_reported: '【该店平台未返回】ERP 店铺表现接口已接入并每天同步（店铺评分、响应率等指标已正常展示），'
    + '但这家店在接口返回的 metric_list 里这几项的 current_period 为 null（其他店铺同一接口有值），'
    + '卖家中心同样显示「-」，不是授权或同步问题；'
    + '该端点只给「当期 / 上期」滚动读数、不接日期参数、不保存历史，历史无法回溯，系统补不回。',
  genuine_zero: '【已同步 · 真实零退货】ERP 退货接口已接入，且已回填覆盖当前日期区间，'
    + '平台返回 0 条退货记录。页面保留「—」而不是写 0，以免与「尚未同步」混淆；'
    + '这家店在当前区间确实没有退货。',
});

/** 客服满意率为 null 时补充平台计算口径，说明为什么这家店没有数。 */
const CSAT_MISSING_NOTE = '★ 客服满意率（CSAT）按 Shopee 口径为近 30 天聊天满意度评价中「Good」的占比'
  + '（Good ÷ Good/Average/Bad 评价总数），每天刷新；'
  + '这家店近 30 天没有买家给出的有效聊天评价样本、分母为 0，平台无法计算，因此返回 null'
  + '（只与 FAQ / AI 助手互动也不会产生满意度评分）。';

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function divide(numerator, denominator) {
  if (numerator === null || denominator === null) return null;
  if (!denominator) return null;
  return numerator / denominator;
}

/**
 * Turn one raw day into the metric values the table shows.
 *
 * `bi` is the shop's own reporting row and `orders` is what the order
 * records say. Where both exist for the same number they are kept apart
 * rather than blended, because they do not measure quite the same thing:
 * the shop total counts everything the shop sold, the order records count
 * what was actually placed. The reader is shown the shop total when there
 * is one and falls back to the order records otherwise.
 */
function buildDayMetrics(row = {}, sources = {}) {
  // A source that has nothing in it at all is not a day of zero. The
  // flags say whether the source has been filled in for this shop, which is
  // a different question from whether it has anything for a particular day.
  const shopReportFilled = sources.shopReport !== false;
  const returnsFilled = sources.returns !== false;
  const livestreamFilled = sources.livestream !== false;
  const shopHealthFilled = sources.shopHealth !== false;
  // The affiliate figures come from a report read out of the seller centre,
  // so until that has been read there is nothing to say — which is not the
  // same as saying the affiliate brought nothing.
  const affiliateFilled = sources.affiliate !== false;
  // Orders may be recorded with a number and a state but no amount, in
  // which case there is no sales figure to report.
  const orderAmountsFilled = sources.orderAmounts !== false;

  const biSales = shopReportFilled ? toNumber(row.sales) : null;
  const biOrders = shopReportFilled ? toNumber(row.orders) : null;
  const orderGmv = orderAmountsFilled ? toNumber(row.orderGmv) : null;
  const paidOrders = toNumber(row.paidOrders);

  const gmv = biSales !== null ? biSales : orderGmv;
  const order = biOrders !== null ? biOrders : paidOrders;

  const productViews = shopReportFilled ? toNumber(row.productViews) : null;
  const productClicks = shopReportFilled ? toNumber(row.productClicks) : null;
  const visitor = shopReportFilled ? toNumber(row.uniqueVisitors) : null;

  const reportedConversion = shopReportFilled ? toNumber(row.orderConversionRate) : null;
  const conversionRate = reportedConversion !== null
    ? reportedConversion
    : divide(order, visitor);

  return {
    visitor,
    productViews,
    productClicks,
    ctr: divide(productClicks, productViews),
    order,
    conversionRate,
    gmv,
    unitsSold: shopReportFilled ? toNumber(row.unitsSold) : null,
    itemConversionRate: shopReportFilled ? toNumber(row.itemConversionRate) : null,
    voucherSales: shopReportFilled ? toNumber(row.voucherSales) : null,
    voucherBuyers: shopReportFilled ? toNumber(row.voucherBuyers) : null,
    voucherUsageRate: shopReportFilled ? toNumber(row.voucherUsageRate) : null,
    voucherCir: shopReportFilled ? toNumber(row.voucherCir) : null,
    voucherCost: shopReportFilled ? toNumber(row.voucherCost) : null,
    refundOrder: returnsFilled ? toNumber(row.refundOrders) : null,
    refundGmv: returnsFilled ? toNumber(row.refundAmount) : null,
    cancelledOrder: toNumber(row.cancelledOrders),
    cancelledSales: orderAmountsFilled ? toNumber(row.cancelledSales) : null,
    adsExpense: toNumber(row.adsExpense),
    adsImpressions: toNumber(row.adsImpressions),
    adsClicks: toNumber(row.adsClicks),
    adsGmv: toNumber(row.adsGmv),
    adsOrders: toNumber(row.adsOrders),
    adsCtr: divide(toNumber(row.adsClicks), toNumber(row.adsImpressions)),
    adsCpc: divide(toNumber(row.adsExpense), toNumber(row.adsClicks)),
    adsRoas: divide(toNumber(row.adsGmv), toNumber(row.adsExpense)),
    adsOrderShare: divide(toNumber(row.adsOrders), order),
    affiliateGmv: affiliateFilled ? toNumber(row.affiliateGmv) : null,
    affiliateOrders: affiliateFilled ? toNumber(row.affiliateOrders) : null,
    affiliateUnits: affiliateFilled ? toNumber(row.affiliateUnits) : null,
    affiliateContentViews: affiliateFilled ? toNumber(row.affiliateContentViews) : null,
    affiliateContentViewers: affiliateFilled ? toNumber(row.affiliateContentViewers) : null,
    affiliateProductClicks: affiliateFilled ? toNumber(row.affiliateProductClicks) : null,
    affiliateCommission: affiliateFilled ? toNumber(row.affiliateCommission) : null,
    affiliateFreeSamples: affiliateFilled ? toNumber(row.affiliateFreeSamples) : null,
    affiliateRoas: affiliateFilled
      ? divide(toNumber(row.affiliateGmv), toNumber(row.affiliateCommission)) : null,
    shopRating: shopHealthFilled ? toNumber(row.shopRating) : null,
    returnRefundRate: shopHealthFilled ? toNumber(row.returnRefundRate) : null,
    cancellationRate: shopHealthFilled ? toNumber(row.cancellationRate) : null,
    lateShipmentRate: shopHealthFilled ? toNumber(row.lateShipmentRate) : null,
    csatRate: shopHealthFilled ? toNumber(row.csatRate) : null,
    responseRate: shopHealthFilled ? toNumber(row.responseRate) : null,
    preparationTime: shopHealthFilled ? toNumber(row.preparationTime) : null,
    liveSessions: livestreamFilled ? toNumber(row.liveSessions) : null,
    liveHours: livestreamFilled ? toNumber(row.liveHours) : null,
    liveViews: livestreamFilled ? toNumber(row.liveViews) : null,
    liveViewers: livestreamFilled ? toNumber(row.liveViewers) : null,
    liveConfirmedOrders: livestreamFilled ? toNumber(row.liveConfirmedOrders) : null,
    liveConfirmedSales: livestreamFilled ? toNumber(row.liveConfirmedSales) : null,
  };
}

/**
 * Change against the day before. A rise is positive, a fall negative.
 *
 * When either side is missing the change is unknown rather than zero, and
 * when the earlier day was zero the change is unknown too — a jump from
 * nothing is not a percentage.
 */
function computeChange(current, previous) {
  if (current === null || current === undefined) return null;
  if (previous === null || previous === undefined) return null;
  if (previous === 0) return null;
  return (current - previous) / Math.abs(previous);
}

/**
 * Build the table body: metric rows in display order, each holding one
 * value per day, plus the change row for the two headline numbers.
 */
function buildFunnelRows(dailyRows = [], sources = {}) {
  const days = dailyRows.map(row => ({
    eventDate: String(row.eventDate).slice(0, 10),
    metrics: buildDayMetrics(row, sources),
  }));

  const rows = [];
  for (const group of METRIC_GROUPS) {
    for (const definition of group.rows) {
      if (group.kind === 'change') {
        const values = days.map((day, index) => {
          const current = day.metrics[definition.metric];
          const previous = index > 0 ? days[index - 1].metrics[definition.metric] : null;
          return computeChange(current, previous);
        });
        rows.push({
          key: definition.key,
          label: definition.label,
          labelEn: definition.labelEn,
          group: group.key,
          groupLabel: group.label,
          groupLabelEn: group.labelEn,
          kind: 'change',
          format: 'percent',
          values,
        });
        continue;
      }

      const values = days.map(day => day.metrics[definition.key]);
      rows.push({
        key: definition.key,
        label: definition.label,
        labelEn: definition.labelEn,
        group: group.key,
        groupLabel: group.label,
        groupLabelEn: group.labelEn,
        kind: 'body',
        format: definition.format,
        values,
        source: SOURCE_LABELS[definition.key] || null,
        // 缺口标记按这个键查当天状态；没有明确归因的指标保持「—」。
        flagKey: METRIC_FLAG_KEYS[definition.key] || null,
        // ★ 这一组数是同步来的还是导进来的 ——
        //   默认按来源写的那一种，
        //   调用方按写入痕迹判定后可以覆盖它。
        fetch: SOURCE_FETCH[definition.key] || null,
      });    }
  }

  return { dates: days.map(day => day.eventDate), rows };
}

/**
 * Which metrics have no source filled in. The page says so out loud rather
 * than leaving blank cells to be puzzling.
 */
function missingSources(rows = [], sources = {}) {
  // 同一个来源往往对应多行（如品牌主体接口同时给访客、销量与券指标）。
  // 只要这个来源里有一行拿到了数，就说明来源已到达，不能再把同来源
  // 其它暂时为空的指标混进「来源缺失」里误导读者。
  const arrived = new Set();
  for (const row of rows) {
    if (row.source && row.values.some(value => value !== null)) arrived.add(row.source);
  }
  const missing = new Map();
  for (const row of rows) {
    if (!row.source || arrived.has(row.source)) continue;
    missing.set(row.source, (missing.get(row.source) || []).concat(row));
  }
  return [...missing.entries()].map(([source, emptyRows]) => {
    const kinds = new Set(emptyRows.map(row => {
      const byMetric = METRIC_GAP_KINDS[row.key];
      if (byMetric === 'returns') return sources.returnsBackfilled ? 'genuine_zero' : 'not_ready';
      if (byMetric === 'shop_not_reported' && sources.shopHealth !== false) return 'shop_not_reported';
      return byMetric || 'not_ready';
    }));
    // 同一来源下若只有一种具体原因，就给精确分类；
    // 未单独分类的指标（not_ready）不淹没已经查明的平台/店铺原因。
    const specific = [...kinds].filter(item => item !== 'not_ready');
    const kind = specific.length === 1 ? specific[0] : 'not_ready';
    const baseAction = GAP_KIND_ACTIONS[kind] || SOURCE_ACTIONS[source] || null;
    const action = kind === 'shop_not_reported' && emptyRows.some(row => row.key === 'csatRate')
      ? `${baseAction || ''}${CSAT_MISSING_NOTE}`
      : baseAction;
    return {
      source,
      metrics: emptyRows.map(row => row.label),
      kind,
      kindLabel: GAP_KIND_LABELS[kind] || GAP_KIND_LABELS.not_ready,
      action,
    };
  });
}

module.exports = {
  METRIC_GROUPS,
  METRIC_FLAG_KEYS,
  SOURCE_LABELS,
  SOURCE_FETCH,
  SOURCE_ACTIONS,
  GAP_KIND_LABELS,
  GAP_KIND_ACTIONS,
  buildDayMetrics,
  buildFunnelRows,
  computeChange,
  divide,
  missingSources,
  toNumber,
};
