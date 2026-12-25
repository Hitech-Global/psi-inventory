'use strict';

/**
 * 能力边界与 API 权限管理页的权威目录。
 *
 * 数据不另造一份：权限包从 CAPABILITY_ENDPOINTS.permissionPool 聚合，
 * 后台应用名 / 类别 / Partner ID 来自 BACKEND_APPLICATIONS（照 Shopee
 * 后台 App List 抄的那份），风险说明引用真令牌实测留下的 note/testedWith。
 * 页面上的「授权状态」由前端拿实时令牌状态与这份目录合成，不在这里写死。
 */

const {
  BACKEND_APPLICATIONS,
  CAPABILITY_ENDPOINTS,
} = require('./backend-applications');

const PACKAGE_META = Object.freeze({
  BRAND_PORTAL: {
    module: '品牌主体与店铺流量',
    impact: '访客、浏览、点击、转化率与店铺直播总览的唯一来源',
    risk: 'high',
    role: 'BRAND_PORTAL',
  },
  ACCOUNT_HEALTH: {
    module: '店铺健康与履约',
    impact: '问题商品、延迟发货、指标来源、罚分与违规历史',
    risk: 'high',
    role: 'ERP',
  },
  BUSINESS_INSIGHTS: {
    module: '店铺自然流量（BI）',
    impact: '平台无可用端点；需走 Brand Portal 或卖家中心导出',
    risk: 'high',
    role: 'STORE_OPS_BRAIN',
  },
  AFFILIATE: {
    module: '联盟营销（AMS）',
    impact: '联盟成交、达人佣金、内容播放与转化明细',
    risk: 'medium',
    role: 'MARKETING',
  },
  ADS: {
    module: '广告投放与效果',
    impact: '广告花费、曝光、点击与 ROAS；加购指标仅卖家中心有',
    risk: 'medium',
    role: 'ADS',
  },
  ORDER_ANALYSIS: {
    module: '订单表现分析',
    impact: '订单表现与分析明细',
    risk: 'medium',
    role: 'ORDER_ANALYSIS',
  },
  PRODUCT: {
    module: '商品管理与刊登',
    impact: '商品列表、刊登状态、类目与 SKU 价格库存',
    risk: 'medium',
    role: 'PRODUCT',
  },
  RETURNS: {
    module: '退货退款',
    impact: '退货单与退款明细',
    risk: 'medium',
    role: 'ERP',
  },
  VIDEO: {
    module: '短视频表现',
    impact: '视频播放、互动、成交与视频带来的加购',
    risk: 'low',
    role: 'VIDEO',
  },
  VOUCHER: {
    module: '优惠券活动',
    impact: '优惠券列表与使用情况',
    risk: 'low',
    role: 'ERP',
  },
  DISCOUNT: {
    module: '折扣活动',
    impact: '折扣活动列表与状态',
    risk: 'low',
    role: 'ERP',
  },
});

const CAPABILITY_LABELS = Object.freeze({
  'shop-traffic': '店铺营业额·访客·转化率',
  'product-traffic': '商品流量与 Buybox',
  'account-health': '店铺健康指标',
  'livestream-performance': '店铺直播总览',
  'brand-performance': '品牌销售与直播表现',
  'affiliate-performance': '联盟营销表现',
  returns: '退货退款',
  vouchers: '优惠券',
  discounts: '折扣活动',
  penalty: '罚分历史',
  punishment: '违规处罚历史',
  'listings-with-issues': '问题商品',
  'late-orders': '延迟发货订单',
  'metric-source': '指标来源明细',
  'ads-performance': '广告效果',
  'video-performance': '短视频表现',
  'order-performance': '订单表现',
  'product-management': '商品管理',
});

function buildCapabilityPackages() {
  const byPool = new Map();
  for (const [capabilityKey, entry] of Object.entries(CAPABILITY_ENDPOINTS)) {
    const pool = entry.permissionPool;
    if (!pool) continue;
    if (!byPool.has(pool)) byPool.set(pool, []);
    byPool.get(pool).push({ capabilityKey, ...entry });
  }

  return Object.entries(PACKAGE_META).map(([name, meta]) => {
    const entries = byPool.get(name) || [];
    const backend = BACKEND_APPLICATIONS[meta.role] || null;
    const first = entries[0] || {};
    return {
      name,
      module: meta.module,
      businessImpact: meta.impact,
      risk: meta.risk,
      role: meta.role,
      appCategory: backend ? backend.appCategory : null,
      backendName: backend ? backend.backendName : null,
      partnerId: backend ? backend.livePartnerId : null,
      endpoint: first.path || null,
      additionalPaths: first.additionalPaths || [],
      capabilities: entries.map(entry => ({
        key: entry.capabilityKey,
        label: CAPABILITY_LABELS[entry.capabilityKey] || entry.capabilityKey,
        unavailable: Boolean(entry.unavailable),
        unavailableReason: entry.unavailableReason || null,
        alternative: entry.alternative || null,
        note: entry.note || null,
      })),
      whatToCheck: name.toLowerCase(),
      unavailable: Boolean(first.unavailable),
      unavailableReason: first.unavailableReason || null,
      alternative: first.alternative || null,
      note: first.note || null,
      testedWith: first.testedWith || null,
    };
  });
}

function buildCapabilityRisks() {
  const risks = [];
  for (const [capabilityKey, entry] of Object.entries(CAPABILITY_ENDPOINTS)) {
    if (!entry.unavailable) continue;
    const detail = entry.note || '平台没有可调用的端点';
    risks.push({
      category: 'platform_unavailable',
      severity: 'high',
      title: CAPABILITY_LABELS[capabilityKey] || capabilityKey,
      detail: capabilityKey === 'shop-traffic'
        ? `${detail} 访客数据目前没有任何能取它的接口 —— 这不是勾权限能解决的。`
        : detail,
      action: entry.alternative || '只能从卖家中心导出后导入',
      testedWith: entry.testedWith || null,
      endpoint: entry.path || null,
    });
  }
  const ads = CAPABILITY_ENDPOINTS['ads-performance'];
  if (ads && ads.note) {
    risks.push({
      category: 'sync_caliber_mismatch',
      severity: 'medium',
      title: '广告「加入购物车」指标',
      detail: ads.note,
      action: '从卖家中心广告报告导出后导入',
      testedWith: ads.testedWith || null,
      endpoint: ads.path || null,
    });
  }
  const affiliate = CAPABILITY_ENDPOINTS['affiliate-performance'];
  if (affiliate && affiliate.note) {
    risks.push({
      category: 'sync_caliber_mismatch',
      severity: 'medium',
      title: '联盟播放量与免费样品口径',
      detail: '平台给的是「播放量」不是「观看人数」，也没有「免费样品」口径 —— 那一列会一直空着，不是同步没跑到。',
      action: '按平台原口径展示，不从别的指标反推',
      testedWith: affiliate.testedWith || null,
      endpoint: affiliate.path || null,
    });
  }
  const video = CAPABILITY_ENDPOINTS['video-performance'];
  if (video && video.note) {
    risks.push({
      category: 'sync_caliber_mismatch',
      severity: 'low',
      title: '视频加购 ≠ 店铺整体加购',
      detail: video.note,
      action: '在页面上区分「视频带来的加购」与「店铺整体加购」',
      testedWith: video.testedWith || null,
      endpoint: video.path || null,
    });
  }
  const productTraffic = CAPABILITY_ENDPOINTS['product-traffic'];
  if (productTraffic && productTraffic.unavailableReason === 'APP_CATEGORY_HAS_NO_PERMISSION') {
    risks.push({
      category: 'api_not_applied',
      severity: 'high',
      title: '商品流量 / Buybox 权限包',
      detail: productTraffic.note || '应用类别没有这个接口的权限',
      action: productTraffic.alternative || '在开放平台 App Management → API Permissions 勾选对应权限包后重新授权',
      testedWith: productTraffic.testedWith || null,
      endpoint: productTraffic.path || null,
    });
  }
  return risks;
}

module.exports = {
  buildCapabilityPackages,
  buildCapabilityRisks,
  PACKAGE_META,
  CAPABILITY_LABELS,
};
