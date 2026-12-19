'use strict';

/**
 * 商品经营指标 + 详情边角字段：
 *   · 经营指标来自 AMS get_product_performance（销量/订单/点击/ROI）与
 *     卖家中心 shopee_product_traffic_daily（浏览/曝光/加购/转化率），按商品最近一天展示。
 *   · 边角字段来自 get_item_base_info / get_model_list 原始返回：
 *     description_type、规格级 is_fulfillment_by_shopee、ssp_id / cssp_id。
 *
 * ★ 缺数据一律 null / 「—」，不拿 0 冒充 —— 这是数据事实，不是编造。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const { ProductManagementRepository } = require('../src/product-management-repository');

const repoSource = read('src/product-management-repository.js');
const ui = read('web/product-management-ui-v1.js');
const styles = read('web/styles.css');
const schemaComments = read('schema-product-comments.sql');
const syncComments = read('scripts/sync-product-comments.cjs');
const schemaReviews = read('schema-product-reviews.sql');
const syncReviews = read('scripts/sync-product-reviews.cjs');
const { normalizeRating } = require('../src/product-review-normalizer');

test('schema：商品绩效日表存在，按 (shop,item,date) 去重', () => {
  const schema = read('schema-product-performance.sql');
  assert.match(schema, /CREATE TABLE IF NOT EXISTS shopee_product_performance_daily/);
  assert.match(schema, /items_sold\s+BIGINT/);
  assert.match(schema, /PRIMARY KEY \(shop_id, item_id, event_date\)/);
  const apply = read('scripts/apply-schema.cjs');
  assert.ok(apply.includes('schema-product-performance.sql'), 'apply-schema 注册了新表');
});

test('同步脚本：接 get_product_performance，带分页与 T+N 退避，幂等写入', () => {
  const sync = read('scripts/sync-product-performance.cjs');
  assert.match(sync, /amsProductPerformance\.path/, '调用 AMS 商品绩效接口');
  assert.match(sync, /page_no/, '分页翻页');
  assert.match(sync, /isDataNotReady/, '平台未出数的日期跳过，不写 0');
  assert.match(sync, /ON CONFLICT \(shop_id, item_id, event_date\) DO UPDATE/, '幂等 upsert');
  assert.match(sync, /est_commission/, '写入预估佣金');
});

test('仓储：latestPerformance 合并 AMS + 卖家中心，按 (shop,item) 建 Map', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('shopee_product_performance_daily')) {
        return { rows: [{
          shop_id: 1, item_id: 2,
          ams_date: new Date('2026-12-16'), ams_sales: '3599100',
          items_sold: 35, orders: 12, ams_clicks: 43, est_commission: '287928',
          roi: '12.5', total_buyers: 10, new_buyers: 3,
          traffic_date: new Date('2026-10-01'), traffic_sales: '3600000',
          units_sold: 40, product_impression: 5000, product_clicks: 200, ctr: '0.04',
          product_visitors: 300, product_page_views: 900, add_to_cart_units: 25,
          add_to_cart_rate: '0.08', order_conversion_rate: '0.04', likes: 12,
          order_units: 5, order_count: 3,
        }] };
      }
      return { rows: [] };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const map = await repo.latestPerformance([1], [2]);
  const perf = map.get('1:2');
  assert.ok(perf, '按 shop:item 能取到');
  assert.equal(perf.itemsSold, 35);
  assert.equal(perf.orders, 12);
  assert.equal(perf.amsClicks, 43);
  assert.equal(perf.roi, 12.5);
  assert.equal(perf.pageViews, 900);
  assert.equal(perf.impressions, 5000);
  assert.equal(perf.conversionRate, 0.04);
  assert.equal(perf.date, '2026-12-16');
  assert.equal(perf.orderUnits, 5, '订单口径（全渠道近7天）销量');
  assert.equal(perf.orderCount, 3, '订单口径订单数');
  assert.match(perf.orderWindowStart, /^\d{4}-\d{2}-\d{2}$/, '订单窗口起始日');
  assert.match(perf.orderWindowEnd, /^\d{4}-\d{2}-\d{2}$/, '订单窗口结束日');
  assert.ok(calls[0].sql.includes('FULL JOIN'), '两来源用 FULL JOIN 合并');
  assert.ok(calls[0].sql.includes('shopee_order_items'), '并入官方订单口径（全渠道近7天）');
  assert.ok(calls[0].sql.includes('order_units'), 'SQL 输出订单成交量');
  assert.ok(/order_status NOT IN/.test(calls[0].sql), '订单口径排除已取消/未付款');
});

test('仓储：无任何经营数据的商品仍返回缺省快照 —— 订单口径为真实 0，其余 null', async () => {
  const pool = {
    async query(sql) {
      if (sql.includes('AS total')) return { rows: [{ total: 1 }] };
      if (sql.includes('shopee_product_performance_daily')) return { rows: [] };
      if (sql.includes('shopee_product_reviews')) return { rows: [] };
      return {
        rows: [{
          shop_id: 1763801092, item_id: 55416564974, item_name: 'K617', item_sku: 'K617Series',
          item_status: 'NORMAL', category_id: 100017, category_name: null, image_urls: [],
          update_time: null, synced_at: new Date('2026-12-17T00:00:00Z'),
          sku_count: 1, stock_total: 10, out_of_stock_sku_count: 0,
          price_min: '789', price_max: '789', models: [],
        }],
      };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const result = await repo.listItems({ shopIds: [1763801092], limit: 20, offset: 0 });
  const perf = result.rows[0].performance;
  assert.ok(perf, '缺数据也返回经营指标快照（列表不再整格空白）');
  assert.equal(perf.orderUnits, 0, '近7天无订单就是真实 0');
  assert.equal(perf.orderCount, 0);
  assert.equal(perf.itemsSold, null, 'AMS 口径缺失仍是 null，不冒充 0');
  assert.equal(perf.pageViews, null, '浏览缺失仍是 null');
});

test('仓储：缺数据时 performance 为 null，不编造 0', async () => {
  const pool = {
    async query(sql) {
      if (sql.includes('shopee_product_performance_daily')) return { rows: [] };
      return { rows: [] };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const map = await repo.latestPerformance([9], [9]);
  assert.equal(map.size, 0);
});

test('详情边角字段：description_type / 规格履约 / ssp_id / cssp_id 都被解析', async () => {
  assert.match(repoSource, /descriptionType: textOrNull\(base\.description_type\)/, '解析描述类型');
  assert.match(repoSource, /isFulfillmentByShopee: booleanOrNull\(modelRaw\.is_fulfillment_by_shopee\)/, '规格级履约');
  assert.match(repoSource, /sspId: extractPlanId\(modelRaw\.ssp_id\)/, '规格 SSP ID');
  assert.match(repoSource, /csspId: extractPlanId\(modelRaw\.cssp_id\)/, '规格 CSSP ID');
  assert.match(repoSource, /function extractPlanId/, '履约 ID 有 0→null 处理');
});

test('前端：列表经营指标列 + 详情经营表现区块 + 边角字段', () => {
  assert.match(ui, /\{ label: '经营指标' \}/, '列表新增经营指标列');
  assert.match(ui, /function performanceCell/, '列表单元格渲染');
  assert.match(ui, /row\.performance/, '读取 performance');
  assert.match(ui, /经营表现/, '详情经营表现区块');
  assert.match(ui, /联盟营销/, '标注 AMS 口径');
  assert.match(ui, /卖家中心导出/, '标注卖家中心口径');
  assert.match(ui, /描述类型/, '详情展示描述类型');
  assert.match(ui, /Shopee履约/, '规格表展示 Shopee 履约');
  assert.match(ui, /履约计划/, '规格表展示履约计划');
  assert.match(ui, /item\.performance/, '详情读取经营指标');
  assert.match(ui, /orderUnits/, '列表/详情优先展示订单口径销量');
  assert.match(ui, /近7天销量/, '详情展示近7天全渠道销量');
});

test('样式：经营指标列与详情说明有样式', () => {
  assert.match(styles, /\.perf-cell\{/, '列表指标单元格样式');
  assert.match(styles, /\.product-detail-perf-note\{/, '详情口径说明样式');
  assert.ok(/min-width:2120px/.test(styles), '表格总宽含经营指标/流量/广告/评价列（14 列）');
});

test('商品扩展信息（官方 get_item_extra_info）：累计销量/浏览/点赞/评分/评价数', async () => {
  const schema = read('schema-product-extra.sql');
  assert.match(schema, /CREATE TABLE IF NOT EXISTS shopee_product_extra/);
  assert.match(schema, /rating_star\s+NUMERIC/);
  assert.match(schema, /comment_count\s+BIGINT/);
  assert.match(schema, /PRIMARY KEY \(shop_id, item_id\)/);
  assert.ok(read('scripts/apply-schema.cjs').includes('schema-product-extra.sql'), 'apply-schema 注册扩展信息表');
  const { ENDPOINTS } = require('../src/catalog');
  assert.equal(ENDPOINTS.productExtraInfo.path, '/api/v2/product/get_item_extra_info');
  const sync = read('scripts/sync-product-extra.cjs');
  assert.match(sync, /productExtraInfo\.path/, '调用官方扩展信息接口');
  assert.match(sync, /item_id_list/, '批量传 item_id_list');
  assert.match(sync, /ON CONFLICT \(shop_id, item_id\) DO UPDATE/, '幂等 upsert');

  const pool = {
    async query(sql) {
      if (sql.includes('AS total')) return { rows: [{ total: 1 }] };
      if (sql.includes('shopee_product_extra')) {
        return { rows: [{
          shop_id: 1, item_id: 2, sale: 149, views: 804, likes: 227,
          rating_star: '4.93', comment_count: 15, synced_at: new Date('2026-12-18T00:00:00Z'),
        }] };
      }
      if (sql.includes('shopee_product_performance_daily')) return { rows: [] };
      if (sql.includes('shopee_product_reviews')) return { rows: [] };
      return { rows: [{
        shop_id: 1, item_id: 2, item_name: 'M711', item_sku: 'M711W', item_status: 'NORMAL',
        category_id: 1, category_name: null, image_urls: [], update_time: null,
        synced_at: new Date('2026-12-18T00:00:00Z'), sku_count: 1, stock_total: 10,
        out_of_stock_sku_count: 0, price_min: '559', price_max: '559', models: [],
      }] };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const result = await repo.listItems({ shopIds: [1], limit: 20, offset: 0 });
  const row = result.rows[0];
  assert.equal(row.performance.officialSale, 149, '累计销量');
  assert.equal(row.performance.officialViews, 804, '官方浏览量');
  assert.equal(row.performance.officialLikes, 227, '点赞数');
  assert.ok(row.ratings, '官方评分已附加');
  assert.equal(row.ratings.ratingStar, 4.93, '平均评分');
  assert.equal(row.ratings.ratingCount, 15, '评价数');
  assert.equal(row.ratings.source, 'shopee_official', '来源标记为官方');
  assert.match(ui, /officialViews/, '列表浏览量回落到官方 views');
  assert.match(ui, /officialSale/, '详情展示累计销量');
  assert.match(ui, /shopee_official/, '评价来源显示为官方');
});

test('详情：广告表现 / 折扣活动 / 优惠券 / 联盟成交（官方接口已入库数据）', async () => {
  assert.match(repoSource, /async latestAds/, '仓储有商品级广告汇总');
  assert.match(repoSource, /shopee_ad_item_daily/, '广告来自官方 Ads 商品日表');
  assert.match(repoSource, /async itemDiscounts/, '仓储有折扣查询');
  assert.match(repoSource, /shopee_discount_items/, '折扣来自官方 Discount 接口入库表');
  assert.match(repoSource, /async itemVouchers/, '仓储有优惠券查询');
  assert.match(repoSource, /shopee_voucher_items/, '优惠券来自官方 Voucher 接口入库表');
  assert.match(repoSource, /async itemAffiliateSummary/, '仓储有联盟成交汇总');
  assert.match(repoSource, /shopee_affiliate_conversion/, '联盟成交来自官方 Conversion 接口入库表');

  const pool = {
    async query(sql) {
      if (sql.includes('shopee_ad_item_daily')) {
        return { rows: [{ shop_id: 1, item_id: 2, ad_impressions: 1000, ad_clicks: 50,
          ad_expense: '250', ad_broad_gmv: '1000', ad_broad_orders: 4, ad_direct_orders: 3,
          ad_direct_gmv: '800', ad_latest_date: new Date('2026-12-18') }] };
      }
      return { rows: [] };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const map = await repo.latestAds([1], [2]);
  const ads = map.get('1:2');
  assert.ok(ads, '按 shop:item 能取到广告汇总');
  assert.equal(ads.impressions, 1000);
  assert.equal(ads.clicks, 50);
  assert.equal(ads.expense, 250);
  assert.equal(ads.broadGmv, 1000);
  assert.equal(ads.broadOrders, 4);
  assert.equal(ads.ctr, 0.05, 'CTR = 点击 / 曝光');
  assert.equal(ads.roas, 4, 'ROAS = 广告 GMV / 花费');
  assert.equal(ads.latestDate, '2026-12-18');

  assert.match(ui, /广告表现/, '详情展示广告表现区块');
  assert.match(ui, /广告曝光/, '广告曝光');
  assert.match(ui, /折扣活动/, '详情展示折扣活动');
  assert.match(ui, /可用优惠券/, '详情展示可用优惠券');
  assert.match(ui, /联盟成交订单（近30天）/, '经营表现补联盟成交汇总');
  assert.match(ui, /item\.ads/, '详情读取广告数据');
  assert.match(ui, /item\.discounts/, '详情读取折扣数据');
  assert.match(ui, /item\.vouchers/, '详情读取优惠券数据');
  assert.match(ui, /item\.affiliate/, '详情读取联盟成交数据');
});

test('商品评论详情（官方 get_comment）：表 / 同步脚本 / 仓储 / 详情展示', () => {
  assert.match(schemaComments, /CREATE TABLE IF NOT EXISTS shopee_product_comments/, '评论表存在');
  assert.match(schemaComments, /PRIMARY KEY \(shop_id, item_id, comment_id\)/, '按评论去重');
  assert.match(schemaComments, /media\s+JSONB/, '存图片/视频');
  assert.match(syncComments, /get_comment|productComments/, '调用官方 get_comment');
  assert.match(syncComments, /ON CONFLICT \(shop_id, item_id, comment_id\) DO UPDATE/, '幂等 upsert');
  assert.match(syncComments, /next_cursor/, '游标翻页');
  assert.match(syncComments, /comment_count > 0/, '只同步有评论的商品');
  assert.match(repoSource, /async itemComments/, '仓储有评论查询方法');
  assert.match(repoSource, /shopee_product_comments/, '仓储读取评论表');
  assert.match(repoSource, /comments,/, '详情返回 comments');
  assert.match(ui, /item\.comments/, '详情读取评论');
  assert.match(ui, /comment-list/, '详情渲染评论列表');
  assert.match(ui, /comment-media/, '评论图片/视频');
  assert.match(styles, /\.comment-item/, '评论样式');
  assert.match(ui, /get_comment/, '评价区块标注官方评论来源');
});

test('商品评论分页：仓储分页查询 / 接口路由 / 前端翻页控件', () => {
  assert.match(repoSource, /async itemCommentsPage/, '仓储有评论分页方法');
  assert.match(repoSource, /LIMIT \$3 OFFSET \$4/, '按页 OFFSET 查询');
  assert.match(repoSource, /commentsTotal/, '详情返回评论总数');
  const routerSource = read('src/http-router.js');
  assert.match(routerSource, /'\/product-management\/item-comments'/, '评论分页接口存在');
  assert.match(routerSource, /itemCommentsPage\(shopId, itemId/, '路由调用分页方法');
  assert.match(ui, /data-comment-page/, '前端翻页按钮');
  assert.match(ui, /function loadCommentPage/, '前端翻页加载函数');
  assert.match(ui, /comment-pager/, '翻页条容器');
  assert.match(styles, /\.comment-page-btn/, '翻页按钮样式');
});

test('商品评价（第三方聚合服务）：表 / 解析器 / 同步脚本 / 前后端展示', () => {
  // 表结构：商品级评分，官方 Seller API 不提供，来自第三方聚合服务。
  assert.match(schemaReviews, /CREATE TABLE IF NOT EXISTS shopee_product_reviews/, '评价表存在');
  assert.match(schemaReviews, /rating_star\s+NUMERIC/, '平均评分字段');
  assert.match(schemaReviews, /rating_count\s+BIGINT/, '评价总数字段');
  assert.match(schemaReviews, /PRIMARY KEY \(shop_id, item_id\)/, '按商品主键去重');
  // 解析器：容错提取评分，业务失败码返回 null。
  assert.equal(typeof normalizeRating, 'function', '解析器可调用');
  const justoneLike = { code: 0, data: { item: { item_rating: { rating_star: 4.8, rating_count: [2, 3, 5, 40, 120] } } } };
  const parsed = normalizeRating(justoneLike);
  assert.ok(parsed && parsed.ratingStar === 4.8, '解析平均评分');
  assert.ok(parsed && parsed.ratingCount === 170, '数组分布求和为评价总数');
  assert.equal(normalizeRating({ code: 601 }), null, '余额不足等失败码不解析');
  assert.equal(normalizeRating(null), null, '空响应返回 null');
  // 同步脚本：token 可配置、不写死、站点可配置、幂等。
  assert.match(syncReviews, /SHOPEE_ITEM_REVIEW_API_TOKEN/, 'token 走环境变量');
  assert.match(syncReviews, /SHOPEE_ITEM_REVIEW_SITES/, '站点可配置');
  assert.match(syncReviews, /ON CONFLICT \(shop_id, item_id\) DO UPDATE/, '幂等 upsert');
  assert.match(syncReviews, /未配置.*不编造|不拉商品评价/, '无 token 时优雅跳过、不编造');
  // 仓储：批量取评价，缺数据不进 Map。
  assert.match(repoSource, /async latestRatings/, '仓储有批量取评价方法');
  assert.match(repoSource, /ratings:/, '列表/详情附加 ratings');
  // 前端：列表评价列 + 详情评分区块 + 样式。
  assert.match(ui, /\{ label: '评价' \}/, '列表新增评价列');
  assert.match(ui, /function ratingCell/, '评价单元格渲染');
  assert.match(ui, /item\.ratings/, '详情读取评价数据');
  assert.match(ui, /rating-breakdown/, '详情星级分布区块');
  assert.match(styles, /rating-bar-fill/, '星级分布条样式');
});

test('商品详情补全：接口可得的已入库字段全部上页面（联盟买家/加购率/广告件数/折扣库存/券类型/评论明细/日趋势）', () => {
  // 仓储：卖家中心流量细分列、广告成交件数、折扣预留库存、券平台标记、明细与趋势方法
  assert.match(repoSource, /t\.orders AS traffic_orders/, '流量表 orders 入库查询');
  assert.match(repoSource, /t\.units_sold AS traffic_units/, '流量表 units 入库查询');
  assert.match(repoSource, /t\.unique_product_impressions/, '独立曝光');
  assert.match(repoSource, /t\.search_clicks/, '搜索点击');
  assert.match(repoSource, /t\.bounce_rate/, '跳失率');
  assert.match(repoSource, /t\.add_to_cart_visitors/, '加购访客');
  assert.match(repoSource, /trafficSales: num\(row\.traffic_sales\)/, '返回卖家中心销售额');
  assert.match(repoSource, /addToCartRate: num\(row\.add_to_cart_rate\)/, '返回加购率');
  assert.match(repoSource, /SUM\(broad_units\)/, '广告成交件数聚合');
  assert.match(repoSource, /SUM\(direct_units\)/, '广告直接成交件数聚合');
  assert.match(repoSource, /broadUnits: num\(row\.ad_broad_units\)/, '返回广告成交件数');
  assert.match(repoSource, /di\.promotion_stock/, '折扣预留库存查询');
  assert.match(repoSource, /promotionStock: num\(row\.promotion_stock\)/, '返回折扣预留库存');
  assert.match(repoSource, /v\.is_admin/, '优惠券平台标记查询');
  assert.match(repoSource, /async itemAffiliateOrders/, '联盟成交明细方法');
  assert.match(repoSource, /async itemPerformanceDaily/, '商品绩效日趋势方法');
  assert.match(repoSource, /async itemAdsDaily/, '广告日趋势方法');
  assert.match(repoSource, /performanceDaily,/, '详情返回绩效日趋势');
  assert.match(repoSource, /adsDaily,/, '详情返回广告日趋势');
  assert.match(repoSource, /affiliateOrders,/, '详情返回联盟成交明细');
  // 前端：新增字段与区块
  assert.match(ui, /'加购率'/, '经营表现展示加购率');
  assert.match(ui, /'加购访客数'/, '经营表现展示加购访客');
  assert.match(ui, /'访客数'/, '经营表现展示访客数');
  assert.match(ui, /'卖家中心销量（件）'/, '卖家中心销量');
  assert.match(ui, /'卖家中心销售额'/, '卖家中心销售额');
  assert.match(ui, /'独立曝光量'/, '独立曝光');
  assert.match(ui, /'搜索点击'/, '搜索点击');
  assert.match(ui, /'跳失率'/, '跳失率');
  assert.match(ui, /'广告成交件数'/, '广告成交件数');
  assert.match(ui, /'直接成交件数'/, '直接成交件数');
  assert.match(ui, /'直接 GMV'/, '直接 GMV');
  assert.match(ui, /折扣\sID/, '折扣表格展示折扣 ID');
  assert.match(ui, /预留库存/, '折扣表格展示预留库存');
  assert.match(ui, /VOUCHER_TYPE_LABELS/, '优惠券类型中文映射');
  assert.match(ui, /REWARD_TYPE_LABELS/, '奖励类型中文映射');
  assert.match(ui, /最高抵扣/, '优惠券最高抵扣');
  assert.match(ui, /开始时间/, '优惠券开始时间');
  assert.match(ui, /item\.adsDaily/, '渲染广告日趋势');
  assert.match(ui, /item\.performanceDaily/, '渲染商品绩效日趋势');
  assert.match(ui, /item\.affiliateOrders/, '渲染联盟成交明细');
  assert.match(ui, /商品绩效日趋势/, '绩效日趋势区块标题');
  assert.match(ui, /联盟成交明细/, '联盟成交明细区块标题');
  assert.match(ui, /c\.orderSn/, '评论展示订单号');
  assert.match(ui, /c\.hidden === true/, '评论展示隐藏标记');
  assert.match(ui, /comment-video-link/, '评论视频可点击链接');
});

test('二次排查补齐：评论回复/联盟全字段/广告衍生与系列/全站推广/推荐ROI/联盟计划/规格流量/券与折扣扩展', () => {
  // 仓储查询
  assert.match(repoSource, /raw_json->'comment_reply'/, '评论查询带商家回复');
  assert.match(repoSource, /reply: replyText/, '返回评论回复');
  assert.match(repoSource, /modelIds/, '返回评论关联规格');
  assert.match(repoSource, /ac\.affiliate_name/, '联盟明细取联盟客昵称');
  assert.match(repoSource, /ac\.linked_mcn/, '联盟明细取关联 MCN');
  assert.match(repoSource, /it->>'refund_amount'/, '联盟明细取退款金额');
  assert.match(repoSource, /item_brand_commission_to_affiliate/, '联盟明细取达人佣金');
  assert.match(repoSource, /orderCompletedTime/, '联盟明细返回完成时间');
  assert.match(repoSource, /cpc: clicks \? expense \/ clicks : null/, '广告 CPC');
  assert.match(repoSource, /cr: clicks \?/, '广告转化率');
  assert.match(repoSource, /directRoi: expense \?/, '直接 ROI');
  assert.match(repoSource, /async itemAdsCampaigns/, '广告系列拆分方法');
  assert.match(repoSource, /async itemGmvMax/, '全站推广方法');
  assert.match(repoSource, /SHOP_GMV_MAX/, '全站推广过滤');
  assert.match(repoSource, /async itemRecommendedRoi/, '推荐 ROI 方法');
  assert.match(repoSource, /async itemAffiliateOpenCampaigns/, '联盟公开计划方法');
  assert.match(repoSource, /async itemAdCampaignMembership/, '广告系列成员方法');
  assert.match(repoSource, /async itemTrafficVariations/, '规格级流量方法');
  assert.match(repoSource, /modelName: row\.model_name/, '折扣规格名');
  assert.match(repoSource, /normalStock: num\(row\.model_normal_stock\)/, '折扣正常库存');
  assert.match(repoSource, /displayChannels: Array\.isArray/, '优惠券展示渠道');
  assert.match(repoSource, /displayStartTime: num\(row\.display_start_time\)/, '优惠券展示开始时间');
  assert.match(repoSource, /usecase: num\(row\.usecase\)/, '优惠券用途码');
  assert.match(repoSource, /trafficSalesPlaced/, '卖家中心下单销售额');
  assert.match(repoSource, /sizeId: numberOrNull\(item\.size_id\)/, '物流尺寸模板 ID');
  assert.match(repoSource, /inflatedOriginalPrice/, '膨胀原价');
  assert.match(repoSource, /adsCampaigns,/, '详情返回广告系列');
  assert.match(repoSource, /gmvMax,/, '详情返回全站推广');
  assert.match(repoSource, /recommendedRoi,/, '详情返回推荐 ROI');
  assert.match(repoSource, /affiliateCampaigns,/, '详情返回联盟公开计划');
  assert.match(repoSource, /adCampaignMembership,/, '详情返回广告系列成员');
  assert.match(repoSource, /trafficVariations,/, '详情返回规格流量');
  // 前端
  assert.match(ui, /comment-reply-tag/, '评论渲染商家回复');
  assert.match(ui, /商家回复/, '评论回复标题');
  assert.match(ui, /o\.affiliateName/, '联盟明细展示联盟客昵称');
  assert.match(ui, /o\.refundAmount/, '联盟明细展示退款');
  assert.match(ui, /o\.affiliateCommission/, '联盟明细展示达人佣金');
  assert.match(ui, /CPC（单次点击成本）/, '广告 CPC 标签');
  assert.match(ui, /广告转化率（CR）/, '广告转化率标签');
  assert.match(ui, /直接 ROI/, '直接 ROI 标签');
  assert.match(ui, /按广告系列拆分/, '广告系列拆分表');
  assert.match(ui, /全站推广（GMV Max）/, '全站推广区块');
  assert.match(ui, /推荐 ROI 目标/, '推荐 ROI 标签');
  assert.match(ui, /联盟公开计划/, '联盟公开计划区块');
  assert.match(ui, /所属广告系列/, '所属广告系列表');
  assert.match(ui, /规格级流量/, '规格级流量区块');
  assert.match(ui, /卖家中心销量·下单/, '卖家中心下单口径');
  assert.match(ui, /膨胀折后价/, '折扣膨胀价');
  assert.match(ui, /展示渠道/, '优惠券展示渠道');
  assert.match(ui, /适用商品数/, '优惠券适用商品数');
  assert.match(ui, /尺寸模板 ID/, '物流尺寸模板 ID');
  // 样式与同步脚本
  assert.match(styles, /\.comment-reply\{/, '评论回复样式');
  assert.match(syncComments, /--min-count/, '评论脚本支持按评论数筛选');
  assert.match(syncComments, /args\.pages > 0 \? args\.pages : Math\.max\(1, Math\.ceil\(item\.commentCount \/ args\.pageSize\)\)/, '评论脚本支持自动翻到底');
});

test('三次排查补齐：规格原价划线 / 联盟开放推广表现 / 联盟对账 / 广告系列设置 / 分时 / 全站删除 / 店铺广告 / 列表列与导出', async () => {
  // 仓储：新增查询与方法
  assert.match(repoSource, /inflatedOriginalPrice: numberOrNull\(modelPrice\.inflated_price_of_original_price\)/, '规格划线原价解析');
  assert.match(repoSource, /async itemAffiliateOpenPerformance/, '联盟公开推广商品表现方法');
  assert.match(repoSource, /shopee_affiliate_open_campaign_performance_daily/, '读取开放推广表现表');
  assert.match(repoSource, /async itemAffiliateReconciliation/, '联盟结算对账方法');
  assert.match(repoSource, /shopee_affiliate_validation_report_item/, '读取联盟对账表');
  assert.match(repoSource, /async itemCampaignHourly/, '广告分时方法');
  assert.match(repoSource, /shopee_ad_campaign_hourly/, '读取广告分时表');
  assert.match(repoSource, /async itemGmsDeleted/, '全站推广删除记录方法');
  assert.match(repoSource, /shopee_ad_gms_deleted_items/, '读取全站推广删除表');
  assert.match(repoSource, /shopee_ad_campaign_setting_history/, '读取广告系列设置历史');
  assert.match(repoSource, /campaignBudget: num\(row\.campaign_budget\)/, '返回系列预算');
  assert.match(repoSource, /targetRoas: num\(row\.target_roas\)/, '返回目标 ROAS');
  assert.match(repoSource, /biddingMethod: row\.bidding_method/, '返回出价方式');
  assert.match(repoSource, /durationStart: num\(row\.duration_start\)/, '返回投放周期');
  assert.match(repoSource, /settingItemCount: num\(row\.setting_item_count\)/, '返回系列商品数');
  assert.match(repoSource, /sourceRoas: num\(row\.source_roas\)/, '全站推广来源 ROAS');
  assert.match(repoSource, /shopee_product_ads_shop_daily/, '店铺级商品广告日报');
  assert.match(repoSource, /ac\.campaign_partner/, '联盟订单取合作方');
  assert.match(repoSource, /it->>'l1_category_id'/, '联盟订单取类目');
  assert.match(repoSource, /promotionId: num\(row\.promotion_id\)/, '联盟订单取推广活动 ID');
  assert.match(repoSource, /affiliateOpenPerformance,/, '详情返回开放推广表现');
  assert.match(repoSource, /affiliateReconciliation,/, '详情返回联盟对账');
  assert.match(repoSource, /campaignHourly,/, '详情返回广告分时');
  assert.match(repoSource, /gmsDeleted,/, '详情返回全站删除记录');
  assert.match(repoSource, /ads: adsMap\.get\(key\) \|\| null/, '列表行带广告汇总');
  assert.match(repoSource, /ads: adsByShop\.get\(Number\(row\.shop_id\)\) \|\| null/, '店铺汇总带广告汇总');

  // 仓储行为：新方法映射
  const pool = {
    async query(sql) {
      if (sql.includes('shopee_affiliate_open_campaign_performance_daily')) {
        return { rows: [{ event_date: new Date('2026-12-17'), item_name: 'A', affiliates: 4, item_sold: 4, sales: '271290', est_commission: '15256' }] };
      }
      if (sql.includes('shopee_affiliate_validation_report_item')) {
        return { rows: [{ validation_month: '202607', validation_id: '1001', order_sn: 'X1', line_no: 1, order_status: 'Completed', verified_status: 'Valid', affiliate_name: 'A', l1_category_id: '100644', qty: 1, purchase_value: '100', item_brand_commission: '5', item_brand_commission_to_affiliate: '3', seller_service_fee: '1' }] };
      }
      if (sql.includes('shopee_ad_campaign_hourly')) {
        return { rows: [{ event_date: new Date('2026-12-16'), hour: 23, impressions: 100, clicks: 10, expense: '5', broad_gmv: '20', broad_orders: 2, broad_units: 2, direct_gmv: '10', direct_orders: 1, direct_units: 1, campaign_count: 3 }] };
      }
      if (sql.includes('shopee_ad_gms_deleted_items')) {
        return { rows: [{ campaign_id: 428002923, raw_json: {}, synced_at: new Date('2026-12-19T02:47:14Z') }] };
      }
      return { rows: [] };
    },
  };
  const repo = new ProductManagementRepository({ pool });
  const openPerf = await repo.itemAffiliateOpenPerformance(1, 2);
  assert.equal(openPerf[0].affiliates, 4);
  assert.equal(openPerf[0].sales, 271290);
  assert.equal(openPerf[0].date, '2026-12-17');
  const reconciliation = await repo.itemAffiliateReconciliation(1, 2);
  assert.equal(reconciliation[0].validationMonth, '202607');
  assert.equal(reconciliation[0].l1CategoryId, 100644);
  assert.equal(reconciliation[0].affiliateCommission, 3);
  const hourly = await repo.itemCampaignHourly(1, 2);
  assert.equal(hourly[0].hour, 23);
  assert.equal(hourly[0].ctr, 0.1);
  assert.equal(hourly[0].roas, 4);
  assert.equal(hourly[0].directRoi, 2);
  assert.equal(hourly[0].campaignCount, 3);
  const deleted = await repo.itemGmsDeleted(1, 2);
  assert.equal(deleted[0].campaignId, 428002923);

  // 前端：新列 / 新区块 / 导出
  assert.match(ui, /\{ label: '流量\/访问' \}/, '列表新增流量列');
  assert.match(ui, /\{ label: '广告（近7天）' \}/, '列表新增广告列');
  assert.match(ui, /function trafficCell/, '流量单元格');
  assert.match(ui, /function adsCell/, '广告单元格');
  assert.match(ui, /原价划线/, '规格表原价划线列');
  assert.match(ui, /model\.inflatedOriginalPrice/, '规格原价划线取值');
  assert.match(ui, /联盟公开推广 · 商品表现/, '开放推广表现区块');
  assert.match(ui, /联盟结算对账明细/, '联盟对账区块');
  assert.match(ui, /广告分时表现/, '广告分时区块');
  assert.match(ui, /全站推广删除记录/, '全站删除记录区块');
  assert.match(ui, /item\.affiliateOpenPerformance/, '读取开放推广表现');
  assert.match(ui, /item\.affiliateReconciliation/, '读取联盟对账');
  assert.match(ui, /item\.campaignHourly/, '读取广告分时');
  assert.match(ui, /item\.gmsDeleted/, '读取全站删除记录');
  assert.match(ui, /c\.broadUnits/, '广告系列拆分表展示广告件数');
  assert.match(ui, /c\.directOrders/, '广告系列拆分表展示直接订单');
  assert.match(ui, /c\.directUnits/, '广告系列拆分表展示直接件数');
  assert.match(ui, /m\.campaignBudget/, '所属系列表展示预算');
  assert.match(ui, /m\.targetRoas/, '所属系列表展示目标 ROAS');
  assert.match(ui, /m\.biddingMethod/, '所属系列表展示出价方式');
  assert.match(ui, /m\.durationStart/, '所属系列表展示投放周期');
  assert.match(ui, /官方累计浏览量/, '经营表现补官方浏览量');
  assert.match(ui, /卖家中心点击数/, '经营表现补卖家中心点击数');
  assert.match(ui, /卖家中心点赞数/, '经营表现补卖家中心点赞');
  assert.match(ui, /卖家中心销量·确认/, '经营表现补确认口径');
  assert.match(ui, /gmv\.sourceRoas/, '全站推广展示来源 ROAS');
  assert.match(ui, /全站推广删除记录/, '删除记录');
  assert.match(ui, /商品广告（近7天）/, '店铺表广告列');
  assert.match(ui, /'规格明细'/, 'CSV 导出含规格明细');
  assert.match(ui, /'广告曝光'/, 'CSV 导出含广告列');
  assert.match(ui, /'官方累计浏览量'/, 'CSV 导出含官方累计');
  assert.match(ui, /r\.site/, '评价来源站点展示');
  assert.match(ui, /d\.itemName/, '折扣展示活动商品名');
});

test('列表列宽：14 列逐列定宽且富文本指标单元格在列内换行（不重叠）', () => {
  // 列顺序：国家/店铺/图片/商品/SKU/状态/类目/价格/库存/经营指标/流量访问/广告/评价/更新时间
  const widths = [120, 132, 66, 264, 64, 82, 150, 180, 120, 230, 230, 210, 110, 144];
  for (let i = 0; i < widths.length; i += 1) {
    const n = i + 1;
    const re = new RegExp(`th:nth-child\\(${n}\\)[\\s\\S]{0,140}?width:${widths[i]}px`);
    assert.match(styles, re, `第 ${n} 列宽度应为 ${widths[i]}px`);
  }
  // 表格总宽 ≥ 各列之和（固定布局下防止列被压缩导致文字溢出到相邻列）
  const minWidth = Number((styles.match(/#productsHead\)\{table-layout:fixed;min-width:(\d+)px\}/) || [])[1] || 0);
  const sum = widths.reduce((a, b) => a + b, 0);
  assert.ok(minWidth >= sum, `表总宽 ${minWidth}px 应不小于列宽之和 ${sum}px`);
  // 富文本单元格允许换行，不再 white-space:nowrap 溢出
  const perfRule = (styles.match(/\.perf-cell\{[^}]*\}/) || [''])[0];
  assert.ok(perfRule && !/white-space:nowrap/.test(perfRule), '.perf-cell 不能 nowrap');
  assert.match(perfRule, /white-space:normal/, '.perf-cell 应允许换行');
  assert.match(perfRule, /word-break:break-word/, '.perf-cell 长 token 需断词');
  assert.match(styles, /\.perf-cell>\*\{max-width:100%\}/, '单元格内每行限制在列宽内');
});
