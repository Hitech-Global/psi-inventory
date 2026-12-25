'use strict';

/**
 * The page that says what ERP can give us.
 *
 * ERP is where the shop's own figures come from — the turnover, the
 * visitors, the conversion, the rating, the fulfilment quality, the
 * penalties. They were spread over several tables and nobody could
 * see what was there and what was missing.
 *
 * The page puts two things side by side: what Shopee will give, and
 * what we actually have. Keeping them apart is the point — the gap
 * between them says whether what is missing is an authorization or a
 * synchronization.
 */

const assert = require('assert');
const { test: nodeTest } = require('node:test');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const html = read('web/index.html');
const connections = read('web/platform-connections-ui-v1.js');
const app = read('web/app.js');
const router = read('src/http-router.js');
const bi = read('src/shop-bi-repository.js');
const returns = read('src/return-repository.js');

const testLegacy = () => {
  // ── 侧栏有这一项 ────────────────────────────────────────────
  assert(html.includes('data-view="erp"'), 'the page has no entry in the menu');
  assert(html.includes('>ERP 数据<'), 'the entry has no name');

  // ── 页面在 ──────────────────────────────────────────────────
  assert(html.includes('id="view-erp"'), 'the page itself is missing');
  assert((html + connections).includes('id="erpCapabilityRows"'), 'the list of abilities is missing');
  assert((html + connections).includes('id="erpShopRows"'), 'the table of shops is missing');
  assert(html.includes('id="healthEventsModalRows"'), 'the table of events is missing');

  // ── 读的是那个接口 ──────────────────────────────────────────
  assert(app.includes('/api/shopee-analytics/erp-capability'), 'the page does not read its own data');
  assert(app.includes("state.view === 'erp'"), 'the page is never loaded');

  // ── 接口在 ──────────────────────────────────────────────────
  assert(router.includes("router.get('/erp-capability'"), 'the endpoint is missing');
  // 每一项能力都要说得出是 Shopee 的哪个接口。
  assert(router.includes('/api/v2/business_insights/get_marketing_overview'), 'the shop figures endpoint is missing');
  assert(router.includes('/api/v2/account_health/get_shop_performance'), 'the health endpoint is missing');
  assert(router.includes('/api/v2/returns/get_return_list'), 'the returns endpoint is missing');

  // ── 读得到那些表 ────────────────────────────────────────────
  assert(bi.includes('async listLatest'), 'the shop figures cannot be read');
  assert(bi.includes('async coverage'), 'the coverage of the shop figures cannot be read');
  assert(returns.includes('async summarise'), 'the returns cannot be summarised');

  console.log('ERP capability page tests: ok');
};

nodeTest('ERP 页按页签分组且概览卡横排，能力项跳转自动切页签', () => {
  const html = read('web/index.html');
  const css = read('web/styles.css');
  const app = read('web/app.js');
  const connections = read('web/platform-connections-ui-v1.js');
  for (const tab of ['vouchers', 'discounts']) {
    assert(html.includes(`data-erp-tab="${tab}"`), `ERP 页缺少页签 ${tab}`);
    assert(html.includes(`id="erpPane${tab[0].toUpperCase()}${tab.slice(1)}"`), `ERP 页缺少面板 ${tab}`);
  }
  const erpHtml = html.slice(html.indexOf('id="view-erp"'), html.indexOf('id="view-health"'));
  assert.doesNotMatch(erpHtml, /data-erp-tab="returns"|id="erpPaneReturns"|id="erpReturnsPanel"/, 'ERP 页退货退款页签与面板应已删除（订单页已有该入口）');
  assert.doesNotMatch(erpHtml, /data-erp-tab="overview"|id="erpPaneOverview"|data-erp-tab="guide"|id="erpPaneGuide"|id="erpEventsMovedPanel"|id="erpApplicationLimits"/, 'ERP 页数据概览、授权说明、绩效与违规事件说明板块应已迁出/删除');
  assert.match(app, /returns: \{ view: 'orders', returnsOnly: true \}/, '能力清单退货项应跳到订单页并开启退货筛选');
  assert.match(app, /const ERP_DETAIL_SECTIONS = \['vouchers', 'discounts'\]/, 'ERP 页不应再额外请求退货明细');
  assert(!html.includes('id="erpSummary" class="kpi-grid health-summary"'), '概览卡不可再误用 health-summary 竖排样式');
  assert.doesNotMatch(connections, /id="erpSummary"/, 'KPI 概览卡已按用户要求移除');
  assert.match(css, /\.shopee-erp-overview \.erp-summary\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/, '迁入后的概览卡仍应四列横排');
  assert.match(css, /\.shopee-erp-overview \.apps-table\{table-layout:auto;min-width:1080px\}/, '迁入后的能力表需内容宽 + 横向滚动，避免固定列宽挤压');
  assert.match(css, /\.shopee-erp-overview #erpShopTable\{min-width:1680px\}/, '各店现在有的数有 15 列，需更宽的最小宽度');
  assert.match(app, /function setErpTab\(tab\)/, '需要页签切换函数');
  assert.match(app, /const ERP_PANEL_TAB = \{/, '需要面板到页签的映射');
  assert.match(app, /if \(tab && tab !== currentErpTab\) setErpTab\(tab\);/, '能力项跳转要先切页签再滚动');
});

nodeTest('平台接入的 Shopee 子页签承载应用类别能力边界与缺数说明', () => {
  const html = read('web/index.html');
  const app = read('web/app.js');
  const connections = read('web/platform-connections-ui-v1.js');
  const capabilityAuth = read('web/capability-auth-ui-v1.js');
  assert.doesNotMatch(html, /data-settings-tab="shopee"|id="settingsPanelShopee"/, '系统设置不应再保留一级 Shopee 页签');
  assert.match(html, /data-settings-tab="platform"/, '系统设置必须保留平台接入页签');
  assert.match(app, /\['platform', 'users', 'roles'(?:, 'system')?\]/, '设置页签白名单不应再包含 Shopee');
  assert.match(connections, /data-platform-tab="shopee"/, '平台接入必须有 Shopee 子页签');
  const shopeeStart = connections.indexOf('id="platformPanelShopee"');
  const tiktokStart = connections.indexOf('id="platformPanelTiktok"');
  assert.ok(shopeeStart > 0 && tiktokStart > shopeeStart);
  const shopeeHtml = connections.slice(shopeeStart, tiktokStart);
  assert.ok(capabilityAuth.includes('id="erpApplicationLimits"'), '能力边界与权限模块必须包含应用类别能力边界表');
  assert.ok(capabilityAuth.includes('class="how-to-list"'), '能力边界与权限模块必须包含缺了数怎么办步骤');
  assert.ok(capabilityAuth.includes('应用类别的能力边界') && capabilityAuth.includes('缺了数怎么办'));
  assert.doesNotMatch(shopeeHtml, /绩效与违规事件/, '合并内容不应再出现绩效与违规事件说明');
  assert.match(connections, /if \(tab === 'shopee'\) \{[\s\S]*?window\.loadShopeeErpOverview\?\.\(\);/, '切到 Shopee 子页签时应加载 ERP 概览');
  assert.match(connections, /window\.ShopeeCapabilityAuth\?\.load\?\.\(\)/, '切到能力边界子页签时应加载权限管理模块');
  assert.match(app, /window\.loadShopeeCapabilityLimits = loadShopeeCapabilityLimits;/, '能力边界表加载器应提供给平台接入模块');
  assert.match(app, /function renderShopeeApplicationLimits\(data, capabilities\)/, '能力边界表应独立渲染');
});

nodeTest('ERP 数据总览已迁入平台接入 Shopee 子页签', () => {
  const html = read('web/index.html');
  const connections = read('web/platform-connections-ui-v1.js');
  const app = read('web/app.js');
  const shopeeStart = connections.indexOf('id="platformPanelShopee"');
  const tiktokStart = connections.indexOf('id="platformPanelTiktok"');
  const shopeeHtml = connections.slice(shopeeStart, tiktokStart);
  for (const id of ['shopeeErpOverview', 'erpCapabilityRows', 'erpShopHead', 'erpShopRows']) {
    assert.ok(shopeeHtml.includes(`id="${id}"`), `平台接入 Shopee 子页签缺少 #${id}`);
  }
  for (const id of ['erpSummary', 'shopeeErpRangeNote', 'shopeeErpRefreshBtn']) {
    assert.ok(!shopeeHtml.includes(`id="${id}"`), `#${id} 已按用户要求移除`);
  }
  assert.ok(!shopeeHtml.includes('ERP 数据概览'), '标题与 KPI 概览已按用户要求移除');
  assert.ok(!html.includes('id="erpPaneOverview"'), 'ERP 页不应再保留数据总览面板');
  assert.match(app, /window\.loadShopeeErpOverview = loadShopeeErpOverview;/, '应提供平台接入按需加载钩子');
  assert.match(app, /document\.querySelector\('#view-settings'\)\?\.addEventListener\('click', erpViewClick\)/, '迁入后的能力链接点击委托需生效');
  assert.match(app, /if \(state\.view !== 'erp'\) switchView\('erp'\);/, '从平台接入点能力明细需先切回 ERP 页');
});

testLegacy();
