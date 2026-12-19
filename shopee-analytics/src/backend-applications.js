'use strict';

const { ENDPOINTS } = require('./catalog');
const { categoryScope } = require('./application-category-scope');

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
  // ★ 后台叫 Product Management（商品管理），是「商品刊登」那一类 ——
  //   它管商品本身：商品列表、刊登状态、类目、SKU 价格与库存。
  //   ★ 官方边界：拿不到订单、流量、广告、联盟、直播数据。
  PRODUCT: {
    backendName: 'Product Management',
    appCategory: 'Product Management',
    livePartnerId: '2058445',
    testPartnerId: '1258023',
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
  // ★ 商品管理（后台 Product Management，2058445）。
  PRODUCT: 'PRODUCT',
  // ★ 系统里的 MARKETING 用的是 2045585 —— 后台那是 Affiliate Marketing。
  MARKETING: 'AFFILIATE',
  // ★ 系统里的 STORE_OPS_BRAIN 用的是 2041936 —— 后台那是 Marketing，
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
 * 某个官方类别，我们后台有哪个应用属于它。
 *
 * ★ 为什么要反查 ——
 *   官方的 App Category 有 12 个，我们后台只有 8 个应用。
 *   页面要把 12 个类别全列出来（读者在后台看得见这 12 个），
 *   就得知道其中哪些对应我们真实有的应用 ——
 *   对得上的写上应用名，对不上的写「本系统未接入」，
 *   而不是让读者以为系统漏了同步。
 * ★ 注意 ROLE_TO_BACKEND 里 MARKETING 与 STORE_OPS_BRAIN 一对一，
 *   所以反查是确定的，不会有歧义。
 */
function applicationForCategory(category) {
  const key = String(category || '').trim();
  if (!key) return null;
  for (const [role, backend] of Object.entries(ROLE_TO_BACKEND)) {
    if (BACKEND_APPLICATIONS[backend].appCategory === key) return role;
  }
  return null;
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
  ERP: ['account-health', 'returns', 'vouchers', 'discounts', 'penalty', 'punishment', 'listings-with-issues', 'late-orders', 'metric-source'],
  // ★ 能拿店铺流量的那个 —— 后台的 Marketing 类。
  STORE_OPS_BRAIN: ['shop-traffic', 'product-traffic'],
  // ★ 联盟类 —— 拿联盟活动、达人、佣金，**拿不到**店铺自然流量。
  //
  // ★★ 这一项以前是**空数组**，于是页面把它标成
  //   「我们还没接 · 授权后可以试」。
  //   —— 但那是**登记表漏了**，不是真的没接：
  //   AMS 的同步器 2026-12-03 就写好了并上线
  //   （src/sync-ams.js + src/affiliate-repository.js），
  //   生产上 Redragon 印尼 OS 已有真实数据落库：
  //     2026-12-01  GMV 10,224,531 · 订单 50 · 佣金 471,183.84
  //     2026-12-02  GMV  9,728,413 · 订单 37 · 佣金 377,603.91
  //     2026-12-03  GMV 11,409,135 · 订单 37 · 佣金 451,367.63
  //     2026-12-04  GMV  5,097,385 · 订单 25 · 佣金 166,621.86
  //   ★ 读者照着那句提示去看「还差什么」，看到的却是空的 ——
  //     而其实早就能拿到数了。
  MARKETING: ['affiliate-performance'],
  ADS: ['ads-performance'],
  VIDEO: ['video-performance'],
  ONLINE: ['livestream-performance'],
  BRAND_PORTAL: ['brand-performance'],
  ORDER_ANALYSIS: ['order-performance'],
  // ★ 商品管理 —— 商品列表、刊登状态、价格与库存。
  PRODUCT: ['product-management'],
});

/**
 * 这个类别拿不到什么 —— 照后台的能力划分写下来，
 * 是为了有人问起时有个凭据，而不是让人再去后台试一遍。
 *
 * ★★ 这一段以前是**手抄**的，而且抄漏了 ——
 *   2026-12-06 拿到官方对照表之后逐条核对，发现三处不对：
 *
 *   1) ORDER_ANALYSIS 这里是**空数组** ——
 *      官方明写「❌ 不能获取：商品批量刊登、流量、广告、联盟数据」，
 *      而系统一个字都没写 → 读者以为它什么都能拿。
 *   2) MARKETING（=后台那个 Affiliate 类）这里写的是
 *      「付费广告明细、店铺自然流量、直播单独绩效」，
 *      官方是「店铺 BI 自然流量、付费广告、普通订单大盘」——
 *      「**普通订单大盘**」整条漏了，
 *      而「直播单独绩效」官方根本没列（不是不能，是官方表没提）。
 *   3) 官方的 12 个类别里，有 4 个
 *      （Product Management、Accounting And Finance、
 *        Consignment Service System、Seller Logistics）
 *      系统压根没登记 —— 读者在后台看到它们，页面上查不到。
 *
 * ★★ 所以这里不再手抄 ——
 *   改成**由官方边界表派生**：官方对照表是唯一出处，
 *   （src/application-category-scope.js），
 *   手抄的那份必然又会跟它对不上。
 *   → 而派生的写法保证了「改了官方表，这里自动跟着改」。
 */
const APPLICATION_LIMITS = Object.freeze(
  Object.entries(ROLE_TO_BACKEND).reduce((map, [role, backend]) => {
    const scope = categoryScope(BACKEND_APPLICATIONS[backend].appCategory);
    map[role] = scope ? scope.cannotGet.slice() : [];
    return map;
  }, {}),
);

/**
 * 系统角色在界面上的中文名。
 *
 * ★ 为什么要它 ——
 *   系统里的角色名是英文缩写（STORE_OPS_BRAIN、ORDER_ANALYSIS），
 *   读者在页面上看到的是一串缩写，
 *   既不知道那是什么，也对不上自己在后台看到的东西。
 *   ★ 后台的名字（Marketing）读者能对上，
 *   ★ 但系统里的角色名在排查问题时要用（日志、代码、令牌表里都是它），
 *   → 两个都显示：中文名说清是什么，角色名说清是哪一条。
 *
 * ★ STORE_OPS_BRAIN 特别提一句 ——
 *   它在后台 2026-12-03 从「运营大脑」改成了 Marketing，
 *   而系统里的角色名没跟着改。
 *   ★ 所以中文名不用旧名 ——
 *     后台已经改叫 Marketing 了，
 *     页面再写「运营大脑」，读者会以为自己看错了。
 *   中文名说的跟 App Category 对得上：「营销类应用」。
 */
const ROLE_LABELS = Object.freeze({
  ERP: 'ERP 应用',
  BRAND_PORTAL: '品牌主体',
  MARKETING: '联盟营销',
  // ★ 不再叫「运营大脑」——
  //   后台 2026-12-03 已经把它改叫 Marketing 了，
  //   页面再写旧名，读者会以为自己看错了。
  //   这里说的跟 App Category 对得上。
  STORE_OPS_BRAIN: '营销类应用',
  ADS: '广告应用',
  VIDEO: '视频应用',
  ONLINE: '直播应用',
  ORDER_ANALYSIS: '订单分析',
  // ★ 商品管理应用（后台叫 Product Management）。
  PRODUCT: '商品管理应用',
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


/**
 * 每个能力项要勾哪个接口。
 *
 * ★ 平台的授权分两层 ——
 *   第一层是**应用类别**（App Category）决定这个应用能碰哪一类数据；
 *   第二层是**接口权限**（API Permissions）决定具体能调哪几个端点。
 *   类别对了但接口没勾，平台会答 error_api_permission ——
 *   「端点在，你这个应用没勾它」。
 *
 * ★ 所以「这一项是空的」有两种可能 ——
 *   没勾接口权限（去后台勾上就有），
 *   或者平台上压根没有这个端点（勾了也没有）。
 *   这两种要分开写出来。
 */
const CAPABILITY_ENDPOINTS = Object.freeze({
  'shop-traffic': {
    path: '/api/v2/business_insights/get_marketing_overview',
    // ★ 平台上没有这个路径。逐个候选路径问过去，
    //   只有 get_marketing_hot_listing 答「端点存在」，
    //   其余全是 error_not_found（路径没有）而不是 error_api_permission。
    //   官方公告（2026-09-24）里 Business Insights 只新增了 Buybox 那一项。
    //   → 所以「店铺营业额·访客·转化率」目前没有能取它的接口，
    //     只能靠卖家中心导出后导入。
    //
    // ★★★ 2026-12-03 用真令牌实测过两个应用类别 ——
    //   Marketing 类（2041936）：hot_listing 答
    //     「This app type has no permission to this API.」，
    //     overview 答 error_not_found。
    //   ERP System 类（2045604）：hot_listing 答 404（该区域没有这个端点），
    //     overview 答 error_not_found。
    //   ★ 官方公告写明 hot_listing 的适用范围是 BR（巴西），
    //     我们的店在印尼与马来西亚。
    //   ★ 结论：**访客数据没有任何面向单店的接口能取它**，
    //     哪个应用类别都不行 —— 这不是勾权限能解决的。
    // ★★★ 2026-12-05 补测（真令牌，ERP 类 2045604）：
    //   hot_listing 带上 country=ID 之后，
    //   14 种 period 取值 × 2 个日期窗口都是同一句
    //   「invalid parameter, period does not exist」——
    //   说明**印尼没有这个功能，也就没有对应的 period**；
    //   带上 country=BR 则答 ERROR_NOT_FOUND。
    //   又把 15 个候选「店铺流量」路径逐个问过去，
    //   全部 error_not_found —— 平台上真的没有单店流量端点。
    // ★ 而访客/浏览/点击/转化率**是可以拿到的** ——
    //   走**品牌主体**那条路：
    //   /api/v2/principal/get_shop_sales_performance_detail
    //   （字段：unique_visitors / product_views / product_clicks /
    //    item_conversion_rate / order_conversion_rate）。
    //   用普通店铺令牌去问，平台答的是
    //   「There is no principal_id in query.」—— 端点是在的，
    //   只是缺了 Brand Portal 那一层授权。
    unavailable: true,
    // ★ 为什么拿不到，要分得清 ——
    //   「平台上没有这个端点」跟「这个类别没权限」不是一回事，
    //   读者该知道的也不同。
    unavailableReason: 'NO_SUCH_ENDPOINT',
    // ★ 这一项**有别的路可走** ——
    //   读者要的不只是「拿不到」，而是「那怎么办」，
    //   所以替代路径要单独写出来，页面直接照着说。
    alternative: 'Brand Portal 的 get_shop_sales_performance_detail',
    note: '平台上没有面向单店的访客接口；这一项由品牌主体（Brand Portal）的 get_shop_sales_performance_detail 提供，拿到品牌授权后自动取，不用手工导入',
    testedWith: '2026-12-03/05 用 2041936 与 2045604 的真令牌实测过，两个类别都取不到；15 个候选路径全是 error_not_found',
  },
  'product-traffic': {
    path: '/api/v2/business_insights/get_marketing_hot_listing',
    // ★ 这个端点存在（2026-09-24 新增的 Buybox / Hot Listing），
    //   但它给的是**商品**的曝光与点击，不是店的访客。
    // ★ 实测（2026-12-03，用真令牌）：
    //   Marketing 类（2041936）→ "This app type has no permission to this API."
    //   ERP System 类（2045604）→ 404（适用范围是 BR，我们的店在 ID 与 MY）
    //   → 两个类别都取不到，勾权限也没用。
    // ★ 2026-12-05 补测：ERP 类令牌带 country=ID 时，
    //   平台答「invalid parameter, period does not exist」——
    //   印尼没有 Buybox，也就没有对应的 period；
    //   带 country=BR 答 ERROR_NOT_FOUND。
    //   同族的两条 buybox 路径，ERP 类答 ERROR_SP_SERVICE_ROUTE_NOT_FOUND，
    //   Marketing 类答「This app type has no permission to this API.」
    //   → Buybox 这一族在印尼取不到，在巴西还要单独的权限包。
    unavailable: true,
    // ★ 端点是有的，但这个应用类别没有它的权限 ——
    //   与上面那个「压根没有这个端点」不是一回事。
    unavailableReason: 'APP_CATEGORY_HAS_NO_PERMISSION',
    permissionPool: 'BUSINESS_INSIGHTS',
    // ★ 印尼没有 Buybox，但**访客那一组仍然拿得到** ——
    //   走品牌主体那条路。
    alternative: 'Brand Portal 的 get_shop_sales_performance_detail',
    note: '这个端点给的是 Buybox 商品数据，不是访客；且适用范围是 BR，我们在印尼与马来西亚',
    testedWith: '2026-12-03/05 用 2041936 与 2045604 的真令牌实测过，两个类别都取不到',
  },
  'account-health': {
    path: '/api/v2/account_health/get_shop_performance',
    permissionPool: 'ACCOUNT_HEALTH',
  },
  // ★ 直播表现（ONLINE 这一类应用）——
  //   平台上**没有**「列出这家店播过哪几场」的端点。
  //   2026-12-05 用真令牌把候选路径逐个问过去：
  //   /api/v2/livestream/get_session_list          → error_not_found
  //   /api/v2/livestream/get_live_session_list      → error_not_found
  //   /api/v2/livestream/get_shop_live_session_list → error_not_found
  //   /api/v2/live/get_session_list                 → error_not_found
  //   /api/v2/video/get_live_session_list           → error_not_found
  //   而 get_session_detail / get_session_metric 答的是
  //   「Partner_id is invalid」—— 那是签名参数不对，
  //   **说明端点是在的**（单场可以查，列表查不到）。
  // ★ 店铺的直播总览要走品牌主体那条路：
  //   /api/v2/principal/get_shop_livestream_performance。
  'livestream-performance': {
    path: '/api/v2/livestream/get_session_list',
    unavailable: true,
    unavailableReason: 'NO_SUCH_ENDPOINT',
    // ★ 单场能查、列表查不到 —— 店铺直播总览有替代路径。
    alternative: 'Brand Portal 的 get_shop_livestream_performance',
    // ★ 这条 note 要说准 ——「取不到」指的是**店铺直播总览**，
    //   不是这个应用一点用没有。
    //   2026-12-06 用真令牌重新验过：
    //     get_session_detail        →「The session(session_id:1) is not belong to you」
    //     get_session_metric        → 同上
    //     get_session_item_metric   → 同上（先问 page_size，说明端点在）
    //   这三条答的是**参数不对**，不是路径没有 ——
    //   端点是在的，能按 session_id 查**单场**。
    //   而列不出「这家店播过哪几场」的路径：
    //     /api/v2/livestream/get_session_list      → error_not_found
    //     /api/v2/livestream/get_live_session_list → error_not_found
    //     /api/v2/live/get_live_session_list       → error_not_found
    //     /api/v2/live/get_live_list               → error_not_found
    //     /api/v2/livestream/get_my_session_list   → error_not_found
    //     /api/v2/live/get_my_live_session_list    → error_not_found
    //     /api/v2/livestream/get_live_session      → error_not_found
    //   ★ 所以：**单场能查，列表查不到** ——
    //     而漏斗要的是店铺直播总览（几场、几小时、多少人看、多少单），
    //     那要走品牌主体的 get_shop_livestream_performance。
    note: '这个应用能按 session_id 查单场直播（get_session_detail / get_session_metric / get_session_item_metric 三个端点都在），但平台上没有「列出这家店播过哪几场」的端点，所以拿不到店铺直播总览（几场·几小时·多少人看·多少单）；那要走 Brand Portal 的 get_shop_livestream_performance',
    testedWith: '2026-12-05/06 用真令牌把 10 个候选路径都问过；列表类全 error_not_found，单场类答「session is not belong to you」——说明端点在',
  },
  // ★ 品牌主体（Brand Portal）这一类应用是**唯一**能给到
  //   「店铺访客 / 商品浏览 / 商品点击 / 转化率」与「店铺直播总览」的路径 ——
  //   它们是 principal 级的（要用 principal_id 签名）。
  //   ★ 用普通店铺令牌去问，平台答的是
  //     「There is no principal_id in query.」——
  //     那说明**端点是在的**，只是缺了品牌主体那一层。
  'brand-performance': {
    path: '/api/v2/principal/get_shop_sales_performance_detail',
    additionalPaths: [
      '/api/v2/principal/get_shop_livestream_performance',
    ],
    permissionPool: 'BRAND_PORTAL',
    note: '访客、浏览、点击、转化率与直播总览都来自这一类应用的两个 principal 级接口',
    testedWith: '2026-12-05 用 ERP 与 Marketing 两类店铺令牌实测：都答「There is no principal_id in query.」，端点存在',
  },
  // ★ 联盟营销（AMS）——
  //   后台的 Affiliate Marketing Solution Management 类应用
  //   （live 2045585）专属的能力。
  //
  // ★ 这五个端点 2026-12-03 用生产印尼店的真令牌逐个验过，
  //   全部返回真实数据（不是权限拒绝）：
  //     get_shop_performance          店铺维度的联盟成交
  //     get_affiliate_performance     达人维度
  //     get_content_performance       内容维度
  //     get_campaign_key_metrics_performance  活动维度
  //     get_conversion_report         转化明细（时间范围用 unix 秒）
  //
  // ★ 参数口径（踩过的坑，写在这儿免得再踩）：
  //   period_type  Day | Week | Month | Last7d | Last30d
  //   order_type   PlacedOrder | ConfirmedOrder
  //   channel      AllChannel | SocialMedia | ShopeeVideo | LiveStreaming
  //   日期是 YYYYMMDD；转换报告用 place_order_time_start/end（unix 秒）
  //
  // ★ 平台给的是「播放量」不是「观看人数」，
  //   也没有「免费样品」这个口径 —— 那一行会一直空着，不是同步没跑到。
  'affiliate-performance': {
    path: '/api/v2/ams/get_shop_performance',
    additionalPaths: [
      '/api/v2/ams/get_affiliate_performance',
      '/api/v2/ams/get_content_performance',
      '/api/v2/ams/get_campaign_key_metrics_performance',
      '/api/v2/ams/get_conversion_report',
      '/api/v2/ams/get_product_performance',
      '/api/v2/ams/get_open_campaign_performance',
      '/api/v2/ams/get_targeted_campaign_performance',
      '/api/v2/ams/get_open_campaign_added_product',
      '/api/v2/ams/get_validation_list',
      '/api/v2/ams/get_validation_report',
      '/api/v2/ams/get_performance_data_update_time',
      '/api/v2/ams/get_targeted_campaign_list',
      '/api/v2/ams/get_targeted_campaign_settings',
      '/api/v2/ams/get_open_campaign_not_added_product',
      '/api/v2/ams/get_targeted_campaign_addable_product_list',
      '/api/v2/ams/get_auto_add_new_product_toggle_status',
      '/api/v2/ams/get_shop_suggested_rate',
      '/api/v2/ams/get_recommended_affiliate_list',
      '/api/v2/ams/get_managed_affiliate_list',
      '/api/v2/ams/query_affiliate_list',
      '/api/v2/ams/get_optimization_suggestion_product',
      '/api/v2/ams/batch_get_products_suggested_rate',
    ],
    permissionPool: 'AFFILIATE',
    note: '联盟成交、达人佣金、内容播放与商品点击、活动表现、定向活动配置、开放推广设置与商品池、推荐/已管理达人、优化建议、结算账单与对账明细都由这一类应用给出',
    testedWith: '2026-12-03 / 2026-12-19 用生产店真令牌逐个验过：店铺/达人/内容/活动指标/转化/商品表现、开放与定向活动表现、已加入开放推广商品、月度结算账单与对账明细、平台数据更新时间均返回真实数据',
  },
  returns: {
    path: '/api/v2/returns/get_return_list',
    permissionPool: 'RETURNS',
  },
  // ★ 优惠券与折扣活动 —— ERP 应用能拿到，库里也已经有同步的数据。
  //   以前能力清单里没有登记这两项，页面上就看不到它们。
  vouchers: {
    path: '/api/v2/voucher/get_voucher_list',
    permissionPool: 'VOUCHER',
  },
  discounts: {
    path: '/api/v2/discount/get_discount_list',
    permissionPool: 'DISCOUNT',
  },
  penalty: {
    path: '/api/v2/account_health/get_penalty_point_history',
    permissionPool: 'ACCOUNT_HEALTH',
  },
  punishment: {
    path: '/api/v2/account_health/get_punishment_history',
    permissionPool: 'ACCOUNT_HEALTH',
  },
  'listings-with-issues': {
    path: '/api/v2/account_health/get_listings_with_issues',
    permissionPool: 'ACCOUNT_HEALTH',
  },
  'late-orders': {
    path: '/api/v2/account_health/get_late_orders',
    permissionPool: 'ACCOUNT_HEALTH',
  },
  'metric-source': {
    path: '/api/v2/account_health/get_metric_source_detail',
    permissionPool: 'ACCOUNT_HEALTH',
  },

  // ★★★ 下面三项以前**只在角色清单里登记了名字**，
  //   CAPABILITY_ENDPOINTS 里并没有它们的定义 ——
  //   于是凡是要看「这个能力项对应哪个端点」的地方，
  //   拿到的都是 null。
  //   ★ 而判定逻辑是 `!(CAPABILITY_ENDPOINTS[key] || {}).unavailable`，
  //   null 走进去也是「可用」——
  //   **侥幸**判对了，但任何针对这三项的检查都失效了
  //   （查不到路径、查不到权限包、查不到说明）。
  //   → 现在补上，让它们有名字、有端点、有说明。

  'ads-performance': {
    path: '/api/v2/ads/get_gms_campaign_performance',
    additionalPaths: [
      '/api/v2/ads/get_gms_item_performance',
      '/api/v2/ads/get_product_campaign_daily_performance',
      '/api/v2/ads/get_all_cpc_ads_daily_performance',
    ],
    permissionPool: 'ADS',
    // ★ 「加入购物车」与「加入购物车车频率」—— 平台**不给**。
    //   2026-12-06 用真令牌把 Ads 这一族端点逐个问过
    //   （真令牌 + 真 shop_id + 真 campaign_id）：
    //     get_gms_campaign_performance   → report 里有 impression/clicks/
    //                                     ctr/expense/cpc/cpdc/cr/direct_*
    //                                     /broad_*，**没有 atc**
    //     get_gms_item_performance       → 同上，没有 atc
    //     get_product_campaign_daily_performance → 同上，没有 atc
    //     get_product_campaign_hourly_performance → 同上，没有 atc
    //     get_all_cpc_ads_daily_performance → 同上，没有 atc
    //     get_product_level_campaign_setting_info → 只有出价与预算，没有 atc
    //   ★ 而卖家中心那份广告报告里**有**这两列（2026-06 上线的
    //     「加购次数」「加购率」中间指标）——
    //     它们是**平台自己算的**，只在后台与导出文件里给，
    //     开放平台的 Ads 接口里没有对应的字段。
    //   → 这两列只能从卖家中心导出后导入
    //     （系统里已有那份映射：Add To Cart / Add To Cart Rate）。
    note: '广告的曝光、点击、转化与花费都能取；但「加入购物车」与「加入购物车车频率」平台不给开放接口 —— 卖家中心那份报告里有（2026-06 上线的新指标），要它只能从卖家中心导出后导入',
    testedWith: '2026-12-06 用真令牌把 Ads 一族端点逐个问过，没有任何 atc 字段',
  },
  'video-performance': {
    path: '/api/v2/video/get_overview_performance',
    additionalPaths: [
      '/api/v2/video/get_video_performance_list',
      '/api/v2/video/get_video_list',
    ],
    permissionPool: 'VIDEO',
    // ★ 这个**给加购** —— key_metric.atc 与 conversion.total_atc。
    //   注意它是**视频带来的**加购，不是店铺整体的。
    note: '视频的播放、互动与成交都能取；加购也有（key_metric.atc）—— 但那是视频带来的加购，不是店铺整体的加购',
    testedWith: '2026-12-05 与 12-06 用真令牌实测，key_metric 与 conversion 里都有 atc',
  },
  'order-performance': {
    path: '/api/v2/order_analysis/get_order_analysis',
    permissionPool: 'ORDER_ANALYSIS',
    note: '订单表现与分析',
  },
  // ★ 商品管理 —— 商品列表、刊登状态、类目、SKU 价格与库存。
  'product-management': {
    path: '/api/v2/product/get_product_list',
    additionalPaths: [
      '/api/v2/product/get_product_item_list',
      '/api/v2/product/get_category',
    ],
    permissionPool: 'PRODUCT',
    note: '商品列表、刊登状态、类目与 SKU 价格库存',
  },
});

/**
 * 这个能力项要勾哪个接口。
 */
/**
 * 这个应用的数据从哪来。
 *
 * ★ 四种情况要分开 ——
 *   'usable'
 *       —— 授权后就能拿到数。端点在，这个应用类别也有它的权限。
 *   'platform_unavailable'
 *       —— 平台上实测取不到。授权了也没用 —— 勾权限也没用，
 *          因为那个端点压根不存在，或者这个类别没有它的权限。
 *   'not_integrated'
 *       —— 端点在 catalog 里，我们**还没接**。
 *          ★ 这跟上面那个不一样 ——
 *            上面那个是平台不给，这个是我们没写。
 *            所以它值得试。
 *   'no_data'
 *       —— 这个应用不提供数据。
 *
 * ★ 为什么分得这么细 ——
 *   读者要决定「值不值得去授权它」：
 *   拿到数的值得去授权，平台不给的不用去，
 *   ★ 而我们没接的，**那是我们的活**，不是他的 ——
 *   让他知道差在哪，比让他白跑一趟强。
 */
function applicationDataAvailability(backend) {
  const role = BACKEND_TO_ROLE[backend];
  if (!role) return 'no_data';
  const capabilities = ROLE_CAPABILITIES[role] || [];
  const usable = capabilities.filter(key => !(CAPABILITY_ENDPOINTS[key] || {}).unavailable);
  if (usable.length) return 'usable';
  const unusable = capabilities.filter(key => (CAPABILITY_ENDPOINTS[key] || {}).unavailable);
  if (unusable.length) return 'platform_unavailable';
  // ★ catalog 里有这个角色的端点，
  //   但能力清单里没有登记它 ——
  //   那就是**我们还没接**。
  const inCatalogue = Object.values(ENDPOINTS).filter(entry => entry.app === role).length;
  return inCatalogue > 0 ? 'not_integrated' : 'no_data';
}

function endpointForCapability(capabilityKey) {
  const entry = CAPABILITY_ENDPOINTS[capabilityKey];
  if (!entry) return null;
  return {
    ...entry,
    // 权限包的名字就是后台里要勾的那一项。
    whatToCheck: entry.permissionPool ? entry.permissionPool.toLowerCase() : null,
  };
}

module.exports = {
  BACKEND_APPLICATIONS,
  ROLE_TO_BACKEND,
  BACKEND_TO_ROLE,
  ROLE_CAPABILITIES,
  APPLICATION_LIMITS,
  CAPABILITY_ENDPOINTS,
  endpointForCapability,
  applicationDataAvailability,
  ROLE_LABELS,
  backendNameForRole,
  appCategoryForRole,
  displayNameForRole,
  limitsForRole,
  roleForCapability,
  applicationForCategory,
};
