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
  assert.ok(!html.includes('id="tiktokPromotionsSelect"'), '店铺活动页不应重复放店铺下拉');
  assert.ok(app.includes("'tiktok-promotions', 'tiktok-funnel'"), 'TikTok 视图集合缺少店铺活动');
  assert.ok(/['"]tiktok-promotions['"]: \['\/tiktok-promotions-ui-v1\.js(\?[^'"]*)?'\]/.test(app), '缺少按需模块映射');
  assert.ok(app.includes('loadTikTokPromotions'));
  assert.ok(!app.includes("'tiktokPromotionsSelect'"), 'app.js 不应再绑定已删除的店铺活动下拉');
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
  assert.equal((discountsSection.match(/<th scope="col"/g) || []).length, 25, '商品折扣表应平铺活动 + 商品 / 规格全部 25 列');
  assert.ok(discountsSection.includes('id="tiktokPromoDiscountPagerInfo"'), '商品折扣表缺少分页条');
  assert.ok(!read('web/styles.css').includes('#view-tiktok-promotions .tk-promo-shopbar'), '重复的店铺栏样式应已删除');
  assert.ok(!html.includes('tiktokPromotionsSyncBtn'), '冗余的「同步活动与优惠券」按钮应已删除');
  assert.ok(!app.includes('tiktokPromotionsSyncBtn'), 'app.js 应已移除同步按钮绑定');
  assert.ok(!ui.includes('tiktokPromotionsSyncBtn') && !ui.includes('同步活动与优惠券'), '店铺活动 UI 应已移除同步功能');
  assert.ok(html.includes('id="tiktokPromoDiscountSearch"'), '商品折扣页缺少搜索框');
  assert.ok(ui.includes('tiktokPromoDiscountSearch') && ui.includes('discountKeyword'), '商品折扣搜索框未绑定独立筛选');
  const css = read('web/styles.css');
  assert.ok(!css.includes('.erp-discounts-table tbody td:nth-child(6){display:flex'), '折扣表第 6 列使用 display:flex 会导致整行列错位');
  assert.ok(css.includes('.erp-discounts-table tbody td{padding:7px 9px;vertical-align:top'), '折扣表单元格应保持 table-cell 并紧凑对齐');
  assert.ok(css.includes('#view-tiktok-promotions .erp-discounts-table tbody td{padding:5px 7px'), '商品折扣页应以 ID 作用域覆盖 comfortable 密度，保持 27px 紧凑行高');
  assert.ok(css.includes('#view-tiktok-promotions .erp-discounts-table{min-width:2390px'), '25 列平铺表需要足够的横向宽度，避免起止时间 / 商品名称 / ID 被截断');
  assert.ok(css.includes('#view-tiktok-promotions .erp-discounts-table tbody td.tk-freeze{position:sticky'), '前 3 列活动信息应在横向滚动时冻结');
  assert.ok(css.includes('#view-tiktok-promotions .erp-discounts-table thead th:nth-child(3){left:204px'), '冻结的活动名列应带右边界阴影');
  assert.ok(css.includes('#view-tiktok-promotions .erp-discounts-table tbody td[rowspan]{vertical-align:top}'), '合并后的活动字段应顶部对齐');
  assert.ok(ui.includes('rowspan="${span}"') && ui.includes('tk-freeze-3'), '活动字段用 rowspan 纵向合并到规格行，并标记冻结列');
  assert.ok(!ui.includes('erp-row-toggle') && !css.includes('.erp-row-toggle'), '不再使用展开 / 收起按钮，所有明细直接平铺');
  assert.ok(ui.includes('DISCOUNT_PREVIEW_ITEMS = 20'), '每个活动主表最多预览 20 个商品（一个商品 ID 一行）');
  assert.ok(ui.includes('PRODUCT_SKU_LINES = 10'), '单个商品一行内最多堆叠 10 条规格');
  assert.ok(ui.includes('groupItemsByProduct'), '规格需按商品 ID 归组，一个商品 ID 一行');
  assert.ok(ui.includes('tk-sku-lines') && ui.includes('tk-sku-line'), '同商品多规格在行内按行堆叠，跨列对齐');
  assert.ok(css.includes('#view-tiktok-promotions .erp-discounts-table tbody td .tk-sku-line{display:block;height:16px;line-height:16px'), '规格行固定 16px 行高，保证跨列逐行对齐');
  assert.ok(!ui.includes('erp-discount-cont-row'), '不再有每个规格一行的续行');
});

test('店铺下拉与店铺活动页支持「全部店铺」筛选', () => {
  const app = read('web/app.js');
  const ui = read('web/tiktok-promotions-ui-v1.js');
  const picker = read('web/shop-select-ui-v2.js');
  const top = app.match(/function renderTikTokTopShopOptions\([\s\S]*?\n\}/);
  assert.ok(top, '找不到 renderTikTokTopShopOptions');
  assert.match(top[0], /全部店铺（\$\{shops\.length\} 家）/, '顶部 TikTok 店铺下拉缺少「全部店铺」选项');
  const list = app.match(/async function loadTikTokShopList\([\s\S]*?\n\}/);
  assert.ok(list, '找不到 loadTikTokShopList');
  assert.match(list[0], /全部店铺（\$\{shops\.length\} 家）/, '页签内店铺下拉缺少「全部店铺」选项');
  assert.ok(!picker.includes("'tiktokPromotionsSelect'"), '自定义店铺选择器不应包含已删除的店铺活动下拉');
  assert.ok(ui.includes('全部店铺'), '店铺活动页缺少全部店铺文案');
  assert.ok(ui.includes('mergeShopData'), '店铺活动页缺少跨店汇总逻辑');
  assert.match(ui, /Promise\.allSettled/, '全部店铺应并发汇总各店数据');
});

test('全部店铺模式并发汇总各店活动并回填所属店铺（vm）', async () => {
  const vm = require('node:vm');
  const source = read('web/tiktok-promotions-ui-v1.js');
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '', disabled: false, onclick: null,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, querySelector() { return null; },
    querySelectorAll() { return []; }, setAttribute() {},
  });
  const requests = [];
  const document = {
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const fetch = async url => {
    const text = String(url);
    requests.push(text);
    if (text.endsWith('/tiktok/shops')) {
      return { ok: true, json: async () => ({ shops: [
        { shopId: 's1', displayName: 'Shop A', countryCode: 'MY' },
        { shopId: 's2', displayName: 'Shop B', countryCode: 'TH' },
      ] }) };
    }
    if (text.includes('/detail')) {
      return { ok: true, json: async () => ({ data: { id: 'a1', products: [] } }) };
    }
    if (text.endsWith('/tiktok/shops/s1/promotions')) {
      return { ok: true, json: async () => ({
        activities: [{ id: 'a1', title: 'A 活动', status: 'ONGOING', beginTime: '2026-12-01', endTime: '2026-12-10' }],
        coupons: [{ id: 'c1', title: 'A 券', status: 'ONGOING' }],
        summary: { syncedAt: '2026-12-20T00:00:00Z' },
        meta: [{ dataset: 'promotionActivities', lastCode: null }],
      }) };
    }
    if (text.endsWith('/tiktok/shops/s2/promotions')) {
      return { ok: true, json: async () => ({
        activities: [{ id: 'a1', title: 'B 活动', status: 'NOT_START', beginTime: '2026-12-05', endTime: '2026-12-15' }],
        coupons: [{ id: 'c2', title: 'B 券', status: 'EXPIRED' }],
        summary: { syncedAt: '2026-12-21T00:00:00Z' },
        meta: [{ dataset: 'promotionCoupons', lastCode: '105005' }],
      }) };
    }
    return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({ message: 'not found' }) };
  };
  const window = {};
  const sandbox = {
    window, document, fetch, console, URLSearchParams,
    Event: class {}, Blob: class {}, URL: { createObjectURL: () => '', revokeObjectURL() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'tiktok-promotions-ui-v1.js' });
  const api = window.TikTokPromotionsUI;
  await api.render({ shopId: '' });
  assert.equal(api.state.shopId, '', '空 shopId 代表全部店铺');
  assert.deepEqual(
    requests.filter(url => url.endsWith('/promotions')).sort(),
    ['/api/shopee-analytics/tiktok/shops/s1/promotions', '/api/shopee-analytics/tiktok/shops/s2/promotions'],
    '全部店铺模式必须逐店拉取促销与优惠券',
  );
  const data = api.state.data;
  assert.equal(data.activities.length, 2, '两店活动应合并');
  assert.equal(data.coupons.length, 2, '两店优惠券应合并');
  assert.equal(Array.from(data.activities).map(row => row.shopId).sort().join(','), 's1,s2', '每行要标注所属店铺');
  assert.equal(data.summary.activityCount, 2);
  assert.equal(data.summary.couponCount, 2);
  assert.equal(data.summary.syncedAt, '2026-12-21T00:00:00Z', '最近同步时间取所有店铺最新值');
  assert.equal(data.meta.some(m => m.shopId === 's2' && m.lastCode === '105005'), true, '同步受限信息应带店铺标识');
  // 相同活动 ID 来自不同店铺：自动补全明细的请求必须各自发往活动所属店铺。
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(requests.some(url => url.includes('/tiktok/shops/s1/promotions/a1/detail')),
    '自动补全应按活动所属店铺（s1）发起请求');
  assert.ok(requests.some(url => url.includes('/tiktok/shops/s2/promotions/a1/detail')),
    '自动补全应按活动所属店铺（s2）发起请求');
  const host = document.getElementById('tiktokPromoDiscountRows');
  assert.equal(typeof host.onclick, 'function', '表格应绑定点击事件');
  assert.ok(nodes.get('tiktokPromoDiscountRows').innerHTML.includes('erp-discount-flat-row'), '参考 Shopee，活动与规格同表逐行平铺');
});

test('商品折扣活动表行列对齐、状态时间分行且搜索独立生效（vm）', async () => {
  const vm = require('node:vm');
  const source = read('web/tiktok-promotions-ui-v1.js');
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '', disabled: false, onclick: null, listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() {},
  });
  const document = {
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); },
    querySelectorAll() { return []; }, addEventListener() {},
  };
  const fetch = async url => {
    const text = String(url);
    if (text.endsWith('/tiktok/shops')) {
      return { ok: true, json: async () => ({ shops: [{ shopId: 's1', displayName: 'Shop A', countryCode: 'MY' }] }) };
    }
    if (text.endsWith('/tiktok/shops/s1/promotions')) {
      return { ok: true, json: async () => ({
        activities: [
          { id: 'a1', title: '夏季大促', status: 'ONGOING', statusLabel: '进行中 · 剩约 165 天',
            beginTime: '2026-12-14 10:09:58', endTime: '2027-06-12 09:58:00', discountSummary: '满 2 件 3% OFF' },
          { id: 'a2', title: '清仓专区', status: 'EXPIRED', statusLabel: '已结束',
            beginTime: '2026-10-01 13:06:00', endTime: '2026-12-03 13:06:00' },
        ],
        coupons: [{ id: 'c1', title: '新客券', status: 'ONGOING' }],
        summary: { syncedAt: '2026-12-29T00:00:00Z' }, meta: [],
      }) };
    }
    return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
  };
  const window = {};
  const sandbox = { window, document, fetch, console, URLSearchParams, Event: class {}, Blob: class {}, URL: { createObjectURL: () => '', revokeObjectURL() {} } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'tiktok-promotions-ui-v1.js' });
  const api = window.TikTokPromotionsUI;
  await api.render({ shopId: 's1' });
  const html = nodes.get('tiktokPromoDiscountRows').innerHTML;
  const mainRows = html.match(/<tr class="erp-discount-flat-row[^"]*"[\s\S]*?<\/tr>/g) || [];
  assert.equal(mainRows.length, 2, '两条活动在未取到明细时各渲染一条占位行');
  for (const row of mainRows) {
    assert.equal((row.match(/<td[ >]/g) || []).length, 15, '14 个活动单元格 + 1 个跨 11 列的状态单元格');
    assert.match(row, /<td colspan="11" class="erp-discount-row-state/, '商品 / 规格区域未加载时合并为状态单元格');
  }
  assert.match(mainRows[0], /erp-pill[^>]*>进行中<\/span><small>剩约 165 天<\/small>/, '剩余天数应拆成状态小字，避免撑高列宽');
  assert.match(mainRows[0], /2026-12-14 ~<\/span><span>2027-06-12<\/span><small>10:09:58 ~ 09:58:00<\/small>/, '起止时间应开始 / 结束日期与时间分行，窄列也不截断');
  assert.ok(!html.includes('erp-row-toggle') && !html.includes('收起'), '不再提供展开 / 收起按钮');
  assert.ok(!html.includes('补全详情'), '主表不再出现需要手动点击的「补全详情」按钮');
  assert.ok(!html.includes('erp-discount-expand-row'), '不再使用主表 + 明细子表的两层结构');

  const search = nodes.get('tiktokPromoDiscountSearch');
  assert.equal(typeof search.listeners.input, 'function', '商品折扣搜索框应已绑定输入事件');
  search.value = '清仓';
  search.listeners.input({ target: search });
  const filtered = nodes.get('tiktokPromoDiscountRows').innerHTML;
  assert.ok(filtered.includes('清仓专区') && !filtered.includes('夏季大促'), '商品折扣搜索应独立按活动名筛选');
  assert.equal(nodes.get('tiktokPromoCouponRows').innerHTML.includes('新客券'), true, '商品折扣搜索不应影响优惠券列表');
});

test('商品目录补全解析商品名、规格名、卖家 SKU、原价与常规库存', () => {
  const { catalogEntryFromRaw, mergeCatalogEntry } = require('../src/tiktok-openapi-details-service');
  const fromList = catalogEntryFromRaw({
    title: 'ZETA 鼠标', skus: [{
      id: 's1', seller_sku: 'RDM734WBWL',
      price: { sale_price: '171', currency: 'MYR' },
      inventory: [{ quantity: 60, warehouse_id: 'w1' }, { quantity: 34, warehouse_id: 'w2' }],
    }],
  }, { product_name: 'ZETA 鼠标' });
  assert.equal(fromList.title, 'ZETA 鼠标');
  assert.deepEqual(fromList.skus.s1.price, { amount: '171', currency: 'MYR' });
  assert.equal(fromList.skus.s1.stock, 94);
  assert.equal(fromList.skus.s1.sellerSku, 'RDM734WBWL');
  const merged = mergeCatalogEntry(fromList, catalogEntryFromRaw({
    title: 'ZETA 鼠标', skus: [{
      id: 's1', seller_sku: 'RDM734WBWL',
      price: { tax_exclusive_price: '171', currency: 'MYR' },
      sales_attributes: [{ name: '颜色', value_name: '白色' }, { name: '连接', value_name: '三模' }],
    }],
  }));
  assert.equal(merged.skus.s1.spec, '颜色: 白色 / 连接: 三模');
  assert.equal(merged.skus.s1.stock, 94, '合并不得丢失列表接口已给的库存');
  assert.equal(merged.skus.s1.price.amount, '171');
});

test('fetchActivityDetail 返回 Product API 商品目录补全，并实时回源缺失商品', async () => {
  const queries = [];
  const pool = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM tiktok_products')) {
        return { rows: [{
          product_id: 'p1', product_name: '已在目录的商品', price: '100', currency: 'MYR',
          raw_json: { title: '已在目录的商品', skus: [{ id: 's1', seller_sku: 'SKU-1', price: { sale_price: '100', currency: 'MYR' }, inventory: [{ quantity: 5 }] }] },
        }] };
      }
      if (sql.includes("dataset = 'productDetail'")) {
        return { rows: [{
          record_key: 'p1',
          raw_json: { id: 'p1', title: '已在目录的商品', skus: [{ id: 's1', sales_attributes: [{ name: '颜色', value_name: '白色' }] }] },
        }] };
      }
      return { rows: [] };
    },
  };
  const svc = new TikTokOpenApiDetailsService({ pool, regionGroup: 'ROW' });
  svc.tokenManager = { getAccessToken: async () => ({ accessToken: 'tok', shopCipher: 'cipher' }) };
  const calls = [];
  svc.request = async opts => {
    calls.push(opts);
    if (opts.endpointKey === 'productDetail') {
      assert.equal(opts.params.product_id, 'p2');
      return { data: { id: 'p2', title: '实时回源商品', skus: [{ id: 's2', seller_sku: 'SKU-2', price: { sale_price: '50', currency: 'MYR' }, inventory: [{ quantity: 7 }], sales_attributes: [{ name: '尺寸', value_name: 'L' }] }] }, request: {} };
    }
    return {
      data: { activity_id: 'a1', products: [
        { id: 'p1', skus: [{ id: 's1', activity_price: { amount: '80', currency: 'MYR' } }] },
        { id: 'p2', skus: [{ id: 's2', activity_price: { amount: '40', currency: 'MYR' } }] },
      ] },
      request: {},
    };
  };
  const result = await svc.fetchActivityDetail({ shopId: '123', activityId: 'a1' });
  assert.equal(calls[0].endpointKey, 'promotionActivityDetail');
  assert.ok(calls.some(c => c.endpointKey === 'productDetail' && c.params.product_id === 'p2'), '本地缺失的商品应实时回源 Get Product Detail');
  assert.equal(result.catalog.products.p1.title, '已在目录的商品');
  assert.equal(result.catalog.products.p1.skus.s1.spec, '颜色: 白色');
  assert.equal(result.catalog.products.p1.skus.s1.stock, 5);
  assert.equal(result.catalog.products.p2.title, '实时回源商品');
  assert.equal(result.catalog.products.p2.skus.s2.sellerSku, 'SKU-2');
  assert.equal(result.catalog.products.p2.skus.s2.spec, '尺寸: L');
  assert.equal(result.catalog.stats.local, 1);
  assert.equal(result.catalog.stats.live, 1);
  assert.equal(result.catalog.stats.missing, 0);
  assert.ok(queries.some(q => q.sql.includes('INSERT INTO tiktok_openapi_details')), '实时回源的商品详情应落库缓存');
});

test('商品折扣自动补全并直接平铺显示商品名、规格、SKU、原价、折扣与常规库存（vm）', async () => {
  const vm = require('node:vm');
  const source = read('web/tiktok-promotions-ui-v1.js');
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '', disabled: false, onclick: null, listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() {},
  });
  const document = {
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); },
    querySelectorAll() { return []; }, addEventListener() {},
  };
  const detailBody = {
    data: {
      activity_id: 'a1',
      products: [{
        id: '1738663591962969137', activity_price: { currency: 'MYR' }, quantity_limit: -1, quantity_per_user: -1,
        skus: [{ id: '1738664310195979313', activity_price: { amount: '77.99', currency: 'MYR' }, quantity_limit: -1, quantity_per_user: -1 }],
      }],
    },
    catalog: {
      products: {
        '1738663591962969137': {
          title: 'ZETA 无线鼠标', stock: 94,
          skus: { '1738664310195979313': { sellerSku: 'RDM734WBWL', price: { amount: '171', currency: 'MYR' }, stock: 94, spec: '颜色: 白色' } },
        },
      },
      stats: { requested: 1, local: 1, live: 0, missing: 0 },
    },
  };
  const fetch = async url => {
    const text = String(url);
    if (text.endsWith('/tiktok/shops')) {
      return { ok: true, json: async () => ({ shops: [{ shopId: 's1', displayName: 'Shop A', countryCode: 'MY' }] }) };
    }
    if (text.includes('/detail')) {
      return { ok: true, json: async () => detailBody };
    }
    if (text.endsWith('/tiktok/shops/s1/promotions')) {
      return { ok: true, json: async () => ({
        activities: [{
          id: 'a1', title: '折扣 11/28', status: 'ONGOING', statusLabel: '进行中',
          activityTypeLabel: '固定价折扣', productLevelLabel: '规格级 (SKU)',
          beginTime: '2026-11-28 11:02:00', endTime: '2027-05-27 14:02:00',
          discountSummary: '搜索接口未返回（点「补全详情」获取）',
        }],
        coupons: [], summary: { syncedAt: '2026-12-29T00:00:00Z' }, meta: [],
      }) };
    }
    return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
  };
  const window = {};
  const sandbox = { window, document, fetch, console, URLSearchParams, Event: class {}, Blob: class {}, URL: { createObjectURL: () => '', revokeObjectURL() {} } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'tiktok-promotions-ui-v1.js' });
  const api = window.TikTokPromotionsUI;
  await api.render({ shopId: 's1' });
  await new Promise(resolve => setTimeout(resolve, 0));
  // 进入页面即自动补全当前页明细，无需先点「补全详情」。
  assert.ok(api.state.detailCache.get('s1:a1').catalog, '详情缓存应保留 catalog');
  let html = nodes.get('tiktokPromoDiscountRows').innerHTML;
  assert.match(html, /1 个商品 \/ 1 个规格/, '主表直接显示官方可获取的商品 / 规格数');
  assert.match(html, /活动价 77\.99 MYR/, '自动补全后用官方明细推导折扣摘要');
  // 参考 Shopee：一条规格一行，活动字段 + 商品 / 规格字段合计 25 列平铺。
  const flatRows = html.match(/<tr class="erp-discount-flat-row[^"]*"[\s\S]*?<\/tr>/g) || [];
  assert.equal(flatRows.length, 1, '1 条规格应渲染 1 行平铺数据');
  assert.equal((flatRows[0].match(/<td[ >]/g) || []).length, 25, '平铺行应恰好 25 列');
  assert.ok(!html.includes('erp-expand-table') && !html.includes('erp-discount-expand-row'), '不再嵌套明细子表');
  assert.match(html, /ZETA 无线鼠标/, '应显示 Product API 补全的商品名称');
  assert.match(html, /颜色: 白色/, '应显示 Product API 补全的规格名称');
  assert.match(html, /RDM734WBWL/, '应显示 Product API 补全的卖家 SKU');
  assert.match(html, /171 MYR/, '应显示商品原价');
  assert.match(html, /77\.99 MYR/, '应显示活动价');
  assert.match(html, /-54%/, '应按原价与促销价推导折扣');
  assert.match(html, /<span class="tk-sku-line tk-line-num">94<\/span>/, '应显示常规库存');
  assert.match(html, /<td[^>]*>固定价折扣<\/td>/, '活动类型单独占一列');
  assert.match(html, /<td[^>]*>规格级 \(SKU\)<\/td>/, '商品层级单独占一列');
  assert.ok(!html.includes('展开') && !html.includes('收起'), '不出现展开 / 收起交互');
});


test('商品折扣只自动补全当前页明细，并发不超过 3，翻页后再补全新页（vm）', async () => {
  const vm = require('node:vm');
  const source = read('web/tiktok-promotions-ui-v1.js');
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '', disabled: false, onclick: null, listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() {},
  });
  const document = {
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); },
    querySelectorAll() { return []; }, addEventListener() {},
  };
  const activities = Array.from({ length: 25 }, (_, i) => ({
    id: 'a' + (i + 1), title: '活动 ' + (i + 1), status: 'ONGOING',
    beginTime: '2026-12-01 00:00:00', endTime: '2026-12-31 23:59:59',
  }));
  const detailRequests = [];
  let active = 0;
  let maxActive = 0;
  const fetch = async url => {
    const text = String(url);
    if (text.endsWith('/tiktok/shops')) {
      return { ok: true, json: async () => ({ shops: [{ shopId: 's1', displayName: 'Shop A', countryCode: 'MY' }] }) };
    }
    if (text.endsWith('/tiktok/shops/s1/promotions')) {
      return { ok: true, json: async () => ({ activities, coupons: [], summary: {}, meta: [] }) };
    }
    if (text.includes('/detail')) {
      detailRequests.push(text);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 3));
      active -= 1;
      return { ok: true, json: async () => ({ data: { products: [] } }) };
    }
    return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
  };
  const window = {};
  const sandbox = { window, document, fetch, console, URLSearchParams, Event: class {}, Blob: class {}, URL: { createObjectURL: () => '', revokeObjectURL() {} } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'tiktok-promotions-ui-v1.js' });
  const api = window.TikTokPromotionsUI;
  await api.render({ shopId: 's1' });
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(detailRequests.length, 20, '只自动补全当前页 20 条活动，不一次性打满 25 条');
  assert.ok(!detailRequests.some(url => url.includes('/a21/detail')), '第 2 页活动暂不请求');
  assert.ok(maxActive <= 3, '自动补全并发不得超过 3，避免触发官方限流');
  const next = document.getElementById('tiktokPromoDiscountNext');
  next.listeners.click();
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(detailRequests.length, 25, '翻到第 2 页后自动补全剩余 5 条');
  assert.ok(detailRequests.some(url => url.includes('/a25/detail')), '第 2 页活动进入队列');
});

test('自动补全失败时行内直接显示失败态并可重试（fresh）刷新（vm）', async () => {
  const vm = require('node:vm');
  const source = read('web/tiktok-promotions-ui-v1.js');
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '', disabled: false, onclick: null, listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() {},
  });
  const document = {
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); },
    querySelectorAll() { return []; }, addEventListener() {},
  };
  const detailRequests = [];
  let fail = true;
  const fetch = async url => {
    const text = String(url);
    if (text.endsWith('/tiktok/shops')) {
      return { ok: true, json: async () => ({ shops: [{ shopId: 's1', displayName: 'Shop A', countryCode: 'MY' }] }) };
    }
    if (text.endsWith('/tiktok/shops/s1/promotions')) {
      return { ok: true, json: async () => ({ activities: [{ id: 'a1', title: '失败重试活动', status: 'ONGOING' }], coupons: [], summary: {}, meta: [] }) };
    }
    if (text.includes('/detail')) {
      detailRequests.push(text);
      if (fail) return { ok: false, status: 500, statusText: 'Internal Server Error', json: async () => ({ message: 'boom' }) };
      return { ok: true, json: async () => ({ data: { products: [{ id: 'p1', skus: [{ id: 'k1', activity_price: { amount: '9', currency: 'MYR' } }] }] }, catalog: { products: {}, stats: {} } }) };
    }
    return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
  };
  const window = {};
  const sandbox = { window, document, fetch, console, URLSearchParams, Event: class {}, Blob: class {}, URL: { createObjectURL: () => '', revokeObjectURL() {} } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'tiktok-promotions-ui-v1.js' });
  const api = window.TikTokPromotionsUI;
  await api.render({ shopId: 's1' });
  await new Promise(resolve => setTimeout(resolve, 0));
  let html = nodes.get('tiktokPromoDiscountRows').innerHTML;
  assert.match(html, /明细加载失败/, '自动补全失败时行内显示失败文案');
  const host = document.getElementById('tiktokPromoDiscountRows');
  assert.match(html, /erp-discount-row-state is-error/, '明细区域直接显示失败原因');
  assert.match(html, /data-promo-fetch="s1:a1">重试<\/button>/, '失败行提供重试按钮');
  fail = false;
  host.onclick({ target: { closest: sel => (sel === '[data-promo-fetch]' ? { dataset: { promoFetch: 's1:a1' } } : null) } });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(detailRequests[detailRequests.length - 1].endsWith('/detail?fresh=1'), '手动重试应带 fresh=1 绕过服务端缓存');
  html = nodes.get('tiktokPromoDiscountRows').innerHTML;
  assert.match(html, /1 个商品 \/ 1 个规格/, '重试成功后主表显示明细数量');
  assert.match(html, /erp-discount-flat-row/, '重试成功后直接渲染平铺规格行');
});

test('一个商品 ID 一行：同商品多规格行内堆叠（最多 10 行）且跨列对齐，商品数超 20 时只预览 20 个商品（vm）', async () => {
  const vm = require('node:vm');
  const source = read('web/tiktok-promotions-ui-v1.js');
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '', disabled: false, onclick: null, listeners: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() {},
  });
  const document = {
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); },
    querySelectorAll() { return []; }, addEventListener() {},
  };
  // a1：1 个商品 25 个规格（含不同价格 / 库存 / 规格名）；a2：25 个商品各 1 个规格。
  const multiSkus = Array.from({ length: 25 }, (_, i) => ({
    id: 'k' + i, activity_price: { amount: String(9 + i), currency: 'MYR' }, quantity_limit: 10, quantity_per_user: 1,
  }));
  const multiCatalog = {
    title: '多规格商品', skus: Object.fromEntries(multiSkus.map((s, i) => [s.id, {
      sellerSku: 'SKU' + i, price: { amount: '20', currency: 'MYR' }, stock: 50 + i, spec: '颜色: 白' + i,
    }])),
  };
  const manyProducts = Array.from({ length: 25 }, (_, i) => ({ id: 'p' + i, skus: [{ id: 'sp' + i, activity_price: { amount: '9', currency: 'MYR' } }] }));
  const manyCatalog = Object.fromEntries(manyProducts.map((p, i) => [p.id, { title: '商品 ' + i, stock: 5, skus: { ['sp' + i]: { sellerSku: 'C' + i, price: { amount: '18', currency: 'MYR' }, stock: 5, spec: '默认' } } }]));
  const fetch = async url => {
    const text = String(url);
    if (text.endsWith('/tiktok/shops')) {
      return { ok: true, json: async () => ({ shops: [{ shopId: 's1', displayName: 'Shop A', countryCode: 'MY' }] }) };
    }
    if (text.endsWith('/tiktok/shops/s1/promotions')) {
      return { ok: true, json: async () => ({ activities: [
        { id: 'a1', title: '多规格活动', status: 'ONGOING' },
        { id: 'a2', title: '多商品活动', status: 'ONGOING' },
      ], coupons: [], summary: {}, meta: [] }) };
    }
    if (text.includes('/promotions/a1/detail')) {
      return { ok: true, json: async () => ({ data: { activity_id: 'a1', products: [{ id: 'p1', skus: multiSkus }] }, catalog: { products: { p1: multiCatalog }, stats: {} } }) };
    }
    if (text.includes('/promotions/a2/detail')) {
      return { ok: true, json: async () => ({ data: { activity_id: 'a2', products: manyProducts }, catalog: { products: manyCatalog, stats: {} } }) };
    }
    return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
  };
  const window = {};
  const sandbox = { window, document, fetch, console, URLSearchParams, Event: class {}, Blob: class {}, URL: { createObjectURL: () => '', revokeObjectURL() {} } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'tiktok-promotions-ui-v1.js' });
  const api = window.TikTokPromotionsUI;
  await api.render({ shopId: 's1' });
  await new Promise(resolve => setTimeout(resolve, 0));
  const host = document.getElementById('tiktokPromoDiscountRows');
  const html = host.innerHTML;
  const rows = html.match(/<tr class="erp-discount-flat-row[^"]*"[\s\S]*?<\/tr>/g) || [];

  // a1：1 个商品 25 个规格 → 只占 1 行，行内 10 条规格 + 查看全部链接
  const a1Row = rows[0];
  assert.equal((a1Row.match(/<td[ >]/g) || []).length, 25, '一个商品一行也保持 25 列');
  assert.equal((a1Row.match(/class="tk-sku-lines"/g) || []).length, 9, '9 个规格列各承载一组堆叠行');
  for (const col of a1Row.match(/<td class="tk-sku-col[\s\S]*?<\/td>/g) || []) {
    assert.equal((col.match(/class="tk-sku-line[ "]/g) || []).length, 10, '单个商品一行最多堆叠 10 条规格');
  }
  assert.match(a1Row, /查看全部（另 15 条）/, '被折叠的规格用「查看全部（另 N 条）」在弹窗看全');
  assert.match(html, /1 个商品 \/ 25 个规格/, '规格数显示活动总规格数而不是预览数');
  assert.ok(!html.includes('erp-discount-cont-row'), '同一商品的规格不再各占一行');

  // a2：25 个商品各 1 个规格 → 预览 20 行，首行 rowspan=20，计数列显示另 5 条
  const a2Rows = rows.slice(1);
  assert.equal(a2Rows.length, 20, '每个活动主表最多预览 20 个商品行');
  assert.equal((a2Rows[0].match(/<td[^>]*rowspan="20"/g) || []).length, 14, '左侧 14 列活动字段 rowspan 合并为一份');
  for (const row of a2Rows.slice(1)) {
    assert.equal((row.match(/<td[ >]/g) || []).length, 11, '同一活动其余商品行只铺 11 列商品 / 规格字段');
  }
  assert.match(html, /25 个商品 \/ 25 个规格/);
  assert.match(html, /查看全部（另 5 条）/, '超过 20 个商品时计数列显示查看全部');

  host.onclick({ target: { closest: sel => (sel === '[data-promo-all]' ? { dataset: { promoAll: 's1:a1' } } : null) } });
  assert.match(nodes.get('tiktokPromotionDetailBody').innerHTML, /25 条/, '点查看全部在弹窗展示完整 25 条规格');
});

test('fetchActivityDetail 服务端 5 分钟缓存，fresh 参数可绕过', async () => {
  const { TikTokOpenApiDetailsService } = require('../src/tiktok-openapi-details-service');
  const svc = new TikTokOpenApiDetailsService({ pool: { query: async () => ({ rows: [] }) }, regionGroup: 'ROW' });
  svc.tokenManager = { getAccessToken: async () => ({ accessToken: 'tok', shopCipher: 'cipher' }) };
  let calls = 0;
  svc.request = async ({ endpointKey }) => {
    calls += 1;
    assert.equal(endpointKey, 'promotionActivityDetail');
    return { data: { activity_id: 'a1', products: [] }, request: {} };
  };
  const first = await svc.fetchActivityDetail({ shopId: 's1', activityId: 'a1' });
  assert.ok(!first.cached, '首次请求回源官方');
  const second = await svc.fetchActivityDetail({ shopId: 's1', activityId: 'a1' });
  assert.equal(second.cached, true, '5 分钟内二次请求直接命中内存缓存');
  assert.equal(calls, 1, '缓存命中不重复调用官方');
  const forced = await svc.fetchActivityDetail({ shopId: 's1', activityId: 'a1', fresh: true });
  assert.ok(!forced.cached, 'fresh=true 绕过缓存');
  assert.equal(calls, 2, 'fresh 请求重新回源官方');
});
