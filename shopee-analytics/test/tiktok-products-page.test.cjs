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
  // 5. SKU 弹窗：商品级促销回退
  //   商品级活动（product_level=PRODUCT）促销价挂在商品层，products[].skus[] 为空，
  //   SKU 无独立 promotions，但商品有 promoPrice/activityBegin/End。此时弹窗应回退
  //   展示商品级促销价与活动区间，而不是显示「—」。
  // -------------------------------------------------------------------------
  assert.ok(ui.openTkSkuDetail, 'openTkSkuDetail 必须导出');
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
  const skuModalHtml = byId('tkSkuDetailBody').innerHTML;
  assert.match(skuModalHtml, /249\s*MYR/, '商品级促销价应回退展示到每个 SKU');
  assert.match(skuModalHtml, /2025-12-29/, '商品级活动开始时间应回退展示');
  assert.match(skuModalHtml, /2026-01-21/, '商品级活动结束时间应回退展示');
  assert.doesNotMatch(
    skuModalHtml,
    /pm-muted">—<\/span>/,
    '商品级促销回退后，促销价不应再显示为「—」',
  );

  console.log('tiktok products page tests passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
