'use strict';

/**
 * 产品管理：接入 Product Management 应用 + 导航栏上的「产品管理」页。
 *
 * ★ 这次改动有两件事 ——
 *   1. 平台接入里多一个应用可连：后台那个 Product Management
 *      （Live 2058445 / Test 1258023 · App Category: Product Management）。
 *      官方那一类管的是商品本身：商品列表、刊登状态、类目、SKU 价格与库存；
 *      拿不到订单、流量、广告、联盟、直播。
 *   2. 导航栏多一页「产品管理」：商品明细与按店铺看，
 *      页头说明这个应用连了没有 —— 没连就说没连，
 *      不把广告应用顺带拉来的那部分说成是商品管理的数。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

const router = read('src/http-router.js');
const connectionsUi = read('web/platform-connections-ui-v1.js');
const page = read('web/product-management-ui-v1.js');
const workspacePage = read('web/product-management-workspace-v1.js');
const html = read('web/index.html');
const app = read('web/app.js');
const styles = read('web/styles.css');
const runner = read('src/shop-sync-runner.js');

const {
  BACKEND_APPLICATIONS,
  ROLE_TO_BACKEND,
  ROLE_LABELS,
  ROLE_CAPABILITIES,
  CAPABILITY_ENDPOINTS,
} = require('../src/backend-applications');
const { APP_ENV, APP_ROLES } = require('../src/config');
const { PRODUCTION_ROLES } = require('../src/deployment-mode');
const { ENDPOINTS } = require('../src/catalog');
const { SUPPORTED_ROLES } = require('../src/app-oauth-service');
const { ProductManagementRepository } = require('../src/product-management-repository');
const { syncProductManagement, normalizeListingItem } = require('../src/sync-product-management');

test('后台登记：Product Management 照后台 App List 抄', () => {
  const app = BACKEND_APPLICATIONS.PRODUCT;
  assert.ok(app, '后台那个 Product Management 要登记在册');
  assert.equal(app.backendName, 'Product Management');
  assert.equal(app.appCategory, 'Product Management');
  assert.equal(app.livePartnerId, '2058445');
  assert.equal(app.testPartnerId, '1258023');
  assert.equal(ROLE_TO_BACKEND.PRODUCT, 'PRODUCT');
  assert.ok(ROLE_LABELS.PRODUCT, '页面上要有个中文名');
  assert.deepEqual(ROLE_CAPABILITIES.PRODUCT, ['product-management']);
});

test('能力项：商品管理指向商品列表那组接口', () => {
  const capability = CAPABILITY_ENDPOINTS['product-management'];
  assert.ok(capability, '商品管理这一项要登记');
  assert.equal(capability.path, '/api/v2/product/get_product_list');
  assert.equal(ENDPOINTS.productListing.path, capability.path);
  assert.equal(ENDPOINTS.productListing.app, 'PRODUCT');
  assert.equal(ENDPOINTS.productListingItems.app, 'PRODUCT');
});

test('凭据与角色：PRODUCT 是一个可以授权、可以调的应用', () => {
  assert.ok(APP_ENV.PRODUCT, '配置里要有 PRODUCT 这一套环境变量');
  assert.equal(APP_ENV.PRODUCT.partnerId, 'SHOPEE_PRODUCT_PARTNER_ID');
  assert.equal(APP_ENV.PRODUCT.partnerKey, 'SHOPEE_PRODUCT_PARTNER_KEY');
  assert.ok(APP_ROLES.includes('PRODUCT'));
  assert.ok(PRODUCTION_ROLES.includes('PRODUCT'), '生产模式要允许它');
  assert.ok(SUPPORTED_ROLES.includes('PRODUCT'), '应用授权那条路要认它');
});

test('平台接入：多一个 Product Management 可连', () => {
  assert.ok(connectionsUi.includes("role: 'PRODUCT'"), '连接清单里要有它');
  assert.ok(connectionsUi.includes("name: 'Product Management'"));
  assert.ok(connectionsUi.includes('backend: \'PRODUCT\''), '它对后台那个应用');
  assert.ok(connectionsUi.includes('PRODUCT: \'analytics.hitechanalysis.top\''), '回调域名要登记');
  assert.ok(connectionsUi.includes('PRODUCT: \'Product Management\''), '显示名要有兜底');
  // ★ 连接入口走应用授权那条路（/app/oauth/start）。
  assert.ok(
    /function connectUrl\(connection, shopId\)[\s\S]*?\/app\/oauth\/start\?app=/.test(connectionsUi),
    '连接入口要走应用授权',
  );
});

test('导航栏：有「产品管理」这一页', () => {
  assert.ok(html.includes('data-view="products"'), '导航里要有这一项');
  assert.ok(html.includes('>产品管理</button>'), '按钮上要写着产品管理');
  assert.ok(html.includes('id="view-products"'), '要有对应的视图');
  assert.ok(html.includes('/product-management-workspace-v1.js'), '页面脚本要加载新版工作台');
  assert.ok(app.includes("state.view === 'products'"), '切到这一页要取数');
});

test('页面骨架：授权提示、KPI、店铺表与商品表都在', () => {
  for (const id of [
    'productsSummary', 'productsNotice', 'productsHead', 'productsBody',
    'productsShopHead', 'productsShopBody', 'productsSearch',
    'productsStatusFilter', 'productsRefreshBtn', 'productsPrevBtn', 'productsNextBtn',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `页面少了一个容器：${id}`);
  }
  assert.ok(page.includes('/api/shopee-analytics/product-management'), '页面要读这个接口');
  assert.ok(styles.includes('#view-products .content-table'), '表格要有样式');
});

test('接口：/product-management 按可见店铺给数，并带上授权状态', () => {
  assert.ok(router.includes("router.get('/product-management'"), '接口要注册');
  const route = router.match(/router\.get\('\/product-management'[\s\S]*?\n  \}\);/)[0];
  assert.ok(route.includes('repo.listItems('), '要读商品明细');
  assert.ok(route.includes('repo.shopSummaries('), '要读每家店的概览');
  assert.ok(route.includes("appOAuthService.status({ role: 'PRODUCT'"), '要问这个应用连了没有');
  assert.ok(route.includes('authorizedShopCount'), '要说出有几家店连上了');
});

test('商品档案：按状态与关键词筛，并按 SKU 汇总价格与库存', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/count\(\*\)/.test(sql)) return { rows: [{ total: 2 }] };
      return {
        rows: [{
          shop_id: 1, item_id: 100, item_name: '鼠标', item_sku: 'SKU-1',
          item_status: 'NORMAL', category_id: 101, update_time: 1796813724,
          synced_at: new Date('2026-12-15T10:00:00Z'),
          sku_count: 2, stock_total: 7, out_of_stock_sku_count: 1,
          price_min: 10, price_max: 12,
          original_price_min: 20, original_price_max: 24,
          models: [{ modelId: 1, currentPrice: 10, originalPrice: 20, stock: 4 }],
        }],
      };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const result = await repo.listItems({ shopIds: [1], status: 'normal', query: '鼠标', limit: 20, offset: 0 });
  assert.equal(result.total, 2);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].skuCount, 2);
  assert.equal(result.rows[0].stockTotal, 7);
  assert.equal(result.rows[0].outOfStockSkuCount, 1);
  assert.equal(result.rows[0].priceMin, 10);
  assert.equal(result.rows[0].originalPriceMin, 20);
  assert.equal(result.rows[0].originalPriceMax, 24);
  assert.equal(result.rows[0].models[0].originalPrice, 20);
  assert.ok(calls.some(call => call.sql.includes("'originalPrice', mm.original_price")), '商品查询要读取 SKU 原价');
  // ★ 状态与关键词都要进 SQL —— 前端筛了，后端得真的筛。
  const itemQuery = calls.find(call => /FROM shopee_products p/.test(call.sql) && /LIMIT/.test(call.sql));
  assert.ok(itemQuery.sql.includes('upper(p.item_status) = $2'), '状态筛选要进 SQL');
  assert.ok(itemQuery.sql.includes('p.item_name ILIKE $3'), '关键词筛选要进 SQL');
  assert.deepEqual(itemQuery.params.slice(0, 3), [[1], 'NORMAL', '%鼠标%']);
});

test('回调域名预检：要查所有能授权的应用，不能漏掉新加的那个', () => {
  // ★ 这条曾经漏过 ——
  //   名单写死在接口里，加了 Product Management 之后没跟着改，
  //   于是密钥写错时平台答「Wrong sign.」，
  //   而页面上那句「回调域名对不上」压根不会显示。
  const route = router.match(/router\.get\('\/app\/redirect-domains'[\s\S]*?\n  \}\);/)[0];
  assert.ok(route.includes('const roles = SUPPORTED_ROLES;'), '预检名单要跟着支持的应用走');
  assert.ok(!/const roles = \[[^\]]*\]/.test(route), '不能写死一份名单');
  assert.ok(SUPPORTED_ROLES.includes('PRODUCT'), 'Product Management 要在预检名单里');
});

test('同步：Product Management 应用的商品落进既有的商品表', async () => {
  const upserted = [];
  const models = [];
  const client = {
    async shopRequest({ path }) {
      if (path.endsWith('get_product_list')) {
        return {
          response: {
            product_list: [{ product_id: 900, item_id_list: [100], category_id: 101, status: 'NORMAL' }],
          },
        };
      }
      return {
        response: {
          item_list: [{
            item_id: 100, product_id: 900, item_name: '鼠标', item_status: 'NORMAL',
            models: [{
              model_id: 1, model_sku: 'S1', model_name: '黑',
              price_info: [{ current_price: 12, original_price: 15 }],
              stock_info: { stock: 3 },
            }],
          }],
        },
      };
    },
  };
  const result = await syncProductManagement({
    client,
    accessToken: 'token',
    shopId: 1,
    productRepository: {
      async upsertItem({ shopId, item }) { upserted.push({ shopId, item }); },
      async replaceModels(payload) { models.push(payload); },
    },
    rawRepository: null,
  });
  assert.equal(result.itemCount, 1);
  assert.equal(upserted.length, 1);
  assert.equal(upserted[0].item.itemName, '鼠标');
  assert.equal(upserted[0].item.itemStatus, 'NORMAL');
  assert.equal(models.length, 1);
  assert.equal(models[0].models[0].currentPrice, 12);
  assert.equal(models[0].models[0].stock, 3);
});

test('同步步骤：商品走全量/增量混合，坏的 product-management 端点已 retire', () => {
  // 2026-12-17：商品同步统一走 service.syncProducts（get_item_list 链路），
  // 全量兜底用 fullProductSync 开关；旧的 get_product_list 端点（404）不再调用。
  assert.ok(runner.includes('fullProductSync'), '要有全量商品同步开关');
  assert.ok(runner.includes('service.syncProducts'), '商品走成熟的 get_item_list 链路');
  assert.ok(runner.includes('NO_PRODUCT_CLIENT'), '没授权 PRODUCT 的店仍要记录跳过');
  assert.ok(!runner.includes('syncProductManagement('), '坏端点不能再被编排调用');
});

test('全量商品同步：失败不消耗当天重试机会', () => {
  const scheduler = read('scripts/sync-scheduler.cjs');
  const decision = scheduler.indexOf('const doFullProductSync');
  const log = scheduler.indexOf('console.log(JSON.stringify({', decision);
  const run = scheduler.indexOf('const outcome = await runSync', decision);
  const mark = scheduler.indexOf('state.productFullSyncDate = todayKey', run);
  assert.ok(decision >= 0 && log > decision && run > log && mark > run, '成功标记必须放在同步执行之后');
  assert.match(scheduler.slice(decision, log), /state\.productFullSyncDate !== todayKey/);
  assert.doesNotMatch(scheduler.slice(decision, log), /job\.primary === true/, '第二时段必须能重试失败的全量同步');
});

test('库存是「不知道」还是「真的是 0」——要分得清', async () => {
  const pool = {
    async query(sql) {
      if (/count\(\*\)/.test(sql)) return { rows: [{ total: 1 }] };
      return {
        rows: [{
          shop_id: 1, item_id: 100, item_name: '鼠标', item_sku: 'SKU-1',
          item_status: 'NORMAL', category_id: 101, update_time: 1796813724,
          synced_at: new Date('2026-12-15T10:00:00Z'),
          sku_count: 3, stock_total: null, out_of_stock_sku_count: null,
          price_min: 10, price_max: 12,
        }],
      };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const result = await repo.listItems({ shopIds: [1] });
  // ★ 平台没报库存的时候，写 0 会让读者以为卖光了 ——
  assert.equal(result.rows[0].stockTotal, null);
  assert.equal(result.rows[0].outOfStockSkuCount, null);
});

test('字段认得：平台把价格与库存放在不同地方，都要认出来', () => {
  const a = normalizeListingItem({
    item_id: 1,
    models: [{ model_id: 2, price_info: [{ current_price: 9 }], stock_info: { stock: 4 } }],
  });
  assert.equal(a.models[0].currentPrice, 9);
  assert.equal(a.models[0].stock, 4);
  const b = normalizeListingItem({
    item_id: 1,
    model_list: [{ model_id: 2, current_price: 8, stock: 2 }],
  });
  assert.equal(b.models[0].currentPrice, 8);
  assert.equal(b.models[0].stock, 2);
});

test('第二轮：类目筛选 + 白名单排序进 SQL，排序方向不拼进用户输入', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (/count\(\*\)/.test(sql)) return { rows: [{ total: 0 }] };
      return { rows: [] };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  await repo.listItems({
    shopIds: [1], status: 'NORMAL', query: '鼠标', categoryId: 101,
    sortBy: 'price', sortDir: 'asc', limit: 20, offset: 0,
  });
  const itemQuery = calls.find(call => /FROM shopee_products p/.test(call.sql) && /LIMIT/.test(call.sql));
  assert.ok(itemQuery.sql.includes('p.category_id = $4'), '类目参数要进 SQL');
  assert.deepEqual(itemQuery.params.slice(0, 4), [[1], 'NORMAL', '%鼠标%', 101]);
  assert.ok(itemQuery.sql.includes('ORDER BY price_min ASC NULLS LAST'), '白名单排序片段要进 SQL');
  // 恶意 sortBy 不能进 ORDER BY——只允许白名单列，攻击串一律退回默认排序。
  const calls2 = [];
  const pool2 = {
    async query(sql) {
      calls2.push(sql);
      if (/count\(\*\)/.test(sql)) return { rows: [{ total: 0 }] };
      return { rows: [] };
    },
  };
  const repo2 = new ProductManagementRepository({ pool: pool2 });
  await repo2.listItems({ shopIds: [1], sortBy: 'price; DROP TABLE x--', sortDir: 'asc' });
  const q2 = calls2.find(sql => /ORDER BY/.test(sql));
  assert.ok(/ORDER BY p\.synced_at (ASC|DESC) NULLS LAST/.test(q2), '非法排序列要回落到默认列，不能注入');
  assert.ok(!q2.includes('DROP TABLE'), 'SQL 里绝不能出现注入串');
});

test('第二轮：导出 / 风险诊断两个接口都注册了，且权限与列表同源', () => {
  assert.ok(router.includes("router.get('/product-management/export'"), '要有导出接口');
  assert.ok(router.includes("router.get('/product-management/risks'"), '要有风险诊断接口');
  const exportRoute = router.match(/router\.get\('\/product-management\/export'[\s\S]*?\n  \}\);/)[0];
  assert.ok(exportRoute.includes('req.auth.shopIds'), '导出接口要按可见店铺过滤');
  assert.ok(exportRoute.includes('maxLimit: EXPORT_CAP'), '导出要放大单页上限');
  assert.ok(exportRoute.includes('truncated'), '超上限要回传截断标记');
  const riskRoute = router.match(/router\.get\('\/product-management\/risks'[\s\S]*?\n  \}\);/)[0];
  assert.ok(riskRoute.includes('listRiskItems'), '风险接口要读风险清单');
  assert.ok(riskRoute.includes('req.auth.shopIds'), '风险接口要按可见店铺过滤');
});

test('第二轮：风险清单只返回事实，四类规则齐全且阈值被钳制', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      return {
        rows: [{
          shop_id: 1, item_id: 100, item_name: '鼠标', item_sku: 'S1',
          item_status: 'BANNED', category_name: '配件',
          synced_at: new Date('2026-12-01T00:00:00Z'),
          sku_count: 3, out_of_stock_sku_count: 2, stock_total: 5,
          price_min: 2, price_max: 20,
        }],
      };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const items = await repo.listRiskItems({ shopIds: [1], staleDays: 7, priceRatio: 5 });
  assert.equal(items.length, 1);
  const codes = items[0].risks.map(r => r.code).sort();
  assert.deepEqual(codes, ['BAD_STATUS', 'OUT_OF_STOCK', 'PRICE_OUTLIER', 'STALE']);
  assert.ok(items[0].risks.every(r => typeof r.fact === 'string' && r.fact.length > 0), '每条风险都要有数据事实');
  assert.ok(items[0].risks.every(r => !('advice' in r)), '后端不下建议/不下结论');
  // 阈值钳制：传入极端值不能原样进 SQL。
  assert.ok(calls[0].params[1] >= 1 && calls[0].params[1] <= 365, '未同步天数要被钳制');
  assert.ok(calls[0].params[2] >= 1 && calls[0].params[2] <= 1000, '价差倍数要被钳制');
});

test('第二轮：前端有类目/排序/导出/分页/诊断控件，事实与建议分开显示', () => {
  for (const id of [
    'productsCategoryFilter', 'productsExportBtn', 'productsPageSize',
    'productsThresholdBtn', 'productsRiskRefreshBtn', 'productsBulkAction',
    'productsRiskSummary', 'productsRiskHead', 'productsRiskBody', 'productsToast',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `页面少了控件：${id}`);
  }
  assert.ok(html.includes('data-products-tab="risks"'), '要有风险诊断 tab');
  assert.ok(workspacePage.includes('data-sort='), '表头排序按钮要在');
  assert.ok(workspacePage.includes('/product-management/export'), '前端要调导出接口');
  assert.ok(workspacePage.includes('/product-management/workspace'), '前端要调工作台聚合接口');
  assert.ok(workspacePage.includes('data-follow-risk='), '风险行要支持标记跟进');
  assert.ok(workspacePage.includes('data-cost-key='), 'SKU 行要支持维护成本');
  assert.ok(html.includes('建议动作需人工复核'), '建议要明确标注需人工复核');
  assert.ok(workspacePage.includes('data-column='), '自定义列显隐要在');
  assert.ok(workspacePage.includes('个人视图'), '个人视图要在');
});

test('第三轮：产品管理三张表居中用 !important 覆盖全局左对齐；风险项带图片', () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'web', 'styles.css'), 'utf8');
  assert.ok(
    /#view-products \.content-table th,\s*#view-products \.content-table td\{text-align:center!important;vertical-align:middle\}/.test(css),
    '三张表要 text-align:center!important 才能压过全局 left!important',
  );
  const repo = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'product-management-repository.js'), 'utf8');
  assert.ok(repo.includes('imageUrls: Array.isArray(row.image_urls) ? row.image_urls : []'), '风险查询要带出 imageUrls');
});

test('库存认得平台真实对象形状，且未知库存仍为 null', () => {
  const item = normalizeListingItem({
    item_id: 1,
    models: [{
      model_id: 2,
      price_info: [{ current_price: 9 }],
      stock_info_v2: {
        seller_stock: [{ stock: 18 }, { stock: 2 }],
        summary_info: { total_available_stock: 20 },
      },
    }],
  });
  assert.equal(item.models[0].stock, 20);
  const unknown = normalizeListingItem({ item_id: 1, models: [{ model_id: 2, stock_info_v2: {} }] });
  assert.equal(unknown.models[0].stock, null);
});

test('商品回填脚本：无效 shop-id 必须报错，不能悄悄变成全店回填', () => {
  const script = read('scripts/backfill-product-management.cjs');
  assert.match(script, /rawShopId === null \? null : Number\(rawShopId\)/);
  assert.match(script, /--shop-id must be a positive integer/);
  assert.match(script, /onlyShopId === null \|\| Number\(shop\.shopId\) === onlyShopId/);
});

test('分页：下一页/上一页用 pageSize 计算总页数，不能引用已废弃的 PAGE_SIZE', () => {
  const ui = read('web/product-management-ui-v1.js');
  // PAGE_SIZE 常量已在第二轮优化中改名为 pageSize；若按钮处理器里残留旧名，
  // 点击会因 ReferenceError 静默失败（.catch 吞掉），表现为「下一页没反应」。
  assert.ok(!/\bPAGE_SIZE\b/.test(ui), '源码里不得残留未定义的 PAGE_SIZE 常量引用');
  assert.match(ui, /const pages = Math\.max\(1, Math\.ceil\(\(total \|\| 0\) \/ pageSize\)\);[\s\S]{0,120}if \(page >= pages\) return;/, '下一页必须按 pageSize 算总页数并到末页停住');
});

test('产品管理「折扣活动」页签按商品反查 ERP 折扣，且 ERP 活动总览正名', () => {
  const html = read('web/index.html');
  const ui = read('web/product-management-ui-v1.js');
  const router = read('src/http-router.js');
  const repo = read('src/product-management-repository.js');
  assert.match(html, /data-products-tab="discounts"/, '产品管理要有折扣活动页签');
  assert.match(html, /id="productsDiscountStateFilter"/, '折扣活动页签要有状态筛选');
  assert.match(html, /<h3>商品折扣活动 /, '店铺活动总览要正名，避免与优惠券混淆');
  assert.match(router, /router\.get\('\/product-management\/discounts'/, '后端要提供按商品反查折扣的接口');
  assert.match(repo, /async listDiscountedItems\(/, '仓储要按商品聚合折扣活动');
  assert.match(repo, /FROM shopee_discount_items di[\s\S]*JOIN shopee_discounts d/, '必须复用 ERP 折扣同源代码表');
  assert.match(ui, /product-management\/discounts\?/, '前端要调用折扣反查接口');
});
