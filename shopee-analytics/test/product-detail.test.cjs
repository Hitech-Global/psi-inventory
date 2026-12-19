'use strict';

/**
 * 商品详情：点商品标题查看完整档案（图片/视频/描述/属性/规格价格库存）。
 *
 * ★ 只读已入库的 raw_json.base_info 与 shopee_product_models，不额外调平台。
 * ★ 权限口径与商品列表一致：不在可见店铺里的商品当「不存在」。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const { ProductManagementRepository } = require('../src/product-management-repository');

const router = read('src/http-router.js');
const repoSource = read('src/product-management-repository.js');
const ui = read('web/product-management-ui-v1.js');
const html = read('web/index.html');
const styles = read('web/styles.css');

function fakePool(row, models, promotions) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM shopee_product_models')) return { rows: models || [] };
      if (promotions !== undefined && sql.includes('FROM shopee_product_promotions')) return { rows: promotions };
      return { rows: row ? [row] : [] };
    },
  };
}

test('路由：/product-management/item-detail 存在且校验参数、按可见店铺过滤', () => {
  assert.match(router, /router\.get\('\/product-management\/item-detail'/);
  assert.match(router, /INVALID_ITEM_REF/);
  assert.match(router, /ITEM_NOT_FOUND/);
  assert.match(router, /repo\.getItemDetail\(\{ shopIds: allowed, shopId, itemId \}\)/);
});

test('仓储：解析 base_info —— 图片、视频、描述、属性、品牌、尺寸、预购、物流', async () => {
  const baseInfo = {
    item_name: 'K617', item_sku: 'K617Series', has_model: true,
    brand: { brand_id: 1, original_brand_name: 'Redragon' },
    condition: 'NEW', weight: '0.85',
    dimension: { package_length: 30, package_width: 20, package_height: 10 },
    pre_order: { is_pre_order: true, days_to_ship: 7 },
    has_promotion: true, create_time: 1700000000, update_time: 1700000999,
    image: { image_url_list: ['https://cf.shopee.co.th/file/a', 'https://cf.shopee.co.th/file/b'] },
    video_info: [{ video_url: 'https://cvf.shopee.co.th/x.mp4', thumbnail_url: 'https://cf.shopee.co.th/file/t', duration: 47 }],
    description_info: {
      description_type: 'extended',
      extended_description: { field_list: [{ text: '第一段' }, { text: '  ' }, { text: '第二段' }] },
    },
    attribute_list: [
      { original_attribute_name: 'Warranty', attribute_value_list: [{ original_value_name: '24', value_unit: 'Months' }, { original_value_name: 'Official' }] },
      { original_attribute_name: 'Empty', attribute_value_list: [] },
    ],
    logistic_info: [{ logistic_name: 'SPX Express' }, { logistic_name: 'Flash Express' }],
  };
  const pool = fakePool({
    shop_id: '1763801092', item_id: '55416564974', item_name: 'K617', item_sku: 'K617Series',
    item_status: 'NORMAL', category_id: '101998', category_name: 'Mice', image_urls: [],
    raw_json: { base_info: baseInfo }, update_time: '1700001234', synced_at: new Date('2026-12-17T00:00:00Z'),
  }, [
    { model_id: '1', model_name: 'Black', model_sku: 'RDK617RGB', current_price: '789.000000', original_price: '999.000000', stock: 45 },
    { model_id: '2', model_name: 'White', model_sku: 'RDK617RGBGW', current_price: '929.000000', original_price: null, stock: 0 },
  ]);
  const repo = new ProductManagementRepository({ pool });
  const item = await repo.getItemDetail({ shopIds: [1763801092], shopId: 1763801092, itemId: 55416564974 });

  assert.equal(item.itemName, 'K617');
  assert.equal(item.brandName, 'Redragon');
  assert.equal(item.condition, 'NEW');
  assert.equal(item.weight, 0.85);
  assert.deepEqual(item.dimension, { length: 30, width: 20, height: 10 });
  assert.equal(item.preOrder, true);
  assert.equal(item.daysToShip, 7);
  assert.equal(item.hasPromotion, true);
  assert.deepEqual(item.images, ['https://cf.shopee.co.th/file/a', 'https://cf.shopee.co.th/file/b']);
  assert.equal(item.video.url, 'https://cvf.shopee.co.th/x.mp4');
  assert.equal(item.video.duration, 47);
  assert.equal(item.description, '第一段\n\n第二段');
  assert.deepEqual(item.attributes, [{ name: 'Warranty', value: '24 Months, Official', attributeId: null, mandatory: false }]);
  assert.deepEqual(item.logistics, ['SPX Express', 'Flash Express']);
  assert.equal(item.models.length, 2);
  assert.equal(item.models[0].currentPrice, 789);
  assert.equal(item.models[1].originalPrice, null);
  assert.equal(item.priceMin, 789);
  assert.equal(item.priceMax, 929);
  assert.equal(item.stockTotal, 45);
  assert.equal(item.updateTime, 1700001234);
});

test('仓储：老版描述（纯文本）与缺字段时返回 null 而不是编造', async () => {
  const pool = fakePool({
    shop_id: 1, item_id: 2, item_name: '老商品', item_sku: null, item_status: 'NORMAL',
    category_id: null, category_name: null, image_urls: ['https://cf.shopee.co.id/file/legacy'],
    raw_json: { base_info: { description_info: { description: '  纯文本描述  ' } } },
    update_time: null, synced_at: null,
  }, []);
  const repo = new ProductManagementRepository({ pool });
  const item = await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  assert.equal(item.description, '纯文本描述');
  assert.deepEqual(item.images, ['https://cf.shopee.co.id/file/legacy']);
  assert.equal(item.video, null);
  assert.equal(item.brandName, null);
  assert.equal(item.weight, null);
  assert.equal(item.preOrder, false);
  assert.equal(item.hasPromotion, null);
  assert.equal(item.priceMin, null);
  assert.equal(item.stockTotal, null);
  assert.equal(item.attributes.length, 0);
});

test('仓储：不在可见店铺里的商品直接返回 null（不查库）', async () => {
  const pool = fakePool({ shop_id: 9, item_id: 9 }, []);
  const repo = new ProductManagementRepository({ pool });
  const item = await repo.getItemDetail({ shopIds: [1, 2], shopId: 9, itemId: 9 });
  assert.equal(item, null);
  assert.equal(pool.calls.length, 0);
});

test('前端：标题可点开详情，弹窗 HTML/样式/关闭事件齐全，文本全部转义', () => {
  assert.match(html, /id="productDetailModal"/);
  assert.match(html, /id="productDetailBody"/);
  assert.match(html, /id="productDetailCloseBtn"/);
  assert.match(ui, /data-product-detail="\$\{escapeHtml\(row\.shopId\)\}:\$\{escapeHtml\(row\.itemId\)\}"/);
  assert.match(ui, /function openProductDetail\(shopId, itemId\)/);
  assert.match(ui, /\/product-management\/item-detail\?shop_id=/);
  assert.match(ui, /function renderProductDetail\(data\)/);
  assert.match(ui, /if \(event\.target === detailModal\) closeProductDetail\(\)/);
  assert.match(ui, /closeProductDetail\(\);/);
  assert.match(styles, /\.product-detail-modal\{/);
  assert.match(styles, /#view-products \.product-detail-link\{/);
});

test('仓储：解析此前未展示的已入库字段（描述图/物流详情/促销/批发价/库存细分/膨胀价/规格级）', async () => {
  const baseInfo = {
    item_name: '全字段商品', item_sku: 'FULL-1', has_model: true,
    gtin_code: '1234567890123', item_dangerous: 1,
    authorised_brand_id: 0, size_chart_id: 'size-1', default_model_id: 5,
    purchase_limit_info: { min_purchase_limit: 2, max_purchase_limit: 10 },
    wholesales: [
      { min_count: 2, max_count: 3, unit_price: 35150 },
      { min_count: 4, max_count: 10000, unit_price: 34150 },
    ],
    stock_info_v2: {
      seller_stock: [{ stock: 5 }],
      shopee_stock: [{ stock: 0 }],
      summary_info: { total_reserved_stock: 1, total_available_stock: 4 },
      advance_stock: { sellable_advance_stock: 2, in_transit_advance_stock: 3 },
    },
    promotion_id: '531783313789345',
    promotion_image: { image_url_list: ['https://cf.shopee.co.id/file/promo'] },
    price_info: [{ currency: 'IDR', current_price: 1000, original_price: 1200, inflated_price_of_current_price: 1100 }],
    logistic_info: [{
      logistic_id: 8007, logistic_name: 'Instant', enabled: true,
      is_free: true, include_pickup: true, estimated_shipping_fee: 10000,
    }],
    description_info: {
      extended_description: { field_list: [
        { field_type: 'text', text: '第一段' },
        { field_type: 'image', image_info: { image_url: 'https://cf.shopee.co.id/file/desc1' } },
        { field_type: 'image', image_info: { image_url: 'https://cf.shopee.co.id/file/desc2' } },
        { field_type: 'text', text: '第二段' },
      ] },
    },
    deboost: false, is_fulfillment_by_shopee: false, tag: { kit: false },
  };
  const pool = fakePool({
    shop_id: '1', item_id: '2', item_name: '全字段商品', item_sku: 'FULL-1',
    item_status: 'NORMAL', category_id: '101998', category_name: 'Mice', image_urls: [],
    raw_json: { base_info: baseInfo }, update_time: '1700001234', synced_at: null,
  }, [{
    model_id: '11', model_name: '256GB', model_sku: 'SKU1',
    current_price: '100000', original_price: '120000', stock: 5,
    raw_json: {
      gtin_code: '999888777', model_status: 'MODEL_NORMAL',
      has_promotion: true, promotion_id: 777,
      pre_order: { is_pre_order: true, days_to_ship: 3 },
      weight: '0.2', dimension: { package_length: 10, package_width: 5, package_height: 2 },
      tier_index: [1],
      price_info: [{ inflated_price_of_current_price: 110000 }],
      stock_info_v2: { seller_stock: [{ stock: 5 }], shopee_stock: [{ stock: 0 }] },
    },
  }]);
  const repo = new ProductManagementRepository({ pool });
  const item = await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });

  assert.deepEqual(item.descriptionBlocks, [
    { type: 'text', text: '第一段' },
    { type: 'image', url: 'https://cf.shopee.co.id/file/desc1' },
    { type: 'image', url: 'https://cf.shopee.co.id/file/desc2' },
    { type: 'text', text: '第二段' },
  ]);
  assert.deepEqual(item.descriptionImages, [
    'https://cf.shopee.co.id/file/desc1', 'https://cf.shopee.co.id/file/desc2',
  ]);
  assert.equal(item.logisticsDetail.length, 1);
  assert.deepEqual(item.logisticsDetail[0], {
    logisticId: 8007, name: 'Instant', enabled: true,
    isFree: true, includePickup: true, estimatedShippingFee: 10000, sizeId: null,
  });
  assert.deepEqual(item.wholesales, [
    { minCount: 2, maxCount: 3, unitPrice: 35150 },
    { minCount: 4, maxCount: 10000, unitPrice: 34150 },
  ]);
  assert.deepEqual(item.stockBreakdown, {
    sellerStock: 5, shopeeStock: 0, reservedStock: 1, availableStock: 4,
    advanceSellableStock: 2, advanceInTransitStock: 3,
  });
  assert.equal(item.gtinCode, '1234567890123');
  assert.equal(item.itemDangerous, true);
  assert.deepEqual(item.purchaseLimit, { minPurchaseLimit: 2, maxPurchaseLimit: 10 });
  assert.equal(item.promotionId, '531783313789345');
  assert.equal(item.promotionImage, 'https://cf.shopee.co.id/file/promo');
  assert.deepEqual(item.inflatedPrice, { currentPrice: 1000, inflatedPrice: 1100, inflatedOriginalPrice: null, originalPrice: 1200, currency: 'IDR' });
  assert.equal(item.deboost, false);
  assert.equal(item.isFulfillmentByShopee, false);
  assert.deepEqual(item.tag, { kit: false });
  assert.equal(item.sizeChartId, 'size-1');
  assert.equal(item.defaultModelId, 5);
  assert.deepEqual(item.categoryPath, [{ categoryId: 101998, categoryName: 'Mice' }]);

  const model = item.models[0];
  assert.equal(model.gtinCode, '999888777');
  assert.equal(model.modelStatus, 'MODEL_NORMAL');
  assert.equal(model.hasPromotion, true);
  assert.equal(model.promotionId, '777');
  assert.equal(model.preOrder, true);
  assert.equal(model.daysToShip, 3);
  assert.equal(model.weight, 0.2);
  assert.deepEqual(model.dimension, { length: 10, width: 5, height: 2 });
  assert.equal(model.tierIndex, '1');
  assert.equal(model.inflatedPrice, 110000);
  assert.equal(model.stockBreakdown.sellerStock, 5);
});

test('前端：详情弹窗渲染新增字段（描述图片/促销图/物流详情/批发价/规格扩展列）', () => {
  assert.match(ui, /item\.descriptionBlocks/, '描述按 blocks 渲染');
  assert.match(ui, /product-detail-desc-imgs/, '描述图片网格');
  assert.match(ui, /item\.logisticsDetail/, '物流详情');
  assert.match(ui, /estimatedShippingFee/, '预估运费');
  assert.match(ui, /item\.wholesales/, '批发阶梯价');
  assert.match(ui, /item\.promotionImage/, '促销图');
  assert.match(ui, /item\.stockBreakdown/, '库存细分');
  assert.match(ui, /商品条码（GTIN）/, 'GTIN 卡片');
  assert.match(ui, /model\.modelStatus/, '规格状态列');
  assert.match(ui, /model\.gtinCode/, '规格条码列');
  assert.match(styles, /\.product-detail-logistics\{/);
  assert.match(styles, /\.product-detail-desc-imgs\{/);
});

test('同步：get_item_promotion 抓取与 normalize（成功列表/失败列表/活动价/预留库存）', async () => {
  const { fetchItemPromotions, normalizePromotion } = require('../src/sync-product');
  const promoted = normalizePromotion({
    promotion_type: 'Discount Promotions',
    promotion_id: 535113167536193,
    model_id: 246953857930,
    start_time: 1797094800,
    end_time: 1803833940,
    promotion_staging: 'ongoing',
    promotion_price_info: [{ promotion_price: 79900 }],
    promotion_stock_info_v2: { summary_info: { total_reserved_stock: 0 } },
  });
  assert.deepEqual({
    promotionId: promoted.promotionId,
    modelId: promoted.modelId,
    promotionType: promoted.promotionType,
    startTime: promoted.startTime,
    endTime: promoted.endTime,
    staging: promoted.staging,
    promotionPrice: promoted.promotionPrice,
    reservedStock: promoted.reservedStock,
  }, {
    promotionId: 535113167536193,
    modelId: 246953857930,
    promotionType: 'Discount Promotions',
    startTime: 1797094800,
    endTime: 1803833940,
    staging: 'ongoing',
    promotionPrice: 79900,
    reservedStock: 0,
  });
  assert.equal(normalizePromotion({ promotion_id: 535113167536193 }).modelId, 0, '无 model_id 记 0（全部规格）');
  assert.equal(normalizePromotion({ promotion_id: 0 }), null, '促销 ID 为 0 视作无效');

  const calls = [];
  const client = {
    async shopRequest(args) {
      calls.push(args);
      return {
        response: {
          success_list: [
            {
              item_id: 100,
              promotion: [
                {
                  promotion_type: 'Discount Promotions',
                  promotion_id: 535113167536193,
                  start_time: 1797094800,
                  end_time: 1803833940,
                  promotion_staging: 'ongoing',
                  promotion_price_info: [{ promotion_price: 79900 }],
                },
              ],
            },
            { item_id: 101, promotion: [] },
          ],
          failure_list: [{ item_id: 102, failed_reason: 'not found' }],
        },
      };
    },
  };
  const result = await fetchItemPromotions({
    client, shopId: 1, accessToken: 'token', itemIds: [100, 101, 100, 102],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/v2/product/get_item_promotion');
  assert.deepEqual(calls[0].query.item_id_list, [100, 101, 102], 'item_id_list 去重后分批');
  assert.equal(result.rows.length, 2, '只有 success_list 的商品产出结果');
  assert.equal(result.rows[0].itemId, 100);
  assert.equal(result.rows[0].promotions.length, 1);
  assert.equal(result.rows[0].promotions[0].promotionPrice, 79900);
  assert.equal(result.rows[1].itemId, 101);
  assert.deepEqual(result.rows[1].promotions, []);
  assert.equal(result.rawPages.length, 1);
});

test('仓储：详情返回已同步的促销活动明细（类型/起止时间/状态/活动价/预留库存）', async () => {
  const pool = fakePool({
    shop_id: '1', item_id: '2', item_name: '促销商品', item_sku: null,
    item_status: 'NORMAL', category_id: null, category_name: null, image_urls: [],
    raw_json: { base_info: { has_promotion: true, promotion_id: '535113167536193' } },
    update_time: null, synced_at: null,
  }, [], [
    {
      promotion_id: '535113167536193', model_id: '246953857930', promotion_type: 'Discount Promotions',
      start_time: '1797094800', end_time: '1803833940', promotion_staging: 'ongoing',
      promotion_price: '79900.000000', reserved_stock: 3,
    },
  ]);
  const repo = new ProductManagementRepository({ pool });
  const item = await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  assert.deepEqual(item.promotions, [{
    promotionId: 535113167536193,
    modelId: 246953857930,
    promotionType: 'Discount Promotions',
    startTime: 1797094800,
    endTime: 1803833940,
    staging: 'ongoing',
    promotionPrice: 79900,
    reservedStock: 3,
  }]);
  assert.ok(pool.calls.some(call => call.sql.includes('FROM shopee_product_promotions')), '详情查促销表');
});

test('前端：促销活动明细表渲染 + 同步链路接入 get_item_promotion', () => {
  assert.match(ui, /item\.promotions/, '详情读取 promotions');
  assert.match(ui, /促销活动明细/, '促销明细区块');
  assert.match(ui, /stagingLabel/, '活动状态中文映射');
  assert.match(ui, /promo\.promotionPrice/, '展示活动价');
  assert.match(ui, /promo\.reservedStock/, '展示预留库存');
  assert.match(ui, /modelLabelFor/, '按 model_id 显示适用规格');
  const schema = read('schema.sql');
  assert.match(schema, /model_id BIGINT NOT NULL DEFAULT 0/, '促销表按规格区分');
  assert.match(schema, /PRIMARY KEY \(shop_id, item_id, promotion_id, model_id\)/, '主键含 model_id');
  const syncService = read('src/sync-service.js');
  assert.match(syncService, /fetchItemPromotions/, '商品同步调用促销接口');
  assert.match(syncService, /replacePromotions/, '促销写入数据库');
  const repoSource = read('src/product-repository.js');
  assert.match(repoSource, /replacePromotions/, '仓储提供促销替换方法');
  assert.match(read('schema.sql'), /shopee_product_promotions/, 'schema 含促销活动表');
});

test('前端：详情按信息类型分页签呈现（概览/经营表现/广告投放/营销活动/联盟推广/规格与内容/商品评价）', () => {
  assert.match(ui, /data-detail-tab="\$\{tab\.id\}"/, '页签按钮带 data-detail-tab');
  assert.match(ui, /data-detail-panel="\$\{tab\.id\}"/, '面板带 data-detail-panel');
  assert.match(ui, /detailActiveTab = 'overview'/, '默认页签为概览');
  assert.match(ui, /\{ id: 'overview', label: '概览', html: overviewSection \}/);
  assert.match(ui, /\{ id: 'performance', label: '经营表现', html: perfSection \+ trafficVarSection \+ perfDailySection \}/);
  assert.match(ui, /\{ id: 'ads', label: '广告投放', html: adsSection \+ adsCampaignSection \+ hourlySection \+ gmvSection \+ gmsDeletedSection \}/);
  assert.match(ui, /\{ id: 'marketing', label: '营销活动', count: marketingCount, html: promoSection \+ promotionsSection \+ discountSection \+ voucherSection \}/);
  assert.match(ui, /\{ id: 'affiliate', label: '联盟推广', html: affCampaignSection \+ openPerfSection \+ affiliateOrdersSection \+ reconcileSection \}/);
  assert.match(ui, /\{ id: 'specs', label: '规格与内容', count: specsCount, html: skuSection \+ wholesaleSection \+ attrSection \+ descSection \+ logisticSection \}/);
  assert.match(ui, /\{ id: 'reviews', label: '商品评价', count: reviewsCount, html: ratingSection \}/);
  assert.match(ui, /\.filter\(tab => tab\.html && tab\.html\.trim\(\)\)/, '无数据页签自动隐藏');
  assert.match(ui, /tab\.id === activeTabId \? '' : ' hidden'/, '非当前页签默认隐藏');
  assert.match(ui, /const detailTab = event\.target\.closest\('\[data-detail-tab\]'\)/, '点击页签切换');
  assert.match(ui, /panel\.hidden = panel\.dataset\.detailPanel !== tabId/, '切换时显隐面板');
  assert.match(styles, /\.product-detail-tab-panel\[hidden\]\{display:none\}/, '面板隐藏样式');
  assert.match(ui, /product-detail-tabs/, '页签栏');
  assert.match(styles, /\.product-detail-tabs\{/, '页签栏样式');
  assert.match(styles, /\.product-detail-tab-count\{/, '页签计数样式');
});

test('经营表现：无 AMS 联盟快照时显示「近期无联盟数据」提示', () => {
  assert.match(ui, /\$\{!perf\.amsDate \? '<p class="content-meta product-detail-ams-hint">近期无联盟数据/, '仅在 amsDate 为空时显示提示');
  assert.match(ui, /联盟销量 \/ 订单 \/ 点击 \/ ROI \/ 预估佣金 \/ 买家数等暂无来源记录，显示为「—」/, '提示说明缺失口径');
  assert.match(styles, /\.product-detail-ams-hint\{[^}]*background:#fff7e6/, '提示条样式');
});

test('规格与价格：展示活动到期时间，单规格商品从整商品促销回填「促销」列', () => {
  assert.match(ui, /<th>活动到期<\/th>/, '规格表新增活动到期列');
  assert.match(ui, /const promoForModel = modelId =>/, '按规格匹配促销活动');
  assert.match(ui, /String\(p\.staging \|\| ''\)\.toLowerCase\(\) === 'ongoing'/, '优先进行中活动');
  assert.match(ui, /Number\(p\.modelId \|\| 0\) === 0 \|\| Number\(p\.modelId\) === Number\(modelId\)/, '全规格活动对每个规格生效');
  assert.match(ui, /model\.hasPromotion === true \|\| activePromo/, '合成规格用整商品促销回填促销列');
  assert.match(ui, /const promoEnd = activePromo && activePromo\.endTime/, '取促销结束时间');
  assert.match(ui, /escapeHtml\(promoEnd\)/, '渲染活动到期');
});
