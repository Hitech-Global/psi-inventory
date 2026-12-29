'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const routerSource = fs.readFileSync(path.join(root, 'src', 'http-router.js'), 'utf8');
const repositorySource = fs.readFileSync(path.join(root, 'src', 'tiktok-query-repository.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
const uiSource = fs.readFileSync(path.join(root, 'web', 'tiktok-ui-v1.js'), 'utf8');
const cssSource = fs.readFileSync(path.join(root, 'web', 'styles.css'), 'utf8');

/**
 * 提取模板字符串里的**顶层**插值（按花括号配对，跳过嵌套）。
 *
 * @param {string} text
 * @returns {Array<string>}
 */
function topLevelInterpolations(text) {
  const found = [];
  let index = 0;
  while (index < text.length) {
    const start = text.indexOf('${', index);
    if (start < 0) break;
    let depth = 1;
    let cursor = start + 2;
    while (cursor < text.length && depth > 0) {
      const char = text[cursor];
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      cursor += 1;
    }
    if (depth === 0) found.push(text.slice(start + 2, cursor - 1));
    index = cursor;
  }
  return found;
}

const { TikTokQueryRepository } = require('../src/tiktok-query-repository');

// ── 1. 修好的 bug：cipher 查询的参数名 ──────────────────────────────
//
// ★ 2026-12-14：生产上「店铺健康」与「达人概览」都报
//   "TikTok token registry is unavailable" ——
//   resolveTikTokShopCipher 的签名是 { regionGroup, shopId, tokenRepository }，
//   而两处调用写成了 `tiktokTokenRepository,`，
//   解构出来的 tokenRepository 恒为 undefined，必然抛 503。
// ★ 这里逐处断言参数名，别让它再退化回去。
// ★ 只抓**调用**处 —— 函数定义本身长得像调用，别把它算进来。
const cipherCalls = routerSource.match(
  /await resolveTikTokShopCipher\(\{[\s\S]{0,160}?\}\)/g,
) || [];
assert.ok(cipherCalls.length >= 2, 'there should be several resolveTikTokShopCipher calls');
for (const call of cipherCalls) {
  assert.match(
    call,
    /tokenRepository:\s*tiktokTokenRepository/,
    'every resolveTikTokShopCipher call must pass the repository as `tokenRepository` — '
    + 'a shorthand property name leaves it undefined and the route always answers 503',
  );
  assert.doesNotMatch(
    call,
    /[{,]\s*tiktokTokenRepository\s*[,}]/,
    'the shorthand form `tiktokTokenRepository,` is the bug that broke the health page',
  );
}

// ── 2. SQL 必须是参数化的（用假 pool 抓真实语句）────────────────────
//
// ★ 光看源码里的 $1 不够 —— 真正能证明的是：把恶意输入喂进去，
//   看它是不是原样躺在参数里，而不是被拼进了 SQL 文本。
async function fakePool() {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/count\(\*\)/i.test(sql)) return { rows: [{ total: 0 }] };
      if (/SUM\(units\)/i.test(sql)) return { rows: [{ units: 0, gmv_order_total: 0, currency: null }] };
      if (/FROM tiktok_order_items/i.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
}

async function testOrdersSqlIsParameterized() {
  const pool = await fakePool();
  const repository = new TikTokQueryRepository({ pool });
  const injection = "'; DROP TABLE tiktok_orders; --";
  await repository.listOrders({
    regionGroup: 'ROW',
    shopId: '7496151954588993629',
    startDate: '2026-01-01',
    endDate: '2026-12-14',
    page: 2,
    pageSize: 25,
    status: 'COMPLETED',
    q: injection,
  });

  assert.ok(pool.calls.length >= 3, 'the query should hit the database several times');
  for (const call of pool.calls) {
    assert.doesNotMatch(
      call.sql,
      /DROP TABLE/,
      'user input must never reach the SQL text — it has to be a bound parameter',
    );
    assert.doesNotMatch(
      call.sql,
      /COMPLETED/,
      'the status filter must be a bound parameter too, not interpolated',
    );
    assert.match(call.sql, /\$\d+/, 'the SQL must use numbered placeholders');
  }

  // 恶意输入必须原样躺在参数里。
  const bound = pool.calls.flatMap((call) => call.params || []);
  // ★ 仓储会给搜索词加 % 通配符，所以参数是「包含」注入串，
  //   而不是逐字相等 —— 关键在于它躺在参数里，不在 SQL 文本里。
  assert.ok(
    bound.some((value) => typeof value === 'string' && value.includes(injection)),
    'the search term must be passed as a bound parameter, not interpolated into the SQL',
  );
  assert.ok(
    bound.some((value) => value === 'COMPLETED'),
    'the status filter must be passed as a bound parameter',
  );
  // 店铺号与区间是字符串比较 —— 不做数字转换（TikTok 的 shop_id 是字符串）。
  assert.ok(
    bound.some((value) => value === '7496151954588993629'),
    'the shop id must stay a string',
  );
}

async function testOrderStatusesAreDistinct() {
  const pool = await fakePool();
  const repository = new TikTokQueryRepository({ pool });
  await repository.listOrderStatuses({ regionGroup: 'ROW', shopId: '7496151954588993629' });
  const call = pool.calls[pool.calls.length - 1];
  assert.match(call.sql, /SELECT DISTINCT order_status/);
  assert.deepStrictEqual(call.params, ['ROW', '7496151954588993629']);
}

// ── 3. 新接口：权限、参数校验 ──────────────────────────────────────
function testOrderRoutes() {
  // 同步只给超级管理员。
  const syncIndex = routerSource.indexOf("router.post('/tiktok/shops/:shopId/orders/sync'");
  assert.ok(syncIndex > 0, 'the manual order sync route must exist');
  const syncBlock = routerSource.slice(syncIndex, syncIndex + 2600);
  assert.match(syncBlock, /ROLE_SUPER_ADMIN/, 'the order sync route must require a super admin');
  assert.match(syncBlock, /SUPER_ADMIN_REQUIRED/);
  // 平台报错要如实回传，不能吞掉。
  assert.match(syncBlock, /errors/, 'platform errors must be passed back to the caller');
  assert.match(syncBlock, /ordersWritten/);
  // 只跑 orders 这一步。
  assert.match(syncBlock, /endpoints:\s*\['orders'\]/,
    'the manual sync must only run the orders endpoint');

  // 查询接口的路由与权限。
  const queryIndex = routerSource.indexOf("router.get('/tiktok/shops/:shopId/orders/query'");
  assert.ok(queryIndex > 0, 'the order query route must exist');
  const queryBlock = routerSource.slice(queryIndex, queryIndex + 2200);
  assert.match(queryBlock, /canSeeTikTokShop/, 'the order query route must check shop access');
  assert.match(queryBlock, /page_size/, 'the order query route must accept a page size');
  assert.match(queryBlock, /page_size[^;]{0,120}100/,
    'the page size must be capped at 100');
  assert.match(queryBlock, /canSync/);

  // 同步区间：默认近 7 天、最长 90 天。
  assert.match(routerSource, /TIKTOK_SYNC_RANGE_TOO_LONG/);
  assert.match(routerSource, /days > 90/, 'the sync window must be capped at 90 days');
  assert.match(routerSource, /TIKTOK_DATE_RANGE_INVALID/);
}

// ── 4. 前端：页面、筛选条、渲染、分页 ──────────────────────────────
function testOrderPage() {
  // 侧边栏入口，放在「经营数据」下面。
  assert.match(html, /data-view="tiktok-orders"/, 'the sidebar needs a TikTok orders button');
  const sidebarIndex = html.indexOf('data-view="tiktok-orders"');
  const businessIndex = html.indexOf('data-view="tiktok"');
  assert.ok(businessIndex > 0 && sidebarIndex > businessIndex,
    'the orders button must come after the business-data button');

  // 视图。
  assert.match(html, /id="view-tiktok-orders" class="view-section hidden"/);
  for (const tab of ['stats', 'regions', 'manage']) {
    assert.match(html, new RegExp(`data-tiktok-orders-tab="${tab}"`), `缺少 TikTok 订单 ${tab} 页签`);
    assert.match(html, new RegExp(`data-tiktok-orders-panel="${tab}"`), `缺少 TikTok 订单 ${tab} 面板`);
  }
  // 统计页顺序：KPI → 趋势 → 按状态 → 按天 → 订单明细，之后再是地区分布页签。
  const listPanelIndex = html.indexOf('id="tiktokOrdersListPanel"');
  const regionsPanelIndex = html.indexOf('id="tiktokOrdersRegionsPanel"');
  assert.ok(listPanelIndex > html.indexOf('id="tiktokOrdersDayTable"') && listPanelIndex < regionsPanelIndex,
    '订单明细表必须位于统计页按天表之后、地区分布页签之前');
  // 全量 KPI 组与 Shopee 共用渲染器，不能只保留有效订单组。
  assert.match(appSource, /ShopeeOrders\?\.renderSummary\?\.\(data, '#tiktokOrdersSummary'\)/);
  // 筛选条。
  for (const id of [
    'tiktokOrdersSelect', 'tiktokOrdersStartDate', 'tiktokOrdersEndDate',
    'tiktokOrdersSearch', 'tiktokOrdersTabs', 'tiktokOrdersStatsPanel',
    'tiktokOrdersRegionsPanel', 'tiktokOrdersManagePanel',
    'tiktokOrdersQueryBtn', 'tiktokOrdersSyncBtn', 'tiktokOrdersExportBtn',
    'tiktokOrdersPrevBtn', 'tiktokOrdersNextBtn', 'tiktokOrdersManageInfo',
    'tiktokOrdersNotice', 'tiktokOrdersSummary', 'tiktokOrdersInsightsSummary',
    'tiktokOrdersTrend', 'tiktokOrdersRegionRankBody', 'tiktokOrdersManageList',
    'tiktokOrdersManageStatusTabs', 'tiktokOrdersListPanel', 'tiktokOrdersListTable',
    'tiktokOrdersListInfo', 'tiktokOrdersListSearch', 'tiktokOrdersListStatus',
    'tiktokOrdersListQueryBtn', 'tiktokOrdersListResetBtn',
    'tiktokOrdersListPageSize', 'tiktokOrdersListPrevBtn', 'tiktokOrdersListNextBtn',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `the orders view needs #${id}`);
  }

  // 视图要在页签白名单里，否则切过去是空白。
  assert.match(appSource, /'tiktok-orders'/);
  assert.match(appSource, /loadTikTokOrders/);
  assert.match(appSource, /syncTikTokOrders/);
  assert.match(appSource, /tiktokOrdersSelect/);
  assert.match(appSource, /orders\/stats/, 'TikTok 订单统计接口必须存在');
  assert.match(appSource, /orders\/regions/, 'TikTok 订单地区接口必须存在');
  assert.match(appSource, /renderRegions\([^\n]+'tiktok'/, 'TikTok 地区榜必须复用 Shopee 渲染组件');
  assert.match(repositorySource, /shop_id AS "shopId"/, '订单明细要返回店铺 ID 以显示店铺名');
  assert.match(repositorySource, /raw_json->>'create_time' AS "createTime"/, '订单明细要返回下单时间');
  assert.match(repositorySource, /raw_json->>'update_time' AS "updateTime"/, '订单明细要返回更新时间');
  assert.match(repositorySource, /row\.itemCount = row\.items\.length/, '订单明细要返回商品数');
  assert.match(repositorySource, /row\.skuCount = new Set/, '订单明细要返回 SKU 数');

  // 渲染层。
  assert.match(uiSource, /function renderOrders\(/);
  assert.match(uiSource, /function renderOrderListTable\(/);
  assert.match(uiSource, /orders-status-group-row/, '按状态表要按国家分组');
  assert.match(uiSource, /tiktokOrdersListTable/, '统计页要渲染订单明细表');
  assert.match(uiSource, /function exportOrdersCsv\(/);
  assert.match(uiSource, /renderOrders,\s*exportOrdersCsv/);
  // 防注入：所有**顶层**插值都要过 escapeHtml。
  //
  // ★ 为什么不能直接用正则扫 `${...}`：
  //   escapeHtml 的参数里常有嵌套模板串
  //   （escapeHtml(items.map(item => `${item.productName} x${item.quantity}`).join(...))），
  //   粗扫会把**已经在 escapeHtml 里面**的内层插值也当成漏网的。
  // ★ 所以这里按括号配对提取顶层插值，再逐个判断。
  const renderBlock = uiSource.slice(
    uiSource.indexOf('function renderOrders('),
    uiSource.indexOf('function exportOrdersCsv('),
  );
  // ★ textContent 不是 HTML —— 写进去不会解析成标签，不需要转义。
  //   分页信息就是这种（`pageInfo.textContent = ...`），先把它剔掉再看剩下的。
  const htmlOnly = renderBlock.replace(/\.textContent\s*=[^;]*;/g, '');
  for (const interpolation of topLevelInterpolations(htmlOnly)) {
    const safe = interpolation.startsWith('escapeHtml(')
      // 字面量与数字不需要转义。
      || /^['"`]/.test(interpolation.trim())
      || /^[0-9]/.test(interpolation.trim());
    assert.ok(
      safe,
      `this value is interpolated without escapeHtml: \${${interpolation}}`,
    );
  }
}

Promise.resolve()
  .then(testOrdersSqlIsParameterized)
  .then(testOrderStatusesAreDistinct)
  .then(() => {
    testOrderRoutes();
    testOrderPage();
    assert.match(cssSource, /#view-tiktok-orders #tiktokOrdersSummary \.kpi,[\s\S]*?#tiktokOrdersInsightsSummary \.kpi\{padding:8px 10px/, 'TikTok order KPI cards must use the compact layout');
    assert.ok(cssSource.includes(':is(#ordersSummary,#tiktokOrdersSummary).orders-summary-grid'), 'TikTok order summary must share the Shopee KPI layout contract');
    console.log('TikTok orders page contract: ok');
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
