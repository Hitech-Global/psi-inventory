'use strict';

/**
 * 后台的应用与系统的角色，怎么对得上。
 *
 * ★ 这张表的来源是 Shopee 开放平台后台的 App List ——
 *   那里写着每个应用叫什么、Live Partner ID 是多少、App Category 是什么。
 *   那是唯一权威的地方。
 *
 * ★ 曾经错过一次，而且错得挺离谱 ——
 *   系统的角色是按「我们想用它做什么」起的名，
 *   后台的应用是按「Shopee 把它归在哪一类」起的名，
 *   两边对不上，于是一路错下去：
 *
 *     系统的 MARKETING       → 2045585 → 后台 Affiliate Marketing（联盟类）
 *     系统的 STORE_OPS_BRAIN → 2041936 → 后台 Marketing（营销类）
 *
 *   ★ 也就是说，**真正能拿店铺流量（Business Insights）的是 2041936**，
 *     而它被我们叫做「运营大脑」；
 *     被我们叫做「营销与流量」的 2045585 是联盟应用，
 *     按官方能力表，它**拿不到**店铺 BI 自然流量。
 *
 *   跟着错的名字一路错下去的还有：能力归属、页面上的应用名、
 *   缺数据时给出的那句提示该让人去连谁。
 *
 * ★ 所以这里写三件事 ——
 *   后台叫什么（名字）、属于哪一类（平台定的事实）、
 *   它能拿到我们系统里的哪几项能力。
 *   显示名一律照后台的写法，读者在自己的后台里才对得上号。
 */

/**
 * 后台 App List 的原样记录。
 *
 * livePartnerId 是正式环境的 Partner ID；testPartnerId 只在沙箱里能用。
 * appCategory 是 Shopee 定的，授权范围由它决定。
 */
const BACKEND_APPLICATIONS = Object.freeze({
  ERP: {
    backendName: 'Shopee ERP',
    appCategory: 'ERP System',
    livePartnerId: '2045604',
    testPartnerId: '1244929',
  },
  BRAND_PORTAL: {
    backendName: 'Shopee Brand Portal',
    appCategory: 'Brand Portal Service',
    livePartnerId: '2045597',
    testPartnerId: '1244922',
  },
  // ★ 后台叫 Affiliate Marketing，是联盟类 ——
  //   它管的是联盟活动、达人、佣金，**不是**店铺自然流量。
  AFFILIATE: {
    backendName: 'Affiliate Marketing',
    appCategory: 'Affiliate Marketing Solution Management',
    livePartnerId: '2045585',
    testPartnerId: '1244910',
  },
  ADS: {
    backendName: 'Shopee Ads',
    appCategory: 'Ads Service',
    livePartnerId: '2045578',
    testPartnerId: '1244903',
  },
  VIDEO: {
    backendName: 'Video',
    appCategory: 'Shopee Video Management',
    livePartnerId: '2042665',
    testPartnerId: '1241916',
  },
  ONLINE: {
    backendName: 'Livestream',
    appCategory: 'Livestream Management',
    livePartnerId: '2042602',
    testPartnerId: '1241853',
  },
  // ★ 后台叫 Marketing，是营销类 ——
  //   **它才是能拿店铺流量（Business Insights）的那个应用。**
  MARKETING: {
    backendName: 'Marketing',
    appCategory: 'Marketing',
    livePartnerId: '2041936',
    testPartnerId: '1241171',
  },
  ORDER_ANALYSIS: {
    backendName: 'Order Analysis',
    appCategory: 'Order Management',
    livePartnerId: '2041187',
    testPartnerId: '1240406',
  },
});

/**
 * 系统的角色 → 后台的应用。
 *
 * ★ 系统的角色名是历史的，改名会牵动库里已存的令牌 ——
 *   所以角色名保留，**对应关系写在这里**。
 *   显示名照后台写：读者在自己的后台里找得到。
 */
const ROLE_TO_BACKEND = Object.freeze({
  ERP: 'ERP',
  BRAND_PORTAL: 'BRAND_PORTAL',
  ADS: 'ADS',
  VIDEO: 'VIDEO',
  ONLINE: 'ONLINE',
  ORDER_ANALYSIS: 'ORDER_ANALYSIS',
  // ★ 系统里的 MARKETING 用的��� 2045585 —— 后台那是 Affiliate Marketing。
  MARKETING: 'AFFILIATE',
  // ★ 系统里的 STORE_OPS_BRAIN 用的�� 2041936 —— 后台那是 Marketing，
  //   也就是**能拿店铺流量**的那个。用户说「运营大脑就是 marketing」，正是这个。
  STORE_OPS_BRAIN: 'MARKETING',
});

/**
 * 后台的应用 → 系统的角色（反过来查，用于按 partner 找角色）。
 */
const BACKEND_TO_ROLE = Object.freeze(
  Object.entries(ROLE_TO_BACKEND).reduce((map, [role, backend]) => {
    map[backend] = role;
    return map;
  }, {}),
);

/**
 * 这个角色在后台叫什么。
 */
function backendNameForRole(role) {
  const backend = ROLE_TO_BACKEND[role];
  return backend ? BACKEND_APPLICATIONS[backend].backendName : null;
}

/**
 * 这个角色属于后台的哪一类。
 */
function appCategoryForRole(role) {
  const backend = ROLE_TO_BACKEND[role];
  return backend ? BACKEND_APPLICATIONS[backend].appCategory : null;
}

/**
 * 界面上该显示的名字 —— 照后台的写法。
 */
function displayNameForRole(role) {
  const backend = ROLE_TO_BACKEND[role];
  return backend ? BACKEND_APPLICATIONS[backend].backendName : role;
}

/**
 * 这个角色能拿到我们系统里的哪几项能力。
 *
 * ★ 依据是后台 App Category 的能力划分 ——
 *   Business Insights（店铺流量）归 Marketing 类，
 *   联盟（AMS）归 Affiliate 类，二者不能一个应用通吃。
 */
const ROLE_CAPABILITIES = Object.freeze({
  ERP: ['account-health', 'returns', 'penalty', 'punishment', 'listings-with-issues', 'late-orders', 'metric-source'],
  // ★ 能拿店铺流量的那个 —— 后台的 Marketing 类。
  STORE_OPS_BRAIN: ['shop-traffic', 'product-traffic'],
  // ★ 联盟类 —— 拿联盟活动、达人、佣金，**拿不到**店铺自然流量。
  MARKETING: [],
  ADS: ['ads-performance'],
  VIDEO: ['video-performance'],
  ONLINE: ['livestream-performance'],
  BRAND_PORTAL: ['brand-performance'],
  ORDER_ANALYSIS: ['order-performance'],
});

/**
 * 这个类别拿不到什么 —— 照后台的能力划分写下来，
 * 是为了有人问起时有个凭据，而不是让人再去后台试一遍。
 */
const APPLICATION_LIMITS = Object.freeze({
  ERP: ['Business Insights 流量', '广告数据', 'AMS 联盟', '直播专属绩效'],
  // ★ 联盟类拿不到店铺自然流量。
  MARKETING: ['付费广告明细', 'AMS 联盟佣金达人数据', '直播单独绩效'],
  STORE_OPS_BRAIN: ['付费广告明细', 'AMS 联盟佣金达人数据', '直播单独绩效'],
  ADS: ['自然流量 BI 大盘', '联盟达人数据', '普通订单库存'],
  ONLINE: ['店铺自然流量', 'CPC 广告', 'AMS 联盟佣金'],
  VIDEO: ['广告', '联盟', '订单', '店铺流量大盘'],
  BRAND_PORTAL: ['普通卖家订单广告流量数据'],
});

/**
 * 这个角色拿不到什么。
 */
function limitsForRole(role) {
  return (APPLICATION_LIMITS[role] || []).slice();
}

/**
 * 这个能力项归哪个角色。
 */
const CAPABILITY_ROLES = Object.freeze(
  Object.entries(ROLE_CAPABILITIES).reduce((map, [role, keys]) => {
    for (const key of keys) map[key] = role;
    return map;
  }, {}),
);

function roleForCapability(capabilityKey) {
  return CAPABILITY_ROLES[capabilityKey] || null;
}

module.exports = {
  BACKEND_APPLICATIONS,
  ROLE_TO_BACKEND,
  BACKEND_TO_ROLE,
  ROLE_CAPABILITIES,
  APPLICATION_LIMITS,
  backendNameForRole,
  appCategoryForRole,
  displayNameForRole,
  limitsForRole,
  roleForCapability,
};
