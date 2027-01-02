'use strict';

/**
 * TikTok「商品信息」页签测试。
 *
 * 覆盖三件事：
 *   1. 前端接线完整 —— 侧栏按钮、视图容器、脚本白名单、视图白名单、店铺下拉框、刷新/导出按钮；
 *   2. 后端路由注册且保留店铺可见范围校验；
 *   3. 商品档案映射与渲染 —— SKU 价格区间、库存合计、状态中文、筛选。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
const uiSource = fs.readFileSync(path.join(root, 'web', 'tiktok-ui-v1.js'), 'utf8');
const router = fs.readFileSync(path.join(root, 'src', 'http-router.js'), 'utf8');
const { TikTokQueryRepository } = require(path.join(root, 'src', 'tiktok-query-repository.js'));

// ---------------------------------------------------------------------------
// 1. 前端接线
// ---------------------------------------------------------------------------
assert.match(html, /data-view="tiktok-products"[^>]*>产品管理<\/button>/, '侧栏缺少产品管理页签');
assert.match(html, /id="view-tiktok-products" class="view-section hidden/, '缺少 #view-tiktok-products');
for (const id of [
  'tiktokProductsSelect', 'tiktokProductsRefreshBtn',
  'tiktokProductsExportBtn', 'tiktokProductsNotice', 'tiktokProductsSummary',
  'tiktokProductsSearch', 'tiktokProductsStatusFilter', 'tiktokProductsCategoryFilter',
  'tiktokProductsCount', 'tkPmHead', 'tkPmBody',
]) {
  assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
}
assert.match(app, /'tiktok-products'/, 'app.js 的 TIKTOK_VIEWS 缺少 tiktok-products');
assert.match(app, /const TIKTOK_SHOP_PICKERS = Object\.freeze\(\[[\s\S]*?'tiktokProductsSelect'/, '店铺下拉框清单缺少 tiktokProductsSelect');
assert.match(app, /async function loadTikTokProductCatalog\(/, '缺少 loadTikTokProductCatalog');
assert.match(app, /state\.view === 'tiktok-products'/, 'loadCurrentView 缺少 tiktok-products 分支');
assert.match(app, /#tiktokProductsRefreshBtn/, '缺少刷新按钮绑定');
assert.match(app, /#tiktokProductsExportBtn/, '缺少导出按钮绑定');
assert.match(app, /['"]tiktokProductsSelect['"], loadTikTokProductCatalog/, '店铺选择器未绑定加载函数');
assert.match(uiSource, /window\.TikTokUI = \{[^}]*renderProductCatalog/, 'TikTokUI 未导出 renderProductCatalog');
assert.match(uiSource, /window\.TikTokUI = \{[^}]*exportProductCatalogCsv/, 'TikTokUI 未导出 exportProductCatalogCsv');

// ---------------------------------------------------------------------------
// 2. 后端路由
// ---------------------------------------------------------------------------
assert.match(
  router,
  /router\.get\('\/tiktok\/shops\/:shopId\/products\/catalog'/,
  '缺少商品基础信息路由',
);
const route = router.match(/router\.get\('\/tiktok\/shops\/:shopId\/products\/catalog'[\s\S]*?\n  \}\);/);
assert.ok(route, '找不到商品基础信息路由实现');
assert.match(route[0], /canSeeTikTokShop\(req, shopId\)/, '商品基础信息路由必须校验店铺可见范围');
assert.match(route[0], /listProductCatalog\(/, '路由必须调用 listProductCatalog');

// ---------------------------------------------------------------------------
// 3. 映射与筛选
// ---------------------------------------------------------------------------
const sampleRows = [
  {
    productId: 'P1', productName: 'Test Product', status: 'ACTIVATE', price: null, currency: 'UNKNOWN', skuCount: 2,
    rawJson: {
      id: 'P1', title: 'Redragon M933 Wireless Mouse', status: 'ACTIVATE', audit: { status: 'NONE' },
      skus: [
        { id: 'S1', seller_sku: 'RD-M933-BK', price: { currency: 'IDR', tax_exclusive_price: '189000' }, inventory: [{ quantity: 12 }, { quantity: 3 }] },
        { id: 'S2', seller_sku: 'RD-M933-WH', price: { currency: 'IDR', tax_exclusive_price: '199000' }, inventory: [{ quantity: 8 }] },
      ],
      create_time: 1783066849, update_time: 1783066900, has_draft: false, is_not_for_sale: false,
      sales_regions: ['ID'], selling_format: 'FIXED_PRICE',
    },
    syncedAt: '2026-12-15T04:00:00Z',
  },
  {
    productId: 'P2', productName: 'Draft Thing', status: 'DRAFT', price: null, currency: 'UNKNOWN', skuCount: 0,
    rawJson: { id: 'P2', title: 'Draft Thing', status: 'DRAFT', has_draft: true, skus: [] },
    syncedAt: '2026-12-15T03:00:00Z',
  },
];

(async () => {
  const repo = new TikTokQueryRepository({ pool: { query: async () => ({ rows: sampleRows }) } });
  const result = await repo.listProductCatalog({ regionGroup: 'ROW', shopId: '7496151954588993629' });
  assert.strictEqual(result.summary.total, 2, '商品总数不对');
  assert.strictEqual(result.summary.active, 1, '在售数不对');
  assert.strictEqual(result.summary.draft, 1, '草稿数不对');
  assert.strictEqual(result.summary.skuTotal, 2, 'SKU 总数不对');
  assert.strictEqual(result.summary.stockTotal, 23, '库存合计不对');
  const first = result.rows[0];
  assert.strictEqual(first.title, 'Redragon M933 Wireless Mouse');
  assert.strictEqual(first.priceMin, 189000, '最低价应取各 SKU 不含税价的最小值');
  assert.strictEqual(first.priceMax, 199000, '最高价应取各 SKU 不含税价的最大值');
  assert.strictEqual(first.currency, 'IDR', '币种应从 SKU 价格里取');
  assert.strictEqual(first.stockTotal, 23, '库存应汇总各仓库 SKU 库存');
  assert.strictEqual(first.skus.length, 2);

  // -------------------------------------------------------------------------
  // 3.1 折扣促销价（DIRECT_DISCOUNT）：无固定 activity_price.amount，用原价 × (1-discount/100) 计算
  // -------------------------------------------------------------------------
  const discountRow = {
    productId: 'P3', productName: 'Discounted Product', status: 'ACTIVATE', price: null, currency: 'MYR', skuCount: 1,
    rawJson: {
      id: 'P3', title: 'Discounted Product', status: 'ACTIVATE',
      skus: [{ id: 'S3', seller_sku: 'DISC-1', price: { currency: 'MYR', tax_exclusive_price: '292' }, inventory: [{ quantity: 10 }] }],
      update_time: 1783066900,
    },
    detailJson: {}, skuPerfJson: null, syncedAt: null,
    // 商品级 DIRECT_DISCOUNT：promo_price 空，discount=50 → 促销价 292 * 0.5 = 146
    promoJson: {
      promo_price: null, promo_currency: 'MYR', discount: '50',
      activity_type: 'DIRECT_DISCOUNT', activity_status: 'ONGOING',
      begin_time: '1795161720', end_time: '1825066740', title: '折扣',
    },
    skuPromosJson: [],
  };
  const discountRepo = new TikTokQueryRepository({ pool: { query: async () => ({ rows: [discountRow] }) } });
  const discountResult = await discountRepo.listProductCatalog({ regionGroup: 'ROW', shopId: '1' });
  const discounted = discountResult.rows[0];
  assert.strictEqual(discounted.promoPrice, 146, 'DIRECT_DISCOUNT 商品级促销价应为原价×(1-50%)=146');
  assert.strictEqual(discounted.promoDiscount, 50, '折扣幅度应保留为 50');
  assert.strictEqual(discounted.activityType, 'DIRECT_DISCOUNT', '活动类型应为 DIRECT_DISCOUNT');
  assert.ok(discounted.activityBegin, '活动开始时间应存在');
  assert.ok(discounted.activityEnd, '活动结束时间应存在');

  // SKU 级 DIRECT_DISCOUNT：sku.discount=55 → 促销价 100 * 0.45 = 45
  const skuDiscountRow = {
    productId: 'P4', productName: 'Sku Discounted', status: 'ACTIVATE', price: null, currency: 'MYR', skuCount: 1,
    rawJson: {
      id: 'P4', title: 'Sku Discounted', status: 'ACTIVATE',
      skus: [{ id: 'S4', seller_sku: 'SD-1', price: { currency: 'MYR', tax_exclusive_price: '100' }, inventory: [{ quantity: 5 }] }],
      update_time: 1783066900,
    },
    detailJson: {}, skuPerfJson: null, promoJson: null, syncedAt: null,
    skuPromosJson: [
      { sku_id: 'S4', promo_price: null, promo_currency: 'MYR', discount: '55',
        activity_type: 'DIRECT_DISCOUNT', activity_status: 'ONGOING',
        begin_time: '1778760720', end_time: '1809173520', title: '折扣' },
    ],
  };
  const skuDiscountRepo = new TikTokQueryRepository({ pool: { query: async () => ({ rows: [skuDiscountRow] }) } });
  const skuDiscountResult = await skuDiscountRepo.listProductCatalog({ regionGroup: 'ROW', shopId: '1' });
  const skuDiscounted = skuDiscountResult.rows[0].skus[0].promotions[0];
  assert.strictEqual(skuDiscounted.promoPrice, 45, 'DIRECT_DISCOUNT SKU 级促销价应为原价×(1-55%)=45');
  assert.strictEqual(skuDiscounted.discount, 55, 'SKU 折扣幅度应保留为 55');

  // -------------------------------------------------------------------------
  // 3.2 商品详情扩展字段：多图/视频/描述/SKU 销售属性 + 订单经营表现（对齐 Shopee 详情弹窗）
  // -------------------------------------------------------------------------
  const richRow = {
    productId: 'P5', productName: 'Rich Product', status: 'ACTIVATE', price: null, currency: 'THB', skuCount: 1,
    rawJson: {
      id: 'P5', title: 'Rich Product', status: 'ACTIVATE',
      skus: [{
        id: 'S5', seller_sku: 'RICH-1',
        price: { currency: 'THB', sale_price: '1666', tax_exclusive_price: '1666' },
        inventory: [{ quantity: 0 }],
        status_info: { status: 'NORMAL' },
        sales_attributes: [{ id: 'a', name: 'รุ่น', value_id: 'v', value_name: 'M612', sku_img: { urls: ['https://img.example/sku.jpg'], thumb_urls: ['https://img.example/sku_t.jpg'] } }],
        sku_weight: { unit: 'KILOGRAM', value: '0.1' },
        sku_dimensions: { unit: 'CENTIMETER', width: '10', height: '10', length: '10' },
        global_listing_policy: { price_sync: false, inventory_type: 'EXCLUSIVE' },
      }],
      update_time: 1783066900,
    },
    detailJson: {
      id: 'P5', title: 'Rich Product', status: 'ACTIVATE',
      main_images: [
        { uri: 'u1', urls: ['https://img.example/1.jpg'], thumb_urls: ['https://img.example/1_t.jpg'], width: 1024, height: 1024 },
        { uri: 'u2', urls: ['https://img.example/2.jpg'], thumb_urls: ['https://img.example/2_t.jpg'], width: 1024, height: 1024 },
      ],
      video: { id: 'v', url: 'https://cdn.example/v.mp4', cover_url: 'https://cdn.example/c.jpg', format: 'mp4', width: 576, height: 1024, size: 934489 },
      description: '<p>Hello</p><img src="https://img.example/desc.jpg"><p>World</p>',
      size_charts: [{ id: 'sc' }], is_cod_allowed: true, is_pre_owned: false,
      shipping_insurance_requirement: 'NOT_SUPPORTED',
      subscribe_info: { subscribe_status: 'NONE', support_subscribe: false },
      brand: { id: 'b', name: 'REDRAGON' },
      category_chains: [{ id: 'c1', is_leaf: false, local_name: 'Computers' }, { id: 'c2', is_leaf: true, local_name: 'Mice' }],
      product_attributes: [{ id: 'a1', name: 'Warranty', values: [{ id: 'v1', name: '24 Months' }] }],
      package_weight: { unit: 'KILOGRAM', value: '0.1' },
      package_dimensions: { unit: 'CENTIMETER', width: '10', height: '10', length: '10' },
    },
    skuPerfJson: null, promoJson: null, skuPromosJson: [], syncedAt: null,
    orderPerfJson: { units: 12, orders: 5, revenue: 1234.5, discount: 88, currency: 'THB', last7_units: 3, last7_revenue: 300, last7_orders: 2, last_order_date: '2026-12-30' },
  };
  const richRepo = new TikTokQueryRepository({ pool: { query: async () => ({ rows: [richRow] }) } });
  const rich = (await richRepo.listProductCatalog({ regionGroup: 'ROW', shopId: '1' })).rows[0];
  assert.strictEqual(rich.mainImages.length, 2, '应解析 productDetail.main_images 全部图片');
  assert.strictEqual(rich.mainImages[0].url, 'https://img.example/1.jpg');
  assert.strictEqual(rich.video.format, 'mp4', '应解析商品视频');
  assert.strictEqual(rich.description.images[0], 'https://img.example/desc.jpg', '应抽出描述图');
  assert.ok(rich.description.text.includes('Hello'), '应抽出描述纯文本');
  assert.strictEqual(rich.categoryChainsFull.length, 2, '应保留完整类目链');
  assert.strictEqual(rich.orderPerf.last7Units, 3, '应解析订单明细聚合的近7天销量');
  assert.strictEqual(rich.orderPerf.orders, 5, '应解析累计订单数');
  const richSku = rich.skus[0];
  assert.strictEqual(richSku.salesAttributes[0].valueName, 'M612', '应解析 SKU 销售属性');
  assert.strictEqual(richSku.skuWeight.value, 0.1, '应解析 SKU 重量');
  assert.strictEqual(richSku.salePrice, 1666, '应保留 sale_price');
  assert.strictEqual(richSku.globalListingPolicy.inventoryType, 'EXCLUSIVE');

  const draftOnly = await repo.listProductCatalog({ regionGroup: 'ROW', shopId: '1', status: 'draft' });
  assert.strictEqual(draftOnly.total, 1, '按状态筛选应只留在草稿');
  const bySku = await repo.listProductCatalog({ regionGroup: 'ROW', shopId: '1', query: 'rd-m933' });
  assert.strictEqual(bySku.total, 1, '搜索应能匹配 SKU 编码');

  // -------------------------------------------------------------------------
  // 4. 渲染
  // -------------------------------------------------------------------------
  const registry = new Map();
  const makeElement = () => {
    const set = new Set();
    return {
      innerHTML: '', textContent: '', value: '',
      classList: {
        add(name) { set.add(name); }, remove(name) { set.delete(name); }, contains(name) { return set.has(name); },
        toggle(name, force) { if (force === undefined) { set.has(name) ? set.delete(name) : set.add(name); } else if (force) { set.add(name); } else { set.delete(name); } },
      },
      addEventListener() {}, appendChild() {}, removeChild() {}, click() {},
    };
  };
  const byId = (id) => { if (!registry.has(id)) registry.set(id, makeElement()); return registry.get(id); };
  global.Blob = class { constructor(parts) { this.content = parts.join(''); } };
  global.URL = { createObjectURL() { return 'blob:stub'; }, revokeObjectURL() {} };
  global.document = {
    body: makeElement(),
    createElement: makeElement,
    addEventListener() {},
    querySelector(selector) { return selector.startsWith('#') ? byId(selector.slice(1)) : null; },
    querySelectorAll() { return []; },
  };
  global.window = {};
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'Blob', 'URL', uiSource)(global.window, global.document, global.Blob, global.URL);

  const ui = global.window.TikTokUI;
  assert.ok(ui && ui.renderProductCatalog, 'renderProductCatalog 必须导出');
  ui.renderProductCatalog(result);
  const head = byId('tkPmHead').innerHTML;
  const body = byId('tkPmBody').innerHTML;
  assert.strictEqual((head.match(/<th/g) || []).length, 14, '表头应有 14 列（含复选框，对齐 Shopee 商品明细格式）');
  assert.match(body, /Redragon M933 Wireless Mouse/, '应渲染商品名称');
  assert.match(body, /在售/, '状态应显示中文「在售」');
  assert.match(body, /189,000 – 199,000 IDR/, '售价应显示区间与币种');
  assert.match(byId('tiktokProductsNotice').innerHTML, /商品接口/, '页面应说明数据来源与口径');

  // 筛选：只看草稿（状态下拉）
  ui.setTkStatusFilter('DRAFT');
  assert.doesNotMatch(byId('tkPmBody').innerHTML, /Redragon M933/, '按草稿筛选后不应出现在售商品');
  assert.match(byId('tkPmBody').innerHTML, /Draft Thing/, '按草稿筛选后应保留草稿商品');
  assert.match(byId('tiktokProductsCount').textContent, /1 \/ 1/, '计数应反映筛选结果');

  // -------------------------------------------------------------------------
  // 5. 「展开 SKU」入口统一到商品详情弹窗（对齐 Shopee）+ 商品级促销回退
  //   商品级活动（product_level=PRODUCT）促销价挂在商品层，products[].skus[] 为空，
  //   SKU 无独立 promotions，但商品有 promoPrice/activityBegin/End。规格与内容页签
  //   应回退展示商品级促销价与活动起止时间，而不是显示「—」。
  // -------------------------------------------------------------------------
  assert.doesNotMatch(html, /id="tkSkuDetailModal"/, '旧版独立 SKU 明细弹窗应已下线');
  assert.match(app, /openTkProductDetail\(btn\.dataset\.tkSkuDetail, 'specs'\)/, 'SKU 入口应打开详情弹窗并落在规格与内容页签');
  assert.ok(ui.openTkSkuDetail, 'openTkSkuDetail 兼容别名必须导出');
  const promoPayload = {
    rows: [{
      productId: 'P1', title: 'Redragon K552', currency: 'MYR',
      promoPrice: 249, promoCurrency: 'MYR', promoDiscount: 15,
      activityType: 'DIRECT_DISCOUNT', activityStatus: 'ONGOING',
      activityBegin: '2025-12-29T09:20:00.000Z', activityEnd: '2026-01-21T12:53:20.000Z',
      skus: [
        { skuId: 'S1', sellerSku: 'RDK552RGB', price: 292, currency: 'MYR', stock: 19, promotions: [] },
        { skuId: 'S2', sellerSku: 'RDK552WRGB', price: 292, currency: 'MYR', stock: 20, promotions: [] },
      ],
    }],
    summary: { total: 1 },
  };
  ui.renderProductCatalog(promoPayload);
  ui.openTkSkuDetail('P1');
  assert.ok(!byId('tkProductDetailModal').classList.contains('hidden'), 'SKU 入口应打开商品详情弹窗');
  const skuModalHtml = byId('tkProductDetailBody').innerHTML;
  assert.match(skuModalHtml, /content-tab active" aria-selected="true" data-tk-detail-tab="specs"/, 'SKU 入口应默认落在规格与内容页签');
  assert.match(skuModalHtml, /data-tk-detail-panel="specs"(?![^>]*hidden)/, '规格与内容页签应可见');
  assert.match(skuModalHtml, /<th>促销价<\/th>/, '规格表应有促销价列');
  assert.match(skuModalHtml, /<th>活动起止时间<\/th>/, '规格表应有活动起止时间列');
  assert.match(skuModalHtml, /249\s*MYR/, '商品级促销价应回退展示到每个 SKU');
  assert.match(skuModalHtml, /292\s*MYR/, '规格表应展示 SKU 原价');
  assert.match(skuModalHtml, /2025-12-29/, '商品级活动开始时间应回退展示');
  assert.match(skuModalHtml, /2026-01-21/, '商品级活动结束时间应回退展示');

  // -------------------------------------------------------------------------
  // 6. 商品详情弹窗：对齐 Shopee 的 7 页签 + 图片轮播 + 关键指标
  // -------------------------------------------------------------------------
  assert.ok(ui.openTkProductDetail, 'openTkProductDetail 必须导出');
  ui.renderProductCatalog({ rows: [rich], summary: { total: 1 } });
  ui.openTkProductDetail('P5');
  const detailHtml = byId('tkProductDetailBody').innerHTML;
  const tabs = [...detailHtml.matchAll(/data-tk-detail-tab="([^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(tabs,
    ['overview', 'performance', 'ads', 'campaigns', 'affiliate', 'specs', 'reviews'],
    '详情弹窗应有与 Shopee 一致的 7 个页签');
  assert.match(detailHtml, /1 \/ 2/, '多图图集应显示 1/N 轮播计数');
  assert.match(detailHtml, /▶ 商品视频/, '应展示商品视频入口');
  assert.match(detailHtml, /近7天销量/, '经营表现页签应有近7天销量');
  assert.match(detailHtml, /广告投放/, '无商品级广告数据时应给出口径说明');
  assert.match(detailHtml, /规格与价格/, '规格与内容页签应有规格与价格表');
  assert.match(detailHtml, /商品描述/, '规格与内容页签应有商品描述');
  assert.match(detailHtml, /评价总数/, '商品评价页签应有空态说明');
  assert.match(detailHtml, /tiktok_order_items/, '底部应说明数据来源');

  // 主页面格式对齐：SKU 展开按钮 + 多操作列 + 「有促销」快捷筛选
  ui.setTkStatusFilter('');  // 清掉前面 DRAFT 筛选留下的状态
  ui.setTkQuick('');
  ui.setTkCategoryFilter('');
  ui.renderProductCatalog({ rows: [rich], summary: { total: 1 } });
  assert.match(byId('tkPmBody').innerHTML, /展开 1 个 SKU/, 'SKU 列应有「展开 N 个 SKU」入口');
  assert.match(byId('tkPmBody').innerHTML, /复制 ID/, '操作列应有第二个动作');
  assert.match(html, /data-tk-quick="promo"/, '快捷筛选应含「有促销」');

  console.log('tiktok products page tests passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
