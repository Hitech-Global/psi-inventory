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
assert(
  capabilities.limitsForApplication('MARKETING').includes('AMS 联盟佣金达人数据'),
  'the affiliate application cannot get the affiliate figures of the marketing category — that must be written down',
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
  index.includes('id="erpShopHead"'),
  'the heading must be rebuilt to match the columns',
);
assert(
  index.includes('id="erpApplicationLimits"'),
  'the page must say what each application cannot get',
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
// 访客与转化率归 Marketing，不归 Brand Portal。
assert(
  !/Business Insights，来自 Brand Portal/.test(funnel),
  'the business insights figures must not be attributed to Brand Portal',
);
// ★ 访客这一组**没有**能提供它的应用 ——
//   平台上那个端点压根不存在（error_not_found）。
//   ★ 所以它只能标成卖家中心导出 ——
//   标成来自某个应用，会把人引去授权一个拿不到数的应用。
assert(
  funnel.includes('店铺访客数据（卖家中心的 Business Insights 店铺数据报表，导入）'),
  'the visitors must be attributed to the seller centre export, which is the only way in',
);

// ── Brand Portal 那一块也不能说它拿得到访客 ──
//
// 官方能力表：Brand Portal Service 类「不能获取」普通卖家的
// 订单广告流量数据。它给的是品牌维度的大盘。
// 以前「店铺接口」页写着它覆盖「访客与转化率 · 联盟营销 ·
// 商品级广告表现」—— 照着做的人连上了 Brand Portal，
// 访客与转化率照样不会来。
const shopConnections = read('web/shop-connections-ui-v1.js');
assert(
  !/覆盖：店铺营业额 · 访客与转化率/.test(shopConnections),
  'Brand Portal must not be described as providing the visitors and the conversion',
);
assert(
  shopConnections.includes('拿不到：普通卖家的订单、广告与店铺流量'),
  'the page must say what Brand Portal cannot get',
);
assert(
  !shopConnections.includes('访客与转化率也可改从卖家中心 Business Insights 导出'),
  'the old claim — that Brand Portal can be a substitute for the business insights figures — must go',
);

console.log('Application capability boundaries contract: ok');
