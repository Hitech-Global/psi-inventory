'use strict';

/**
 * 联盟营销剩余 AMS 只读接口：抓取解析 / 仓储 SQL 参数 / 折人民币 / 页面面板。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const {
  normalizeAffiliateProfile,
  fetchAmsTargetedCampaignList,
  fetchAmsTargetedCampaignSettings,
  fetchAmsOpenCampaignNotAddedProducts,
  fetchAmsTargetedCampaignAddableProducts,
  fetchAmsAutoAddNewProductToggleStatus,
  fetchAmsShopSuggestedRate,
  fetchAmsRecommendedAffiliates,
  fetchAmsManagedAffiliateList,
  fetchAmsQueryAffiliates,
  AMS_OPTIMIZATION_FILTERS,
  fetchAmsOptimizationSuggestions,
  fetchAmsProductsSuggestedRate,
} = require('../src/sync-ams');
const { ShopeeAffiliateCampaignRepository } = require('../src/affiliate-campaign-repository');
const { attachShopContentCny, buildRateMap } = require('../src/exchange-rate-service');
const { ENDPOINTS, SYNC_POLICY } = require('../src/catalog');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

function makeRecorder(handler) {
  const queries = [];
  const pool = {
    async query(sql, params = []) {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      const placeholders = [...normalized.matchAll(/\$(\d+)/g)].map(m => Number(m[1]));
      const max = placeholders.length ? Math.max(...placeholders) : 0;
      assert.ok(max <= params.length, `SQL 使用了 $${max} 但只传了 ${params.length} 个参数：${normalized.slice(0, 120)}`);
      assert.ok(params.every(value => value !== undefined), `SQL 参数含 undefined：${normalized.slice(0, 120)}`);
      queries.push({ sql: normalized, params });
      if (handler) return handler(normalized, params);
      return { rows: [] };
    },
  };
  return { pool, queries };
}

test('catalog：12 个 AMS 剩余端点全部登记且带同步策略', () => {
  const names = [
    'amsOpenCampaignNotAddedProduct', 'amsTargetedCampaignAddableProduct', 'amsTargetedCampaignList',
    'amsTargetedCampaignSettings', 'amsAutoAddNewProductToggleStatus', 'amsShopSuggestedRate',
    'amsRecommendedAffiliateList', 'amsManagedAffiliateList', 'amsQueryAffiliateList',
    'amsOptimizationSuggestionProduct', 'amsBatchProductsSuggestedRate',
  ];
  for (const name of names) {
    assert.ok(ENDPOINTS[name], `缺端点 ${name}`);
    assert.equal(ENDPOINTS[name].app, 'MARKETING');
    assert.equal(ENDPOINTS[name].method, 'GET');
    assert.match(ENDPOINTS[name].path, /^\/api\/v2\/ams\//);
    assert.ok(SYNC_POLICY[name] && SYNC_POLICY[name].minutes > 0, `缺同步策略 ${name}`);
  }
});

test('定向活动列表：page_no 翻页取全并映射字段', async () => {
  const calls = [];
  const client = {
    async shopRequest(args) {
      calls.push(args);
      if (args.query.page_no === 1) {
        return {
          response: {
            total_count: 3,
            campaign_list: [
              { campaign_id: 1, campaign_name: 'A', campaign_status: 'Ongoing', campaign_source: 'Seller', period_start_time: 1700000000, period_end_time: 1700100000, last_editor: 'shop', last_edit_time: 1700000100, affiliate_count: 2, item_count: 3, min_rate: 3, max_rate: 8 },
              { campaign_id: 2, campaign_name: 'B', campaign_status: 'Ended', campaign_source: 'ShopeeManaged', period_start_time: 1700000000, period_end_time: 1700100000, affiliate_count: 0, item_count: 0 },
            ],
          },
        };
      }
      return {
        response: {
          total_count: 3,
          campaign_list: [{ campaign_id: 3, campaign_name: 'C', campaign_status: 'Ongoing', campaign_source: 'Seller' }],
        },
      };
    },
  };
  const result = await fetchAmsTargetedCampaignList({ client, shopId: 1, accessToken: 't', pageSize: 2 });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].path, '/api/v2/ams/get_targeted_campaign_list');
  assert.deepEqual(calls[0].query, { page_no: 1, page_size: 2 });
  assert.equal(result.rows.length, 3);
  assert.equal(result.totalCount, 3);
  assert.equal(result.rows[0].campaignId, 1);
  assert.equal(result.rows[0].campaignSource, 'Seller');
  assert.equal(result.rows[0].affiliateCount, 2);
  assert.equal(result.rows[0].minRate, 3);
  assert.equal(result.truncated, false);
});

test('定向活动设置：预算 / 商品费率 / 达人名单解析', async () => {
  const calls = [];
  const client = {
    async shopRequest(args) {
      calls.push(args);
      return {
        response: {
          campaign_name: 'Super', period_start_time: 1700000000, period_end_time: 1700100000,
          is_set_budget: true, budget: '500000', budget_cost: '120000',
          commission_status: 'Ongoing', seller_message: 'hello', pending_terminated_time: 0,
          item_list: [{ item_id: 11, item_name: 'Mug', rate: 5, max_commission_rate_current_day: 8, commission_protection_list: [{ affiliate_id: 9 }] }],
          affiliate_list: [{ affiliate_id: 21 }, { affiliate_id: 22 }],
        },
      };
    },
  };
  const result = await fetchAmsTargetedCampaignSettings({ client, shopId: 1, accessToken: 't', campaignId: 77 });
  assert.equal(calls[0].path, '/api/v2/ams/get_targeted_campaign_settings');
  assert.equal(calls[0].query.campaign_id, 77);
  assert.equal(result.campaignStatus, 'Ongoing');
  assert.equal(result.isSetBudget, true);
  assert.equal(result.budget, 500000);
  assert.equal(result.budgetCost, 120000);
  assert.equal(result.sellerMessage, 'hello');
  assert.equal(result.items[0].itemId, 11);
  assert.equal(result.items[0].maxCommissionRateCurrentDay, 8);
  assert.deepEqual(result.affiliates.map(a => a.affiliateId), [21, 22]);
});

test('商品池（未加入开放 / 可加入定向）：游标分页且防重复游标死循环', async () => {
  const queries = [];
  const client = {
    async shopRequest({ query }) {
      queries.push(query);
      if (!query.cursor) {
        return {
          response: {
            item_list: [{ item_id: 11, item_name: 'Mug', sales: '30', display_price: '12500', stock: 9, is_in_blacklist: false, with_open_campaign: true }],
            total_count: 2, has_more: true, cursor: 'c1',
          },
        };
      }
      return {
        response: {
          item_list: [{ item_id: 12, item_name: 'Cup', sales: 12, display_price: 9000, stock: 3, is_in_blacklist: true }],
          total_count: 2, has_more: true, cursor: 'c1',
        },
      };
    },
  };
  const notAdded = await fetchAmsOpenCampaignNotAddedProducts({ client, shopId: 1, accessToken: 't' });
  assert.equal(queries[0].sort_by, '-sales');
  assert.equal(notAdded.rows.length, 2, '重复游标应停止翻页');
  assert.equal(notAdded.totalCount, 2);
  assert.equal(notAdded.rows[0].itemId, 11);
  assert.equal(notAdded.rows[0].displayPriceNum, 12500);
  assert.equal(notAdded.rows[0].withOpenCampaign, true);

  const addableQueries = [];
  const addableClient = {
    async shopRequest({ query }) {
      addableQueries.push(query);
      if (!query.cursor) {
        return {
          response: {
            item_list: [{ item_id: 31, item_name: 'Lamp', sales: 5, display_price: '7000', stock: 2, is_in_blacklist: false }],
            total_count: 1, has_more: false, cursor: '',
          },
        };
      }
      return { response: { item_list: [], total_count: 1 } };
    },
  };
  const addable = await fetchAmsTargetedCampaignAddableProducts({ client: addableClient, shopId: 1, accessToken: 't' });
  assert.equal(addableQueries.length, 1);
  assert.equal(addable.rows[0].itemId, 31);
  assert.equal(addable.rows[0].displayPrice, '7000');
});

test('店铺设置：自动新增开关 / 建议佣金率 / 已管理达人总数', async () => {
  const paths = [];
  const client = {
    async shopRequest({ path: p, query }) {
      paths.push({ p, query });
      if (p.endsWith('get_auto_add_new_product_toggle_status')) return { response: { is_open: true, commission_rate: 6 } };
      if (p.endsWith('get_shop_suggested_rate')) return { response: { min_rate: 3, max_rate: 8 } };
      if (p.endsWith('get_managed_affiliate_list')) return { response: { total_count: 12, has_more: false } };
      throw new Error(`unexpected ${p}`);
    },
  };
  const toggle = await fetchAmsAutoAddNewProductToggleStatus({ client, shopId: 1, accessToken: 't' });
  const suggested = await fetchAmsShopSuggestedRate({ client, shopId: 1, accessToken: 't' });
  const managed = await fetchAmsManagedAffiliateList({ client, shopId: 1, accessToken: 't' });
  assert.equal(toggle.isOpen, true);
  assert.equal(toggle.commissionRate, 6);
  assert.equal(suggested.minRate, 3);
  assert.equal(suggested.maxRate, 8);
  assert.equal(managed.totalCount, 12);
  assert.deepEqual(managed.rows, []);
  assert.equal(paths.find(item => item.p.endsWith('get_managed_affiliate_list')).query.page_no, 1);
});

test('达人档案：推荐 / 查询 / 归一化映射', async () => {
  const profile = {
    affiliate_id: 9, affiliate_name: 'Budi', user_name: 'budi', portrait_url: 'https://img/x.jpg',
    popular_social_media: { platform: 'Instagram', follower_count: 1000 },
    social_medias: [{ platform: 'TikTok', follower_count: 500, social_media_user_name: 'budi' }],
    total_click: '88', order_range: [1, 5], gmv_range: [1000, 5000],
    is_orange_tick_kol: 1, is_good_fulfillment: 0,
    promote_category_ids: [101, 102],
    top_popular_contents: [{ platform: 'TikTok', view_count: 200 }],
    top_selling_products: [{ item_id: 11 }],
  };
  const normalized = normalizeAffiliateProfile(profile);
  assert.equal(normalized.affiliateId, 9);
  assert.equal(normalized.userName, 'budi');
  assert.equal(normalized.totalClick, 88);
  assert.equal(normalized.orderRangeMin, 1);
  assert.equal(normalized.gmvRangeMax, 5000);
  assert.equal(normalized.isOrangeTickKol, true);
  assert.equal(normalized.isGoodFulfillment, false);
  assert.deepEqual(normalized.promoteCategoryIds, [101, 102]);

  const client = {
    async shopRequest({ query }) {
      return { response: { total_count: 1, affiliate_list: [{ ...profile, ...(query.affiliate_id_list ? { affiliate_id: 21 } : {}) }] } };
    },
  };
  const recommended = await fetchAmsRecommendedAffiliates({ client, shopId: 1, accessToken: 't' });
  assert.equal(recommended.rows[0].affiliateId, 9);
  assert.equal(recommended.totalCount, 1);

  const calls = [];
  const queryClient = {
    async shopRequest(args) {
      calls.push(args);
      return { response: { affiliate_list: [{ affiliate_id: 21, affiliate_name: 'Q' }] } };
    },
  };
  const ids = Array.from({ length: 205 }, (_, i) => 1000 + i);
  const queried = await fetchAmsQueryAffiliates({ client: queryClient, shopId: 1, accessToken: 't', affiliateIds: ids });
  assert.equal(calls.length, 2, '每 200 个达人一批');
  assert.equal(calls[0].query.query_type, 1);
  assert.equal(calls[0].query.affiliate_id_list.split(',').length, 200);
  assert.equal(calls[1].query.affiliate_id_list.split(',').length, 5);
  assert.equal(queried.rows[0].affiliateId, 21);
});

test('优化建议：三种 filter 用 rcmd_reason_filter 抓取并翻页', async () => {
  const filters = [];
  const client = {
    async shopRequest({ query }) {
      filters.push(query.rcmd_reason_filter);
      if (query.page_no === 1) {
        return {
          response: {
            item_list: [{
              item_id: 11, item_name: 'Mug', rcmd_reason: ['high_popularity'], campaign_id: 22,
              commission_rate: 5, period_start_time: 1700000000, period_end_time: 1700100000,
              affiliate_count: 2, item_sold: '40', campaign_status: 'Ongoing', l2_category_order_count: 9,
              suggest_min_rate: 4, suggest_max_rate: 9, prefill_rate: 5, prefill_subsidy_rate: 1,
              display_price: '12500', has_subsidy_data: false,
            }],
            total: 2, has_more: true,
          },
        };
      }
      return { response: { item_list: [{ item_id: 12, item_name: 'Cup' }], total: 2, has_more: false } };
    },
  };
  for (const filterKey of AMS_OPTIMIZATION_FILTERS) {
    const result = await fetchAmsOptimizationSuggestions({ client, shopId: 1, accessToken: 't', filterKey });
    assert.equal(result.rows.length, 2);
    assert.equal(result.rows[0].filterKey, filterKey);
    assert.equal(result.rows[0].rcmdReason[0], 'high_popularity');
    assert.equal(result.rows[0].itemSold, 40);
    assert.equal(result.totalCount, 2);
  }
  assert.deepEqual(filters.slice(0, 2), ['product_opportunities', 'product_opportunities']);
  assert.ok(filters.includes('optimize_extend_promotion_period'));
});

test('商品建议佣金率：item_id_list 分批查询', async () => {
  const calls = [];
  const client = {
    async shopRequest(args) {
      calls.push(args);
      const ids = args.query.item_id_list.split(',');
      return { response: { rates: ids.map(id => ({ item_id: Number(id), min_rate: 3, max_rate: 7 })) } };
    },
  };
  const result = await fetchAmsProductsSuggestedRate({
    client, shopId: 1, accessToken: 't', itemIds: [1, 2, 3, 4, 5], chunkSize: 2,
  });
  assert.equal(calls.length, 3);
  assert.equal(result.rows.length, 5);
  const defaultChunk = [];
  await fetchAmsProductsSuggestedRate({
    client: { async shopRequest(args) { defaultChunk.push(args); return { response: { rates: [] } }; } },
    shopId: 1, accessToken: 't', itemIds: Array.from({ length: 25 }, (_, i) => 100 + i),
  });
  assert.equal(defaultChunk.length, 2, '默认每批 20 个（平台上限）');
  assert.equal(defaultChunk[0].query.item_id_list.split(',').length, 20);
  assert.equal(result.rows[0].minRate, 3);
  assert.equal(result.rows[0].maxRate, 7);
});

test('仓储：新表写入 SQL 参数齐全，读取返回 total', async () => {
  const { pool, queries } = makeRecorder((sql) => {
    if (sql.startsWith('SELECT COUNT(*) OVER() AS total_count')) {
      return { rows: [{ total_count: '1' }] };
    }
    return { rows: [] };
  });
  const repo = new ShopeeAffiliateCampaignRepository({ pool });

  await repo.replaceTargetedCampaigns({
    shopId: 1,
    campaigns: [{
      campaignId: 10, campaignName: 'A', campaignStatus: 'Ongoing', campaignSource: 'Seller',
      periodStartTime: 1700000000, periodEndTime: 1700100000, lastEditor: 'shop', lastEditTime: 1700000100,
      affiliateCount: 1, itemCount: 2, minRate: 3, maxRate: 8, raw: {},
    }],
  });
  await repo.saveTargetedCampaignSettings({
    shopId: 1, campaignId: 10,
    settings: { campaignName: 'A', campaignStatus: 'Ongoing', isSetBudget: true, budget: 100, budgetCost: 20, sellerMessage: 'm', raw: {} },
    items: [{ itemId: 11, itemName: 'Mug', rate: 5, maxCommissionRateCurrentDay: 8, commissionProtectionList: [], raw: {} }],
    affiliates: [{ affiliateId: 21, raw: {} }],
  });
  await repo.upsertShopSetting({ shopId: 1, isOpen: true, commissionRate: 6, minRate: 3, maxRate: 8, managedCount: 2, raw: {} });
  await repo.replaceOpenCampaignNotAddedProducts({
    shopId: 1,
    rows: [{ itemId: 11, itemName: 'Mug', sales: 3, displayPrice: '100', displayPriceNum: 100, stock: 2, isInBlacklist: false, withOpenCampaign: true, raw: {} }],
  });
  await repo.replaceTargetedCampaignAddableProducts({
    shopId: 1,
    rows: [{ itemId: 12, itemName: 'Cup', sales: 1, displayPrice: '50', displayPriceNum: 50, stock: 1, isInBlacklist: false, raw: {} }],
  });
  await repo.upsertAffiliateProfiles({
    shopId: 1,
    flag: 'is_recommended',
    rows: [{
      affiliateId: 21, affiliateName: 'Budi', userName: 'budi', portraitUrl: null,
      popularSocialMedia: {}, socialMedias: [], totalClick: 1, orderRangeMin: 1, orderRangeMax: 5,
      gmvRangeMin: 10, gmvRangeMax: 20, isOrangeTickKol: false, isGoodFulfillment: false,
      promoteCategoryIds: [], topPopularContents: [], topSellingProducts: [], raw: {},
    }],
  });
  await repo.replaceOptimizationSuggestions({
    shopId: 1, filterKey: 'product_opportunities',
    rows: [{ itemId: 11, itemName: 'Mug', rcmdReason: ['high_popularity'], campaignId: 22, commissionRate: 5, affiliateCount: 1, itemSold: 9, campaignStatus: 'Ongoing', l2CategoryOrderCount: 2, suggestMinRate: 3, suggestMaxRate: 8, prefillRate: 5, prefillSubsidyRate: 0, displayPrice: '100', displayPriceNum: 100, hasSubsidyData: false, raw: {} }],
  });
  await repo.replaceProductSuggestedRates({
    shopId: 1, rows: [{ itemId: 11, itemName: 'Mug', minRate: 3, maxRate: 8, raw: {} }],
  });
  assert.ok(queries.length > 15);

  // 读取方法映射与 total
  const listRepo = new ShopeeAffiliateCampaignRepository({ pool: {
    async query(sql) {
      assert.match(sql, /COUNT\(\*\) OVER\(\) AS total_count/);
      return {
        rows: [{
          total_count: '5', shop_id: 1, campaign_id: 10, campaign_name: 'A', campaign_status: 'Ongoing',
          campaign_source: 'Seller', settings_status: 'synced', item_id: 11, rate: '5',
          affiliate_id: 21, auto_add_is_open: true, minimum_rate: 3,
          filter_key: 'product_opportunities', rcmd_reason: ['high_popularity'], min_rate: '3', max_rate: '8',
        }],
      };
    },
  } });
  for (const [method, options] of [
    ['listTargetedCampaigns', {}],
    ['listTargetedCampaignItems', {}],
    ['listTargetedCampaignAffiliates', {}],
    ['listShopSettings', {}],
    ['listOpenCampaignNotAddedProducts', {}],
    ['listTargetedCampaignAddableProducts', {}],
    ['listAffiliateProfiles', {}],
    ['listOptimizationSuggestions', {}],
    ['listProductSuggestedRates', {}],
  ]) {
    const result = await listRepo[method]({ shopIds: [1], ...options });
    assert.equal(result.length, 1, `${method} 应有 1 行`);
    assert.equal(result.total, 5, `${method} 应带 total`);
  }
});

test('折人民币：新集合金额字段生成 CNY 字段', () => {
  const rateMap = buildRateMap([{ currency: 'IDR', ratePerCny: 2000 }]);
  const payload = attachShopContentCny({
    affiliateTargetedCampaigns: [{ currency: 'IDR', budget: 200000, budgetCost: 100000 }],
    affiliateOpenCampaignNotAddedProducts: [{ currency: 'IDR', displayPriceNum: 40000 }],
    affiliateTargetedCampaignAddableProducts: [{ currency: 'IDR', displayPriceNum: 20000 }],
    affiliateOptimizationSuggestions: [{ currency: 'IDR', displayPriceNum: 10000 }],
  }, rateMap);
  assert.equal(payload.affiliateTargetedCampaigns[0].budgetCny, 100);
  assert.equal(payload.affiliateTargetedCampaigns[0].budgetCostCny, 50);
  assert.equal(payload.affiliateOpenCampaignNotAddedProducts[0].displayPriceNumCny, 20);
  assert.equal(payload.affiliateTargetedCampaignAddableProducts[0].displayPriceNumCny, 10);
  assert.equal(payload.affiliateOptimizationSuggestions[0].displayPriceNumCny, 5);
  assert.ok(payload.fx);
});

test('页面：9 个新面板与列定义存在，且 vm 渲染真实数据形状', async () => {
  const html = read('web/index.html');
  for (const text of [
    '定向推广活动', '定向活动商品与佣金设置', '定向活动合作达人', '开放推广店铺设置',
    '未加入开放推广商品', '可加入定向活动商品', '达人档案', '商品优化建议', '商品建议佣金率',
  ]) {
    assert.ok(html.includes(text), `index.html 缺面板 ${text}`);
  }
  const page = read('web/shop-content-ui-v1.js');
  for (const id of [
    'contentAffiliateTargetedCampaignBody', 'contentAffiliateTargetedCampaignItemBody',
    'contentAffiliateTargetedAffiliateBody', 'contentAffiliateShopSettingBody',
    'contentAffiliateNotAddedBody', 'contentAffiliateTargetedAddableBody',
    'contentAffiliateProfileBody', 'contentAffiliateOptimizationBody', 'contentAffiliateSuggestedRateBody',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺表格 ${id}`);
  }
  for (const fn of [
    'renderAffiliateTargetedCampaignsTable', 'renderAffiliateTargetedCampaignItemsTable',
    'renderAffiliateTargetedCampaignAffiliatesTable', 'renderAffiliateShopSettingsTable',
    'renderAffiliateNotAddedProductsTable', 'renderAffiliateTargetedAddableTable',
    'renderAffiliateProfilesTable', 'renderAffiliateOptimizationTable', 'renderAffiliateSuggestedRatesTable',
  ]) {
    assert.match(page, new RegExp(`function ${fn}\\(`), `缺渲染函数 ${fn}`);
  }

  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '', disabled: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, setAttribute() {}, click() {},
  });
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll() { return []; },
    createElement() { return makeNode(); },
  };
  const window = {
    addEventListener() {}, dispatchEvent() {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ rows: [], total: 0 }) }),
  };
  const payload = {
    shops: [{ shopId: 1, displayName: 'ID Store', countryCode: 'ID', currency: 'IDR' }],
    fx: { missingCurrencies: [] }, dateRange: { startDate: null, endDate: null },
    affiliateDaily: [], affiliatePartners: [], affiliateContent: [], affiliateConversions: [],
    affiliateUpdateTimes: [], affiliateCampaignMetrics: [], affiliateOpenCampaignPerformance: [],
    affiliateTargetedCampaignPerformance: [], affiliateOpenCampaignProducts: [], affiliateValidationBills: [],
    affiliateTargetedCampaigns: [{
      shopId: 1, currency: 'IDR', campaignId: 77, campaignName: 'Super Push', campaignStatus: 'Ongoing',
      campaignSource: 'Seller', settingsStatus: 'synced', isSetBudget: true, budget: 200000, budgetCny: 100,
      budgetCost: 100000, budgetCostCny: 50, affiliateCount: 2, itemCount: 1, minRate: 3, maxRate: 8,
      sellerMessage: 'hello',
    }],
    affiliateTargetedCampaignItems: [{
      shopId: 1, campaignId: 77, campaignName: 'Super Push', itemId: 11, itemName: 'Mug',
      rate: 5, maxCommissionRateCurrentDay: 8, commissionProtectionList: [],
    }],
    affiliateTargetedCampaignAffiliates: [{
      shopId: 1, campaignId: 77, campaignName: 'Super Push', affiliateId: 21,
      affiliateName: 'Budi', userName: 'budi', isRecommended: true, isManaged: false, isQueried: true,
    }],
    affiliateShopSettings: [{
      shopId: 1, autoAddIsOpen: true, autoAddCommissionRate: 6,
      suggestedMinRate: 3, suggestedMaxRate: 8, managedAffiliateCount: 12,
    }],
    affiliateOpenCampaignNotAddedProducts: [{
      shopId: 1, currency: 'IDR', itemId: 12, itemName: 'Cup', sales: 30,
      displayPrice: '12500', displayPriceNum: 12500, displayPriceNumCny: 6.25, stock: 4,
      isInBlacklist: false, withOpenCampaign: true,
    }],
    affiliateTargetedCampaignAddableProducts: [{
      shopId: 1, currency: 'IDR', itemId: 13, itemName: 'Lamp', sales: 5,
      displayPrice: '7000', displayPriceNum: 7000, displayPriceNumCny: 3.5, stock: 2, isInBlacklist: false,
    }],
    affiliateAffiliateProfiles: [{
      shopId: 1, affiliateId: 21, affiliateName: 'Budi', userName: 'budi',
      isRecommended: true, isManaged: false, isQueried: true, totalClick: 88,
      orderRangeMin: 1, orderRangeMax: 5, gmvRangeMin: 1000, gmvRangeMax: 5000,
      promoteCategoryIds: [101], socialMedias: [{ platform: 'TikTok', follower_count: 500 }],
      topPopularContents: [{ platform: 'TikTok', view_count: 200, like_count: 10, comment_count: 2 }],
      topSellingProducts: [{ item_id: 11 }],
    }],
    affiliateOptimizationSuggestions: [{
      shopId: 1, currency: 'IDR', filterKey: 'product_opportunities', itemId: 11, itemName: 'Mug',
      rcmdReason: ['high_popularity'], campaignId: 77, commissionRate: 5, itemSold: 40,
      suggestMinRate: 4, suggestMaxRate: 9, displayPrice: '12500', displayPriceNum: 12500,
      displayPriceNumCny: 6.25, campaignStatus: 'Ongoing',
    }],
    affiliateProductSuggestedRates: [{
      shopId: 1, itemId: 11, itemName: 'Mug', minRate: 3, maxRate: 8,
    }],
    totals: {
      affiliateTargetedCampaigns: 1, affiliateTargetedCampaignItems: 1, affiliateTargetedCampaignAffiliates: 1,
      affiliateShopSettings: 1, affiliateOpenCampaignNotAddedProducts: 1, affiliateTargetedCampaignAddableProducts: 1,
      affiliateAffiliateProfiles: 1, affiliateOptimizationSuggestions: 1, affiliateProductSuggestedRates: 1,
    },
  };
  const sandbox = {
    window, document, console, URLSearchParams, setTimeout, clearTimeout,
    Blob: class { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL() { return 'blob:x'; }, revokeObjectURL() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  window.ShopeeShopContent.render(payload);
  window.ShopeeShopContent.switchTab('affiliate');
  await new Promise(resolve => setImmediate(resolve));

  const expectations = [
    ['#contentAffiliateTargetedCampaignBody', /Super Push/],
    ['#contentAffiliateTargetedCampaignItemBody', /Mug/],
    ['#contentAffiliateTargetedAffiliateBody', /Budi/],
    ['#contentAffiliateShopSettingBody', /12/],
    ['#contentAffiliateNotAddedBody', /Cup/],
    ['#contentAffiliateTargetedAddableBody', /Lamp/],
    ['#contentAffiliateProfileBody', /TikTok/],
    ['#contentAffiliateOptimizationBody', /Mug/],
    ['#contentAffiliateSuggestedRateBody', /Mug/],
  ];
  for (const [selector, pattern] of expectations) {
    assert.match(document.querySelector(selector).innerHTML, pattern, `${selector} 未渲染预期数据`);
  }
});
