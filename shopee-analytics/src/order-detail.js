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
  // 订单详情可选字段（业务字段；个人 / 支付敏感字段仍然不取）
  actual_shipping_fee_confirmed: '实际运费已确认',
  goods_to_declare: '申报商品信息',
  split_up: '拆单信息',
  dropshipper: '代发货信息',
  buyer_user_id: '买家用户 ID',
  // 买家支付明细（buyer_payment_info）里补充翻译
  ads_voucher_discount: '广告券折扣',
  buyer_instant_fee: '即时支付手续费',
  discount_pix: '买家 Pix 折扣',
  is_paid_by_credit_card: '信用卡支付',
  lvg_sales_tax_adjustment: 'LVG 销售税调整',
  merchant_subtotal: '商家商品小计',
  seller_borne_discount_pix: '卖家承担 Pix 折扣',
  shipping_fee: '运费',
  shipping_fee_sst_amount: '运费 SST 税额',
  shopee_borne_discount_pix: '平台承担 Pix 折扣',
  shopee_coins_redeemed: '平台金币抵扣',
  shopee_voucher: '平台券',
  shopeevip_subtotal: 'ShopeeVIP 商品小计',
  total_tax_and_fees_amount: '税费合计',
  trade_in_bonus: '以旧换新补贴',
  trade_in_discount: '以旧换新折扣',
  vat: 'VAT',
  // 订单详情可选字段（2026-12-19 补取）
  order_chargeable_weight_gram: '计费重量（克）',
  edt_from: '预计送达（起）',
  edt_to: '预计送达（止）',
  payment_info: '支付信息',
  invoice_data: '发票信息',
  affiliate_sample_type: '联盟可退样订单类型',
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

  // ★ 同一个平台字段可能出现在多个分组定义里（如 fbs_fee、buyer_paid_shipping_fee），
  //   或被 order_income 与 buyer_payment_info 同时返回 ——
  //   以前分组各自列一遍，前端摊平后同一 key 出现多次，读者要读两遍相同金额。
  //   这里按 key 去重、保留更靠后的来源（买家支付明细优先于结算总表），
  //   既消除重复又不丢字段。
  const seenKeys = new Set();
  const deduped = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const rows = groups[i].rows.filter(row => {
      if (seenKeys.has(row.key)) return false;
      seenKeys.add(row.key);
      return true;
    });
    if (rows.length) deduped.unshift({ ...groups[i], rows });
  }
  return deduped;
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

/** 商品级已单独展示的字段 —— 其余标量字段统一收进 otherFields，保证不丢。 */
const ITEM_KNOWN_KEYS = new Set([
  'item_id', 'model_id', 'item_sku', 'model_sku', 'item_name', 'model_name',
  'quantity_purchased', 'original_price', 'selling_price', 'discounted_price',
  'updated_discounted_price', 'seller_discount', 'shopee_discount',
  'discount_from_voucher_seller', 'discount_from_voucher_shopee', 'ams_commission_fee',
  'activity_type', 'promotion_list', 'seller_order_processing_fee', 'discount_from_coin',
  'bcrs_deposit', 'buyer_paid_extended_warranty', 'installation_fee_paid_by_buyer',
  'line_item_id', 'is_main_item', 'returned_qty', 'return_requested_qty', 'cancelled_qty',
  'weight', 'promotion_type', 'image_info', 'model_original_price', 'model_discounted_price',
  'model_quantity_purchased', 'order_item_id', 'main_item',
]);

function collectItemExtras(raw, income) {
  const out = [];
  const seen = new Set();
  for (const [scope, source] of [['order_income', income || {}], ['order_item', raw || {}]]) {
    for (const [key, value] of Object.entries(source)) {
      if (ITEM_KNOWN_KEYS.has(key) || seen.has(key)) continue;
      if (value === null || value === undefined || value === '') continue;
      if (Array.isArray(value) && value.length === 0) continue;
      if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue;
      // ★ product_location_id 等平台字段可能是数组（如 ["IDZ"]），以前被当「对象」跳过 → 整项丢失。
      seen.add(key);
      out.push({ key, label: labelFor(key), scope, value });
    }
  }
  return out;
}

function numericOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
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
      // ★ 平台已返回但以前没展示的商品级字段：
      //   售后/取消件数、重量、促销活动、逐项附加费用。
      returnedQty: numericOrNull(raw.returned_qty),
      returnRequestedQty: numericOrNull(raw.return_requested_qty),
      cancelledQty: numericOrNull(raw.cancelled_qty),
      weight: numericOrNull(raw.weight),
      promotionList: Array.isArray(income?.promotion_list)
        ? income.promotion_list
        : (Array.isArray(raw.promotion_list) ? raw.promotion_list : []),
      sellerOrderProcessingFee: income?.seller_order_processing_fee ?? null,
      discountFromCoin: income?.discount_from_coin ?? null,
      bcrsDeposit: income?.bcrs_deposit ?? null,
      buyerPaidExtendedWarranty: income?.buyer_paid_extended_warranty ?? null,
      installationFeePaidByBuyer: income?.installation_fee_paid_by_buyer ?? null,
      lineItemId: income?.line_item_id ?? raw.line_item_id ?? null,
      orderItemId: raw.order_item_id ?? income?.order_item_id ?? null,
      isMainItem: income?.is_main_item ?? null,
      otherFields: collectItemExtras(raw, income),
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
      returnedQty: numericOrNull(income.returned_qty),
      returnRequestedQty: numericOrNull(income.return_requested_qty),
      cancelledQty: numericOrNull(income.cancelled_qty),
      weight: numericOrNull(income.weight),
      promotionList: Array.isArray(income.promotion_list) ? income.promotion_list : [],
      sellerOrderProcessingFee: income.seller_order_processing_fee ?? null,
      discountFromCoin: income.discount_from_coin ?? null,
      bcrsDeposit: income.bcrs_deposit ?? null,
      buyerPaidExtendedWarranty: income.buyer_paid_extended_warranty ?? null,
      installationFeePaidByBuyer: income.installation_fee_paid_by_buyer ?? null,
      lineItemId: income.line_item_id ?? null,
      orderItemId: income.order_item_id ?? null,
      isMainItem: income.is_main_item ?? null,
      otherFields: collectItemExtras({}, income),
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
function collectOtherScalars(source, knownKeys) {
  const out = [];
  for (const [key, value] of Object.entries(source || {})) {
    if (knownKeys.has(key)) continue;
    if (value === null || value === undefined || value === '' || typeof value === 'object') continue;
    out.push({ key, label: labelFor(key), value: String(value) });
  }
  return out;
}
const PACKAGE_KNOWN_KEYS = new Set([
  'shipping_carrier', 'service_code', 'tracking_number', 'ship_out_date',
  'arrive_by_date', 'package_status', 'logistics_info', 'tracking_info',
  'package_number', 'logistics_status', 'pickup_code', 'first_mile_tracking_number',
  'last_mile_tracking_number', 'tracking_hint', 'item_list',
  'parcel_chargeable_weight_gram', 'allow_self_design_awb', 'logistics_channel_id',
  'sorting_group', 'group_shipment_id',
]);
const TRACK_KNOWN_KEYS = new Set(['shipping_status', 'logistics_description', 'update_time']);
const LIVE_TRACK_KNOWN_KEYS = new Set(['logistics_status', 'description', 'update_time', 'return_code']);

function buildLogistics(detail) {
  const row = detail || {};
  const packages = Array.isArray(row.package_list) ? row.package_list : [];
  return {
    carrier: row.shipping_carrier || '',
    packages: packages.map(pkg => {
      const info = pkg || {};
      // ★ 真实 package_list 用 logistics_status；老结构 / 部分市场用 package_status —— 都认。
      const packageStatus = info.logistics_status || info.package_status || '';
      // ★ 真实轨迹来自 logistics.get_tracking_info 合并进来的 tracking_info；
      //   旧结构（get_order_detail 内的 logistics_info）继续兼容。
      const liveTracks = Array.isArray(info.tracking_info) ? info.tracking_info : [];
      const legacyTracks = Array.isArray(info.logistics_info) ? info.logistics_info : [];
      const tracks = liveTracks.length
        ? liveTracks.map(track => ({
          status: (track && track.logistics_status) || '',
          description: (track && track.description) || '',
          updateTime: (track && track.update_time) || null,
          returnCode: (track && track.return_code) || '',
          extras: collectOtherScalars(track, LIVE_TRACK_KNOWN_KEYS),
        }))
        : legacyTracks.map(track => ({
          status: (track && track.shipping_status) || '',
          description: (track && track.logistics_description) || '',
          updateTime: (track && track.update_time) || null,
          extras: collectOtherScalars(track, TRACK_KNOWN_KEYS),
        }));
      return {
        packageNumber: info.package_number || '',
        shippingCarrier: info.shipping_carrier || '',
        serviceCode: info.service_code || '',
        trackingNumber: info.tracking_number || '',
        pickupCode: info.pickup_code || '',
        firstMileTrackingNumber: info.first_mile_tracking_number || '',
        lastMileTrackingNumber: info.last_mile_tracking_number || '',
        trackingHint: info.tracking_hint || '',
        groupShipmentId: info.group_shipment_id ?? null,
        shipOutDate: info.ship_out_date || '',
        arriveByDate: info.arrive_by_date || '',
        packageStatus,
        logisticsChannelId: info.logistics_channel_id ?? null,
        chargeableWeightGram: numericOrNull(info.parcel_chargeable_weight_gram),
        allowSelfDesignAwb: info.allow_self_design_awb ?? null,
        sortingGroup: info.sorting_group || '',
        items: (Array.isArray(info.item_list) ? info.item_list : []).map(entry => ({
          itemId: entry && entry.item_id !== undefined ? entry.item_id : null,
          modelId: entry && entry.model_id !== undefined ? entry.model_id : null,
          quantity: entry && entry.model_quantity !== undefined ? entry.model_quantity : null,
          orderItemId: entry && entry.order_item_id !== undefined ? entry.order_item_id : null,
          promotionGroupId: entry && entry.promotion_group_id !== undefined ? entry.promotion_group_id : null,
          productLocationId: entry ? (entry.product_location_id ?? null) : null,
        })),
        extras: collectOtherScalars(info, PACKAGE_KNOWN_KEYS),
        tracks,
      };
    }),
  };
}

/**
 * 平台返回的结构化字段（对象 / 数组）里，凡是没被专门区块接住的，
 * 都原样收进来，前端用只读 JSON 块展示 —— 不丢平台给的任何一项。
 */
const HANDLED_INCOME_STRUCTURED = new Set([
  'items', 'order_adjustment', 'tenure_info_list', 'seller_voucher_code',
]);
const HANDLED_BUYER_STRUCTURED = new Set(['buyer_payment_methods_list']);
const HANDLED_ESCROW_TOP = new Set([
  'order_sn', 'order_income', 'buyer_payment_info', 'buyer_user_name', 'return_order_sn_list',
]);

function buildStructuredExtras(escrow, income, buyerInfo) {
  const out = [];
  for (const [key, value] of Object.entries(income || {})) {
    if (!isStructured(value) || HANDLED_INCOME_STRUCTURED.has(key)) continue;
    out.push({ key, label: labelFor(key), scope: 'order_income', value });
  }
  for (const [key, value] of Object.entries(buyerInfo || {})) {
    if (!isStructured(value) || HANDLED_BUYER_STRUCTURED.has(key)) continue;
    out.push({ key, label: labelFor(key), scope: 'buyer_payment_info', value });
  }
  for (const [key, value] of Object.entries(escrow || {})) {
    if (!isStructured(value) || HANDLED_ESCROW_TOP.has(key)) continue;
    out.push({ key, label: labelFor(key), scope: 'escrow', value });
  }
  return out;
}

/**
 * 判断买家留言的「有无」到底来自哪个事实：
 *   · provided —— 任一来源明确给了非空留言
 *   · empty    —— 至少一个来源明确给了空值（字段在，值是空）
 *   · missing  —— 两个来源都没有这个字段，无法确认买家是否留言
 * source 只用于页面解释依据，不参与金额或业务口径。
 */
function buildBuyerNoteStatus(detailRow, raw, detailAvailable) {
  const hasDetailNote = Object.prototype.hasOwnProperty.call(detailRow, 'note');
  const hasListNote = Object.prototype.hasOwnProperty.call(raw, 'message_to_seller');
  const detailNote = hasDetailNote && detailRow.note !== null && detailRow.note !== undefined
    ? String(detailRow.note).trim()
    : '';
  const listNote = hasListNote && raw.message_to_seller !== null && raw.message_to_seller !== undefined
    ? String(raw.message_to_seller).trim()
    : '';
  if (detailNote) return { status: 'provided', source: 'detail' };
  if (listNote) return { status: 'provided', source: 'list' };
  if (hasDetailNote) return { status: 'empty', source: 'detail' };
  if (hasListNote) return { status: 'empty', source: 'list' };
  return { status: 'missing', source: detailAvailable ? 'detail-fields-missing' : 'detail-unavailable' };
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
  const detailAvailable = Boolean(detail);
  const buyerNoteState = buildBuyerNoteStatus(detailRow, raw, detailAvailable);
  const feeOk = Boolean(income);

  const returnOrderSnList = Array.isArray(escrow && escrow.return_order_sn_list)
    ? escrow.return_order_sn_list.filter(Boolean).map(String)
    : [];
  const buyerPaymentMethods = Array.isArray(buyerInfo && buyerInfo.buyer_payment_methods_list)
    ? buyerInfo.buyer_payment_methods_list.filter(Boolean).map(String)
    : [];
  const sellerVoucherCodes = Array.isArray(income && income.seller_voucher_code)
    ? income.seller_voucher_code.filter(Boolean).map(String)
    : [];

  // ★ 已单独映射 / 展示的 get_order_detail 字段；其余返回字段全部收进 detailExtras，
  //   平台以后新增字段也不会在弹窗里凭空消失。
  const DETAIL_KNOWN_KEYS = new Set([
    'order_sn', 'order_status', 'create_time', 'update_time', 'currency', 'region', 'cod',
    'total_amount', 'payment_method', 'estimated_shipping_fee', 'actual_shipping_fee',
    'reverse_shipping_fee', 'note', 'note_update_time', 'message_to_seller',
    'buyer_username', 'buyer_user_id', 'pickup_done_time', 'fulfillment_flag',
    'pay_time', 'cancel_reason', 'cancel_by', 'buyer_cancel_reason',
    'ship_by_date', 'days_to_ship', 'return_request_due_date', 'booking_sn',
    'is_modifying', 'can_full_cancel_order', 'can_partial_cancel_order',
    'item_replacement_enabled', 'is_buyer_shop_collection', 'hot_listing_order',
    'buyer_preference_for_partial_cancellation', 'advance_package',
    'actual_shipping_fee_confirmed', 'goods_to_declare', 'split_up', 'dropshipper',
    'package_list', 'item_list', 'shipping_carrier',
    'order_chargeable_weight_gram', 'edt_from', 'edt_to', 'payment_info',
    'invoice_data', 'affiliate_sample_type',
  ]);
  const detailExtras = [];
  for (const [key, value] of Object.entries(detailRow)) {
    if (DETAIL_KNOWN_KEYS.has(key)) continue;
    if (value === null || value === undefined || value === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue;
    detailExtras.push({ key, label: labelFor(key), value });
  }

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
    // 留言：订单详情接口的 note 为空时，用订单列表存档里的 message_to_seller 兜底。
    // ★ 还要把「平台明确返回空值」和「平台根本没给这个字段」分开 ——
    //   页面上不能再说「没有留言，或平台未同步」这种读者无法判断的含糊话。
    buyerNote: detailRow.note || raw.message_to_seller || null,
    messageToSeller: raw.message_to_seller || null,
    buyerNoteUpdatedAt: detailRow.note_update_time || null,
    buyerNoteDetailAvailable: detailAvailable,
    buyerNoteStatus: buyerNoteState.status,
    buyerNoteSource: buyerNoteState.source,
    // 买家名：订单详情接口给的 buyer_username 更准（escrow 里那个是结算侧的名字）。
    buyerUserName: detailRow.buyer_username || (escrow && escrow.buyer_user_name ? escrow.buyer_user_name : null),
    buyerUserId: detailRow.buyer_user_id ?? null,
    pickupDoneTime: detailRow.pickup_done_time || null,
    fulfillmentFlag: detailRow.fulfillment_flag || null,
    payTime: detailRow.pay_time || null,
    cancelReason: detailRow.cancel_reason || null,
    cancelBy: detailRow.cancel_by || null,
    buyerCancelReason: detailRow.buyer_cancel_reason || null,
    // ★ 订单列表存档里已有、以前弹窗没摆出来的业务字段。
    shipByDate: raw.ship_by_date ?? null,
    daysToShip: raw.days_to_ship ?? null,
    returnRequestDueDate: raw.return_request_due_date ?? null,
    bookingSn: raw.booking_sn || null,
    isModifying: raw.is_modifying ?? null,
    canFullCancelOrder: raw.can_full_cancel_order ?? null,
    canPartialCancelOrder: raw.can_partial_cancel_order ?? null,
    itemReplacementEnabled: raw.item_replacement_enabled ?? null,
    isBuyerShopCollection: raw.is_buyer_shop_collection ?? null,
    hotListingOrder: raw.hot_listing_order ?? null,
    buyerPreferenceForPartialCancellation: detailRow.buyer_preference_for_partial_cancellation
      ?? raw.buyer_preference_for_partial_cancellation ?? null,
    advancePackage: raw.advance_package ?? null,
    affiliateSampleType: detailRow.affiliate_sample_type ?? null,
    // ★ 订单详情可选字段（只取业务字段；个人 / 支付敏感字段不取）。
    actualShippingFeeConfirmed: detailRow.actual_shipping_fee_confirmed ?? null,
    goodsToDeclare: detailRow.goods_to_declare ?? null,
    splitUp: detailRow.split_up ?? null,
    dropshipper: detailRow.dropshipper ?? null,
    // ★ 订单详情可选字段（2026-12-19 补取）：计费重量、预计送达、支付信息、发票信息。
    orderChargeableWeightGram: detailRow.order_chargeable_weight_gram ?? null,
    edtFrom: detailRow.edt_from ?? null,
    edtTo: detailRow.edt_to ?? null,
    paymentInfo: detailRow.payment_info ?? null,
    invoiceData: detailRow.invoice_data ?? null,
    detailExtras,
    // ★ 结算明细里的结构化数据，以前被 buildFeeGroups 当「非标量」跳过。
    returnOrderSnList,
    buyerPaymentMethods,
    sellerVoucherCodes,
    orderAdjustment: income?.order_adjustment ?? null,
    tenureInfoList: income?.tenure_info_list ?? null,
    structuredExtras: buildStructuredExtras(escrow, income, buyerInfo),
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
