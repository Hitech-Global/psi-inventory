'use strict';

/**
 * 平台给的违规类型码 → 人话。
 *
 * ★ 码表来自 Shopee 开放平台的 shop_penalty_update_push 文档
 *   （那里列的是 penalty point 的 violation_type 全集，
 *   get_penalty_point_history 用的是同一套码）。
 *
 * ★ 平台有时候会给出这张表里没有的码（实测见过 4135）——
 *   遇到不认识的就显示原始码，**不要自己编一个意思**。
 */

const VIOLATION_TYPE_LABELS = Object.freeze({
  5: '迟发率过高',
  6: '未履约率过高',
  7: '未履约订单数过多',
  8: '迟发订单数过多',
  9: '违禁商品',
  10: '假货 / 知识产权侵权',
  11: '垃圾商品',
  12: '盗图',
  13: '重复上架已删除商品（未修改）',
  14: '从商城购买到假货',
  15: '平台查获假货',
  16: '预订单占比过高',
  17: '确认的欺诈尝试（累计）',
  18: '确认的欺诈尝试（每周，仅含优惠券订单）',
  19: '虚假退货地址',
  20: '物流欺诈 / 滥用',
  21: '未回复的聊天数过多',
  22: '粗鲁的聊天回复',
  23: '请求买家取消订单',
  24: '对买家评价的粗鲁回复',
  25: '违反退货 / 退款政策',
  101: '处罚等级原因',
  3026: '滥用 Shopee 的知识产权',
  3028: '违反店铺名称规定',
  3030: '在 Shopee 平台外直接交易',
  3032: '发出空包裹 / 不完整包裹',
  3034: 'Shopee Feed 上的严重违规',
  3036: 'Shopee LIVE 上的严重违规',
  3038: '滥用本地商家标签',
  3040: '在商品图里使用误导性的店铺标签',
  3042: '假货 / 知识产权侵权（测试）',
  3044: '累犯 —— 知识产权侵权与假货商品',
  3046: '违反活体动物销售政策',
  3048: '聊天垃圾信息',
  3050: '海外退货退款率过高',
  3052: '买家评价回复泄露隐私',
  3054: '刷单',
  3056: '色情图片',
  3058: '商品类目不正确',
  3060: '极端高的未履约率',
  3062: 'AMS 逾期发票付款罚款',
  3064: '政府相关商品',
  3066: '无效的赠品商品',
  3068: '未履约率过高（次日达订单）',
  3070: '迟发率过高（次日达订单）',
  3072: 'OPFR 违规值',
  3074: '通过聊天在 Shopee 平台外直接交易',
  3090: '违禁商品 —— 严重违规',
  3091: '违禁商品 —— 高级违规',
  3092: '违禁商品 —— 中级违规',
  3093: '违禁商品 —— 轻微违规',
  3094: '假货商品 —— 严重违规',
  3095: '假货商品 —— 高级违规',
  3096: '假货商品 —— 中级违规',
  3097: '假货商品 —— 轻微违规',
  3098: '垃圾商品 —— 严重违规',
  3099: '垃圾商品 —— 高级违规',
  3100: '垃圾商品 —— 中级违规',
  3101: '垃圾商品 —— 轻微违规',
  3145: '退货 / 退款率（非整合渠道）',
});

/**
 * 处罚（punishment）的类型码 —— 平台文档里没有完整的一张表，
 * 所以只写我们确知的，其余显示原始码。
 */
const PUNISHMENT_TYPE_LABELS = Object.freeze({
  107: '店铺权限处罚',
  108: '商品刊登限制',
});

function violationLabel(code) {
  const key = Number(code);
  if (!Number.isFinite(key)) return '违规（平台没给类型码）';
  const known = VIOLATION_TYPE_LABELS[key];
  // ★ 不认识的码就显示原始码 —— 猜一个意思比不猜更糟。
  return known || `违规类型 ${key}`;
}

function punishmentLabel(code) {
  const key = Number(code);
  if (!Number.isFinite(key)) return '处罚（平台没给类型码）';
  const known = PUNISHMENT_TYPE_LABELS[key];
  return known || `处罚类型 ${key}`;
}

/**
 * 处罚的理由码 —— 平台给的是数字。
 */
const PUNISHMENT_REASON_LABELS = Object.freeze({
  1: '违规',
  2: '申诉后撤销',
});

function punishmentReasonLabel(code) {
  const key = Number(code);
  if (!Number.isFinite(key)) return '';
  return PUNISHMENT_REASON_LABELS[key] || `理由码 ${key}`;
}

module.exports = {
  VIOLATION_TYPE_LABELS,
  PUNISHMENT_TYPE_LABELS,
  PUNISHMENT_REASON_LABELS,
  violationLabel,
  punishmentLabel,
  punishmentReasonLabel,
};
