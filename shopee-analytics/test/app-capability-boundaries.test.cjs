'use strict';

/**
 * 板块要按应用能力显示，不是按「接口清单」显示。
 *
 * Shopee 的授权是按应用类别给的，不按接口给。一个 ERP System
 * 应用调 Business Insights，平台会答「找不到」——不是路径错了，
 * 是这个类别的应用压根没有这一项。
 *
 * 所以页面上的横杠其实有三种，混在一起就没法处置：
 *   没授权     —— 去「平台接入」做一次授权
 *   没同步     —— 授权是好的，同步没把它取回来
 *   类别没有   —— 平台定的事实，改代码改不掉
 *
 * 以前这三样长得一模一样，读者看到满屏横杠，
 * 不知道该做什么 —— 有一阵子甚至一直在让人去连 Brand Portal，
 * 而那是拿不到访客与转化率的。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const capabilities = require('../src/app-capabilities');
const router = read('src/http-router.js');
const app = read('web/app.js');
const index = read('web/index.html');
const funnel = read('src/shop-funnel.js');
const connections = read('web/platform-connections-ui-v1.js');
const capabilityAuth = read('web/capability-auth-ui-v1.js');

// ── 能力项归哪个应用 ──
// ★ 店铺流量归**能拿它的那个应用** ——
//   后台 App List 上那个应用叫 Marketing（Live 2041936 / App Category: Marketing），
//   系统里的角色名是 STORE_OPS_BRAIN。
//   系统里的 MARKETING 用的是 2045585，那是 Affiliate 类，**拿不到** BI。
assert(
  capabilities.capabilityApplication('shop-traffic') === 'STORE_OPS_BRAIN',
  'the shop traffic belongs to the application that can actually provide it',
);
assert(
  capabilities.capabilityApplication('product-traffic') === 'STORE_OPS_BRAIN',
  'the product traffic belongs to the same application',
);
assert(
  capabilities.capabilityApplication('account-health') === 'ERP',
  'the shop score belongs to the ERP application',
);
assert(
  capabilities.capabilityApplication('returns') === 'ERP',
  'the returns belong to the ERP application',
);

// ── 类别名照平台的说法写 ──
// 读者要在自己的后台里对上号，所以不能自己另起一个名字。
assert(
  capabilities.appCategoryForRole('STORE_OPS_BRAIN') === 'Marketing',
  'the application that provides the shop traffic must be in the Marketing category',
);
assert(
  capabilities.appCategoryForRole('MARKETING') === 'Affiliate Marketing Solution Management',
  'the affiliate application must be in the affiliate category — it cannot provide the shop traffic',
);
assert(
  capabilities.appCategoryForRole('ERP') === 'ERP System',
  'the ERP application must be named the way the platform names it',
);

// ── 类别拿不到什么，要写下来 ──
// 官方能力表：ERP System 类「不能获取」Business Insights 流量。
assert(
  capabilities.limitsForApplication('ERP').includes('Business Insights 流量'),
  'an ERP application cannot get the business insights traffic — that must be written down',
);
// ★ 这里以前写的是「联盟类拿不到 AMS 联盟佣金达人数据」——
//   那是**正好反了**：AMS 就是联盟类应用的专属能力，只有它能给。
//   2026-12-03 接通 AMS 之后，用真令牌逐个验过，
//   五个 AMS 端点全部返回真实数据。
//   ★ 而**营销类**那个应用（STORE_OPS_BRAIN）确实拿不到 AMS ——
//     那一条留着，它是对的。
assert(
  !capabilities.limitsForApplication('MARKETING').includes('AMS 联盟佣金达人数据'),
  'the affiliate application must not be said to lack the affiliate figures — it is the only one that has them',
);
// ★ 措辞照官方对照表 —— 官方写的是「店铺 BI 自然流量」，
//   以前这里断言的是「店铺自然流量」，
//   那是我们自己写的简称。限制表现在直接由官方表派生
//   （src/backend-applications.js 里的 APPLICATION_LIMITS
//    是从 application-category-scope.js 算出来的，不再手抄），
//   所以断言也跟着照官方写 ——
//   断言的**用意**没变：联盟类拿不到店铺自己的自然流量。
assert(
  capabilities.limitsForApplication('MARKETING').includes('店铺 BI 自然流量'),
  'the affiliate application still cannot get the shop’s own traffic',
);
assert(
  capabilities.limitsForApplication('STORE_OPS_BRAIN').includes('付费广告明细'),
  'the marketing application cannot get the paid advertising figures — that must be written down',
);

// ── AMS 联盟归 Affiliate 类，与 Marketing 分开 ──
// 这两个是不同的类别，一个应用不能同时通吃。
// 以前 AMS 的接口登记在 MARKETING 角色下，于是「授权了 MARKETING
// 就能拿 AMS」这句话是错的 —— 而错在哪只有平台知道。
const amsEndpoints = Object.entries(require('../src/catalog').ENDPOINTS)
  .filter(([, endpoint]) => String(endpoint.path).startsWith('/api/v2/ams/'));
assert(amsEndpoints.length > 0, 'the affiliate endpoints are registered');
const { ROLE_CAPABILITIES } = require('../src/backend-applications');
assert(
  !Object.values(ROLE_CAPABILITIES).some(keys => keys.some(key => key.startsWith('ams-'))),
  'the affiliate figures are not a capability yet — they have no synchronization, so claiming them would be a lie',
);
// ★ 而联盟应用（系统的 MARKETING）确实归 Affiliate 类，
//   按官方能力表拿不到店铺自然流量 —— 它名下不该有流量那一项。
assert(
  !(ROLE_CAPABILITIES.MARKETING || []).includes('shop-traffic'),
  'the affiliate application must not claim the shop traffic — the platform refuses it',
);

// ── 接口要报出每项能力归哪个应用 ──
assert(
  router.includes('capabilityApplication(capability.key)'),
  'the endpoint must say which application each capability belongs to',
);
assert(
  router.includes('applicationCategory: appCategoryForRole(application)'),
  'the endpoint must say the platform name of that application',
);
assert(
  router.includes('backendName: backendNameForRole(application)'),
  'the endpoint must say the name the backend gives that application',
);
assert(
  router.includes('applicationLimits'),
  'the endpoint must say what each application cannot get',
);
// And the shops must say which applications they have connected.
assert(
  router.includes("'ERP', 'MARKETING', 'STORE_OPS_BRAIN', 'ADS', 'BRAND_PORTAL', 'VIDEO', 'ONLINE'"),
  'the endpoint must report every application a shop may have connected',
);
assert(
  router.includes('applications: applicationStates.get(row.shopId)'),
  'each shop must carry the applications it has connected',
);

// ── 前端按这个显示板块 ──
assert(
  app.includes('const hasMarketing = shops.some('),
  'the page must work out whether the shops have the Marketing application',
);
assert(
  app.includes('const hasErp = shops.some('),
  'the page must work out whether the shops have the ERP application',
);
assert(
  app.includes("...(hasMarketing ? ["),
  'the columns for what only the marketing application can provide must appear only when it is connected',
);
assert(
  app.includes('apps.STORE_OPS_BRAIN'),
  'the column decision must look at the application that can actually provide the figures',
);
assert(
  app.includes("...(hasErp ? ["),
  'the columns for what only ERP can provide must appear only when it is connected',
);
assert(
  connections.includes('id="erpShopHead"'),
  'the heading must be rebuilt to match the columns',
);
assert(
  (connections + capabilityAuth).includes('id="erpApplicationLimits"'),
  'the platform connections Shopee tab must say what each application cannot get',
);
assert(
  app.includes('renderErpApplicationLimits') || app.includes('applicationLimits'),
  'the limits must be rendered',
);

// ── 弹窗里的名字要跟它真正在做的事对上 ──
// 它做的是店铺自然流量（Business Insights），那是 Marketing 类。
// 叫「联盟营销」会让人以为它管 AMS —— 而 AMS 是另一个类别。
// ★ 名字照后台 App List 写 ——
//   后台那个能拿店铺流量的应用就叫 Marketing（Live 2041936），
//   系统里的角色名是 STORE_OPS_BRAIN。
//   系统里的 MARKETING 是后台的 Affiliate Marketing（Live 2045585）。
assert(
  connections.includes("role: 'STORE_OPS_BRAIN', backend: 'MARKETING', name: 'Marketing'"),
  'the application that provides the shop traffic must be named the way the backend names it',
);
assert(
  connections.includes("role: 'MARKETING', backend: 'AFFILIATE', name: 'Affiliate Marketing'"),
  'the affiliate application must be named the way the backend names it',
);
assert(
  !connections.includes("name: '运营大脑'"),
  'the old name must go — there is no such application in the backend',
);

// ── 数据来源的标注不许再错 ──
// ★ 访客与转化率**不是**来自后台的 Marketing 应用 ——
//   那个端点平台上压根不存在（error_not_found）。
// ★ 它们来自**品牌主体**那条路：
//   v2.principal.get_shop_sales_performance_detail
//   官方公告写明支持站点里有 Indonesia (ID)，
//   返回 unique_visitors / product_views / product_clicks /
//   item_conversion_rate / order_conversion_rate ——
//   正是漏斗里那几行「等待导入」。
//   ★ 所以标注里必须写出这条来路，
//   否则读者会去找那个拿不到数的 Marketing 应用。
assert(
  !/Business Insights，来自 Brand Portal/.test(funnel),
  'the business insights figures must not be attributed to Brand Portal',
);
assert(
  funnel.includes('店铺访客数据（品牌主体的销售表现明细接口'),
  'the visitors must be attributed to the brand portal sales performance endpoint',
);
assert(
  funnel.includes('get_shop_sales_performance_detail'),
  'and the page must name the endpoint that fetches them',
);

// ── Brand Portal 那一块要说清它能拿什么、拿不到什么 ──
//
// ★ 官方公告《Brand Portal Service OpenAPI Now Available》（2026-07-10）：
//   支持站点里有 Indonesia (ID)，
//   v2.principal.get_shop_sales_performance_detail
//   「Get shop-level sales performance data for one or more shops」——
//   **店铺级**，不是品牌大盘。
//   官方 App Category 能力表写的是「拿不到普通卖家的订单与广告数据」——
//   那是说它替代不了 ERP 那个应用，不是说它给不了自己品牌的店铺流量。
// ★ 所以旧文案里那句「访客与转化率归 Marketing 类应用」是**错的** ——
//   那个应用实测调不通（平台答 error_api_permission / error_not_found），
//   照着这句话去授权，授权了也拿不到数。
const shopConnections = read('web/shop-connections-ui-v1.js');
assert(
  !/访客与转化率归 Marketing 类应用/.test(shopConnections),
  'the visitors must not be attributed to the Marketing application — it cannot fetch them',
);
assert(
  shopConnections.includes('访客与转化率由 Brand Portal 提供'),
  'the page must say which application does fetch them',
);
assert(
  shopConnections.includes('拿不到：普通卖家的订单与广告数据'),
  'the page must say what Brand Portal cannot get',
);
assert(
  !shopConnections.includes('访客与转化率也可改从卖家中心 Business Insights 导出'),
  'the old claim — that Brand Portal can be a substitute for the business insights figures — must go',
);
// ★ 直播：平台上没有「列出直播场次」的端点 ——
//   所以直播总览不归 Online 那个应用，归品牌主体。
assert(
  !/Online[\s\S]{0,400}覆盖：店铺直播与直播表现/.test(shopConnections),
  'the livestream application must not be described as providing the shop live overview',
);
assert(
  shopConnections.includes('平台上没有「列出直播场次」的端点'),
  'the page must say why',
);

console.log('Application capability boundaries contract: ok');
