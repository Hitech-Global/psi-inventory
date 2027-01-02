'use strict';

/**
 * TikTok Shop Open API 明细补齐服务。
 * ============================================================================================
 * 目标：把 src/tiktok-catalog.js 定义的 19 个只读端点中「部分显示 / 未显示」的数据
 * 全部同步、落库并在页面可见，同时如实标注受 scope 或区域限制而无法取数的端点。
 *
 * 设计约束
 * --------
 * - 全部只读，不调用任何写操作端点。
 * - 每个数据集先落 `tiktok_openapi_details`（按业务主键幂等覆盖），
 *   再写原始响应到 `tiktok_raw_api_snapshots`，便于回放与排查。
 * - 单数据集失败不影响其他数据集；105005（scope 未授权）与 38011502（区域不支持）
 *   单独归类，页面直接给出可执行的解决方式，而不是笼统的「同步失败」。
 * - 参数按 2026-12-26 线上实测校正：
 *     * POST 列表端点的 page_size 放 JSON body 且必须是 int32（放 query 会被当 string 拒）；
 *     * order/202507/orders 用 `ids`（JSON 数组字符串）作为 query；
 *     * inventory/search 的 product_ids 必须是字符串数组（数字数组会报 array type invalid）；
 *     * analytics/202609/shop/performance 与 /analytics/202509/shop_skus/performance
 *       用 start_date_ge + end_date_lt，而不是 start_date/end_date；
 *     * affiliate_seller/202608/marketplace_creators/search 的 page_size 仅允许 12 或 20。
 */

const { resolveEndpoint, ENDPOINTS } = require('./tiktok-catalog');
const { fingerprintRequest } = require('./raw-snapshot');

/**
 * 19 个目录端点的展示与可用性目录。
 * availability:
 *   'live'   = 当前授权可直接同步并展示明细
 *   'scope'  = 当前应用/令牌缺对应 scope（105005），需补 scope 后重新授权
 *   'region' = 平台仅开放美国站（38011502），当前 ROW 店铺不可调用
 * source:
 *   'details' = 本服务同步进 tiktok_openapi_details
 *   'existing'= 已有独立表与页面，本服务只做覆盖状态汇总
 */
const DATASET_CATALOG = Object.freeze([
  {
    dataset: 'authorizedShops', endpointKey: 'authorizedShops', name: '授权店铺',
    domain: '授权', availability: 'live', source: 'existing', scope: 'Shop Authorized Information',
    note: '平台接入 › TikTok Shop Open API 台账已完整显示',
    columns: [],
  },
  {
    dataset: 'orderSearch', endpointKey: 'orderSearch', name: '订单搜索',
    domain: '订单', availability: 'scope', source: 'existing', scope: 'Order Information',
    note: '历史订单已落库并显示在「订单」页；当前令牌缺 Order Information scope，重授后可继续拉新单',
    columns: [],
  },
  {
    dataset: 'orderDetail', endpointKey: 'orderDetail', name: '订单详情',
    domain: '订单', availability: 'scope', source: 'details', scope: 'Order Information',
    note: '包含完整收件信息与订单状态流转；需补 Order Information scope 后重新授权',
    columns: [
      { key: 'order_id', label: '订单号' },
      { key: 'order_status', label: '状态' },
      { key: 'create_time', label: '下单时间', format: 'ts' },
      { key: 'buyer_user_id', label: '买家 ID' },
      { key: 'currency', label: '币种' },
      { key: 'total_amount', label: '订单总额', format: 'amount' },
      { key: 'sku_count', label: 'SKU 数', path: 'line_items' },
    ],
  },
  {
    dataset: 'orderPriceDetail', endpointKey: 'orderPriceDetail', name: '订单价格明细',
    domain: '订单', availability: 'scope', source: 'details', scope: 'Order Information',
    note: '订单级税费/运费/折扣价格拆分；需补 Order Information scope 后重新授权',
    columns: [
      { key: 'order_id', label: '订单号' },
      { key: 'currency', label: '币种' },
      { key: 'original_total_price', label: '原价合计', format: 'amount' },
      { key: 'total_discount', label: '折扣合计', format: 'amount' },
      { key: 'shipping_fee', label: '运费', format: 'amount' },
      { key: 'tax', label: '税费', format: 'amount' },
      { key: 'payable_amount', label: '应付金额', format: 'amount' },
    ],
  },
  {
    dataset: 'orderTracking', endpointKey: 'orderTracking', name: '物流轨迹',
    domain: '物流', availability: 'live', source: 'details', scope: 'Fulfillment Information',
    note: '按订单同步平台物流轨迹；未发货或平台尚未生成轨迹时返回空数组',
    columns: [
      { key: 'order_id', label: '订单号' },
      { key: 'tracking', label: '轨迹节点数', format: 'arrayLen' },
    ],
  },
  {
    dataset: 'productSearch', endpointKey: 'productSearch', name: '商品搜索',
    domain: '商品', availability: 'live', source: 'existing', scope: 'Product Basic',
    note: '「商品信息」页已完整显示商品名/ID/状态/售价/SKU/库存',
    columns: [],
  },
  {
    dataset: 'productDetail', endpointKey: 'productDetail', name: '商品详情',
    domain: '商品', availability: 'live', source: 'details', scope: 'Product Basic',
    note: '补齐类目链、品牌、商品属性、审核状态、包装尺寸重量、SKU 明细',
    columns: [
      { key: 'id', label: '商品 ID' },
      { key: 'title', label: '商品标题' },
      { key: 'status', label: '状态' },
      { key: 'audit.status', label: '审核状态' },
      { key: 'selling_format', label: '售卖方式' },
      { key: 'brand', label: '品牌' },
      { key: 'skus', label: 'SKU 数', format: 'arrayLen' },
      { key: 'category_chains', label: '类目数', format: 'arrayLen' },
      { key: 'update_time', label: '更新时间', format: 'ts' },
    ],
  },
  {
    dataset: 'inventorySearch', endpointKey: 'inventorySearch', name: '实时库存',
    domain: '商品', availability: 'live', source: 'details', scope: 'Product Basic',
    note: '按商品 ID 查询实时 SKU 库存（区别于商品搜索快照）',
    columns: [
      { key: 'product_id', label: '商品 ID' },
      { key: 'skus', label: 'SKU 库存明细', format: 'inventorySkus' },
      { key: 'sku_count', label: 'SKU 数', derived: 'skuCount' },
    ],
  },
  {
    dataset: 'promotionActivities', endpointKey: 'promotionActivities', name: '促销活动',
    domain: '促销', availability: 'live', source: 'details', scope: 'Promotion Information',
    note: '活动 ID、标题、类型、状态、折扣摘要、商品层级、参与限制与起止时间；商品/SKU 折扣可用「店铺活动」页按需补全',
    columns: [
      { key: 'id', label: '活动 ID' },
      { key: 'title', label: '活动标题' },
      { key: 'activityTypeLabel', label: '活动类型', derived: 'activityTypeLabel' },
      { key: 'statusLabel', label: '状态', derived: 'activityStatusLabel' },
      { key: 'productLevelLabel', label: '商品层级', derived: 'productLevelLabel' },
      { key: 'discountSummary', label: '折扣摘要', derived: 'activityDiscount' },
      { key: 'begin_time', label: '开始时间', format: 'ts' },
      { key: 'end_time', label: '结束时间', format: 'ts' },
      { key: 'durationText', label: '持续', derived: 'durationText' },
      { key: 'participationLimit', label: '参与限制', derived: 'participationLimit' },
      { key: 'create_time', label: '创建时间', format: 'ts' },
      { key: 'update_time', label: '更新时间', format: 'ts' },
    ],
  },
  {
    dataset: 'promotionActivityDetail', endpointKey: 'promotionActivityDetail', name: '活动商品明细',
    domain: '促销', availability: 'live', source: 'details', scope: 'Promotion Information',
    note: '按活动补全商品/SKU 级促销价与折扣，供「产品管理」页展示促销价与活动起止时间',
    columns: [
      { key: 'activity_id', label: '活动 ID' },
      { key: 'product_id', label: '商品 ID', path: 'products' },
      { key: 'activity_price', label: '促销价', path: 'products' },
      { key: 'discount', label: '折扣', path: 'products' },
      { key: 'begin_time', label: '开始时间', format: 'ts' },
      { key: 'end_time', label: '结束时间', format: 'ts' },
    ],
  },
  {
    dataset: 'promotionCoupons', endpointKey: 'promotionCoupons', name: '优惠券',
    domain: '促销', availability: 'live', source: 'details', scope: 'Promotion Information',
    note: '券 ID、标题、类型、状态、折扣/门槛、适用范围、用量限制、领取与兑换规则',
    columns: [
      { key: 'id', label: '券 ID' },
      { key: 'title', label: '券标题' },
      { key: 'displayTypeLabel', label: '券类型', derived: 'couponDisplayType' },
      { key: 'statusLabel', label: '状态', derived: 'couponStatusLabel' },
      { key: 'discountSummary', label: '优惠', derived: 'couponDiscount' },
      { key: 'thresholdSummary', label: '门槛', derived: 'couponThreshold' },
      { key: 'productScopeLabel', label: '适用范围', derived: 'couponProductScope' },
      { key: 'usageSummary', label: '用量限制', derived: 'couponUsage' },
      { key: 'claimRange', label: '领取时间', derived: 'couponClaimRange' },
      { key: 'redemptionSummary', label: '兑换有效期', derived: 'couponRedemption' },
      { key: 'targetSegmentLabel', label: '目标人群', derived: 'couponSegment' },
      { key: 'promo_code', label: '促销码' },
      { key: 'creation_source', label: '创建来源' },
    ],
  },
  {
    dataset: 'returnSearch', endpointKey: 'returnSearch', name: '退货单',
    domain: '退货', availability: 'live', source: 'details', scope: 'Return & Refund Basic',
    note: '补齐退货单号、原订单号、退货原因、退款金额构成、仲裁状态与明细商品',
    columns: [
      { key: 'return_id', label: '退货单号' },
      { key: 'order_id', label: '原订单号' },
      { key: 'return_status', label: '状态' },
      { key: 'return_type', label: '类型' },
      { key: 'return_reason', label: '原因' },
      { key: 'return_reason_text', label: '原因说明' },
      { key: 'refund_amount.refund_total', label: '退款总额', format: 'amount' },
      { key: 'refund_amount.currency', label: '币种' },
      { key: 'return_line_items', label: '商品数', format: 'arrayLen' },
      { key: 'create_time', label: '创建时间', format: 'ts' },
    ],
  },
  {
    dataset: 'statements', endpointKey: 'statements', name: '结算单',
    domain: '结算', availability: 'live', source: 'details', scope: 'Finance Information',
    note: '逐张结算单的净销售额、平台费、物流费、调整项、结算金额与打款状态',
    columns: [
      { key: 'id', label: '结算单号' },
      { key: 'statement_time', label: '结算时间', format: 'ts' },
      { key: 'currency', label: '币种' },
      { key: 'net_sales_amount', label: '净销售额', format: 'amount' },
      { key: 'revenue_amount', label: '收入', format: 'amount' },
      { key: 'fee_amount', label: '平台费', format: 'amount' },
      { key: 'shipping_cost_amount', label: '物流费', format: 'amount' },
      { key: 'adjustment_amount', label: '调整项', format: 'amount' },
      { key: 'settlement_amount', label: '结算金额', format: 'amount' },
      { key: 'payment_status', label: '打款状态' },
    ],
  },
  {
    dataset: 'statementTransactions', endpointKey: 'statementTransactions', name: '订单级结算交易',
    domain: '结算', availability: 'live', source: 'details', scope: 'Finance Information',
    note: '单笔订单的收入、费税、运费与净结算金额，含 SKU 级费用拆分',
    columns: [
      { key: 'order_id', label: '订单号' },
      { key: 'order_create_time', label: '下单时间', format: 'ts' },
      { key: 'currency', label: '币种' },
      { key: 'revenue_amount', label: '收入', format: 'amount' },
      { key: 'fee_and_tax_amount', label: '费税', format: 'amount' },
      { key: 'shipping_cost_amount', label: '运费', format: 'amount' },
      { key: 'settlement_amount', label: '净结算', format: 'amount' },
      { key: 'sku_transactions', label: 'SKU 笔数', format: 'arrayLen' },
    ],
  },
  {
    dataset: 'shopPerformance', endpointKey: 'shopPerformance', name: '店铺表现明细',
    domain: '分析', availability: 'live', source: 'details', scope: 'TikTok Shop Analytics',
    note: '按区间展开销售额、客单价、取消/退货、直播/视频/达人拆分',
    columns: [
      { key: 'start_date', label: '开始日期' },
      { key: 'end_date', label: '结束日期' },
      { key: 'sales.gmv.amount', label: 'GMV', format: 'amount' },
      { key: 'sales.orders', label: '订单数' },
      { key: 'sales.avg_order_value.amount', label: '客单价', format: 'amount' },
      { key: 'currency', label: '币种' },
    ],
  },
  {
    dataset: 'shopSkuPerformance', endpointKey: 'shopSkuPerformance', name: 'SKU 表现',
    domain: '分析', availability: 'live', source: 'details', scope: 'TikTok Shop Analytics',
    note: 'SKU 级 GMV、销量与订单数（此前仅后台用于自然基线计算）',
    columns: [
      { key: 'id', label: 'SKU ID' },
      { key: 'product_id', label: '商品 ID' },
      { key: 'gmv', label: 'GMV', format: 'amount' },
      { key: 'units_sold', label: '销量' },
      { key: 'sku_orders', label: '订单数' },
    ],
  },
  {
    dataset: 'affiliateOrders', endpointKey: 'affiliateOrders', name: '达人订单',
    domain: '达人', availability: 'scope', source: 'details', scope: 'Read Seller Affiliate Collaboration',
    note: '达人带货逐笔订单；需补 Read Seller Affiliate Collaboration scope 后重新授权',
    columns: [
      { key: 'order_id', label: '订单号' },
      { key: 'product_id', label: '商品 ID' },
      { key: 'creator_user_id', label: '达人 ID' },
      { key: 'creator_username', label: '达人昵称' },
      { key: 'gmv', label: 'GMV', format: 'amount' },
      { key: 'commission', label: '佣金', format: 'amount' },
      { key: 'order_status', label: '状态' },
    ],
  },
  {
    dataset: 'affiliateCreatorSearch', endpointKey: 'affiliateCreatorSearch', name: '达人搜索/资料',
    domain: '达人', availability: 'scope', source: 'details', scope: 'Read Seller Affiliate Collaboration',
    note: '达人概览已有同步列表；逐笔合作与样品计划需补达人 scope 后重新授权',
    columns: [],
  },
  {
    dataset: 'affiliateCreator', endpointKey: 'affiliateCreator', name: '达人详情',
    domain: '达人', availability: 'scope', source: 'details', scope: 'Read Seller Affiliate Collaboration',
    note: '按 data_groups 拉取达人粉丝/内容/合作/GMV 明细；需补达人 scope',
    columns: [],
  },
  {
    dataset: 'shopPerformanceOverview', endpointKey: 'shopPerformanceOverview', name: 'SPS 店铺健康概览',
    domain: '店铺健康', availability: 'region', source: 'details', scope: 'TikTok Shop Analytics',
    note: 'TikTok 官方仅对美国站开放 SPS；当前 ROW 店铺会返回 38011502',
    columns: [
      { key: 'sps_score', label: 'SPS 总分' },
      { key: 'sps_tier', label: '层级' },
      { key: 'peer_percentile', label: '同层百分位' },
    ],
  },
  {
    dataset: 'shopPerformanceMetrics', endpointKey: 'shopPerformanceMetrics', name: 'SPS 指标明细',
    domain: '店铺健康', availability: 'region', source: 'details', scope: 'TikTok Shop Analytics',
    note: '含平台优秀线/较差线；仅美国站开放',
    columns: [
      { key: 'metric_name', label: '指标' },
      { key: 'current_value', label: '当前值' },
      { key: 'status', label: '状态' },
    ],
  },
]);

/** 未收录在目录里的平台能力（如实展示，不伪造接口） */
const PLATFORM_ONLY_CAPABILITIES = Object.freeze([
  { name: '物流履约 / 面单 / 包裹 / FBT', scope: 'Fulfillment & Logistics / FBT', note: '目录未收录，需另申请对应 API 权限后接入' },
  { name: '客服会话 / 坐席 / 消息', scope: 'Customer Service', note: '目录未收录，需另申请对应 API 权限后接入' },
  { name: '商品评价与评分', scope: 'Reviews & Ratings', note: '目录未收录，需另申请对应 API 权限后接入' },
  { name: '订单/逆向单事件订阅', scope: 'Webhooks (Event)', note: '目前靠定时或手动同步，未做事件订阅' },
  { name: '直播间逐分钟表现 / 观众画像 / 热销榜', scope: 'Analytics 细粒度', note: '目录未收录细粒度分析端点' },
]);

const ACTIVITY_TYPE_LABELS = {
  FIXED_PRICE: '固定价折扣', DIRECT_DISCOUNT: '百分比折扣', FLASHSALE: '商家秒杀',
  LIVE_FLASHSALE: '直播秒杀', CREATOR_LIVE_FLASHSALE: '达人直播秒杀',
  SHIPPING_DISCOUNT: '运费折扣', BUY_MORE_SAVE_MORE: '多买多优惠',
  BUY_X_GET_Y: '买 X 赠 Y', GIFT_WITH_PURCHASE: '购物赠礼',
};
const ACTIVITY_STATUS_LABELS = {
  DRAFT: '草稿', NOT_START: '未开始', ONGOING: '进行中',
  EXPIRED: '已过期', DEACTIVATED: '已停用', NOT_EFFECTIVE: '平台终止',
};
const PRODUCT_LEVEL_LABELS = { PRODUCT: '商品级 (SPU)', VARIATION: '规格级 (SKU)', SHOP: '全店级' };
const COUPON_DISPLAY_LABELS = {
  REGULAR: '普通券', PROMO_CODE: '促销码', CHAT: '聊天券', LIVE: '直播券',
  REVIEW: '评价券', CREATOR_EXCLUSIVE: '达人专属券',
};
const COUPON_STATUS_LABELS = {
  NOT_START: '未开始', ONGOING: '进行中', ACTIVE: '生效中', EXPIRED: '已过期',
  DEACTIVATED: '已停用', NOT_EFFECTIVE: '平台终止',
};
const PRODUCT_SCOPE_LABELS = { FULL_SHOP: '全店通用', SPECIFIC_PRODUCTS: '指定商品' };
const COUPON_SEGMENT_LABELS = { ALL: '全部买家', NEW: '新客', REPEAT_CUSTOMERS: '复购客户' };
const PARTICIPATION_LABELS = { BUYER_NO_LIMIT: '不限购', BUYER_LIMIT_ONLY_ONE: '每人限 1 单' };
const DURATION_TYPE_LABELS = { NORMAL: '常规', CUSTOM: '自定义' };
const TARGET_USER_LABELS = { ALL_USER: '全部用户', NEW_USER: '新用户', EXISTING_USER: '老用户' };
const INVENTORY_MODE_LABELS = { NON_RESERVED: '不占用库存', RESERVED: '预留库存' };
const DISCOUNT_TYPE_LABELS = { PERCENTAGE_OFF: '折扣', PERCENT_OFF: '折扣', AMOUNT_OFF: '直减', FIXED_PRICE: '固定价' };
// 活动详情里搜索接口未返回的商品/SKU 字段，用 Product API（商品目录 + 商品详情）补齐，
// 单次最多实时回源这么多个商品，避免大活动一次请求打爆官方接口限流。
const MAX_LIVE_PRODUCT_DETAILS = 24;

// 平台时间戳统一按 ROW 时区（UTC+8，与 TikTok 商家后台显示的当地时间一致）输出。
// 之前直接用 toISOString() 输出 UTC，比商家后台早 8 小时，和活动标题里的时间对不上。
const PROMO_DISPLAY_TZ = 'Asia/Singapore';
const promoTimeFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: PROMO_DISPLAY_TZ,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function tsString(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const d = new Date(n > 1e12 ? n : n * 1000);
  if (Number.isNaN(d.getTime())) return '-';
  const parts = {};
  for (const part of promoTimeFormatter.formatToParts(d)) parts[part.type] = part.value;
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}
function tsSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
}
function durationText(begin, end) {
  const b = tsSeconds(begin);
  const e = tsSeconds(end);
  if (!b || !e || e <= b) return '-';
  const hours = Math.round((e - b) / 3600);
  if (hours < 24) return `${hours} 小时`;
  return `${(hours / 24).toFixed(1)} 天`;
}
function labelOf(map, value) {
  return (value && map[value]) || (value ? String(value) : '-');
}
function collectDiscountHints(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectDiscountHints(item, out);
    return out;
  }
  for (const [key, value] of Object.entries(node)) {
    if (value === null || value === undefined || value === '') continue;
    if (/^(percentage|percent|value|amount|discount_value|price|off)$/i.test(key)
      && (typeof value === 'number' || typeof value === 'string')) {
      const currency = node.currency ? ` ${node.currency}` : '';
      const suffix = /percent|percentage/i.test(key) ? '%' : currency;
      out.push(`${key === 'amount' ? '减' : ''}${value}${suffix}`);
    } else if (key === 'type' && typeof value === 'string' && DISCOUNT_TYPE_LABELS[value]) {
      out.push(DISCOUNT_TYPE_LABELS[value]);
    } else if (typeof value === 'object') {
      collectDiscountHints(value, out);
    }
  }
  return out;
}
function activityDiscountSummary(raw) {
  const d = raw && raw.discount;
  if (!d || typeof d !== 'object') return '搜索接口未返回（点「补全详情」获取）';
  const parts = [];
  if (d.bmsm_discount && Array.isArray(d.bmsm_discount.details)) {
    for (const tier of d.bmsm_discount.details) {
      const need = tier.threshold_type === 'MINIMAL_ITEM_QUANTITY' ? `满 ${tier.threshold_value} 件` : '';
      parts.push(`阶梯${tier.tier || ''} ${need} ${tier.value}${tier.type === 'PERCENTAGE_OFF' ? '% OFF' : ''}`.trim());
    }
    return parts.join('；') || '-';
  }
  if (d.gift_discount && Array.isArray(d.gift_discount.gift_infos)) {
    for (const info of d.gift_discount.gift_infos) {
      const gifts = Array.isArray(info.gift_details) ? info.gift_details.length : 0;
      parts.push(`满 ${info.threshold_value || '?'} 赠 ${gifts} 件`);
    }
    return parts.join('；') || '购物赠礼';
  }
  const hints = [...new Set(collectDiscountHints(d))];
  return hints.length ? hints.slice(0, 5).join(' · ') : JSON.stringify(d).slice(0, 100);
}
function couponDiscountSummary(raw) {
  const d = raw && raw.discount;
  if (!d || typeof d !== 'object') return '-';
  if (d.type === 'PERCENT_OFF') {
    const cap = d.max_discount && d.max_discount.amount
      ? `（封顶 ${d.max_discount.amount}${d.max_discount.currency ? ' ' + d.max_discount.currency : ''}）` : '';
    return `${d.percentage || '?'}% OFF${cap}`;
  }
  if (d.type === 'AMOUNT_OFF') {
    const reduction = d.reduction_amount || d.discount_amount || d;
    const amount = reduction.amount ?? reduction.value ?? d.amount ?? d.value ?? '?';
    const currency = reduction.currency || d.currency || '';
    return `减 ${amount}${currency ? ' ' + currency : ''}`;
  }
  return collectDiscountHints(d).join(' · ') || '-';
}
function couponThresholdSummary(raw) {
  const t = raw && raw.threshold;
  if (!t || typeof t !== 'object') return '-';
  if (t.type === 'NONE') return '无门槛';
  const min = t.min_spend || t;
  const amount = min.amount ?? min.value ?? t.threshold_value;
  const currency = min.currency || t.currency || '';
  return `满 ${amount ?? '?'}${currency ? ' ' + currency : ''}`;
}
function usageSummary(limits) {
  if (!limits || typeof limits !== 'object') return '-';
  const parts = [];
  if (limits.total_claim_limit) parts.push(`总领取 ${limits.total_claim_limit}`);
  if (limits.redemption_limit) parts.push(`总核销 ${limits.redemption_limit}`);
  if (limits.single_buyer_claim_limit) parts.push(`每人领 ${limits.single_buyer_claim_limit}`);
  return parts.join(' · ') || '-';
}
function claimRange(duration) {
  if (!duration || !duration.start_time) return '-';
  return `${tsString(duration.start_time).slice(0, 10)} ~ ${duration.end_time ? tsString(duration.end_time).slice(0, 10) : '长期'}`;
}
function redemptionSummary(duration) {
  if (!duration || typeof duration !== 'object') return '-';
  if (duration.type === 'RELATIVE') return `领取后 ${duration.relative_time} 天`;
  if (duration.start_time || duration.end_time) return claimRange(duration);
  return duration.type || '-';
}
function normalizePromotionActivity(raw) {
  const r = raw || {};
  const now = Date.now() / 1000;
  const begin = tsSeconds(r.begin_time);
  const end = tsSeconds(r.end_time);
  let timeHint = '';
  if (r.status === 'ONGOING' && end) {
    const days = Math.max(0, Math.round((end - now) / 86400));
    timeHint = days ? ` · 剩约 ${days} 天` : ' · 即将结束';
  }
  const participation = Array.isArray(r.participation_limit) && r.participation_limit.length
    ? r.participation_limit.map(p => labelOf(PARTICIPATION_LABELS, p && p.type)).join('；') : '-';
  return {
    id: String(r.id || ''),
    title: r.title || '-',
    activityType: r.activity_type || '',
    activityTypeLabel: labelOf(ACTIVITY_TYPE_LABELS, r.activity_type),
    status: r.status || '',
    statusLabel: labelOf(ACTIVITY_STATUS_LABELS, r.status) + timeHint,
    productLevel: r.product_level || '',
    productLevelLabel: labelOf(PRODUCT_LEVEL_LABELS, r.product_level),
    discountSummary: activityDiscountSummary(r),
    beginTime: tsString(r.begin_time),
    endTime: tsString(r.end_time),
    durationType: r.duration_type || '',
    durationTypeLabel: labelOf(DURATION_TYPE_LABELS, r.duration_type),
    durationText: durationText(r.begin_time, r.end_time),
    participationLimit: participation,
    targetUserType: (r.target_user_info && r.target_user_info.user_type) || '',
    targetUserLabel: labelOf(TARGET_USER_LABELS, r.target_user_info && r.target_user_info.user_type),
    inventoryMode: r.inventory_mode || '',
    inventoryModeLabel: labelOf(INVENTORY_MODE_LABELS, r.inventory_mode),
    activityCommands: Array.isArray(r.activity_commands) ? r.activity_commands.join('、') : '',
    createTime: tsString(r.create_time),
    updateTime: tsString(r.update_time),
    raw: r,
  };
}
/** 把 Product API 的商品 JSON（tiktok_products.raw_json 或 Get Product Detail 响应）解析成目录补全条目。 */
function catalogEntryFromRaw(raw, fallback = {}) {
  const r = raw || {};
  const entry = {
    title: r.title || fallback.product_name || '',
    price: fallback.price === undefined || fallback.price === null || fallback.price === '' ? '' : String(fallback.price),
    currency: fallback.currency || '',
    skus: {},
    stock: null,
  };
  let totalStock = 0;
  let hasStock = false;
  for (const sku of (Array.isArray(r.skus) ? r.skus : [])) {
    const skuId = String((sku && sku.id) || '').trim();
    if (!skuId) continue;
    const price = (sku && sku.price) || {};
    const amount = price.sale_price ?? price.tax_exclusive_price ?? price.original_price ?? '';
    const inventory = Array.isArray(sku.inventory) ? sku.inventory : [];
    const qty = inventory.reduce((sum, inv) => sum + (Number(inv && inv.quantity) || 0), 0);
    if (inventory.length) { totalStock += qty; hasStock = true; }
    const spec = (Array.isArray(sku.sales_attributes) ? sku.sales_attributes : [])
      .map(attr => [attr && attr.name, attr && attr.value_name].filter(Boolean).join(': '))
      .filter(Boolean)
      .join(' / ');
    entry.skus[skuId] = {
      sellerSku: (sku && sku.seller_sku) || '',
      price: amount === '' || amount === null || amount === undefined
        ? null
        : { amount: String(amount), currency: price.currency || fallback.currency || '' },
      stock: inventory.length ? qty : null,
      spec,
    };
  }
  entry.stock = hasStock ? totalStock : null;
  return entry;
}

/** 商品目录（列表）与商品详情合并：详情里的规格名、卖家 SKU、价格逐项覆盖空值，不丢已有字段。 */
function mergeCatalogEntry(base, patch) {
  if (!base) return patch;
  if (!patch) return base;
  const merged = {
    title: base.title || patch.title || '',
    price: base.price || patch.price || '',
    currency: base.currency || patch.currency || '',
    stock: base.stock === null || base.stock === undefined ? patch.stock : base.stock,
    skus: {},
  };
  const skuIds = new Set([...Object.keys(base.skus || {}), ...Object.keys(patch.skus || {})]);
  for (const skuId of skuIds) {
    const a = (base.skus && base.skus[skuId]) || {};
    const b = (patch.skus && patch.skus[skuId]) || {};
    merged.skus[skuId] = {
      sellerSku: a.sellerSku || b.sellerSku || '',
      price: a.price || b.price || null,
      stock: a.stock === null || a.stock === undefined ? (b.stock ?? null) : a.stock,
      spec: a.spec || b.spec || '',
    };
  }
  return merged;
}

function normalizePromotionCoupon(raw) {
  const r = raw || {};
  return {
    id: String(r.id || ''),
    title: r.title || '-',
    displayType: r.display_type || '',
    displayTypeLabel: labelOf(COUPON_DISPLAY_LABELS, r.display_type),
    status: r.status || '',
    statusLabel: labelOf(COUPON_STATUS_LABELS, r.status),
    discountSummary: couponDiscountSummary(r),
    thresholdSummary: couponThresholdSummary(r),
    productScope: r.product_scope || '',
    productScopeLabel: labelOf(PRODUCT_SCOPE_LABELS, r.product_scope),
    usageSummary: usageSummary(r.usage_limits),
    claimRange: claimRange(r.claim_duration),
    redemptionSummary: redemptionSummary(r.redemption_duration),
    targetSegment: r.target_buyer_segment || '',
    targetSegmentLabel: labelOf(COUPON_SEGMENT_LABELS, r.target_buyer_segment),
    promoCode: r.promo_code || '',
    creationSource: r.creation_source || '',
    createTime: tsString(r.create_time),
    updateTime: tsString(r.update_time),
    raw: r,
  };
}
const PROMOTION_DERIVED = {
  activityTypeLabel: normalizePromotionActivity,
  statusLabel: raw => normalizePromotionActivity(raw).statusLabel,
  productLevelLabel: raw => normalizePromotionActivity(raw).productLevelLabel,
  discountSummary: raw => normalizePromotionActivity(raw).discountSummary,
  durationText: raw => normalizePromotionActivity(raw).durationText,
  participationLimit: raw => normalizePromotionActivity(raw).participationLimit,
  couponDisplayType: normalizePromotionCoupon,
  couponStatusLabel: raw => normalizePromotionCoupon(raw).statusLabel,
  couponDiscount: raw => normalizePromotionCoupon(raw).discountSummary,
  couponThreshold: raw => normalizePromotionCoupon(raw).thresholdSummary,
  couponProductScope: raw => normalizePromotionCoupon(raw).productScopeLabel,
  couponUsage: raw => normalizePromotionCoupon(raw).usageSummary,
  couponClaimRange: raw => normalizePromotionCoupon(raw).claimRange,
  couponRedemption: raw => normalizePromotionCoupon(raw).redemptionSummary,
  couponSegment: raw => normalizePromotionCoupon(raw).targetSegmentLabel,
};
function cellValue(raw, column) {
  if (column && column.derived && PROMOTION_DERIVED[column.derived]) {
    const normalized = PROMOTION_DERIVED[column.derived](raw);
    return column.derived === 'activityTypeLabel' || column.derived === 'couponDisplayType'
      ? normalized[column.key]
      : normalized;
  }
  return deepGet(raw, column && column.key);
}

function deepGet(obj, path) {
  if (!path) return obj;
  return String(path).split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), obj);
}

/** 按 availability 汇总统计 */
function catalogSummary() {
  const total = DATASET_CATALOG.length;
  const live = DATASET_CATALOG.filter(item => item.availability === 'live').length;
  const scope = DATASET_CATALOG.filter(item => item.availability === 'scope').length;
  const region = DATASET_CATALOG.filter(item => item.availability === 'region').length;
  return { total, live, scope, region, existing: DATASET_CATALOG.filter(item => item.source === 'existing').length };
}

function isoDate(value, name) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`${name} must be YYYY-MM-DD`);
  return text;
}

function nextDay(date) {
  const t = new Date(`${date}T00:00:00Z`).getTime() + 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

function windowsOf(startDate, endDate, spanDays = 30) {
  const windows = [];
  let cursor = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (cursor <= end) {
    const stop = new Date(cursor.getTime() + (spanDays - 1) * 86400000);
    const clamped = stop > end ? end : stop;
    windows.push({
      startDate: cursor.toISOString().slice(0, 10),
      endDate: clamped.toISOString().slice(0, 10),
      endDateLt: nextDay(clamped.toISOString().slice(0, 10)),
    });
    cursor = new Date(clamped.getTime() + 86400000);
  }
  return windows;
}

function classifyError(error) {
  const code = String((error && error.code) || '').trim();
  const message = String((error && error.message) || error || '');
  if (code === '105005' || /has not been granted any access scope/i.test(message)) {
    return {
      code: 'SCOPE_REQUIRED',
      message: '当前应用缺少该端点所需 scope（平台码 105005），需在 TikTok Shop Partner Center 补 scope 并重新授权',
    };
  }
  if (code === '38011502' || /shop performance is not supported in this region/i.test(message)) {
    return {
      code: 'REGION_NOT_SUPPORTED',
      message: '平台仅对美国站开放该接口（平台码 38011502），当前 ROW 店铺不可调用',
    };
  }
  if (/fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|socket hang up/i.test(message)) {
    return { code: 'NETWORK_UNREACHABLE', message: `网络不可达：服务器访问 TikTok 接口失败（${code || 'FETCH_FAILED'}），请检查出口/VPN` };
  }
  return { code: code || 'API_ERROR', message: message.slice(0, 240) };
}

class TikTokOpenApiDetailsService {
  constructor({ pool, client, tokenManager, env = process.env, appKey = '', regionGroup = '' }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    this.pool = pool;
    this.env = env;
    this.client = client;
    this.tokenManager = tokenManager;
    this.appKey = appKey || String(env.TIKTOK_APP_KEY || '').trim();
    this.regionGroup = regionGroup || String(env.TIKTOK_REGION_GROUP || 'ROW').trim().toUpperCase();
    // 商品折扣页会自动补全当前页活动明细：加一层短 TTL 内存缓存，避免翻页 / 切 Tab 重复回源官方。
    this.activityDetailCache = new Map();
    this.activityDetailCacheTtlMs = 5 * 60 * 1000;
  }

  getCachedActivityDetail(shopId, activityId) {
    const key = `${this.regionGroup}:${shopId}:${activityId}`;
    const hit = this.activityDetailCache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > this.activityDetailCacheTtlMs) {
      this.activityDetailCache.delete(key);
      return null;
    }
    return hit.payload;
  }

  setCachedActivityDetail(shopId, activityId, payload) {
    const key = `${this.regionGroup}:${shopId}:${activityId}`;
    this.activityDetailCache.delete(key);
    this.activityDetailCache.set(key, { at: Date.now(), payload });
    while (this.activityDetailCache.size > 300) {
      const oldest = this.activityDetailCache.keys().next().value;
      if (oldest === undefined) break;
      this.activityDetailCache.delete(oldest);
    }
  }

  async ensureTables() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS tiktok_openapi_details (
        region_group TEXT NOT NULL,
        shop_id TEXT NOT NULL,
        dataset TEXT NOT NULL,
        record_key TEXT NOT NULL,
        event_date DATE,
        raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (region_group, shop_id, dataset, record_key)
      )`);
    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_tiktok_openapi_details_shop_dataset
        ON tiktok_openapi_details (region_group, shop_id, dataset, event_date DESC, synced_at DESC)`);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS tiktok_openapi_sync_state (
        region_group TEXT NOT NULL,
        shop_id TEXT NOT NULL,
        dataset TEXT NOT NULL,
        last_count INTEGER NOT NULL DEFAULT 0,
        last_code TEXT,
        last_error TEXT,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (region_group, shop_id, dataset)
      )`);
  }

  catalog() {
    return {
      datasets: DATASET_CATALOG,
      summary: catalogSummary(),
      platformOnly: PLATFORM_ONLY_CAPABILITIES,
    };
  }

  async loadMeta({ shopId }) {
    await this.ensureTables();
    const id = String(shopId || '').trim();
    const counts = await this.pool.query(
      `SELECT dataset, count(*)::int AS count, max(synced_at) AS last_synced_at
       FROM tiktok_openapi_details
       WHERE region_group=$1 AND shop_id=$2
       GROUP BY dataset`,
      [this.regionGroup, id],
    );
    const states = await this.pool.query(
      `SELECT dataset, last_count, last_code, last_error, synced_at
       FROM tiktok_openapi_sync_state
       WHERE region_group=$1 AND shop_id=$2`,
      [this.regionGroup, id],
    );
    const countMap = new Map(counts.rows.map(row => [row.dataset, row]));
    const stateMap = new Map(states.rows.map(row => [row.dataset, row]));
    return DATASET_CATALOG.map(item => {
      const c = countMap.get(item.dataset);
      const s = stateMap.get(item.dataset);
      return {
        ...item,
        count: c ? c.count : 0,
        lastSyncedAt: (s && s.synced_at) || (c && c.last_synced_at) || null,
        lastCode: (s && s.last_code) || null,
        lastError: (s && s.last_error) || null,
      };
    });
  }

  async loadRows({ shopId, dataset, limit = 100, offset = 0 }) {
    await this.ensureTables();
    const spec = DATASET_CATALOG.find(item => item.dataset === dataset);
    if (!spec) {
      const error = new Error(`unknown TikTok dataset: ${dataset}`);
      error.code = 'UNKNOWN_DATASET';
      throw error;
    }
    const cap = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const start = Math.max(Number(offset) || 0, 0);
    const result = await this.pool.query(
      `SELECT record_key, event_date, raw_json, synced_at
       FROM tiktok_openapi_details
       WHERE region_group=$1 AND shop_id=$2 AND dataset=$3
       ORDER BY synced_at DESC, record_key
       LIMIT $4 OFFSET $5`,
      [this.regionGroup, String(shopId || '').trim(), dataset, cap, start],
    );
    const totalRes = await this.pool.query(
      `SELECT count(*)::int AS total FROM tiktok_openapi_details
       WHERE region_group=$1 AND shop_id=$2 AND dataset=$3`,
      [this.regionGroup, String(shopId || '').trim(), dataset],
    );
    return {
      dataset,
      name: spec.name,
      columns: spec.columns,
      total: totalRes.rows[0] ? totalRes.rows[0].total : 0,
      rows: result.rows.map(row => ({
        recordKey: row.record_key,
        eventDate: row.event_date,
        syncedAt: row.synced_at,
        raw: row.raw_json,
        parsed: dataset === 'promotionActivities' ? normalizePromotionActivity(row.raw_json)
          : dataset === 'promotionCoupons' ? normalizePromotionCoupon(row.raw_json) : null,
      })),
    };
  }

  /**
   * 「店铺活动」页聚合数据：直接读取已落库的促销活动与优惠券明细，
   * 补全中文标签、折扣摘要、门槛、适用范围和同步状态，无需额外请求平台。
   */
  async loadPromotions({ shopId, limit = 500 }) {
    await this.ensureTables();
    const id = String(shopId || '').trim();
    if (!id) throw new Error('shopId is required');
    const cap = Math.min(Math.max(Number(limit) || 500, 1), 1000);
    const readDataset = async dataset => {
      const res = await this.pool.query(
        `SELECT record_key, raw_json, synced_at
         FROM tiktok_openapi_details
         WHERE region_group=$1 AND shop_id=$2 AND dataset=$3
         ORDER BY synced_at DESC, record_key
         LIMIT $4`,
        [this.regionGroup, id, dataset, cap],
      );
      return res.rows;
    };
    const [activityRows, couponRows, stateRows] = await Promise.all([
      readDataset('promotionActivities'),
      readDataset('promotionCoupons'),
      this.pool.query(
        `SELECT dataset, last_count, last_code, last_error, synced_at
         FROM tiktok_openapi_sync_state
         WHERE region_group=$1 AND shop_id=$2 AND dataset IN ('promotionActivities','promotionCoupons')`,
        [this.regionGroup, id],
      ),
    ]);
    const activities = activityRows
      .map(row => normalizePromotionActivity(row.raw_json))
      .sort((a, b) => {
        const rank = x => ({ ONGOING: 0, NOT_START: 1, EXPIRED: 2, DEACTIVATED: 3 }[x.status] ?? 4);
        return rank(a) - rank(b) || String(b.beginTime).localeCompare(String(a.beginTime));
      });
    const coupons = couponRows
      .map(row => normalizePromotionCoupon(row.raw_json))
      .sort((a, b) => {
        const rank = x => ({ ONGOING: 0, ACTIVE: 0, NOT_START: 1, EXPIRED: 2, DEACTIVATED: 3 }[x.status] ?? 4);
        return rank(a) - rank(b) || String(b.createTime).localeCompare(String(a.createTime));
      });
    const stateByDataset = new Map(stateRows.rows.map(row => [row.dataset, row]));
    const meta = ['promotionActivities', 'promotionCoupons'].map(dataset => {
      const s = stateByDataset.get(dataset);
      return {
        dataset,
        count: (dataset === 'promotionActivities' ? activities : coupons).length,
        lastCount: s ? s.last_count : null,
        lastCode: s ? s.last_code : null,
        lastError: s ? s.last_error : null,
        syncedAt: s ? s.synced_at : null,
      };
    });
    const syncedAt = meta.map(m => m.syncedAt).filter(Boolean).sort().pop() || null;
    return {
      shopId: id,
      activities,
      coupons,
      summary: {
        activityCount: activities.length,
        couponCount: coupons.length,
        ongoingActivities: activities.filter(a => a.status === 'ONGOING').length,
        upcomingActivities: activities.filter(a => a.status === 'NOT_START').length,
        ongoingCoupons: coupons.filter(c => c.status === 'ONGOING' || c.status === 'ACTIVE').length,
        syncedAt,
      },
      meta,
    };
  }

  /**
   * 按 activity_id 拉取官方活动详情，补全搜索接口未返回的商品/SKU 与折扣明细。
   * 同时返回「商品目录补全」catalog：Promotion API 不返回商品名 / SKU 编码 / 规格名 / 原价 / 常规库存，
   * 这些字段由 Product API（tiktok_products 商品目录、Get Product Detail）按 product_id 关联补齐。
   */
  async fetchActivityDetail({ shopId, activityId, fresh = false }) {
    const id = String(shopId || '').trim();
    const activity = String(activityId || '').trim();
    if (!id || !activity) throw new Error('shopId and activityId are required');
    if (!fresh) {
      const cached = this.getCachedActivityDetail(id, activity);
      if (cached) return { ...cached, cached: true };
    }
    const credentials = await this.tokenManager.getAccessToken({
      appKey: this.appKey,
      regionGroup: this.regionGroup,
      shopId: id,
    });
    const { data, request } = await this.request({
      endpointKey: 'promotionActivityDetail',
      params: { activity_id: activity },
      credentials,
    });
    const catalog = await this.loadProductCatalog({ shopId: id, products: data && data.products, credentials });
    const payload = { shopId: id, activityId: activity, data, catalog, request };
    if (typeof this.setCachedActivityDetail === 'function') this.setCachedActivityDetail(id, activity, payload);
    return payload;
  }

  /**
   * 用 Product API 数据补全活动里的商品/SKU：商品名、卖家 SKU 编码、规格名、原价、常规库存。
   * 先读本地商品目录（tiktok_products）与已缓存的商品详情（tiktok_openapi_details.productDetail），
   * 仍缺的少量商品再实时回源 Get Product Detail 并落库缓存，避免每次点击都重复请求官方。
   */
  async loadProductCatalog({ shopId, products, credentials }) {
    const catalog = { products: {}, stats: { requested: 0, local: 0, live: 0, missing: 0 } };
    const list = Array.isArray(products) ? products : [];
    const ids = [...new Set(list
      .map(p => String((p && (p.id || p.product_id)) || '').trim())
      .filter(Boolean))];
    catalog.stats.requested = ids.length;
    if (!ids.length || !this.pool) return catalog;
    const shop = String(shopId || '').trim();
    const entries = new Map();
    try {
      const [productRes, detailRes] = await Promise.all([
        this.pool.query(
          `SELECT product_id, product_name, price, currency, raw_json
             FROM tiktok_products
            WHERE region_group = $1 AND shop_id = $2 AND product_id = ANY($3::text[])`,
          [this.regionGroup, shop, ids]),
        this.pool.query(
          `SELECT record_key, raw_json
             FROM tiktok_openapi_details
            WHERE region_group = $1 AND shop_id = $2 AND dataset = 'productDetail' AND record_key = ANY($3::text[])`,
          [this.regionGroup, shop, ids]),
      ]);
      for (const row of (productRes && productRes.rows) || []) {
        const pid = String(row.product_id || '').trim();
        if (!pid) continue;
        entries.set(pid, mergeCatalogEntry(entries.get(pid), catalogEntryFromRaw(row.raw_json, row)));
      }
      for (const row of (detailRes && detailRes.rows) || []) {
        const pid = String(row.record_key || '').trim();
        if (!pid) continue;
        entries.set(pid, mergeCatalogEntry(entries.get(pid), catalogEntryFromRaw(row.raw_json)));
      }
    } catch { /* 本地商品目录读取失败不阻塞活动详情 */ }
    catalog.stats.local = entries.size;

    const missing = ids.filter(pid => !entries.has(pid)).slice(0, MAX_LIVE_PRODUCT_DETAILS);
    const fetched = [];
    for (let i = 0; i < missing.length; i += 4) {
      const batch = missing.slice(i, i + 4);
      const settled = await Promise.allSettled(batch.map(async productId => {
        const res = await this.request({
          endpointKey: 'productDetail',
          params: { product_id: productId },
          credentials,
        });
        return { productId, raw: res && res.data };
      }));
      for (const item of settled) {
        if (item.status !== 'fulfilled' || !item.value.raw) continue;
        const { productId, raw } = item.value;
        entries.set(productId, mergeCatalogEntry(entries.get(productId), catalogEntryFromRaw(raw)));
        fetched.push({ recordKey: productId, eventDate: null, raw });
      }
    }
    if (fetched.length && typeof this.upsertRecords === 'function') {
      try {
        await this.upsertRecords({ shopId: shop, dataset: 'productDetail', records: fetched });
      } catch { /* 缓存落库失败不影响本次返回 */ }
    }
    catalog.stats.live = fetched.length;
    catalog.stats.missing = Math.max(0, ids.length - entries.size);
    for (const [pid, entry] of entries) catalog.products[pid] = entry;
    return catalog;
  }

  /**
   * 逐活动补拉官方活动详情（含商品/SKU 促销价与折扣），落库为 promotionActivityDetail。
   * - 数据源：promotionActivities 已落库的活动 ID 列表。
   * - 每个活动 GET promotion/activities/{id}，把完整响应（含 products[] 的 activity_price/discount）
   *   连同活动级 begin_time/end_time 一起落库，供产品管理页反查「商品→促销价→活动起止时间」。
   * - 仅超级管理员可触发外部调用；单个活动失败不阻断整体（保留无明细活动）。
   */
  async syncActivityDetails({ shopId, activityIds = null, limit = 100 }) {
    const id = String(shopId || '').trim();
    if (!id) throw new Error('shopId is required');
    const credentials = await this.tokenManager.getAccessToken({
      appKey: this.appKey, regionGroup: this.regionGroup, shopId: id,
    });

    // 活动 ID 来源：显式传入，或读已落库的 promotionActivities。
    let ids = (Array.isArray(activityIds) ? activityIds : [])
      .map(String).filter(Boolean);
    if (!ids.length) {
      const res = await this.pool.query(
        `SELECT record_key FROM tiktok_openapi_details
          WHERE region_group=$1 AND shop_id=$2 AND dataset='promotionActivities'
          ORDER BY synced_at DESC LIMIT $3`,
        [this.regionGroup, id, Math.min(Math.max(Number(limit) || 100, 1), 200)],
      );
      ids = res.rows.map(row => String(row.record_key)).filter(Boolean);
    }
    // 只同步「进行中/未开始」的活动（已过期/已停用的历史活动无需补明细）。
    const activeRows = await this.pool.query(
      `SELECT record_key, raw_json FROM tiktok_openapi_details
        WHERE region_group=$1 AND shop_id=$2 AND dataset='promotionActivities'
          AND raw_json->>'status' IN ('ONGOING','NOT_START')`,
      [this.regionGroup, id],
    );
    const activeIds = new Set(activeRows.rows.map(row => String(row.record_key)));
    const targets = ids.filter(aid => activeIds.has(aid));

    const records = [];
    const failed = [];
    for (const activityId of targets) {
      try {
        const { data } = await this.request({
          endpointKey: 'promotionActivityDetail', params: { activity_id: activityId }, credentials,
        });
        if (!data || typeof data !== 'object') { failed.push({ activityId, error: 'empty detail' }); continue; }
        records.push({ recordKey: activityId, eventDate: null, raw: data });
      } catch (error) {
        failed.push({ activityId, error: classifyError(error) });
      }
    }
    if (records.length) {
      await this.upsertRecords({ shopId: id, dataset: 'promotionActivityDetail', records });
    }
    return { shopId: id, requested: ids.length, synced: records.length, failed };
  }

  /**
   * 同步一家店铺的补齐数据集。
   */
  async syncShop({ shopId, datasets = null, startDate = '', endDate = '', limit = 100, force = false }) {
    await this.ensureTables();
    const id = String(shopId || '').trim();
    if (!id) throw new Error('shopId is required');
    const start = startDate ? isoDate(startDate, 'startDate') : '';
    const end = endDate ? isoDate(endDate, 'endDate') : '';
    if (start && end && start > end) throw new Error('startDate must be <= endDate');
    const cap = Math.min(Math.max(Number(limit) || 100, 1), 200);

    const selected = Array.isArray(datasets) && datasets.length
      ? DATASET_CATALOG.filter(item => datasets.includes(item.dataset) || datasets.includes(item.endpointKey))
      : DATASET_CATALOG.filter(item => item.availability === 'live' && item.source === 'details');

    let credentials;
    try {
      credentials = await this.tokenManager.getAccessToken({
        appKey: this.appKey,
        regionGroup: this.regionGroup,
        shopId: id,
      });
    } catch (error) {
      const classified = classifyError(error);
      return { shopId: id, ok: false, error: classified, steps: [] };
    }

    const steps = [];
    for (const spec of selected) {
      const begun = Date.now();
      if (!force && spec.availability !== 'live') {
        const reason = spec.availability === 'region'
          ? { code: 'REGION_NOT_SUPPORTED', message: spec.note }
          : { code: 'SCOPE_REQUIRED', message: spec.note };
        steps.push({ dataset: spec.dataset, ok: false, skipped: true, count: 0, ms: 0, ...reason });
        continue;
      }
      try {
        const outcome = await this.fetchDataset({
          spec, credentials, shopId: id, startDate: start, endDate: end, limit: cap,
        });
        await this.upsertRecords({
          shopId: id, dataset: spec.dataset, records: outcome.records,
        });
        for (const snapshot of outcome.snapshots) {
          await this.recordSnapshot({
            endpointKey: spec.endpointKey, shopId: id, shopCipher: credentials.shopCipher,
            requestJson: snapshot.request, responseJson: snapshot.response,
            eventDateFrom: start || null, eventDateTo: end || null,
          });
        }
        await this.pool.query(
          `INSERT INTO tiktok_openapi_sync_state
           (region_group, shop_id, dataset, last_count, last_code, last_error, synced_at)
           VALUES ($1,$2,$3,$4,NULL,NULL,now())
           ON CONFLICT (region_group, shop_id, dataset)
           DO UPDATE SET last_count=EXCLUDED.last_count, last_code=NULL, last_error=NULL, synced_at=now()`,
          [this.regionGroup, id, spec.dataset, outcome.records.length],
        );
        steps.push({ dataset: spec.dataset, ok: true, count: outcome.records.length, ms: Date.now() - begun });
      } catch (error) {
        const classified = classifyError(error);
        await this.pool.query(
          `INSERT INTO tiktok_openapi_sync_state
           (region_group, shop_id, dataset, last_count, last_code, last_error, synced_at)
           VALUES ($1,$2,$3,0,$4,$5,now())
           ON CONFLICT (region_group, shop_id, dataset)
           DO UPDATE SET last_count=0, last_code=EXCLUDED.last_code, last_error=EXCLUDED.last_error, synced_at=now()`,
          [this.regionGroup, id, spec.dataset, classified.code, classified.message],
        );
        steps.push({ dataset: spec.dataset, ok: false, count: 0, ms: Date.now() - begun, ...classified });
      }
    }

    // ★ 同步了促销活动后，自动补拉活动商品明细（促销价/折扣/起止时间），
    //   供「产品管理」页展示促销价与活动起止时间。
    let activityDetailStep = null;
    const syncedActivities = steps.find(step => step.dataset === 'promotionActivities' && step.ok);
    if (syncedActivities) {
      try {
        const detailOutcome = await this.syncActivityDetails({ shopId: id, limit: cap });
        activityDetailStep = { dataset: 'promotionActivityDetail', ok: true, count: detailOutcome.synced, ms: 0 };
      } catch (error) {
        activityDetailStep = { dataset: 'promotionActivityDetail', ok: false, count: 0, ...classifyError(error) };
      }
      steps.push(activityDetailStep);
    }

    return {
      shopId: id,
      ok: steps.every(step => step.ok || step.skipped),
      syncedCount: steps.filter(step => step.ok).length,
      failedCount: steps.filter(step => !step.ok && !step.skipped).length,
      skippedCount: steps.filter(step => step.skipped).length,
      steps,
    };
  }

  async request({ endpointKey, params = {}, credentials, query = {}, body }) {
    const endpoint = resolveEndpoint(endpointKey, params);
    const finalQuery = {
      ...(endpoint.requiresShopCipher ? { shop_cipher: credentials.shopCipher } : {}),
      ...query,
    };
    const data = await this.client.request({
      path: endpoint.path,
      method: endpoint.method,
      accessToken: credentials.accessToken,
      requiresShopCipher: endpoint.requiresShopCipher,
      shopCipher: credentials.shopCipher,
      query: finalQuery,
      body: Object.keys(body || {}).length ? body : undefined,
    });
    return { data, request: { ...finalQuery, ...(body || {}) } };
  }

  /** 按数据集取数并展平成明细记录。 */
  async fetchDataset({ spec, credentials, shopId, startDate, endDate, limit }) {
    const dataset = spec.dataset;
    const records = [];
    const snapshots = [];
    const push = (recordKey, raw, eventDate = null) => {
      records.push({
        recordKey: String(recordKey),
        eventDate: eventDate && /^\d{4}-\d{2}-\d{2}$/.test(String(eventDate)) ? String(eventDate) : null,
        raw,
      });
    };
    const addPage = ({ data, request, arrayKeys, keyOf, dateOf = () => null }) => {
      snapshots.push({ request, response: data });
      let items = [];
      for (const key of arrayKeys) {
        if (Array.isArray(data && data[key])) { items = data[key]; break; }
      }
      for (const item of items) push(keyOf(item), item, dateOf(item));
      return { items, nextPageToken: (data && data.next_page_token) || null };
    };

    if (dataset === 'productDetail' || dataset === 'inventorySearch') {
      const products = await this.pool.query(
        `SELECT product_id FROM tiktok_products WHERE shop_id=$1 ORDER BY synced_at DESC LIMIT $2`,
        [shopId, limit],
      );
      const ids = products.rows.map(row => String(row.product_id)).filter(Boolean);
      for (const productId of ids) {
        if (dataset === 'productDetail') {
          const { data, request } = await this.request({
            endpointKey: 'productDetail', params: { product_id: productId }, credentials,
          });
          snapshots.push({ request, response: data });
          push(data.id || productId, data);
        } else {
          const { data, request } = await this.request({
            endpointKey: 'inventorySearch', credentials, body: { product_ids: [productId] },
          });
          snapshots.push({ request, response: data });
          for (const item of (Array.isArray(data.inventory) ? data.inventory : [])) {
            push(item.product_id || productId, item);
          }
        }
        if (records.length >= limit) break;
      }
      return { records, snapshots };
    }

    if (dataset === 'statementTransactions' || dataset === 'orderTracking') {
      const orders = await this.pool.query(
        `SELECT order_id, order_date FROM tiktok_orders WHERE shop_id=$1 ORDER BY order_date DESC NULLS LAST LIMIT $2`,
        [shopId, limit],
      );
      for (const row of orders.rows) {
        const { data, request } = await this.request({
          endpointKey: spec.endpointKey, params: { order_id: row.order_id }, credentials,
        });
        snapshots.push({ request, response: data });
        const record = dataset === 'orderTracking'
          ? { ...(data && typeof data === 'object' ? data : {}), order_id: (data && data.order_id) || row.order_id }
          : data;
        push(record.order_id || row.order_id, record, row.order_date);
        if (records.length >= limit) break;
      }
      return { records, snapshots };
    }

    if (dataset === 'shopPerformance') {
      const windows = this.dateWindows(startDate, endDate);
      for (const window of windows) {
        const { data, request } = await this.request({
          endpointKey: 'shopPerformance', credentials,
          query: { start_date_ge: window.startDate, end_date_lt: window.endDateLt, page_size: String(limit) },
        });
        snapshots.push({ request, response: data });
        const intervals = (data && data.performance && Array.isArray(data.performance.intervals))
          ? data.performance.intervals : [];
        for (const interval of intervals) {
          push(`${interval.start_date || window.startDate}::${interval.end_date || window.endDate}`, interval, interval.start_date);
        }
        if (records.length >= limit) break;
      }
      return { records: records.slice(0, limit), snapshots };
    }

    // 通用游标分页端点
    const pageBodyKeys = ['promotionActivities', 'promotionCoupons', 'returnSearch'];
    let pageToken = null;
    let pageIndex = 0;
    while (records.length < limit && pageIndex < 20) {
      pageIndex += 1;
      const query = {};
      const body = {};
      if (pageToken) {
        if (pageBodyKeys.includes(dataset)) body.page_token = pageToken;
        else query.page_token = pageToken;
      }
      if (pageBodyKeys.includes(dataset)) body.page_size = Math.min(100, limit);
      else {
        query.page_size = dataset === 'affiliateCreatorSearch' ? '12' : String(Math.min(100, limit));
      }
      if (dataset === 'statements') {
        if (startDate) query.statement_time_start = startDate;
        if (endDate) query.statement_time_end = endDate;
        query.sort_field = 'statement_time';
      }
      if (dataset === 'shopSkuPerformance') {
        // 平台强制要求 start_date_ge + end_date_lt；用户未选日期时取默认近 14 天窗口。
        const window = this.dateWindows(startDate, endDate)[0];
        query.start_date_ge = window.startDate;
        query.end_date_lt = window.endDateLt;
      }
      const { data, request } = await this.request({
        endpointKey: spec.endpointKey, credentials, query, body,
      });
      const arrayKeys = {
        promotionActivities: ['activities'],
        promotionCoupons: ['coupons'],
        returnSearch: ['return_orders'],
        statements: ['statements', 'statement_list'],
        shopSkuPerformance: ['skus'],
        affiliateOrders: ['orders'],
        affiliateCreatorSearch: ['creators'],
        orderDetail: ['orders'],
        orderPriceDetail: ['order_prices'],
      }[dataset] || [];
      const keyField = {
        promotionActivities: 'id', promotionCoupons: 'id', returnSearch: 'return_id',
        statements: 'id', shopSkuPerformance: 'id', affiliateOrders: 'order_id',
        affiliateCreatorSearch: 'creator_user_id', orderDetail: 'order_id', orderPriceDetail: 'order_id',
      }[dataset] || 'id';
      const dateField = {
        statements: 'statement_time', returnSearch: 'create_time', shopSkuPerformance: 'date',
      }[dataset];
      const page = addPage({
        data, request, arrayKeys,
        keyOf: item => item[keyField] || `${pageIndex}:${records.length}`,
        dateOf: item => {
          const v = dateField ? item[dateField] : null;
          if (!v) return null;
          if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return String(v);
          if (/^\d{9,11}$/.test(String(v))) return new Date(Number(v) * 1000).toISOString().slice(0, 10);
          return null;
        },
      });
      if (records.length > limit) records.length = limit;
      if (!page.nextPageToken || page.nextPageToken === pageToken || !page.items.length) break;
      pageToken = page.nextPageToken;
    }
    return { records, snapshots };
  }

  dateWindows(startDate, endDate) {
    const today = new Date().toISOString().slice(0, 10);
    const start = startDate || (() => {
      const d = new Date(Date.now() - 13 * 86400000).toISOString().slice(0, 10);
      return d;
    })();
    const end = endDate || today;
    return windowsOf(start > end ? end : start, end);
  }

  async upsertRecords({ shopId, dataset, records }) {
    for (const record of records) {
      await this.pool.query(
        `INSERT INTO tiktok_openapi_details
         (region_group, shop_id, dataset, record_key, event_date, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,now())
         ON CONFLICT (region_group, shop_id, dataset, record_key)
         DO UPDATE SET event_date=EXCLUDED.event_date, raw_json=EXCLUDED.raw_json, synced_at=now()`,
        [this.regionGroup, shopId, dataset, record.recordKey, record.eventDate, JSON.stringify(record.raw || {})],
      );
    }
    return records.length;
  }

  async recordSnapshot({ endpointKey, shopId, shopCipher, requestJson, responseJson, eventDateFrom, eventDateTo }) {
    await this.pool.query(
      `INSERT INTO tiktok_raw_api_snapshots
       (region_group, endpoint_key, shop_id, shop_cipher, advertiser_id,
        event_date_from, event_date_to, request_fingerprint, request_json, response_json)
       VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8::jsonb,$9::jsonb)`,
      [
        this.regionGroup, endpointKey, shopId, shopCipher,
        eventDateFrom, eventDateTo,
        fingerprintRequest(requestJson),
        JSON.stringify(requestJson || {}),
        JSON.stringify(responseJson || {}),
      ],
    );
  }
}

module.exports = {
  DATASET_CATALOG,
  PLATFORM_ONLY_CAPABILITIES,
  TikTokOpenApiDetailsService,
  catalogSummary,
  classifyError,
  windowsOf,
  cellValue,
  normalizePromotionActivity,
  normalizePromotionCoupon,
  catalogEntryFromRaw,
  mergeCatalogEntry,
  MAX_LIVE_PRODUCT_DETAILS,
  ENDPOINTS,
};
