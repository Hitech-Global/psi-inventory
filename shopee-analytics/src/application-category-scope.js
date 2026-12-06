'use strict';

/**
 * Shopee 官方 App Category 能力边界表。
 *
 * ★ 这份数据的来源 —— 2026-12-06 拿到的官方对照表
 *   （App Category · 官方说明 · 核心用途 · 可获取&可操作数据 · 不能获取）。
 *   平台把授权按**应用类别**给，不按接口给：
 *   一个 ERP System 应用调 Business Insights，平台答「找不到」——
 *   不是路径错了，是这个类别的应用压根没有这一项。
 *
 * ★ 为什么要单独建这张表，而不是继续写在注释里 ——
 *   以前官方边界散落在 backend-applications.js 的注释与
 *   APPLICATION_LIMITS 那几个短句里，两处各写各的：
 *   · 注释里有 10 个类别，APPLICATION_LIMITS 里只有 7 个角色；
 *   · 注释里的「能拿什么」写得很全，「不能拿什么」只写了个大概；
 *   · 而 4 个类别（Product Management、Accounting And Finance、
 *     Consignment、Seller Logistics）压根没进过登记表 ——
 *     读者在后台看到这些类别，页面上却查不到它们是什么。
 *   → 现在两者合成一张表，**能拿什么**与**不能拿什么**逐类别齐全，
 *     并由应用映射自动对到页面上。
 *
 * ★ 官方表里的每一句都照抄，不改写 ——
 *   它是读者去后台申请时的凭据，
 *   改写就成了我们的话，而事实是平台定的。
 *
 * ★ 「可获取 & 可操作数据」这一列要特别当心 ——
 *   里面混着**读**（订单明细、报表）和**写**（批量刊登、启停广告、
 *   达人计划启停、短视频上传）。我们系统只读不写，
 *   但官方边界是按**能拿什么**说的，
 *   所以这一列照原文保留，由「已接入」那层去说我们实际接了哪些。
 */

/**
 * 官方 App Category 能力边界。
 *
 * canGet —— 官方写明的「可获取 & 可操作数据」。
 * cannotGet —— 官方写明的「❌ 不能获取」。
 */
const APPLICATION_CATEGORY_SCOPE = Object.freeze({
  'ERP System': Object.freeze({
    officialDescription: 'You are a tech vendor for Shopee sellers and your App manages key business processes.',
    purpose: '全链路 ERP（订单、商品、库存、物流、财务一体化）',
    canGet: Object.freeze([
      '订单', '商品 SKU', '库存', '物流面单', '退款退货', 'payout 账单',
      '买家基础订单信息', '批量刊登', '发货履约',
    ]),
    cannotGet: Object.freeze([
      'Business Insights 流量', '广告数据', 'AMS 联盟', '直播专属绩效',
    ]),
  }),
  'Product Management': Object.freeze({
    officialDescription: 'Your App aims to manage listing-related processes only.',
    purpose: '仅商品刊登管理',
    canGet: Object.freeze([
      '新增 / 编辑商品', '修改标题图片价格库存', '类目', '属性',
      '批量上架下架', '商品列表',
    ]),
    cannotGet: Object.freeze([
      '订单', '流量', '广告', '联盟', '直播数据',
    ]),
  }),
  'Order Management': Object.freeze({
    officialDescription: 'Your App aims to manage order and fulfillment-related processes only.',
    purpose: '仅订单履约',
    canGet: Object.freeze([
      '订单明细', '订单状态', '运单', 'RTS', '取消退款', '物流轨迹', '面单',
    ]),
    cannotGet: Object.freeze([
      '商品批量刊登', '流量', '广告', '联盟数据',
    ]),
  }),
  'Accounting And Finance': Object.freeze({
    officialDescription: 'Your App aims to manage accounting and reconciliation processes only.',
    purpose: '财务对账',
    canGet: Object.freeze([
      '平台拨款 Payout', '手续费', '佣金', '广告费扣款', '退款账单', '财务流水对账',
    ]),
    cannotGet: Object.freeze([
      '订单商品详情', '流量', '广告计划', '联盟', '直播',
    ]),
  }),
  'Marketing': Object.freeze({
    officialDescription: 'Your App aims to manage marketing-related processes only.',
    purpose: '店铺营销大盘（Business Insights）',
    canGet: Object.freeze([
      '全店 UV/PV', '曝光', '点击率', '转化率', '流量来源（搜索 / 推荐）',
      '店铺活动（bundle、折扣）', '店铺大盘报表',
    ]),
    cannotGet: Object.freeze([
      '付费广告明细', 'AMS 联盟佣金达人数据', '直播单独绩效',
    ]),
  }),
  'Ads Service': Object.freeze({
    officialDescription: 'Your App aims to manage seller paid Ads.',
    purpose: 'CPC 付费广告管理',
    canGet: Object.freeze([
      '广告计划 / 广告组 / 关键词', '花费', '曝光', '点击', '广告订单', 'ROAS',
      '启停广告', '出价调整', '广告小时报表',
    ]),
    cannotGet: Object.freeze([
      '自然流量 BI 大盘', '联盟达人数据', '普通订单库存',
    ]),
  }),
  'Consignment Service System': Object.freeze({
    officialDescription: 'App for Shopee Consignment Service',
    purpose: 'Shopee 代发托管专属（官方寄售业务）',
    canGet: Object.freeze([
      '寄售仓库存', '寄售订单', '寄售结算（很少用到）',
    ]),
    cannotGet: Object.freeze([
      '普通店铺订单', '广告', '营销流量',
    ]),
  }),
  'Seller Logistics': Object.freeze({
    officialDescription: 'For SPI developers only. Used for seller logistics quotation setup in Brazil.',
    purpose: 'SPI 物流服务商专用（仅巴西）',
    canGet: Object.freeze([
      '物流报价', '物流渠道配置', '第三方货代对接',
    ]),
    cannotGet: Object.freeze([
      '卖家自用 ERP 几乎不用这个类目',
    ]),
  }),
  'Livestream Management': Object.freeze({
    officialDescription: 'Your App aims to manage livestream only.',
    purpose: '直播管理',
    canGet: Object.freeze([
      '创建直播', '直播间商品', '直播基础观看 / 点击 / 成交',
      '直播场次管理', '直播回放信息',
    ]),
    cannotGet: Object.freeze([
      '店铺自然流量', 'CPC 广告', 'AMS 联盟佣金',
    ]),
  }),
  'Affiliate Marketing Solution Management': Object.freeze({
    officialDescription: 'Your App aims to manage affiliate marketing solution only.',
    purpose: 'AMS 达人联盟分销',
    canGet: Object.freeze([
      '联盟活动', '达人列表', '联盟渠道成交', '联盟佣金', '联盟报表', '达人计划启停',
    ]),
    cannotGet: Object.freeze([
      '店铺 BI 自然流量', '付费广告', '普通订单大盘',
    ]),
  }),
  'Shopee Video Management': Object.freeze({
    officialDescription: 'Your App aims to manage Shopee Video only.',
    purpose: '短视频管理',
    canGet: Object.freeze([
      '短视频上传', '视频列表', '视频基础播放数据', '视频商品挂载',
    ]),
    cannotGet: Object.freeze([
      '广告', '联盟', '订单', '店铺流量大盘',
    ]),
  }),
  'Brand Portal Service': Object.freeze({
    officialDescription: 'Your App aims to manage Brand Portal Service only.',
    purpose: '品牌后台品牌门户',
    canGet: Object.freeze([
      '品牌旗舰店权限', '品牌物料', '品牌活动', '品牌专属后台数据（品牌方使用）',
    ]),
    cannotGet: Object.freeze([
      '普通卖家订单广告流量数据',
    ]),
  }),
});

/**
 * 官方的 12 个类别，原样排列。
 *
 * ★ 顺序照官方表 —— 读者在自己的后台里看到的就是这个顺序，
 *   对不上号就等于没写。
 */
const APPLICATION_CATEGORY_ORDER = Object.freeze(Object.keys(APPLICATION_CATEGORY_SCOPE));

/**
 * 某个官方类别的边界。查不到就返回 null。
 */
function categoryScope(category) {
  const key = String(category || '').trim();
  if (!key) return null;
  const scope = APPLICATION_CATEGORY_SCOPE[key];
  if (!scope) return null;
  return {
    category: key,
    officialDescription: scope.officialDescription,
    purpose: scope.purpose,
    canGet: scope.canGet.slice(),
    cannotGet: scope.cannotGet.slice(),
  };
}

/**
 * 全部官方类别的边界，按官方顺序。
 */
function allCategoryScopes() {
  return APPLICATION_CATEGORY_ORDER
    .map(category => categoryScope(category))
    .filter(Boolean);
}

module.exports = {
  APPLICATION_CATEGORY_SCOPE,
  APPLICATION_CATEGORY_ORDER,
  categoryScope,
  allCategoryScopes,
};
