'use strict';

/**
 * 应用能拿到什么 —— 按 Shopee 官方的 App Category 能力表。
 *
 * ★ 为什么要有这张表 ——
 *   平台的授权是按「应用类别」给的，不按接口给。
 *   一个 ERP System 应用调 Business Insights，平台会答「找不到」——
 *   不是路径错了，是这个类别的应用压根没有这一项。
 *
 * ★ 于是有两件事必须分开 ——
 *   「这个应用能不能拿到」是平台定的事实，跟有没有授权无关；
 *   「我们拿到了没有」是我们自己的同步状况。
 *   以前这两件事混在一张表里，读者只看到满屏的横杠，
 *   不知道缺的是授权还是同步 —— 有的甚至两者都不是，
 *   而是这个类别的应用本来就拿不到。
 *
 * ★ 类别与应用名的对应，见 backend-applications.js ——
 *   那里照 Shopee 后台 App List 抄了一份，是唯一权威。
 *
 * ★ 官方能力表（依据 App Category 能力对照）：
 *
 *   ERP System                        订单、商品 SKU、库存、物流面单、退款退货、
 *                                     payout 账单、买家基础订单信息、批量刊登、发货履约
 *                                     —— 但**不能**：Business Insights 流量、广告数据、
 *                                        AMS 联盟、直播专属绩效
 *   Marketing                         全店 UV/PV、曝光、点击率、转化率、流量来源、
 *                                     店铺活动、店铺大盘报表
 *                                     —— 但**不能**：付费广告明细、AMS 联盟佣金达人数据、直播单独绩效
 *   Affiliate Marketing Solution      联盟活动、达人列表、联盟渠道成交、联盟佣金、联盟报表
 *                                     —— 但**不能**：店铺 BI 自然流量、付费广告、普通订单大盘
 *   Ads Service                       广告计划/组/关键词、花费、曝光、点击、广告订单、ROAS
 *                                     —— 但**不能**：自然流量 BI 大盘、联盟达人数据、普通订单库存
 *   Livestream Management             直播管理、直播间商品、直播观看/点击/成交、场次、回放
 *                                     —— 但**不能**：店铺自然流量、CPC 广告、AMS 联盟佣金
 *   Shopee Video Management           短视频上传、视频列表、基础播放数据、商品挂载
 *                                     —— 但**不能**：广告、联盟、订单、店铺流量大盘
 *   Brand Portal Service              品牌旗舰店权限、品牌物料、品牌活动、品牌专属后台数据
 *                                     —— 但**不能**：普通卖家订单广告流量数据
 *   Order Management                  订单明细、状态、运单、RTS、取消退款、物流轨迹、面单
 *   Product Management                商品刊登相关
 *   Accounting And Finance            payout、手续费、佣金、广告费扣款、退款账单、对账
 *
 * ★ 关键的一条 ——
 *   **Business Insights 流量归 Marketing，归 Affiliate 拿不到**；
 *   **AMS 联盟归 Affiliate，归 Marketing 拿不到**。
 *   所以这两件事不能放在同一个应用里 ——
 *   放在一起的话，授权了其中一边，另一边就会一直调不通，
 *   而报错只说「找不到」，看不出是选错了类别。
 */

const {
  backendNameForRole,
  appCategoryForRole,
  displayNameForRole,
  limitsForRole,
  roleForCapability,
} = require('./backend-applications');

/**
 * 这个能力项归哪个应用角色。
 *
 * ★ 店铺流量归**能拿它的那个角色** ——
 *   后台的 Marketing 类应用（在系统里叫 STORE_OPS_BRAIN）拿得到，
 *   联盟应用（系统里的 MARKETING）按官方能力表拿不到。
 */
function capabilityApplication(capabilityKey) {
  return roleForCapability(capabilityKey);
}

/**
 * 这个能力项归哪个后台类别 —— 页面上要照后台的说法写。
 */
function capabilityCategory(capabilityKey) {
  return appCategoryForRole(roleForCapability(capabilityKey));
}

/**
 * 某个角色接上了之后，哪些能力项才可能有数。
 */
function capabilitiesForApplication(role) {
  const { ROLE_CAPABILITIES } = require('./backend-applications');
  return (ROLE_CAPABILITIES[role] || []).slice();
}

/**
 * 这个角色拿不到什么 —— 照官方能力表。
 */
function limitsForApplication(role) {
  return limitsForRole(role);
}

module.exports = {
  capabilityApplication,
  capabilityCategory,
  capabilitiesForApplication,
  limitsForApplication,
  backendNameForRole,
  appCategoryForRole,
  displayNameForRole,
};
