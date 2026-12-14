'use strict';

/**
 * 订单明细 / 费用拆分的「搬运层」。
 *
 * ★ 这里**只做格式化与分组**，一个数都不算：
 *   · 不按费率反推佣金；
 *   · 不用 原价 - 折后价 补一个"折扣"；
 *   · 不用 托管金额 - 费用 造一个"净收益"。
 *   页面上出现的每一个数字，都必须是 Shopee 接口原始返回的那个值。
 *   平台没给就标「—」，不用 0 冒充，也不用相邻字段推算。
 *
 * ★ 费用来自 ERP 应用的 /api/v2/payment/get_escrow_detail，
 *   实测它对「待出货 / 待付款」的订单也返回完整 order_income；
 *   ADS 应用对该端点无权限（"This app type has no permission to this API"）。
 *   因此抓不到时只能显式说明原因，不能改用别的口径凑数。
 */

/** 平台字段的中文标签。没列到的字段保留英文原名 —— 不猜它的含义。 */
const FEE_LABELS = Object.freeze({
  // 卖家结算
  escrow_amount: '托管金额（卖家结算）',
  escrow_amount_after_adjustment: '调整后托管金额',
  buyer_total_amount: '买家实付总额',
  cost_of_goods_sold: '商品成本',
  original_cost_of_goods_sold: '商品原始成本',
  seller_return_refund: '卖家退款',
  seller_lost_compensation: '卖家损失补偿',
  seller_coin_cash_back: '卖家金币返现',
  total_adjustment_amount: '调整总额',
  drc_adjustable_refund: '可调整退款',
  // 商品金额与折扣
  order_original_price: '商品原价合计',
  order_selling_price: '商品售价合计',
  order_discounted_price: '折后价合计',
  original_price: '原价',
  seller_discount: '卖家折扣',
  order_seller_discount: '订单卖家折扣',
  shopee_discount: '平台折扣',
  original_shopee_discount: '平台原始折扣',
  seller_shipping_discount: '卖家运费折扣',
  voucher_from_seller: '卖家券',
  voucher_from_shopee: '平台券',
  voucher_from_external_party: '第三方券',
  seller_voucher_code: '卖家券码',
  coins: '金币抵扣',
  credit_card_promotion: '信用卡优惠',
  payment_promotion: '支付优惠',
  pix_discount: 'Pix 折扣',
  campaign_fee: '活动费用',
  pay_per_sale: '按销售付费',
  // 平台费用与佣金
  commission_fee: '平台佣金',
  service_fee: '服务费',
  seller_transaction_fee: '卖家交易手续费',
  buyer_transaction_fee: '买家交易手续费',
  credit_card_transaction_fee: '信用卡交易手续费',
  initial_buyer_txn_fee: '买家初始交易费',
  order_ams_commission_fee: 'AMS 联盟佣金',
  ads_escrow_top_up_fee_or_technical_support_fee: '广告充值 / 技术服务费',
  seller_order_processing_fee: '订单处理费',
  fbs_fee: 'FBS 费用',
  sspl_fee: 'SSPL 费用',
  buyer_service_fee: '买家服务费',
  overseas_return_service_fee: '海外退货服务费',
  return_handling_fee: '退货处理费',
  // 运费
  estimated_shipping_fee: '预估运费',
  actual_shipping_fee: '实际运费',
  buyer_paid_shipping_fee: '买家支付运费',
  final_shipping_fee: '最终运费',
  shipping_fee_discount_from_3pl: '3PL 运费折扣',
  shopee_shipping_rebate: '平台运费补贴',
  reverse_shipping_fee: '逆向运费',
  reverse_shipping_fee_sst: '逆向运费税',
  final_return_to_seller_shipping_fee: '退回卖家运费',
  return_to_seller_shipping_fee_sst: '退回运费税',
  shipping_fee_sst: '运费税',
  actual_installation_fee: '实际安装费',
  installation_fee_paid_by_buyer: '买家支付安装费',
  buyer_paid_extended_warranty: '买家延保费用',
  buyer_paid_installation_fee: '买家支付安装费',
  bulky_handling_fee: '大件处理费',
  // 保障 / 保险
  final_product_protection: '商品保障',
  delivery_seller_protection_fee_premium_amount: '配送保障费',
  shipping_seller_protection_fee_amount: '运费保障费',
  fsf_seller_protection_fee_claim_amount: 'FSF 保障赔付',
  rsf_seller_protection_fee_claim_amount: 'RSF 保障赔付',
  lff_seller_protection_fee_amount: 'LFF 保障费',
  insurance_premium: '保险费',
  // 税费
  escrow_tax: '托管税',
  escrow_import_tax: '进口税',
  final_escrow_product_gst: '商品 GST',
  final_escrow_shipping_gst: '运费 GST',
  final_product_vat_tax: '商品 VAT',
  final_shipping_vat_tax: '运费 VAT',
  cross_border_tax: '跨境税',
  th_import_duty: '泰国进口关税',
  vat_on_imported_goods: '进口商品 VAT',
  sales_tax_on_lvg: 'LVG 销售税',
  withholding_tax: '预扣税',
  withholding_vat_tax: '预扣 VAT',
  withholding_pit_tax: '预扣个人所得税',
  withholding_cit_tax: '预扣企业所得税',
  import_tax_amount: '进口税额',
  import_duty_and_excise_tax: '进口关税与消费税',
  import_processing_charge: '进口处理费',
  buyer_tax_amount: '买家税额',
  icms_tax_amount: 'ICMS 税',
  iof_tax_amount: 'IOF 税',
  footwear_tax: '鞋类税',
  tax_registration_code: '税号',
  // 其它
  buyer_payment_method: '支付方式',
  buyer_payment_methods_list: '支付方式列表',
  instalment_plan: '分期方案',
  bcrs_deposit: 'BCRS 押金',
  order_chargeable_weight: '计费重量',
  tenure_info_list: '租期信息',
  trade_in_bonus_by_seller: '卖家以旧换新补贴',
  prorated_seller_voucher_offset_return_items: '退货商品卖家券冲回',
  prorated_shopee_voucher_offset_return_items: '退货商品平台券冲回',
  prorated_coins_value_offset_return_items: '退货商品金币冲回',
  prorated_pix_discount_offset_return_items: '退货商品 Pix 折扣冲回',
  prorated_payment_channel_promo_bank_offset_return_items: '退货商品银行支付优惠冲回',
  prorated_payment_channel_promo_shopee_offset_return_items: '退货商品平台支付优惠冲回',
  discount_from_coin: '金币抵扣',
  discount_from_voucher_seller: '卖家券抵扣',
  discount_from_voucher_shopee: '平台券抵扣',
  ams_commission_fee: 'AMS 联盟佣金',
});

/** 分组顺序。每组只列核心字段；其余非空的平台字段进「其他平台字段」。 */
const FEE_GROUPS = Object.freeze([
  {
    key: 'settlement', label: '买家支付与卖家结算',
    fields: ['buyer_total_amount', 'buyer_paid_shipping_fee', 'buyer_payment_method',
      'escrow_amount', 'escrow_amount_after_adjustment', 'cost_of_goods_sold',
      'total_adjustment_amount', 'seller_return_refund', 'seller_lost_compensation',
      'seller_coin_cash_back', 'drc_adjustable_refund'],
  },
  {
    key: 'goods', label: '商品金额与折扣',
    fields: ['order_original_price', 'order_selling_price', 'order_discounted_price',
      'seller_discount', 'order_seller_discount', 'shopee_discount',
      'voucher_from_seller', 'voucher_from_shopee', 'voucher_from_external_party',
      'seller_voucher_code', 'coins', 'credit_card_promotion', 'payment_promotion'],
  },
  {
    key: 'fees', label: '平台费用与佣金',
    fields: ['commission_fee', 'service_fee', 'seller_transaction_fee',
      'buyer_transaction_fee', 'credit_card_transaction_fee',
      'order_ams_commission_fee', 'ads_escrow_top_up_fee_or_technical_support_fee',
      'campaign_fee', 'pay_per_sale', 'seller_order_processing_fee',
      'fbs_fee', 'sspl_fee', 'buyer_service_fee'],
  },
  {
    key: 'shipping', label: '运费与配送',
    fields: ['estimated_shipping_fee', 'actual_shipping_fee', 'buyer_paid_shipping_fee',
      'final_shipping_fee', 'shipping_fee_discount_from_3pl', 'shopee_shipping_rebate',
      'reverse_shipping_fee', 'final_return_to_seller_shipping_fee',
      'return_handling_fee', 'actual_installation_fee', 'buyer_paid_extended_warranty'],
  },
  {
    key: 'tax', label: '税费与调整',
    fields: ['escrow_tax', 'escrow_import_tax', 'cross_border_tax',
      'final_escrow_product_gst', 'final_escrow_shipping_gst',
      'final_product_vat_tax', 'final_shipping_vat_tax', 'vat_on_imported_goods',
      'withholding_tax', 'withholding_vat_tax', 'withholding_pit_tax', 'withholding_cit_tax',
      'sales_tax_on_lvg', 'th_import_duty'],
  },
  {
    key: 'protection', label: '保障与其他',
    fields: ['final_product_protection', 'delivery_seller_protection_fee_premium_amount',
      'shipping_seller_protection_fee_amount', 'fbs_fee', 'bcrs_deposit',
      'order_chargeable_weight', 'tax_registration_code'],
  },
]);

/** 不是金额、也不是数字的字段 —— 原样展示成文本，不做数值格式化。 */
const TEXT_KEYS = Object.freeze(new Set([
  'buyer_payment_method', 'buyer_payment_methods_list', 'instalment_plan',
  'seller_voucher_code', 'tax_registration_code', 'tenure_info_list',
]));

/** 结构化字段（数组 / 对象）不塞进金额表，避免把对象渲染成 [object Object]。 */
function isStructured(value) {
  return value !== null && typeof value === 'object';
}

/**
 * 平台返回的值分三种：
 *   money —— 有限数字（含 0，0 也是平台给的真值）
 *   text  —— 字符串 / 布尔（原样展示）
 *   missing —— null / undefined / 空串 / NaN（显示「—」）
 */
function classifyValue(value, key) {
  if (value === null || value === undefined || value === '') {
    return { kind: 'missing', value: null };
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? { kind: 'money', value } : { kind: 'missing', value: null };
  }
  if (typeof value === 'string') {
    // 有些字段名字像编号，值也长得像数字，但它们是文本 —— 按字段名判定。
    if (TEXT_KEYS.has(key)) return { kind: 'text', value };
    const trimmed = value.trim();
    if (trimmed === '') return { kind: 'missing', value: null };
    const numeric = Number(trimmed);
    return Number.isFinite(numeric) ? { kind: 'money', value: numeric } : { kind: 'text', value };
  }
  return { kind: 'text', value: String(value) };
}

function labelFor(key) {
  return FEE_LABELS[key] || key;
}

/**
 * 把 order_income（以及 buyer_payment_info）整理成分组行。
 * ★ 只保留平台真的给了值的字段；没给的字段整个不出现，
 *   而不是补一行 0。
 */
function buildFeeGroups(income, buyerPaymentInfo) {
  if (!income || typeof income !== 'object') return [];
  const grouped = new Set();
  const groups = [];

  for (const group of FEE_GROUPS) {
    const rows = [];
    for (const key of group.fields) {
      grouped.add(key);
      if (isStructured(income[key])) continue;
      const classified = classifyValue(income[key], key);
      if (classified.kind === 'missing') continue;
      rows.push({ key, label: labelFor(key), ...classified });
    }
    if (rows.length) groups.push({ key: group.key, label: group.label, rows });
  }

  // 平台字段很多，分组表没列全。剩下的只要平台给了值就照实列出来，
  // 不因为「我们没翻译」就把真实数据藏起来。
  const others = [];
  for (const [key, value] of Object.entries(income)) {
    if (grouped.has(key) || isStructured(value)) continue;
    const classified = classifyValue(value, key);
    if (classified.kind === 'missing') continue;
    others.push({ key, label: labelFor(key), ...classified });
  }
  if (others.length) groups.push({ key: 'others', label: '其他平台字段', rows: others });

  // 买家支付明细是另一块（buyer_payment_info），单独成组，
  // 与 order_income 里的同名字段不互相覆盖。
  if (buyerPaymentInfo && typeof buyerPaymentInfo === 'object') {
    const buyerRows = [];
    for (const [key, value] of Object.entries(buyerPaymentInfo)) {
      if (isStructured(value)) continue;
      const classified = classifyValue(value, key);
      if (classified.kind === 'missing') continue;
      buyerRows.push({ key, label: labelFor(key), ...classified });
    }
    if (buyerRows.length) groups.push({ key: 'buyer', label: '买家支付明细', rows: buyerRows });
  }

  return groups;
}

/**
 * 商品图。
 *
 * ★ 平台把图放在 image_info 里，形状有两种：
 *   { image_url: "https://..." }        —— 一个字符串
 *   { image_url: ["https://...", ...] } —— 一个数组（多图）
 *   另有一处 model_info.model_image（数组）。
 * 三处都找一遍，取第一个能用的。
 *   结算明细（get_escrow_detail）那边通常不带图，
 *   所以以订单明细（get_order_detail）那份为准。
 */
function pickImageUrl(source) {
  if (!source || typeof source !== 'object') return '';
  const info = source.image_info;
  const fromInfo = Array.isArray(info?.image_url) ? info.image_url[0] : info?.image_url;
  if (typeof fromInfo === 'string' && fromInfo) return fromInfo;
  const modelImages = source.model_info?.model_image;
  const fromModel = Array.isArray(modelImages) ? modelImages[0] : modelImages;
  if (typeof fromModel === 'string' && fromModel) return fromModel;
  const images = source.images;
  const fromImages = Array.isArray(images) ? images[0] : images;
  if (typeof fromImages === 'string' && fromImages) return fromImages;
  return '';
}

function itemKey(item) {
  return `${item.item_id ?? item.itemId ?? 0}:${item.model_id ?? item.modelId ?? 0}`;
}

/**
 * 商品明细：把库里已同步的 order item 与结算明细的商品级费用按
 * (item_id, model_id) 对齐。库里那部分来自 get_order_detail，
 * 结算那部分来自 get_escrow_detail，两边都是 API 真值。
 * ★ 对不上就不硬凑，各自留一行并标出缺的一侧。
 */
function buildItemRows(dbItems, incomeItems) {
  const incomeByKey = new Map();
  for (const raw of Array.isArray(incomeItems) ? incomeItems : []) {
    if (!incomeByKey.has(itemKey(raw))) incomeByKey.set(itemKey(raw), raw);
  }
  const used = new Set();
  const rows = [];

  for (const db of Array.isArray(dbItems) ? dbItems : []) {
    const key = itemKey({ item_id: db.item_id, model_id: db.model_id });
    const income = incomeByKey.get(key) || null;
    if (income) used.add(key);
    const raw = db.raw_json || {};
    rows.push({
      key,
      name: income?.item_name || raw.item_name || db.item_sku || '(未命名商品)',
      modelName: income?.model_name || raw.model_name || '',
      imageUrl: pickImageUrl(raw) || pickImageUrl(income) || '',
      itemSku: income?.item_sku || db.item_sku || '',
      modelSku: income?.model_sku || db.model_sku || '',
      quantity: income?.quantity_purchased ?? db.quantity ?? null,
      originalPrice: income?.original_price ?? db.original_price ?? null,
      sellingPrice: income?.selling_price ?? null,
      discountedPrice: income?.updated_discounted_price ?? income?.discounted_price ?? db.unit_price ?? null,
      sellerDiscount: income?.seller_discount ?? null,
      shopeeDiscount: income?.shopee_discount ?? null,
      voucherSeller: income?.discount_from_voucher_seller ?? null,
      voucherShopee: income?.discount_from_voucher_shopee ?? null,
      amsCommission: income?.ams_commission_fee ?? null,
      activityType: income?.activity_type || db.promotion_type || '',
      hasIncome: Boolean(income),
    });
  }

  for (const [key, income] of incomeByKey) {
    if (used.has(key)) continue;
    rows.push({
      key,
      name: income.item_name || '(未命名商品)',
      modelName: income.model_name || '',
      imageUrl: pickImageUrl(income) || '',
      itemSku: income.item_sku || '',
      modelSku: income.model_sku || '',
      quantity: income.quantity_purchased ?? null,
      originalPrice: income.original_price ?? null,
      sellingPrice: income.selling_price ?? null,
      discountedPrice: income.updated_discounted_price ?? income.discounted_price ?? null,
      sellerDiscount: income.seller_discount ?? null,
      shopeeDiscount: income.shopee_discount ?? null,
      voucherSeller: income.discount_from_voucher_seller ?? null,
      voucherShopee: income.discount_from_voucher_shopee ?? null,
      amsCommission: income.ams_commission_fee ?? null,
      activityType: income.activity_type || '',
      hasIncome: true,
    });
  }
  return rows;
}

/**
 * 物流信息 —— 从订单详情的扩展字段里抽出来。
 *
 * ★ 每一项都是**防御性读取**：平台没给的就是空。
 *   包裹结构（package_list）的字段名各市场不完全一样，
 *   所以这里不假设它长什么样，只挑出认得的那些。
 * ★ 不编造：取不到就是取不到，页面上要写清楚。
 *
 * @param {object} detail get_order_detail 返回的那一行
 * @returns {{carrier: string, packages: object[]}}
 */
function buildLogistics(detail) {
  const row = detail || {};
  const packages = Array.isArray(row.package_list) ? row.package_list : [];
  return {
    carrier: row.shipping_carrier || '',
    packages: packages.map(pkg => {
      const info = pkg || {};
      const tracks = Array.isArray(info.logistics_info) ? info.logistics_info : [];
      return {
        shippingCarrier: info.shipping_carrier || '',
        serviceCode: info.service_code || '',
        trackingNumber: info.tracking_number || '',
        shipOutDate: info.ship_out_date || '',
        arriveByDate: info.arrive_by_date || '',
        packageStatus: info.package_status || '',
        tracks: tracks.map(track => ({
          status: (track && track.shipping_status) || '',
          description: (track && track.logistics_description) || '',
          updateTime: (track && track.update_time) || null,
        })),
      };
    }),
  };
}

/**
 * 组装一份弹窗数据。
 * escrow 为 null 表示这次没抓到费用 —— 费用区必须为空并带原因，
 * 绝不退化成"用订单总额估一个"。
 */
function buildOrderDetail({ order, dbItems, escrow, detail, fetchedAt, feeReason, fromCache = false }) {
  const raw = (order && order.raw_json) || {};
  const income = escrow && escrow.order_income ? escrow.order_income : null;
  const buyerInfo = escrow && escrow.buyer_payment_info ? escrow.buyer_payment_info : null;
  const detailRow = detail || {};
  const feeOk = Boolean(income);

  return {
    orderSn: order ? order.order_sn : null,
    shopId: order ? Number(order.shop_id) : null,
    currency: raw.currency || detailRow.currency || '',
    orderStatus: order ? order.order_status : null,
    createTime: order ? Number(order.create_time) : null,
    updateTime: order ? Number(order.update_time) : null,
    totalAmount: order && order.total_amount !== null && order.total_amount !== undefined
      ? Number(order.total_amount) : null,
    paymentMethod: detailRow.payment_method || income?.buyer_payment_method || null,
    estimatedShippingFee: detailRow.estimated_shipping_fee ?? null,
    actualShippingFee: detailRow.actual_shipping_fee ?? null,
    reverseShippingFee: raw.reverse_shipping_fee ?? null,
    region: raw.region || detailRow.region || null,
    cod: raw.cod ?? null,
    // ★ 物流、买家留言、取消信息 —— 订单详情页要照着后台的样子显示，
    //   这几项后台也有。取不到就是取不到（页面会写「未同步」）。
    logistics: buildLogistics(detailRow),
    buyerNote: detailRow.note || null,
    buyerNoteUpdatedAt: detailRow.note_update_time || null,
    // 买家名：订单详情接口给的 buyer_username 更准（escrow 里那个是结算侧的名字）。
    buyerUserName: detailRow.buyer_username || (escrow && escrow.buyer_user_name ? escrow.buyer_user_name : null),
    pickupDoneTime: detailRow.pickup_done_time || null,
    fulfillmentFlag: detailRow.fulfillment_flag || null,
    payTime: detailRow.pay_time || null,
    cancelReason: detailRow.cancel_reason || null,
    cancelBy: detailRow.cancel_by || null,
    buyerCancelReason: detailRow.buyer_cancel_reason || null,
    // ★ 收货地址**故意不给** —— 那是个人资料，不是订单的业务信息。
    //   页面上要写明「未采集」，不能让读者以为平台没返回。
    recipientAddressOmitted: true,
    items: buildItemRows(dbItems, income ? income.items : []),
    feeGroups: feeOk ? buildFeeGroups(income, buyerInfo) : [],
    feeStatus: {
      ok: feeOk,
      reason: feeOk ? null : (feeReason || '费用明细未同步'),
      source: '/api/v2/payment/get_escrow_detail',
      orderDetailSource: '/api/v2/order/get_order_detail',
      fetchedAt: fetchedAt || null,
      // ★ 这份费用是**每日抓取存下来的**，还是此刻现抓的 ——
      //   两者都是平台真值，但新鲜度不同，读者该知道。
      fromCache: Boolean(fromCache),
    },
  };
}

module.exports = {
  FEE_LABELS,
  FEE_GROUPS,
  classifyValue,
  labelFor,
  buildFeeGroups,
  buildItemRows,
  buildLogistics,
  buildOrderDetail,
};
