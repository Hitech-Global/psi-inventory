'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const {
  DATASET_CATALOG,
  TikTokOpenApiDetailsService,
  normalizePromotionActivity,
  normalizePromotionCoupon,
} = require('../src/tiktok-openapi-details-service');
const { ENDPOINTS, resolveEndpoint } = require('../src/tiktok-catalog');

test('促销与优惠券目录列补全中文标签、折扣与门槛', () => {
  const act = DATASET_CATALOG.find(x => x.dataset === 'promotionActivities');
  const coupon = DATASET_CATALOG.find(x => x.dataset === 'promotionCoupons');
  assert.ok(act.columns.length >= 12, '促销活动列过少');
  assert.ok(coupon.columns.length >= 13, '优惠券列过少');
  for (const spec of [act, coupon]) {
    assert.ok(spec.columns.some(c => c.label === '状态'), `${spec.name} 缺少状态列`);
    assert.ok(spec.columns.some(c => c.label === '折扣摘要' || c.label === '优惠'), `${spec.name} 缺少优惠列`);
    assert.ok(spec.columns.some(c => c.derived), `${spec.name} 缺少补全字段`);
  }
});

test('官方活动详情端点与路径参数已登记', () => {
  assert.equal(ENDPOINTS.promotionActivityDetail.method, 'GET');
  assert.equal(resolveEndpoint('promotionActivityDetail', { activity_id: '7710160114816943878' }).path,
    '/promotion/202309/activities/7710160114816943878');
  assert.throws(() => resolveEndpoint('promotionActivityDetail'), /missing path parameter activity_id/);
});

test('促销活动规范化补全类型、状态、层级与折扣摘要', () => {
  const bmsm = normalizePromotionActivity({
    id: '7641452772826760977', title: '多买多优惠', status: 'ONGOING',
    activity_type: 'BUY_MORE_SAVE_MORE', product_level: 'SHOP',
    begin_time: 1779166800, end_time: 1801379880,
    discount: { bmsm_discount: { details: [{ tier: 1, type: 'PERCENTAGE_OFF', value: '3', threshold_type: 'MINIMAL_ITEM_QUANTITY', threshold_value: '2' }] } },
    participation_limit: [{ type: 'BUYER_NO_LIMIT' }],
  });
  assert.equal(bmsm.activityTypeLabel, '多买多优惠');
  assert.equal(bmsm.status, 'ONGOING');
  assert.match(bmsm.statusLabel, /进行中/);
  assert.equal(bmsm.productLevelLabel, '全店级');
  assert.match(bmsm.discountSummary, /满 2 件/);
  assert.match(bmsm.discountSummary, /3% OFF/);
  assert.equal(bmsm.participationLimit, '不限购');
  assert.equal(bmsm.durationText, '257.1 天');

  const plain = normalizePromotionActivity({ status: 'DEACTIVATED', activity_type: 'DIRECT_DISCOUNT' });
  assert.equal(plain.activityTypeLabel, '百分比折扣');
  assert.match(plain.statusLabel, /已停用/);
  assert.match(plain.discountSummary, /未返回/);
});

test('优惠券规范化补全折扣、门槛、适用范围、用量与领取规则', () => {
  const coupon = normalizePromotionCoupon({
    id: '7641422124942542609', title: '商家新客优惠券', status: 'EXPIRED',
    discount: { type: 'PERCENT_OFF', percentage: '5', max_discount: { amount: '50', currency: 'RM' } },
    threshold: { type: 'NONE' }, display_type: 'REGULAR',
    usage_limits: { total_claim_limit: 200, single_buyer_claim_limit: 1 },
    product_scope: 'FULL_SHOP', target_buyer_segment: 'NEW',
    claim_duration: { start_time: 1779159600, end_time: 1790745300 },
    redemption_duration: { type: 'RELATIVE', relative_time: 7 },
  });
  assert.equal(coupon.displayTypeLabel, '普通券');
  assert.equal(coupon.statusLabel, '已过期');
  assert.equal(coupon.discountSummary, '5% OFF（封顶 50 RM）');
  assert.equal(coupon.thresholdSummary, '无门槛');
  assert.equal(coupon.productScopeLabel, '全店通用');
  assert.match(coupon.usageSummary, /总领取 200/);
  assert.match(coupon.redemptionSummary, /领取后 7 天/);
  assert.equal(coupon.targetSegmentLabel, '新客');

  const amountOff = normalizePromotionCoupon({
    status: 'EXPIRED', discount: { type: 'AMOUNT_OFF', reduction_amount: { amount: '30', currency: '฿' } },
    threshold: { type: 'MIN_SPEND', min_spend: { amount: '200', currency: '฿' } },
  });
  assert.equal(amountOff.discountSummary, '减 30 ฿');
  assert.equal(amountOff.thresholdSummary, '满 200 ฿');
});

test('loadPromotions 聚合已落库活动与优惠券并附同步状态', async () => {
  const queries = [];
  const pool = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM tiktok_openapi_details')) {
        const dataset = params[2];
        const raw = dataset === 'promotionActivities'
          ? { id: 'a1', title: '秒杀', status: 'ONGOING', activity_type: 'FLASHSALE', product_level: 'VARIATION', begin_time: 1779166800, end_time: 1801379880 }
          : { id: 'c1', title: '新客券', status: 'ONGOING', discount: { type: 'AMOUNT_OFF', amount: '10', currency: 'RM' }, threshold: { type: 'NONE' }, product_scope: 'FULL_SHOP' };
        return { rows: [{ record_key: dataset === 'promotionActivities' ? 'a1' : 'c1', raw_json: raw, synced_at: '2026-12-29T00:00:00Z' }] };
      }
      if (sql.includes('FROM tiktok_openapi_sync_state')) {
        return { rows: [{ dataset: 'promotionActivities', last_count: 1, last_code: null, last_error: null, synced_at: '2026-12-29T00:00:00Z' }] };
      }
      return { rows: [] };
    },
  };
  const svc = new TikTokOpenApiDetailsService({ pool, regionGroup: 'ROW' });
  svc.ensureTables = async () => {};
  const result = await svc.loadPromotions({ shopId: '7494470188527944708' });
  assert.equal(result.activities.length, 1);
  assert.equal(result.coupons.length, 1);
  assert.equal(result.activities[0].activityTypeLabel, '商家秒杀');
  assert.equal(result.coupons[0].discountSummary, '减 10 RM');
  assert.equal(result.summary.activityCount, 1);
  assert.equal(result.summary.couponCount, 1);
  assert.equal(result.summary.ongoingActivities, 1);
  assert.equal(result.summary.ongoingCoupons, 1);
  assert.equal(result.meta.length, 2);
});

test('fetchActivityDetail 使用官方 Get Activity 端点', async () => {
  const calls = [];
  const svc = new TikTokOpenApiDetailsService({
    pool: { query: async () => ({ rows: [] }) },
    regionGroup: 'ROW',
  });
  svc.tokenManager = { getAccessToken: async () => ({ accessToken: 'tok', shopCipher: 'cipher' }) };
  svc.request = async opts => {
    calls.push(opts);
    return { data: { id: 'a1', products: [{ product_id: 'p1' }] }, request: {} };
  };
  const result = await svc.fetchActivityDetail({ shopId: '123', activityId: 'a1' });
  assert.equal(calls[0].endpointKey, 'promotionActivityDetail');
  assert.equal(calls[0].params.activity_id, 'a1');
  assert.equal(result.data.products[0].product_id, 'p1');
});

test('后端路由与前端契约全部就位', () => {
  const router = read('src/http-router.js');
  const app = read('web/app.js');
  const html = read('web/index.html');
  const ui = read('web/tiktok-promotions-ui-v1.js');
  const server = read('src/standalone-server.js');

  assert.ok(router.includes("router.get('/tiktok/shops/:shopId/promotions'"));
  assert.ok(router.includes("router.get('/tiktok/shops/:shopId/promotions/:activityId/detail'"));
  assert.ok(html.includes('data-view="tiktok-promotions"'));
  assert.ok(html.includes('id="view-tiktok-promotions"'));
  assert.ok(html.includes('id="tiktokPromotionsSelect"'));
  assert.ok(app.includes("'tiktok-promotions', 'tiktok-funnel'"), 'TikTok 视图集合缺少店铺活动');
  assert.ok(app.includes("'tiktok-promotions': ['/tiktok-promotions-ui-v1.js']"), '缺少按需模块映射');
  assert.ok(app.includes('loadTikTokPromotions'));
  assert.ok(app.includes("'tiktokPromotionsSelect'"));
  assert.ok(server.includes("'/tiktok-promotions-ui-v1.js'"), '静态资源白名单缺少新 UI 模块');
  assert.ok(ui.includes('/promotions/:activityId/detail'), '详情弹窗缺少官方补全入口');
  assert.ok(ui.includes('exportCsv'), '页面应支持 CSV 导出');
  // 版式对齐 Shopee 店铺活动页：蓝色胶囊页签 + 优惠券 9 列 + 商品折扣 17 列 + 底部分页
  assert.match(html, /<nav class="erp-tabs"[^>]*aria-label="店铺活动分组"/);
  assert.match(html, /data-promo-tab="coupons"[^>]*>优惠券<\/button>/);
  assert.match(html, /data-promo-tab="activities"[^>]*>商品折扣<\/button>/);
  const couponsSection = html.slice(html.indexOf('id="tiktokPromoCouponsPanel"'), html.indexOf('id="tiktokPromoDiscountsPanel"'));
  assert.equal((couponsSection.match(/<th scope="col">/g) || []).length, 9, '优惠券表应为 9 列');
  const discountsSection = html.slice(html.indexOf('id="tiktokPromoDiscountsPanel"'), html.indexOf('id="tiktokPromotionDetailModal"'));
  assert.equal((discountsSection.match(/<th scope="col"/g) || []).length, 17, '商品折扣表应为 17 列');
  assert.ok(discountsSection.includes('id="tiktokPromoDiscountPagerInfo"'), '商品折扣表缺少分页条');
  assert.ok(read('web/styles.css').includes('#view-tiktok-promotions .tk-promo-shopbar'), '缺少店铺活动页店铺栏样式');
});
