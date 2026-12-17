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
  assert.ok(html.includes('/product-management-ui-v1.js'), '页面脚本要加载');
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
